/* Rutas de la API. createApp recibe sus dependencias para poder probarlo sin PostgreSQL real. */
import express from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcryptjs";
import { EventEmitter } from "node:events";
import { randomInt, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createTokens, sha256 } from "./tokens.js";
import { describeChanges } from "./cambios.js";
import { renderTemplate } from "./plantillas.js";
import { mountAdmin } from "./admin.js";
import { mountTrivia } from "./trivia.js";
import { mountNexi } from "./nexi.js";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
// Hash de relleno: si el correo no existe igual comparamos, para que la respuesta tarde lo mismo.
const DUMMY_HASH = bcrypt.hashSync("contraseña-de-relleno", 10);
const MAX_DATA_BYTES = 900_000;
const MAX_DEPTH = 8, MAX_NODES = 40_000;
// Quita caracteres de control y marcas < > (el texto se muestra escapado, pero así tampoco se guarda basura).
const CONTROL_RE = /[\u0000-\u001f\u007f<>]/g;
export const cleanText = (v, max) => (typeof v === "string" ? v.replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Revisa que el documento de datos sea JSON razonable: sin claves peligrosas, poca profundidad y pocos nodos. */
export function validShape(value) {
  let nodes = 0;
  const walk = (v, depth) => {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) return false;
    if (v === null || ["string", "boolean"].includes(typeof v)) return typeof v !== "string" || v.length <= 500;
    if (typeof v === "number") return Number.isFinite(v);
    if (Array.isArray(v)) return v.every(x => walk(x, depth + 1));
    if (typeof v === "object") {
      return Object.entries(v).every(([k, x]) => k.length <= 40 && !["__proto__", "constructor", "prototype"].includes(k) && walk(x, depth + 1));
    }
    return false;
  };
  return walk(value, 0);
}

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };
// Express 4 no captura errores de funciones async: este envoltorio los pasa al manejador final.
const h = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const publicUser = (u, admin = false) => ({
  id: Number(u.id), email: u.email, nombre: u.nombre,
  tienePassword: !!u.password_hash, google: !!u.google_sub, apple: !!u.apple_sub, ...(admin ? { admin: true } : {}),
});

