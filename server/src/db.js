/* Todas las consultas a PostgreSQL. Siempre con parámetros ($1, $2…), nunca pegando texto. */
import { readFile } from "node:fs/promises";

export async function migrate(pool) {
  const sql = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
  await pool.query(sql);
}

export function createRepo(pool) {
  const one = async (text, params) => (await pool.query(text, params)).rows[0] || null;

  return {
    /* ---------- usuarios ---------- */
    userById: id => one("SELECT * FROM usuarios WHERE id = $1", [id]),
    userByEmail: email => one("SELECT * FROM usuarios WHERE email = $1", [email]),
    userByProvider: (provider, sub) =>
      one(`SELECT * FROM usuarios WHERE ${provider === "apple" ? "apple_sub" : "google_sub"} = $1`, [sub]),

    createUser: ({ email, nombre = "", passwordHash = null, googleSub = null, appleSub = null }) =>
      one(
        `INSERT INTO usuarios (email, nombre, password_hash, google_sub, apple_sub)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [email, nombre, passwordHash, googleSub, appleSub]
      ),

    linkProvider: (id, provider, sub) =>
      one(`UPDATE usuarios SET ${provider === "apple" ? "apple_sub" : "google_sub"} = $2 WHERE id = $1 RETURNING *`, [id, sub]),

    touchUser: id => pool.query("UPDATE usuarios SET ultimo_acceso = now() WHERE id = $1", [id]),
    deleteUser: id => pool.query("DELETE FROM usuarios WHERE id = $1", [id]),

    /* ---------- sesiones ---------- */
    createSession: (usuarioId, tokenHash, expiraEn) =>
      pool.query("INSERT INTO sesiones (usuario_id, token_hash, expira_en) VALUES ($1, $2, $3)", [usuarioId, tokenHash, expiraEn]),
    sessionByHash: tokenHash => one("SELECT * FROM sesiones WHERE token_hash = $1", [tokenHash]),
    deleteSession: tokenHash => pool.query("DELETE FROM sesiones WHERE token_hash = $1", [tokenHash]),
    deleteExpiredSessions: () => pool.query("DELETE FROM sesiones WHERE expira_en < now()"),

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

    /* ---------- estadísticas para el administrador (solo conteos, nunca datos de nadie) ---------- */
    async stats() {
      const n = async sql => Number((await one(sql)).n);
      return {
        usuarios: await n("SELECT count(*) AS n FROM usuarios"),
        nuevos7dias: await n("SELECT count(*) AS n FROM usuarios WHERE creado_en > now() - interval '7 days'"),
        activosHoy: await n("SELECT count(*) AS n FROM usuarios WHERE ultimo_acceso > now() - interval '1 day'"),
        conGoogle: await n("SELECT count(*) AS n FROM usuarios WHERE google_sub IS NOT NULL"),
        conApple: await n("SELECT count(*) AS n FROM usuarios WHERE apple_sub IS NOT NULL"),
      };
    },
  };
}
