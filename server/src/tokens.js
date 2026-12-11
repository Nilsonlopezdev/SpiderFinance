/* Tokens de sesión.
   - access: JWT corto (15 min) que acompaña cada petición.
   - refresh: texto aleatorio largo (60 días) que sirve para pedir un access nuevo.
     En la base solo se guarda su hash SHA-256, así que un robo de la base no abre sesiones. */
import crypto from "node:crypto";
import jwt from "jsonwebtoken";

const ACCESS_TTL = "15m";
const REFRESH_DAYS = 60;

export const sha256 = text => crypto.createHash("sha256").update(text).digest("hex");

export function createTokens({ repo, secret }) {
  if (!secret || secret.length < 32) throw new Error("JWT_SECRET debe tener al menos 32 caracteres.");

  async function issue(usuarioId) {
    const access = jwt.sign({ sub: String(usuarioId) }, secret, { expiresIn: ACCESS_TTL, algorithm: "HS256" });
    const refresh = crypto.randomBytes(48).toString("base64url");
    const expira = new Date(Date.now() + REFRESH_DAYS * 864e5);
    await repo.createSession(usuarioId, sha256(refresh), expira);
    await repo.touchUser(usuarioId);
    return { access, refresh };
  }

  /** Cambia un refresh válido por un par nuevo (el viejo deja de servir). */
  async function rotate(refresh) {
    if (typeof refresh !== "string" || refresh.length < 20) return null;
    const hash = sha256(refresh);
    const s = await repo.sessionByHash(hash);
    await repo.deleteSession(hash);
    if (!s || new Date(s.expira_en) < new Date()) return null;
    return { usuarioId: s.usuario_id, ...(await issue(s.usuario_id)) };
  }

  const revoke = refresh => (typeof refresh === "string" ? repo.deleteSession(sha256(refresh)) : null);

  function verifyAccess(token) {
    try {
      return Number(jwt.verify(token, secret, { algorithms: ["HS256"] }).sub);
    } catch {
      return null;
    }
  }

  return { issue, rotate, revoke, verifyAccess };
}
