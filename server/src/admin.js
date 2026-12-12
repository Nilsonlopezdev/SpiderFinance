/* Rutas del panel de administrador. Solo las pueden usar los correos de ADMIN_EMAILS. */
import crypto from "node:crypto";
import { computeStats, financeSummary } from "./stats.js";

const DAY = 864e5;

export function mountAdmin(app, { repo, config, requireAuth, h, fail, bus, tokens, sendMail, logger, cleanText }) {
  const isAdmin = u => config.adminEmails.includes(u.email);
  const requireAdmin = [requireAuth, (req, _res, next) => (isAdmin(req.user) ? next() : next(Object.assign(new Error(), { status: 403 })))];
  const idParam = req => { const id = Number(req.params.id); if (!Number.isInteger(id) || id <= 0) fail(400, "Id inválido."); return id; };
  const userOr404 = async id => (await repo.userById(id)) || fail(404, "Ese usuario no existe.");
  const audit = (req, accion, detalle = "") => repo.logEvent(req.user.id, "admin", `${accion} ${detalle}`.trim()).catch(() => {});

  /* ---------- estadísticas y patrones de uso ---------- */
  app.get("/api/admin/estadisticas", requireAdmin, h(async (_req, res) => {
    const [users, events] = await Promise.all([repo.allUsersBasic(), repo.eventsSince(new Date(Date.now() - 30 * DAY))]);
    res.json(computeStats({ users, events }));
  }));

  /* Compatibilidad con la ruta anterior. */
  app.get("/api/admin/resumen", requireAdmin, h(async (_req, res) => {
    const [users, events] = await Promise.all([repo.allUsersBasic(), repo.eventsSince(new Date(Date.now() - 30 * DAY))]);
    res.json(computeStats({ users, events }).totales);
  }));

  /* Actividad en vivo con Server-Sent Events. EventSource no envía cabeceras, así que el panel pide primero
     un "ticket" de un solo uso que dura 30 segundos y va en la URL. El token de sesión nunca se pone en la URL
     (las direcciones quedan en historiales y registros). */
  const tickets = new Map(); // ticket -> { id, vence }
  app.post("/api/admin/ticket-en-vivo", requireAdmin, (req, res) => {
    const t = crypto.randomBytes(24).toString("base64url");
    tickets.set(t, { id: Number(req.user.id), vence: Date.now() + 30e3 });
    for (const [k, v] of tickets) if (v.vence < Date.now()) tickets.delete(k);
    res.json({ ticket: t });
  });

  app.get("/api/admin/en-vivo", h(async (req, res) => {
    const t = tickets.get(String(req.query.ticket || ""));
    tickets.delete(String(req.query.ticket || "")); // un solo uso
    const user = t && t.vence > Date.now() && (await repo.userById(t.id));
    if (!user || user.bloqueado || !isAdmin(user)) fail(401, "No autorizado.");
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    res.write("retry: 5000\n\n");
    const send = e => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const ping = setInterval(() => res.write(": ping\n\n"), 25e3);
    bus.on("evento", send);
    req.on("close", () => { clearInterval(ping); bus.off("evento", send); });
  }));

  /* ---------- usuarios ---------- */
  app.get("/api/admin/usuarios", requireAdmin, h(async (req, res) => {
    const q = cleanText(String(req.query.q || ""), 80);
    const pagina = Math.max(1, Number(req.query.pagina) || 1), porPagina = 25;
    const { rows, total } = await repo.listUsers({ q, limit: porPagina, offset: (pagina - 1) * porPagina });
    res.json({ total, pagina, porPagina, usuarios: rows.map(u => ({ ...u, id: Number(u.id) })) });
  }));

  app.get("/api/admin/usuarios/:id", requireAdmin, h(async (req, res) => {
    const id = idParam(req), u = await userOr404(id);
    const [data, sesiones, eventos] = await Promise.all([repo.getData(id), repo.sessionsCount(id), repo.eventsOf(id, 60)]);
    await audit(req, "vio_usuario", String(id));
    res.json({
      usuario: {
        id: Number(u.id), nombre: u.nombre, email: u.email, creado_en: u.creado_en, ultimo_acceso: u.ultimo_acceso,
        bloqueado: u.bloqueado, conPassword: !!u.password_hash, google: !!u.google_sub, apple: !!u.apple_sub,
      },
      sesionesAbiertas: sesiones,
      eventos,
      finanzas: data ? { version: data.version, resumen: financeSummary(data.datos), datos: data.datos } : null,
    });
  }));

  app.post("/api/admin/usuarios/:id/bloqueo", requireAdmin, h(async (req, res) => {
    const id = idParam(req); await userOr404(id);
    if (id === Number(req.user.id)) fail(400, "No puedes bloquear tu propia cuenta.");
    const bloqueado = req.body?.bloqueado === true;
    await repo.setBlocked(id, bloqueado);
    if (bloqueado) await repo.deleteSessionsOf(id);
    await audit(req, bloqueado ? "bloqueo" : "desbloqueo", String(id));
    res.json({ bloqueado });
  }));

  app.post("/api/admin/usuarios/:id/cerrar-sesiones", requireAdmin, h(async (req, res) => {
    const id = idParam(req); await userOr404(id);
    await repo.deleteSessionsOf(id);
    await audit(req, "cerro_sesiones", String(id));
    res.status(204).end();
  }));

  app.delete("/api/admin/usuarios/:id", requireAdmin, h(async (req, res) => {
    const id = idParam(req); const u = await userOr404(id);
    if (id === Number(req.user.id)) fail(400, "Para eliminar tu propia cuenta usa la app.");
    if (req.body?.confirmacion !== u.email) fail(400, "Escribe el correo del usuario para confirmar.");
    await repo.deleteUser(id);
    await audit(req, "elimino_usuario", String(id));
    logger.info?.(`Administrador ${req.user.email} eliminó la cuenta ${id}.`);
    res.status(204).end();
  }));

  /* ---------- avisos dentro de la app ---------- */
  app.get("/api/admin/avisos", requireAdmin, h(async (_req, res) => res.json({ avisos: await repo.listAvisos(false) })));

  app.post("/api/admin/avisos", requireAdmin, h(async (req, res) => {
    const titulo = cleanText(req.body?.titulo, 80), mensaje = cleanText(req.body?.mensaje, 600);
    if (!titulo || !mensaje) fail(400, "Escribe un título y un mensaje.");
    const aviso = await repo.createAviso(titulo, mensaje);
    await audit(req, "publico_aviso", String(aviso.id));
    res.status(201).json({ aviso });
  }));

  app.post("/api/admin/avisos/:id/activo", requireAdmin, h(async (req, res) => {
    const aviso = await repo.setAvisoActivo(idParam(req), req.body?.activo === true);
    if (!aviso) fail(404, "Ese aviso no existe.");
    res.json({ aviso });
  }));

  app.delete("/api/admin/avisos/:id", requireAdmin, h(async (req, res) => {
    await repo.deleteAviso(idParam(req));
    res.status(204).end();
  }));

  /* ---------- correo ---------- */
  app.post("/api/admin/correo", requireAdmin, h(async (req, res) => {
    if (!sendMail) fail(503, "El correo no está configurado en el servidor (SMTP_URL en .env).");
    const asunto = cleanText(req.body?.asunto, 120), mensaje = String(req.body?.mensaje || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 5000);
    if (!asunto || !mensaje) fail(400, "Escribe el asunto y el mensaje.");
    const para = req.body?.para;
    let destinos;
    if (para === "todos") destinos = await repo.allActiveEmails();
    else if (Array.isArray(para) && para.length && para.length <= 500 && para.every(n => Number.isInteger(n))) destinos = await repo.emailsOf(para);
    else fail(400, "Elige a quién enviar el correo.");
    let enviados = 0, fallidos = 0;
    for (const d of destinos) {
      // Un correo por persona: nadie ve las direcciones de los demás.
      try {
        await sendMail({ to: d.email, subject: asunto, text: `Hola ${cleanText(d.nombre, 80)},\n\n${mensaje}\n\n— SpiderFinance` });
        enviados++;
      } catch (e) { fallidos++; logger.error?.(`No se pudo enviar a ${d.email}: ${e.message}`); }
    }
    await audit(req, "envio_correo", `${enviados}/${destinos.length}`);
    res.json({ enviados, fallidos });
  }));
}
