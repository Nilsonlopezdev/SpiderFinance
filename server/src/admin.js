/* Rutas del panel de administrador. Solo las pueden usar los correos de ADMIN_EMAILS. */
import { computeStats, financeSummary } from "./stats.js";

const DAY = 864e5;

export function mountAdmin(app, { repo, config, requireAuth, h, fail, bus, tokens, sendMail, logger }) {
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

  /* Actividad en vivo con Server-Sent Events. EventSource no envía cabeceras, por eso el token va en la URL
     (es un access de 15 minutos; el panel abre otra conexión con un token nuevo cuando expira). */
  app.get("/api/admin/en-vivo", h(async (req, res) => {
    const id = tokens.verifyAccess(String(req.query.token || ""));
    const user = id && (await repo.userById(id));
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
    const q = String(req.query.q || "").slice(0, 80);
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
    const titulo = String(req.body?.titulo || "").trim().slice(0, 80), mensaje = String(req.body?.mensaje || "").trim().slice(0, 600);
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
    const asunto = String(req.body?.asunto || "").trim().slice(0, 120), mensaje = String(req.body?.mensaje || "").trim().slice(0, 5000);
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
        await sendMail({ to: d.email, subject: asunto, text: `Hola ${d.nombre || ""},\n\n${mensaje}\n\n— SpiderFinance` });
        enviados++;
      } catch (e) { fallidos++; logger.error?.(`No se pudo enviar a ${d.email}: ${e.message}`); }
    }
    await audit(req, "envio_correo", `${enviados}/${destinos.length}`);
    res.json({ enviados, fallidos });
  }));
}