export function createApp({ repo, config, verifyGoogle = null, verifyApple = null, sendMail = null, logger = console }) {
  const tokens = createTokens({ repo, secret: config.jwtSecret });
  const app = express();
  const bus = new EventEmitter();          // avisa al panel en vivo de cada evento
  bus.setMaxListeners(50);
  const isAdmin = u => config.adminEmails.includes(u.email);
  const pub = u => publicUser(u, isAdmin(u));

  /** Registra un evento de uso y lo transmite al panel en vivo. Nunca rompe la petición si falla. */
  async function track(user, tipo, detalle = "") {
    try {
      const e = await repo.logEvent(user ? user.id : null, tipo, detalle);
      bus.emit("evento", { ...e, id: Number(e.id), usuario_id: e.usuario_id && Number(e.usuario_id), nombre: user?.nombre || "", email: user?.email || "" });
    } catch (err) { logger.error?.(err); }
  }

  /** Envía un correo de plantilla con clave (bloqueo, eliminación). Nunca rompe la acción principal. */
  async function notifyUser(user, clave, motivo = "") {
    if (!sendMail) return false;
    try {
      const t = await repo.plantillaByClave(clave); if (!t) return false;
      const vars = { nombre: user.nombre, motivo };
      await sendMail({ to: user.email, subject: renderTemplate(t.asunto, vars), text: renderTemplate(t.mensaje, vars) + "\n\n— SpiderFinance" });
      return true;
    } catch (err) { logger.error?.(`No se pudo enviar el correo ${clave} a ${user.email}: ${err.message}`); return false; }
  }

  app.disable("x-powered-by");
  app.set("trust proxy", "loopback"); // detrás de Nginx o cloudflared en la misma máquina
  app.use(helmet());
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || config.allowedOrigins.includes(origin)),
    methods: ["GET", "POST", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 86400,
  }));
  app.use(express.json({ limit: "1mb" }));
  // Las respuestas de la API (datos financieros, cuentas) nunca deben quedar guardadas en cachés ni proxies.
  app.use("/api", (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  app.use("/api", rateLimit({
    windowMs: 60 * 1000, limit: config.apiRateLimit ?? 240, standardHeaders: "draft-7", legacyHeaders: false,
    skip: req => req.path === "/admin/en-vivo",
    message: { error: "Demasiadas peticiones. Espera un momento." },
  }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: config.authRateLimit ?? 20,
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { error: "Demasiados intentos. Espera unos minutos y vuelve a intentarlo." },
  });

  // Límite por cuenta (además del de IP): frena adivinar la contraseña de un correo desde muchas IP.
  const emailLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: config.loginPerEmailLimit ?? 10, standardHeaders: false, legacyHeaders: false,
    keyGenerator: req => "em:" + String(req.body?.email || "").trim().toLowerCase().slice(0, 254),
    validate: { keyGeneratorIpFallback: false },
    message: { error: "Demasiados intentos con esta cuenta. Espera unos minutos." },
  });
  const refreshLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false,
    message: { error: "Demasiados intentos. Espera unos minutos." },
  });

  /* ---------- utilidades ---------- */
  const BLOCKED = "Tu cuenta está bloqueada. Escribe a soporte si crees que es un error.";
  const session = async (res, user, status = 200, how = "correo") => {
    if (user.bloqueado) fail(403, BLOCKED, { codigo: "bloqueado" });
    const pair = await tokens.issue(user.id);
    await track(user, status === 201 ? "registro" : "login", how);
    res.status(status).json({ ...pair, usuario: pub(user) });
  };

  const requireAuth = h(async (req, _res, next) => {
    const m = /^Bearer (.+)$/.exec(req.get("authorization") || "");
    const id = m && tokens.verifyAccess(m[1]);
    if (!id) fail(401, "Tu sesión expiró. Vuelve a iniciar sesión.");
    const user = await repo.userById(id);
    if (!user) fail(401, "La cuenta ya no existe.");
    if (user.bloqueado) fail(403, BLOCKED, { codigo: "bloqueado" });
    req.user = user;
    next();
  });

  const cleanEmail = v => {
    const email = typeof v === "string" ? v.trim().toLowerCase() : "";
    if (email.length > 254 || !EMAIL_RE.test(email)) fail(400, "Escribe un correo válido.");
    return email;
  };

  /** Inicia sesión con Google o Apple: busca por su id, si no por correo verificado, si no crea la cuenta. */
  async function providerLogin(provider, verify, req, res) {
    if (!verify) fail(503, `El inicio de sesión con ${provider === "apple" ? "Apple" : "Google"} no está configurado en el servidor.`);
    const idToken = req.body?.idToken;
    if (typeof idToken !== "string" || idToken.length > 5000) fail(400, "Falta el token de inicio de sesión.");
    let info;
    try { info = await verify(idToken); } catch { fail(401, "No se pudo verificar tu cuenta. Inténtalo de nuevo."); }

    let user = await repo.userByProvider(provider, info.sub);
    let created = false;
    if (!user) {
      if (!info.email || !info.emailVerified) fail(400, "Tu cuenta no tiene un correo verificado.");
      const email = info.email.toLowerCase();
      const existing = await repo.userByEmail(email);
      if (existing) user = await repo.linkProvider(existing.id, provider, info.sub);
      else {
        const nombre = cleanText(req.body?.nombre || info.nombre || "", 80);
        user = await repo.createUser({ email, nombre, [provider === "apple" ? "appleSub" : "googleSub"]: info.sub });
        created = true;
      }
    }
    await session(res, user, created ? 201 : 200, provider);
  }

  /* ---------- rutas públicas ---------- */
  app.get("/api/salud", (_req, res) => res.json({ ok: true }));

  function checkPassword(password, email) {
    if (typeof password !== "string" || password.length < 8) fail(400, "La contraseña debe tener al menos 8 caracteres.");
    // bcrypt solo lee los primeros 72 bytes: más largo no suma seguridad y se prestaría a confusión.
    if (Buffer.byteLength(password) > 72) fail(400, "La contraseña es demasiado larga (máximo 72 caracteres).");
    if (password.toLowerCase() === email || /^(.)\1+$/.test(password)) fail(400, "Elige una contraseña menos obvia.");
  }

  app.post("/api/auth/registro", authLimiter, h(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const password = req.body?.password;
    const nombre = cleanText(req.body?.nombre, 80);
    checkPassword(password, email);
    if (!nombre) fail(400, "Escribe tu nombre.");
    const previa = await repo.userByEmail(email);
    const passwordHash = await bcrypt.hash(password, 12);
    if (previa && !previa.verificado && previa.password_hash && needVerify) { // registro que nunca se confirmó: se reemplaza y se manda otro código
      await repo.updatePending(previa.id, nombre, passwordHash);
      await sendVerifCode({ ...previa, nombre }, true);
      res.status(201).json({ pendiente: true, email });
      return;
    }
    if (previa) fail(409, "Ya existe una cuenta con ese correo. Inicia sesión.");
    if (!needVerify) { await session(res, await repo.createUser({ email, nombre, passwordHash }), 201); return; }
    const user = await repo.createUser({ email, nombre, passwordHash, verificado: false });
    await sendVerifCode(user, true);
    res.status(201).json({ pendiente: true, email });
  }));

  /* Confirmar el correo: se manda un código de 6 dígitos (vale 15 min, 5 intentos). Una dirección que no existe
     nunca lo recibe, así que no puede terminar de crear la cuenta. */
  const needVerify = !!(sendMail && config.verifyEmail);
  const hashVerif = (userId, code) => sha256(`verif:${userId}:${code}`);
  async function sendVerifCode(user, force = false) {
    const prev = await repo.getVerif(user.id);
    if (!force && prev && Date.now() - new Date(prev.creado_en).getTime() < 60e3) return; // como mucho un correo por minuto
    const code = String(randomInt(0, 1e6)).padStart(6, "0");
    await repo.saveVerif(user.id, hashVerif(user.id, code), new Date(Date.now() + RESET_MIN * 60e3));
    try {
      await sendMail({ to: user.email, subject: "Confirma tu correo en SpiderFinance", text: `Hola ${user.nombre || ""},\n\nTu código para confirmar tu correo es: ${code}\n\nVale ${RESET_MIN} minutos. Si no creaste una cuenta en SpiderFinance, ignora este correo.\n\n— SpiderFinance`.replace("Hola ,", "Hola,") });
    } catch (err) {
      logger.error?.(`No se pudo enviar el código de confirmación a ${user.email}: ${err.message}`);
      fail(503, "No pudimos enviar el correo de confirmación. Revisa que esté bien escrito e inténtalo de nuevo.");
    }
  }
  app.post("/api/auth/verificar", authLimiter, emailLimiter, h(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const codigo = String(req.body?.codigo || "").replace(/\D/g, "").slice(0, 6);
    const MAL = "El código no es correcto o ya venció. Pide uno nuevo.";
    const user = await repo.userByEmail(email);
    const rec = user && !user.verificado && (await repo.getVerif(user.id));
    if (!user || !rec || new Date(rec.expira_en) < new Date() || rec.intentos >= RESET_TRIES) fail(400, MAL);
    const a = Buffer.from(hashVerif(user.id, codigo)), b = Buffer.from(rec.codigo_hash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) { await repo.bumpVerif(user.id); fail(400, MAL); }
    await session(res, await repo.markVerified(user.id), 201);
  }));
  app.post("/api/auth/reenviar", authLimiter, emailLimiter, h(async (req, res) => {
    const user = await repo.userByEmail(cleanEmail(req.body?.email));
    if (needVerify && user && !user.verificado && !user.bloqueado) await sendVerifCode(user);
    res.json({ ok: true }); // misma respuesta exista o no la cuenta
  }));

  app.post("/api/auth/login", authLimiter, emailLimiter, h(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const password = typeof req.body?.password === "string" ? req.body.password.slice(0, 200) : "";
    const user = await repo.userByEmail(email);
    if (!user) fail(404, "No existe una cuenta con ese correo.", { codigo: "no_existe" });
    const ok = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
    if (!user || !user.password_hash || !ok) fail(401, "Correo o contraseña incorrectos.");
    if (!user.verificado) { // la contraseña es correcta pero falta confirmar el correo
      if (!needVerify) { await session(res, await repo.markVerified(user.id)); return; }
      await sendVerifCode(user);
      fail(403, "Falta confirmar tu correo. Te enviamos un código.", { codigo: "sin_verificar", email: user.email });
    }
    await session(res, user);
  }));

  /* Recuperar contraseña: se pide un código de 6 dígitos por correo (vale 15 min, 5 intentos) y luego se elige la nueva.
     Si el correo no tiene cuenta se avisa (404 no_existe) para ofrecer crearla; los límites de intentos frenan el sondeo masivo. */
  const RESET_MIN = 15, RESET_TRIES = 5;
  const hashCode = (userId, code) => sha256(`reset:${userId}:${code}`);
  app.post("/api/auth/olvide", authLimiter, emailLimiter, h(async (req, res) => {
    if (!sendMail) fail(503, "La recuperación por correo no está disponible por ahora.");
    const email = cleanEmail(req.body?.email);
    const user = await repo.userByEmail(email);
    if (!user) fail(404, "No existe una cuenta con ese correo.", { codigo: "no_existe" });
    if (!user.bloqueado) {
      const prev = await repo.getReset(user.id);
      if (!prev || Date.now() - new Date(prev.creado_en).getTime() > 60e3) { // como mucho un correo por minuto
        try {
          if (user.password_hash) {
            const code = String(randomInt(0, 1e6)).padStart(6, "0");
            await repo.saveReset(user.id, hashCode(user.id, code), new Date(Date.now() + RESET_MIN * 60e3));
            await sendMail({ to: user.email, subject: "Tu código de SpiderFinance", text: `Hola ${user.nombre || ""},\n\nTu código para cambiar la contraseña es: ${code}\n\nVale ${RESET_MIN} minutos. Si no lo pediste tú, ignora este correo: tu contraseña no cambia.\n\n— SpiderFinance`.replace("Hola ,", "Hola,") });
          } else {
            await sendMail({ to: user.email, subject: "Tu cuenta de SpiderFinance", text: `Hola,\n\nPediste recuperar tu contraseña, pero tu cuenta entra con Google o Apple y no tiene contraseña. Usa ese botón en la pantalla de inicio.\n\n— SpiderFinance` });
          }
          await track(user, "clave_olvidada");
        } catch (err) { logger.error?.(`No se pudo enviar el código a ${user.email}: ${err.message}`); }
      }
    }
    res.json({ ok: true });
  }));

  app.post("/api/auth/restablecer", authLimiter, emailLimiter, h(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const codigo = String(req.body?.codigo || "").replace(/\D/g, "").slice(0, 6);
    const MAL = "El código no es correcto o ya venció. Pide uno nuevo.";
    const user = await repo.userByEmail(email);
    const rec = user && (await repo.getReset(user.id));
    if (!user || !rec || new Date(rec.expira_en) < new Date() || rec.intentos >= RESET_TRIES) fail(400, MAL);
    const a = Buffer.from(hashCode(user.id, codigo)), b = Buffer.from(rec.codigo_hash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) { await repo.bumpReset(user.id); fail(400, MAL); }
    checkPassword(req.body?.password, email); // si la nueva no sirve, el código sigue vigente para volver a intentar
    await repo.setPassword(user.id, await bcrypt.hash(req.body.password, 12));
    await repo.deleteReset(user.id);
    if (!user.verificado) await repo.markVerified(user.id); // recibir el código prueba que el correo es suyo
    await repo.deleteSessionsOf(user.id); // cierra las sesiones abiertas: si alguien más tenía acceso, lo pierde
    await track(user, "clave_restablecida");
    await session(res, { ...user, bloqueado: user.bloqueado });
  }));

  app.post("/api/auth/google", authLimiter, h((req, res) => providerLogin("google", verifyGoogle, req, res)));
  app.post("/api/auth/apple", authLimiter, h((req, res) => providerLogin("apple", verifyApple, req, res)));

  app.post("/api/auth/refresh", refreshLimiter, h(async (req, res) => {
    const r = await tokens.rotate(req.body?.refresh);
    if (!r) fail(401, "Tu sesión expiró. Vuelve a iniciar sesión.");
    const user = await repo.userById(r.usuarioId);
    if (!user) fail(401, "La cuenta ya no existe.");
    if (user.bloqueado) { await repo.deleteSessionsOf(user.id); fail(403, BLOCKED, { codigo: "bloqueado" }); }
    res.json({ access: r.access, refresh: r.refresh, usuario: pub(user) });
  }));

  app.post("/api/auth/logout", h(async (req, res) => {
    const refresh = req.body?.refresh;
    if (typeof refresh === "string") {
      const ses = await repo.sessionByHash(sha256(refresh));
      const u = ses && (await repo.userById(ses.usuario_id));
      if (u) { await repo.clearSeen(u.id); await track(u, "logout"); }
    }
    await tokens.revoke(refresh);
    res.status(204).end();
  }));

  /* ---------- rutas con sesión ---------- */
  app.get("/api/cuenta", requireAuth, (req, res) => res.json({ usuario: pub(req.user) }));

  app.delete("/api/cuenta", requireAuth, h(async (req, res) => {
    if (req.body?.confirmacion !== "ELIMINAR") fail(400, "Escribe ELIMINAR para confirmar.");
    if (req.user.password_hash) {
      const ok = await bcrypt.compare(String(req.body?.password || ""), req.user.password_hash);
      if (!ok) fail(401, "La contraseña no es correcta.");
    }
    const quien = req.user;
    await track(null, "cuenta_eliminada", `${quien.nombre || "Sin nombre"} (${quien.email}) eliminó su cuenta`);
    await repo.deleteUser(quien.id); // borra también sesiones, datos y eventos (ON DELETE CASCADE)
    await notifyUser(quien, "eliminacion_propia");
    logger.info?.(`Cuenta ${req.user.id} eliminada por su dueño.`);
    res.status(204).end();
  }));

  app.get("/api/datos", requireAuth, h(async (req, res) => {
    const row = await repo.getData(req.user.id);
    res.json(row ? { datos: row.datos, version: row.version } : { datos: null, version: 0 });
  }));

  app.put("/api/datos", requireAuth, h(async (req, res) => {
    const { datos, version } = req.body || {};
    if (!datos || typeof datos !== "object" || Array.isArray(datos)) fail(400, "Datos inválidos.");
    if (!Number.isInteger(version) || version < 0) fail(400, "Versión inválida.");
    if (Buffer.byteLength(JSON.stringify(datos)) > MAX_DATA_BYTES) fail(413, "Tus datos superan el tamaño permitido.");
    if (!validShape(datos)) fail(400, "Datos inválidos.");
    const antes = await repo.getData(req.user.id);
    const nueva = await repo.saveData(req.user.id, datos, version);
    if (nueva === null) {
      // Otro dispositivo guardó antes: devolvemos lo último para que el teléfono se actualice.
      const row = await repo.getData(req.user.id);
      fail(409, "Tus datos cambiaron en otro dispositivo.", { datos: row?.datos ?? null, version: row?.version ?? 0 });
    }
    await track(req.user, "guardar", describeChanges(antes?.datos, datos));
    res.json({ version: nueva });
  }));

  /* Paquetes de imágenes de estado: cada persona guarda los suyos en el servidor (hasta 8). */
  const MAX_PAQUETES = 8;
  const IMG_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
  const ESTADOS = ["sobra", "alras", "falta"];
  const paqueteOut = r => ({ id: Number(r.id), name: r.nombre, color: r.color, img: JSON.parse(r.img) });
  app.get("/api/paquetes", requireAuth, h(async (req, res) => {
    res.json({ paquetes: (await repo.listPaquetes(req.user.id)).map(paqueteOut), globales: (await repo.listGlobales(true)).map(paqueteOut) });
  }));
  app.post("/api/paquetes", requireAuth, h(async (req, res) => {
    const { name, color, img } = req.body || {};
    const nombre = cleanText(name, 20) || "Mis imágenes";
    if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) fail(400, "Color inválido.");
    if (!img || typeof img !== "object" || !ESTADOS.every(k => typeof img[k] === "string" && img[k].length < 400_000 && IMG_RE.test(img[k]))) fail(400, "Se necesitan las 3 imágenes.");
    if ((await repo.countPaquetes(req.user.id)) >= MAX_PAQUETES) fail(409, `Solo caben ${MAX_PAQUETES} paquetes. Borra alguno.`);
    const limpio = Object.fromEntries(ESTADOS.map(k => [k, img[k]]));
    const row = await repo.createPaquete(req.user.id, nombre, color, limpio);
    res.status(201).json({ paquete: { id: Number(row.id), name: nombre, color, img: limpio } });
  }));
  app.delete("/api/paquetes/:id", requireAuth, h(async (req, res) => {
    if (!/^\d{1,15}$/.test(req.params.id)) fail(400, "Paquete inválido.");
    await repo.deletePaquete(req.user.id, req.params.id);
    res.status(204).end();
  }));

  /* Gengario (agenda): su propio documento, separado de los datos financieros. */
  app.get("/api/agenda", requireAuth, h(async (req, res) => {
    const row = await repo.getAgenda(req.user.id);
    res.json(row ? { datos: row.datos, version: row.version } : { datos: null, version: 0 });
  }));

  app.put("/api/agenda", requireAuth, h(async (req, res) => {
    const { datos, version } = req.body || {};
    if (!datos || typeof datos !== "object" || Array.isArray(datos)) fail(400, "Datos inválidos.");
    if (!Number.isInteger(version) || version < 0) fail(400, "Versión inválida.");
    if (Buffer.byteLength(JSON.stringify(datos)) > MAX_DATA_BYTES) fail(413, "Tu agenda supera el tamaño permitido.");
    if (!validShape(datos)) fail(400, "Datos inválidos.");
    const nueva = await repo.saveAgenda(req.user.id, datos, version);
    if (nueva === null) fail(409, "La agenda cambió en otro dispositivo.");
    res.json({ version: nueva });
  }));

  /* Deadprice: su propio documento por usuario, separado de los datos financieros. */
  app.get("/api/deadprice", requireAuth, h(async (req, res) => {
    const row = await repo.getDeadprice(req.user.id);
    res.json(row ? { datos: row.datos, version: row.version } : { datos: null, version: 0 });
  }));
  app.put("/api/deadprice", requireAuth, h(async (req, res) => {
    const { datos, version } = req.body || {};
    if (!datos || typeof datos !== "object" || Array.isArray(datos)) fail(400, "Datos inválidos.");
    if (!Number.isInteger(version) || version < 0) fail(400, "Versión inválida.");
    if (Buffer.byteLength(JSON.stringify(datos)) > MAX_DATA_BYTES) fail(413, "Tus cuentas superan el tamaño permitido.");
    // El logo es una imagen incrustada (más larga que un texto normal): se valida aparte.
    const { logo = "", ...negocio } = datos.negocio || {};
    if (logo !== "" && !(typeof logo === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo))) fail(400, "Logo inválido.");
    if (!validShape({ ...datos, negocio })) fail(400, "Datos inválidos.");
    const nueva = await repo.saveDeadprice(req.user.id, datos, version);
    if (nueva === null) fail(409, "Los datos cambiaron en otro dispositivo.");
    res.json({ version: nueva });
  }));

  /* La app envía en lote qué pantallas se usan. Solo se aceptan tipos y pantallas conocidos. */
  const PANTALLAS = new Set(["inicio", "ingresos", "obligaciones", "historial", "mas", "rachas", "proyeccion", "objetivos", "juego", "ajustes", "consejos", "sugerencias"]);
  app.post("/api/eventos", requireAuth, h(async (req, res) => {
    const lista = Array.isArray(req.body?.eventos) ? req.body.eventos.slice(0, 50) : [];
    for (const e of lista) {
      if (e?.tipo === "abrir") { await repo.touchSeen(req.user.id); await track(req.user, "abrir"); }
      else if (e?.tipo === "salir") { await repo.clearSeen(req.user.id); await track(req.user, "salir"); }
      else if (e?.tipo === "pantalla" && PANTALLAS.has(e.detalle)) await track(req.user, "pantalla", e.detalle);
    }
    res.status(204).end();
  }));

  /* Latido: la app lo envía cada minuto mientras está abierta y a la vista. Así el panel sabe quién está activo ahora. */
  app.post("/api/latido", requireAuth, h(async (req, res) => { await repo.touchSeen(req.user.id); res.status(204).end(); }));

  /* Buzón: sugerencias o problemas. Máximo 5 por hora por persona. */
  const TIPOS_SUG = new Set(["sugerencia", "problema", "otro"]);
  app.post("/api/sugerencias", requireAuth, h(async (req, res) => {
    const tipo = TIPOS_SUG.has(req.body?.tipo) ? req.body.tipo : "sugerencia";
    const mensaje = typeof req.body?.mensaje === "string"
      ? req.body.mensaje.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1000) : "";
    if (mensaje.length < 5) fail(400, "Cuéntanos un poco más (mínimo 5 letras).");
    if ((await repo.countSugerenciasRecientes(req.user.id)) >= 5) fail(429, "Ya enviaste varios mensajes. Inténtalo de nuevo en un rato.");
    await repo.createSugerencia(req.user.id, tipo, mensaje);
    await track(req.user, "sugerencia", tipo);
    res.status(201).json({ ok: true });
  }));

  app.get("/api/avisos", requireAuth, h(async (_req, res) => {
    const avisos = await repo.listAvisos(true);
    res.json({ avisos: avisos.map(a => ({ id: Number(a.id), titulo: a.titulo, mensaje: a.mensaje, creado_en: a.creado_en })) });
  }));

  /* NEXI: sugerencias de respuesta con el modelo local. */
  mountNexi(app, { config, requireAuth, h, fail, logger });

  /* ---------- administrador ---------- */
  const trivia = mountTrivia(app, { repo, requireAuth, h, fail });
  mountAdmin(app, { trivia, repo, config, requireAuth, h, fail, bus, tokens, sendMail, logger, cleanText, notifyUser });
  app.use("/admin", express.static(fileURLToPath(new URL("../admin/", import.meta.url)), { index: "index.html", maxAge: "1h" }));

  // Gengario se sirve desde el mismo servidor (mismo origen, sin CORS). Es una copia de su repositorio.
  if (config.gengarioDir) app.use("/gengario", express.static(config.gengarioDir, { index: "index.html" }));
  // Deadprice se sirve desde el mismo servidor (mismo origen, sin CORS). Es una copia de su repositorio.
  if (config.deadpriceDir) app.use("/deadprice", express.static(config.deadpriceDir, { index: "index.html" }));

  /* ---------- errores ---------- */
  app.use("/api", (_req, _res, next) => next(new HttpError(404, "Ruta no encontrada.")));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
    if (err.status === 403) return res.status(403).json({ error: "No tienes permiso." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "JSON inválido." });
    if (err.type === "entity.too.large") return res.status(413).json({ error: "La petición es demasiado grande." });
    logger.error?.(err);
    res.status(500).json({ error: "Error interno. Inténtalo más tarde." });
  });

  return app;
}
