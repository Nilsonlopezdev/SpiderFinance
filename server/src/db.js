/* Todas las consultas a PostgreSQL. Siempre con parámetros ($1, $2…), nunca pegando texto. */
import { readFile } from "node:fs/promises";
import { BASE, EJEMPLOS } from "./plantillas.js";

export async function migrate(pool) {
  const sql = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
  await pool.query(sql);
  // Plantillas de sistema (si faltan) y ejemplos la primera vez.
  const vacia = Number((await pool.query("SELECT count(*) AS n FROM plantillas")).rows[0].n) === 0;
  for (const t of BASE) await pool.query("INSERT INTO plantillas (clave, nombre, asunto, mensaje) VALUES ($1, $2, $3, $4) ON CONFLICT (clave) DO NOTHING", [t.clave, t.nombre, t.asunto, t.mensaje]);
  if (vacia) for (const t of EJEMPLOS) await pool.query("INSERT INTO plantillas (nombre, asunto, mensaje) VALUES ($1, $2, $3)", [t.nombre, t.asunto, t.mensaje]);
}

export function createRepo(pool) {
  const one = async (text, params) => (await pool.query(text, params)).rows[0] || null;
  const many = async (text, params) => (await pool.query(text, params)).rows;

  return {
    /* ---------- usuarios ---------- */
    userById: id => one("SELECT * FROM usuarios WHERE id = $1", [id]),
    userByEmail: email => one("SELECT * FROM usuarios WHERE email = $1", [email]),
    userByProvider: (provider, sub) =>
      one(`SELECT * FROM usuarios WHERE ${provider === "apple" ? "apple_sub" : "google_sub"} = $1`, [sub]),

    createUser: ({ email, nombre = "", passwordHash = null, googleSub = null, appleSub = null, verificado = true }) =>
      one(
        `INSERT INTO usuarios (email, nombre, password_hash, google_sub, apple_sub, verificado)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [email, nombre, passwordHash, googleSub, appleSub, verificado]
      ),
    /* ---------- confirmar correo ---------- */
    saveVerif: (usuarioId, codigoHash, expiraEn) => pool.query(
      `INSERT INTO verificaciones (usuario_id, codigo_hash, expira_en, intentos, creado_en) VALUES ($1, $2, $3, 0, now())
       ON CONFLICT (usuario_id) DO UPDATE SET codigo_hash = $2, expira_en = $3, intentos = 0, creado_en = now()`, [usuarioId, codigoHash, expiraEn]),
    getVerif: usuarioId => one("SELECT * FROM verificaciones WHERE usuario_id = $1", [usuarioId]),
    bumpVerif: usuarioId => pool.query("UPDATE verificaciones SET intentos = intentos + 1 WHERE usuario_id = $1", [usuarioId]),
    markVerified: async usuarioId => { await pool.query("DELETE FROM verificaciones WHERE usuario_id = $1", [usuarioId]); return one("UPDATE usuarios SET verificado = true WHERE id = $1 RETURNING *", [usuarioId]); },
    updatePending: (id, nombre, passwordHash) => one("UPDATE usuarios SET nombre = $2, password_hash = $3 WHERE id = $1 AND NOT verificado RETURNING *", [id, nombre, passwordHash]),
    purgeUnverified: () => pool.query("DELETE FROM usuarios WHERE NOT verificado AND creado_en < now() - interval '3 days'"),

    linkProvider: (id, provider, sub) =>
      one(`UPDATE usuarios SET ${provider === "apple" ? "apple_sub" : "google_sub"} = $2, verificado = true WHERE id = $1 RETURNING *`, [id, sub]),

    touchUser: id => pool.query("UPDATE usuarios SET ultimo_acceso = now(), ultimo_visto = now() WHERE id = $1", [id]),
    setPassword: (id, hash) => pool.query("UPDATE usuarios SET password_hash = $2 WHERE id = $1", [id, hash]),

    /* ---------- recuperar contraseña ---------- */
    saveReset: (usuarioId, codigoHash, expiraEn) => pool.query(
      `INSERT INTO recuperaciones (usuario_id, codigo_hash, expira_en, intentos, creado_en) VALUES ($1, $2, $3, 0, now())
       ON CONFLICT (usuario_id) DO UPDATE SET codigo_hash = $2, expira_en = $3, intentos = 0, creado_en = now()`, [usuarioId, codigoHash, expiraEn]),
    getReset: usuarioId => one("SELECT * FROM recuperaciones WHERE usuario_id = $1", [usuarioId]),
    bumpReset: usuarioId => pool.query("UPDATE recuperaciones SET intentos = intentos + 1 WHERE usuario_id = $1", [usuarioId]),
    deleteReset: usuarioId => pool.query("DELETE FROM recuperaciones WHERE usuario_id = $1", [usuarioId]),

    deleteUser: id => pool.query("DELETE FROM usuarios WHERE id = $1", [id]),

    /* ---------- sesiones ---------- */
    createSession: (usuarioId, tokenHash, expiraEn) =>
      pool.query("INSERT INTO sesiones (usuario_id, token_hash, expira_en) VALUES ($1, $2, $3)", [usuarioId, tokenHash, expiraEn]),
    sessionByHash: tokenHash => one("SELECT * FROM sesiones WHERE token_hash = $1", [tokenHash]),
    deleteSession: tokenHash => pool.query("DELETE FROM sesiones WHERE token_hash = $1", [tokenHash]),
    deleteExpiredSessions: () => pool.query("DELETE FROM sesiones WHERE expira_en < now()"),

    /* ---------- paquetes de imágenes de estado ---------- */
    listPaquetes: usuarioId => many("SELECT id, nombre, color, img FROM paquetes WHERE usuario_id = $1 ORDER BY id", [usuarioId]),
    countPaquetes: async usuarioId => Number((await one("SELECT count(*) AS n FROM paquetes WHERE usuario_id = $1", [usuarioId])).n),
    createPaquete: (usuarioId, nombre, color, img) =>
      one("INSERT INTO paquetes (usuario_id, nombre, color, img) VALUES ($1, $2, $3, $4) RETURNING id", [usuarioId, nombre, color, JSON.stringify(img)]),
    deletePaquete: (usuarioId, id) => pool.query("DELETE FROM paquetes WHERE usuario_id = $1 AND id = $2", [usuarioId, id]),

    listGlobales: soloActivos => many(`SELECT id, nombre, color, img, activo FROM paquetes_globales ${soloActivos ? "WHERE activo" : ""} ORDER BY id`),
    createGlobal: (nombre, color, img) => one("INSERT INTO paquetes_globales (nombre, color, img) VALUES ($1, $2, $3) RETURNING id", [nombre, color, JSON.stringify(img)]),
    setGlobalActivo: (id, activo) => pool.query("UPDATE paquetes_globales SET activo = $2 WHERE id = $1", [id, activo]),
    deleteGlobal: id => pool.query("DELETE FROM paquetes_globales WHERE id = $1", [id]),

    /* ---------- datos financieros ---------- */
    getData: usuarioId => one("SELECT datos, version FROM datos_financieros WHERE usuario_id = $1", [usuarioId]),

    /** Guarda solo si la versión que trae el teléfono es la última. Devuelve la nueva versión o null si hubo conflicto. */
    async saveData(usuarioId, datos, version) {
      const json = JSON.stringify(datos);
      if (version === 0) {
        const row = await one(
          `INSERT INTO datos_financieros (usuario_id, datos, version) VALUES ($1, $2, 1)
           ON CONFLICT (usuario_id) DO NOTHING RETURNING version`,
          [usuarioId, json]
        );
        return row ? row.version : null;
      }
      const row = await one(
        `UPDATE datos_financieros SET datos = $2, version = version + 1, actualizado_en = now()
         WHERE usuario_id = $1 AND version = $3 RETURNING version`,
        [usuarioId, json, version]
      );
      return row ? row.version : null;
    },

    /* ---------- agenda (Gengario) ---------- */
    getAgenda: usuarioId => one("SELECT datos, version FROM agendas WHERE usuario_id = $1", [usuarioId]),
    async saveAgenda(usuarioId, datos, version) {
      const json = JSON.stringify(datos);
      const row = version === 0
        ? await one("INSERT INTO agendas (usuario_id, datos, version) VALUES ($1, $2, 1) ON CONFLICT (usuario_id) DO NOTHING RETURNING version", [usuarioId, json])
        : await one("UPDATE agendas SET datos = $2, version = version + 1, actualizado_en = now() WHERE usuario_id = $1 AND version = $3 RETURNING version", [usuarioId, json, version]);
      return row ? row.version : null;
    },

    /* ---------- Deadprice ---------- */
    getDeadprice: usuarioId => one("SELECT datos, version FROM deadprices WHERE usuario_id = $1", [usuarioId]),
    async saveDeadprice(usuarioId, datos, version) {
      const json = JSON.stringify(datos);
      const row = version === 0
        ? await one("INSERT INTO deadprices (usuario_id, datos, version) VALUES ($1, $2, 1) ON CONFLICT (usuario_id) DO NOTHING RETURNING version", [usuarioId, json])
        : await one("UPDATE deadprices SET datos = $2, version = version + 1, actualizado_en = now() WHERE usuario_id = $1 AND version = $3 RETURNING version", [usuarioId, json, version]);
      return row ? row.version : null;
    },

    /* ---------- eventos de uso ---------- */
    logEvent: (usuarioId, tipo, detalle = "") =>
      one("INSERT INTO eventos (usuario_id, tipo, detalle) VALUES ($1, $2, $3) RETURNING id, usuario_id, tipo, detalle, creado_en",
        [usuarioId, tipo, String(detalle).slice(0, 200)]),
    eventsSince: since =>
      pool.query("SELECT usuario_id, tipo, detalle, creado_en FROM eventos WHERE creado_en >= $1 ORDER BY creado_en DESC LIMIT 200000", [since]).then(r => r.rows),
    /** Últimos eventos con nombre y correo, del más viejo al más nuevo. Con `despues` solo los posteriores a ese id. */
    recentEvents: (despues = 0, limit = 30) =>
      pool.query(`SELECT * FROM (SELECT e.id, e.usuario_id, e.tipo, e.detalle, e.creado_en, u.nombre, u.email FROM eventos e LEFT JOIN usuarios u ON u.id = e.usuario_id
        WHERE e.id > $1 ORDER BY e.id DESC LIMIT $2) t ORDER BY id ASC`, [despues, limit]).then(r => r.rows),
    eventsOf: (usuarioId, limit = 60) =>
      pool.query("SELECT tipo, detalle, creado_en FROM eventos WHERE usuario_id = $1 ORDER BY creado_en DESC LIMIT $2", [usuarioId, limit]).then(r => r.rows),
    deleteOldEvents: () => pool.query("DELETE FROM eventos WHERE creado_en < now() - interval '180 days'"),

    /* ---------- administración de usuarios ---------- */
    async listUsers({ q = "", limit = 50, offset = 0, filtro = "todos" } = {}) {
      const like = "%" + q.toLowerCase().replace(/[%_\\]/g, "") + "%";
      // Los filtros son una lista fija: nunca se pega texto del usuario en la consulta.
      const FILTROS = {
        todos: "", bloqueados: " AND bloqueado = true",
        inactivos: " AND (ultimo_acceso IS NULL OR ultimo_acceso < now() - interval '30 days')",
        nuevos: " AND creado_en > now() - interval '7 days'",
        activos: " AND ultimo_visto > now() - interval '3 minutes'",
        google: " AND google_sub IS NOT NULL", correo: " AND password_hash IS NOT NULL",
      };
      const where = "WHERE (lower(email) LIKE $1 OR lower(nombre) LIKE $1)" + (FILTROS[filtro] || "");
      const rows = (await pool.query(
        `SELECT id, nombre, email, creado_en, ultimo_acceso, bloqueado, password_hash IS NOT NULL AS con_password,
                google_sub IS NOT NULL AS google, apple_sub IS NOT NULL AS apple,
                coalesce(ultimo_visto > now() - interval '3 minutes', false) AS en_linea
         FROM usuarios ${where} ORDER BY creado_en DESC LIMIT $2 OFFSET $3`, [like, limit, offset])).rows;
      const total = Number((await one(`SELECT count(*) AS n FROM usuarios ${where}`, [like])).n);
      return { rows, total };
    },
    /* ---------- presencia ---------- */
    touchSeen: id => pool.query("UPDATE usuarios SET ultimo_visto = now() WHERE id = $1", [id]),
    clearSeen: id => pool.query("UPDATE usuarios SET ultimo_visto = NULL WHERE id = $1", [id]),
    countActiveNow: async () => Number((await one("SELECT count(*) AS n FROM usuarios WHERE ultimo_visto > now() - interval '3 minutes'")).n),
    countsForStatus: async () => ({
      usuarios: Number((await one("SELECT count(*) AS n FROM usuarios")).n),
      eventos: Number((await one("SELECT count(*) AS n FROM eventos")).n),
      buzonNuevas: Number((await one("SELECT count(*) AS n FROM sugerencias WHERE estado = 'nueva'")).n),
    }),
    dbSize: async () => { try { return Number((await one("SELECT pg_database_size(current_database()) AS n")).n); } catch { return null; } },

    /* ---------- plantillas ---------- */
    listPlantillas: () => pool.query("SELECT id, clave, nombre, asunto, mensaje FROM plantillas ORDER BY clave IS NULL, nombre").then(r => r.rows),
    plantillaByClave: clave => one("SELECT id, clave, nombre, asunto, mensaje FROM plantillas WHERE clave = $1", [clave]),
    plantillaById: id => one("SELECT id, clave, nombre, asunto, mensaje FROM plantillas WHERE id = $1", [id]),
    createPlantilla: (nombre, asunto, mensaje) => one("INSERT INTO plantillas (nombre, asunto, mensaje) VALUES ($1, $2, $3) RETURNING id, clave, nombre, asunto, mensaje", [nombre, asunto, mensaje]),
    updatePlantilla: (id, nombre, asunto, mensaje) => one("UPDATE plantillas SET nombre = $2, asunto = $3, mensaje = $4 WHERE id = $1 RETURNING id, clave, nombre, asunto, mensaje", [id, nombre, asunto, mensaje]),
    deletePlantilla: id => pool.query("DELETE FROM plantillas WHERE id = $1 AND clave IS NULL", [id]),

    /* ---------- buzón ---------- */
    createSugerencia: (usuarioId, tipo, mensaje) => one("INSERT INTO sugerencias (usuario_id, tipo, mensaje) VALUES ($1, $2, $3) RETURNING id", [usuarioId, tipo, mensaje]),
    countSugerenciasRecientes: async usuarioId => Number((await one("SELECT count(*) AS n FROM sugerencias WHERE usuario_id = $1 AND creado_en > now() - interval '1 hour'", [usuarioId])).n),
    listSugerencias: async estado => {
      const ok = ["nueva", "leida", "resuelta"].includes(estado);
      const rows = (await pool.query(
        `SELECT s.id, s.tipo, s.mensaje, s.estado, s.creado_en, s.usuario_id, u.nombre, u.email
         FROM sugerencias s JOIN usuarios u ON u.id = s.usuario_id ${ok ? "WHERE s.estado = $1" : ""} ORDER BY s.creado_en DESC LIMIT 200`, ok ? [estado] : [])).rows;
      return rows;
    },
    setSugerenciaEstado: (id, estado) => one("UPDATE sugerencias SET estado = $2 WHERE id = $1 RETURNING id, estado", [id, estado]),
    deleteSugerencia: id => pool.query("DELETE FROM sugerencias WHERE id = $1", [id]),

    /* ---------- Trivia Friki ---------- */
    triviaVistas: (uid, cat, lvl) => pool.query(
      "SELECT pregunta_id, cat, lvl, acierto FROM trivia_vistas WHERE usuario_id = $1 AND ($2::text IS NULL OR cat = $2) AND ($3::text IS NULL OR lvl = $3)",
      [uid, cat || null, lvl || null]).then(r => r.rows),
    /** Marca preguntas como vistas. Las que ya estaban se ignoran (no suman dos veces). Devuelve cuántas eran nuevas. */
    async triviaMarcar(uid, items) {
      let nuevas = 0;
      for (const it of items) {
        const dup = await one("SELECT 1 AS x FROM trivia_vistas WHERE usuario_id = $1 AND pregunta_id = $2", [uid, it.id]);
        if (dup) continue;
        await pool.query("INSERT INTO trivia_vistas (usuario_id, pregunta_id, cat, lvl, acierto) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING", [uid, it.id, it.cat, it.lvl, !!it.ok]);
        const t = await one("SELECT 1 AS x FROM trivia_totales WHERE usuario_id = $1 AND cat = $2", [uid, it.cat]);
        if (t) await pool.query("UPDATE trivia_totales SET ok = ok + $3, n = n + 1 WHERE usuario_id = $1 AND cat = $2", [uid, it.cat, it.ok ? 1 : 0]);
        else await pool.query("INSERT INTO trivia_totales (usuario_id, cat, ok, n) VALUES ($1, $2, $3, 1)", [uid, it.cat, it.ok ? 1 : 0]);
        nuevas++;
      }
      return nuevas;
    },
    triviaReiniciar: (uid, cat, lvl) => pool.query(
      "DELETE FROM trivia_vistas WHERE usuario_id = $1 AND ($2::text IS NULL OR cat = $2) AND ($3::text IS NULL OR lvl = $3)",
      [uid, cat || null, lvl || null]),
    /* banco de preguntas */
    triviaBancoTodo: () => pool.query("SELECT id, cat, lvl, q, correcta, m1, m2, m3, dato, activa, rev FROM trivia_preguntas ORDER BY rev, id").then(r => r.rows.map(x => ({ ...x, rev: Number(x.rev) }))),
    async triviaBancoAgregar(rows) {
      const m = await one("SELECT COALESCE(MAX(rev), 0) AS m FROM trivia_preguntas");
      let rev = Number(m.m), n = 0;
      for (const r of rows) {
        if (await one("SELECT 1 AS x FROM trivia_preguntas WHERE id = $1", [r.id])) continue;
        await pool.query("INSERT INTO trivia_preguntas (id, cat, lvl, q, correcta, m1, m2, m3, dato, rev) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
          [r.id, r.cat, r.lvl, r.q, r.correcta, r.m1, r.m2, r.m3, r.dato || "", ++rev]);
        n++;
      }
      return n;
    },
    async triviaBancoCambiar(id, c) {
      const m = await one("SELECT COALESCE(MAX(rev), 0) AS m FROM trivia_preguntas");
      const row = await one(
        "UPDATE trivia_preguntas SET activa = COALESCE($2, activa), correcta = COALESCE($3, correcta), m1 = COALESCE($4, m1), m2 = COALESCE($5, m2), m3 = COALESCE($6, m3), dato = COALESCE($7, dato), rev = $8 WHERE id = $1 RETURNING id",
        [id, c.activa ?? null, c.correcta ?? null, c.m1 ?? null, c.m2 ?? null, c.m3 ?? null, c.dato ?? null, Number(m.m) + 1]);
      return !!row;
    },
    triviaTotalesDe: uid => pool.query("SELECT cat, ok, n FROM trivia_totales WHERE usuario_id = $1", [uid]).then(r => r.rows),
    triviaTotales: () => pool.query(
      "SELECT t.cat, t.ok, t.n, u.id, u.nombre, u.email FROM trivia_totales t JOIN usuarios u ON u.id = t.usuario_id WHERE NOT u.bloqueado AND t.ok > 0").then(r => r.rows),
    allUsersBasic: () => pool.query("SELECT id, email, nombre, creado_en, bloqueado, google_sub IS NOT NULL AS google, apple_sub IS NOT NULL AS apple FROM usuarios").then(r => r.rows),
    setBlocked: (id, bloqueado) => one("UPDATE usuarios SET bloqueado = $2 WHERE id = $1 RETURNING *", [id, bloqueado]),
    sessionsCount: async id => Number((await one("SELECT count(*) AS n FROM sesiones WHERE usuario_id = $1 AND expira_en > now()", [id])).n),
    deleteSessionsOf: id => pool.query("DELETE FROM sesiones WHERE usuario_id = $1", [id]),
    async emailsOf(ids) {
      const wanted = new Set(ids.map(Number));
      const rows = (await pool.query("SELECT id, email, nombre FROM usuarios WHERE bloqueado = false")).rows;
      return rows.filter(r => wanted.has(Number(r.id)));
    },
    allActiveEmails: () => pool.query("SELECT id, email, nombre FROM usuarios WHERE bloqueado = false").then(r => r.rows),

    /* ---------- avisos ---------- */
    listAvisos: (soloActivos = false) =>
      pool.query(`SELECT id, titulo, mensaje, activo, creado_en FROM avisos ${soloActivos ? "WHERE activo = true" : ""} ORDER BY creado_en DESC LIMIT 50`).then(r => r.rows),
    createAviso: (titulo, mensaje) => one("INSERT INTO avisos (titulo, mensaje) VALUES ($1, $2) RETURNING *", [titulo, mensaje]),
    setAvisoActivo: (id, activo) => one("UPDATE avisos SET activo = $2 WHERE id = $1 RETURNING *", [id, activo]),
    deleteAviso: id => pool.query("DELETE FROM avisos WHERE id = $1", [id]),
  };
}
