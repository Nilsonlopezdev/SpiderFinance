/* Rutas del panel de administrador. Solo las pueden usar los correos de ADMIN_EMAILS. */
import crypto from "node:crypto";
import os from "node:os";
import fs from "node:fs";
import { renderTemplate } from "./plantillas.js";
import { computeStats, financeSummary, computeTop } from "./stats.js";

const DAY = 864e5;

import { validarPaquete } from "./paquetes.js";

export function mountAdmin(app, { trivia, repo, config, requireAuth, h, fail, bus, tokens, sendMail, logger, cleanText, notifyUser }) {
  const isAdmin = u => config.adminEmails.includes(u.email);
  const requireAdmin = [requireAuth, (req, _res, next) => (isAdmin(req.user) ? next() : next(Object.assign(new Error(), { status: 403 })))];
  const idParam = req => { const id = Number(req.params.id); if (!Number.isInteger(id) || id <= 0) fail(400, "Id inválido."); return id; };
  const userOr404 = async id => (await repo.userById(id)) || fail(404, "Ese usuario no existe.");
  const audit = (req, accion, detalle = "") => repo.logEvent(req.user.id, "admin", `${accion} ${detalle}`.trim()).catch(() => {});

  /* ---------- estadísticas y patrones de uso ---------- */
  app.get("/api/admin/estadisticas", requireAdmin, h(async (_req, res) => {
    const [users, events] = await Promise.all([repo.allUsersBasic(), repo.eventsSince(new Date(Date.now() - 30 * DAY))]);
    const [activosAhora, c] = await Promise.all([repo.countActiveNow(), repo.countsForStatus()]);
    const stats = computeStats({ users, events });
    stats.totales.activosAhora = activosAhora; // activos de verdad: con la app abierta y sin haber cerrado sesión
    res.json({ ...stats, buzonNuevas: c.buzonNuevas });
  }));

  /* Actividad reciente por consulta. Respaldo del tiempo real: sirve aunque un proxy corte la conexión en vivo. */
  app.get("/api/admin/actividad", requireAdmin, h(async (req, res) => {
    const despues = Math.max(0, Number(req.query.despues) || 0);
    const rows = await repo.recentEvents(despues, despues ? 100 : 25);
    res.json({ eventos: rows.map(e => ({ ...e, id: Number(e.id), usuario_id: e.usuario_id && Number(e.usuario_id), nombre: e.nombre || "", email: e.email || "" })) });
  }));

  app.get("/api/admin/top", requireAdmin, h(async (_req, res) => {
    res.json(computeTop(await repo.triviaTotales()));
  }));

  /* ---------- banco de preguntas de la trivia ---------- */
  app.get("/api/admin/preguntas", requireAdmin, h(async (req, res) => {
    const { cat, lvl, q, pagina } = req.query;
    res.json(await trivia.listar({ cat: String(cat || ""), lvl: String(lvl || ""), q: String(q || ""), pagina }));
  }));
  app.post("/api/admin/preguntas", requireAdmin, h(async (req, res) => {
    const lista = Array.isArray(req.body && req.body.preguntas) ? req.body.preguntas : fail(400, "Faltan las preguntas.");
    const r = await trivia.agregar(lista);
    await audit(req, "preguntas", `+${r.agregadas}`);
    res.json(r);
  }));
  app.patch("/api/admin/preguntas/:id", requireAdmin, h(async (req, res) => {
    const id = String(req.params.id).slice(0, 20);
    if (!(await trivia.cambiar(id, req.body || {}))) fail(404, "Esa pregunta no existe.");
    await audit(req, "pregunta", id);
    res.json({ ok: true });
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
    const filtro = String(req.query.filtro || "todos");
    const { rows, total } = await repo.listUsers({ q, limit: porPagina, offset: (pagina - 1) * porPagina, filtro });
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
    if (bloqueado) { await repo.deleteSessionsOf(id); await repo.clearSeen(id); }
    await audit(req, bloqueado ? "bloqueo" : "desbloqueo", String(id));
    const u = await repo.userById(id);
    const correoEnviado = bloqueado && req.body?.notificar !== false ? await notifyUser(u, "bloqueo", cleanText(req.body?.motivo, 300)) : false;
    res.json({ bloqueado, correoEnviado });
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
    await audit(req, "elimino_usuario", `${u.nombre || "Sin nombre"} (${u.email})`);
    logger.info?.(`Administrador ${req.user.email} eliminó la cuenta ${id}.`);
    const correoEnviado = req.body?.notificar !== false ? await notifyUser(u, "eliminacion", cleanText(req.body?.motivo, 300)) : false;
    res.json({ correoEnviado });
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

  /* ---------- paquetes de imágenes para todos ---------- */
  const globalOut = r => ({ id: Number(r.id), name: r.nombre, color: r.color, img: JSON.parse(r.img), activo: r.activo });
  app.get("/api/admin/paquetes", requireAdmin, h(async (_req, res) => res.json({ paquetes: (await repo.listGlobales(false)).map(globalOut) })));
  app.post("/api/admin/paquetes", requireAdmin, h(async (req, res) => {
    const p = validarPaquete(req.body, cleanText, fail);
    const row = await repo.createGlobal(p.nombre, p.color, p.img);
    await audit(req, "agrego_paquete", String(row.id));
    res.status(201).json({ id: Number(row.id) });
  }));
  app.post("/api/admin/paquetes/:id/activo", requireAdmin, h(async (req, res) => { await repo.setGlobalActivo(idParam(req), req.body?.activo === true); res.status(204).end(); }));
  app.delete("/api/admin/paquetes/:id", requireAdmin, h(async (req, res) => { await repo.deleteGlobal(idParam(req)); await audit(req, "borro_paquete", String(req.params.id)); res.status(204).end(); }));

  /* ---------- correo ---------- */
  app.post("/api/admin/correo", requireAdmin, h(async (req, res) => {
    if (!sendMail) fail(503, "El correo no está configurado en el servidor (SMTP_URL en .env).");
    const asunto = cleanText(req.body?.asunto, 120), mensaje = String(req.body?.mensaje || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 5000);
    if (!asunto || !mensaje) fail(400, "Escribe el asunto y el mensaje.");
    const cuerpo = mensaje.includes("{{nombre}}") ? mensaje : "Hola {{nombre}},\n\n" + mensaje; // saludo automático si no usaste la variable
    const para = req.body?.para;
    let destinos;
    if (para === "todos") destinos = await repo.allActiveEmails();
    else if (Array.isArray(para) && para.length && para.length <= 500 && para.every(n => Number.isInteger(n))) destinos = await repo.emailsOf(para);
    else fail(400, "Elige a quién enviar el correo.");
    let enviados = 0, fallidos = 0;
    for (const d of destinos) {
      // Un correo por persona: nadie ve las direcciones de los demás.
      try {
        await sendMail({ to: d.email, subject: asunto, text: renderTemplate(cuerpo, { nombre: cleanText(d.nombre, 80) }) + "\n\n— SpiderFinance" });
        enviados++;
      } catch (e) { fallidos++; logger.error?.(`No se pudo enviar a ${d.email}: ${e.message}`); }
    }
    await audit(req, "envio_correo", `${enviados}/${destinos.length}`);
    res.json({ enviados, fallidos });
  }));

  /* ---------- plantillas de correo ---------- */
  const tplFields = req => {
    const nombre = cleanText(req.body?.nombre, 60), asunto = cleanText(req.body?.asunto, 120);
    const mensaje = String(req.body?.mensaje || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 5000);
    if (!nombre || !asunto || !mensaje) fail(400, "Escribe nombre, asunto y mensaje.");
    return { nombre, asunto, mensaje };
  };
  app.get("/api/admin/plantillas", requireAdmin, h(async (_req, res) => res.json({ plantillas: await repo.listPlantillas() })));
  app.post("/api/admin/plantillas", requireAdmin, h(async (req, res) => {
    const f = tplFields(req);
    const p = await repo.createPlantilla(f.nombre, f.asunto, f.mensaje);
    await audit(req, "creo_plantilla", String(p.id));
    res.status(201).json({ plantilla: p });
  }));
  app.put("/api/admin/plantillas/:id", requireAdmin, h(async (req, res) => {
    const id = idParam(req), f = tplFields(req);
    const p = await repo.updatePlantilla(id, f.nombre, f.asunto, f.mensaje);
    if (!p) fail(404, "Esa plantilla no existe.");
    await audit(req, "edito_plantilla", String(id));
    res.json({ plantilla: p });
  }));
  app.delete("/api/admin/plantillas/:id", requireAdmin, h(async (req, res) => {
    const id = idParam(req), p = await repo.plantillaById(id);
    if (!p) fail(404, "Esa plantilla no existe.");
    if (p.clave) fail(400, "Las plantillas del sistema no se pueden borrar, solo editar.");
    await repo.deletePlantilla(id);
    res.status(204).end();
  }));

  /* ---------- buzón de sugerencias ---------- */
  app.get("/api/admin/buzon", requireAdmin, h(async (req, res) => {
    const rows = await repo.listSugerencias(String(req.query.estado || ""));
    res.json({ mensajes: rows.map(r => ({ ...r, id: Number(r.id), usuario_id: Number(r.usuario_id) })) });
  }));
  app.post("/api/admin/buzon/:id/estado", requireAdmin, h(async (req, res) => {
    const estado = String(req.body?.estado || "");
    if (!["nueva", "leida", "resuelta"].includes(estado)) fail(400, "Estado inválido.");
    const r = await repo.setSugerenciaEstado(idParam(req), estado);
    if (!r) fail(404, "Ese mensaje no existe.");
    res.json({ estado });
  }));
  app.delete("/api/admin/buzon/:id", requireAdmin, h(async (req, res) => { await repo.deleteSugerencia(idParam(req)); res.status(204).end(); }));

  /* ---------- estado del servidor ---------- */
  app.get("/api/admin/servidor", requireAdmin, h(async (_req, res) => {
    const gb = n => Math.round(n / 1e8) / 10;
    let disco = null;
    try { const st = fs.statfsSync("/"); disco = { totalGB: gb(st.bsize * st.blocks), libreGB: gb(st.bsize * st.bavail) }; } catch { /* no disponible */ }
    // Última copia de seguridad: el archivo .dump más reciente de la carpeta de copias.
    let copia = { estado: "sin-datos", ultima: null, cantidad: 0 };
    try {
      const dir = config.backupDir || "/var/backups/spiderfinance";
      const files = fs.readdirSync(dir).filter(f => f.endsWith(".dump")).map(f => ({ f, t: fs.statSync(`${dir}/${f}`).mtimeMs })).sort((a, b) => b.t - a.t);
      copia = files.length
        ? { estado: Date.now() - files[0].t < 36 * 36e5 ? "ok" : "atrasada", ultima: new Date(files[0].t).toISOString(), cantidad: files.length }
        : { estado: "sin-copias", ultima: null, cantidad: 0 };
    } catch { copia = { estado: "sin-carpeta", ultima: null, cantidad: 0 }; }
    const [c, dbBytes] = await Promise.all([repo.countsForStatus(), repo.dbSize()]);
    const mem = process.memoryUsage();
    res.json({
      version: config.version || "",
      node: process.version,
      encendidoHace: Math.round(process.uptime()),
      sistemaEncendidoHace: Math.round(os.uptime()),
      memoria: { procesoMB: Math.round(mem.rss / 1048576), libreGB: gb(os.freemem()), totalGB: gb(os.totalmem()) },
      carga: os.loadavg().map(n => Math.round(n * 100) / 100),
      disco, copia,
      baseDatos: { MB: dbBytes === null ? null : Math.round(dbBytes / 1048576), usuarios: c.usuarios, eventos: c.eventos },
      correoConfigurado: !!sendMail,
      googleConfigurado: !!config.googleConfigurado,
    });
  }));
}
