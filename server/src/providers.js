/* Verificación de inicios de sesión con Google y Apple.
   El teléfono obtiene un "ID token" firmado por Google o Apple y nos lo envía;
   aquí comprobamos la firma y que fue emitido para NUESTRA app (audience). */
import { OAuth2Client } from "google-auth-library";
import { createRemoteJWKSet, jwtVerify } from "jose";

export function googleVerifier(clientIds) {
  if (!clientIds.length) return null;
  const client = new OAuth2Client();
  return async idToken => {
    const ticket = await client.verifyIdToken({ idToken, audience: clientIds });
    const p = ticket.getPayload();
    return { sub: p.sub, email: p.email, emailVerified: p.email_verified === true, nombre: p.name || "" };
  };
}

export function appleVerifier(audiences) {
  if (!audiences.length) return null;
  const jwks = createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys"));
  return async idToken => {
    const { payload: p } = await jwtVerify(idToken, jwks, { issuer: "https://appleid.apple.com", audience: audiences });
    // Apple envía email_verified como texto "true" o como booleano, según el caso.
    return { sub: p.sub, email: p.email, emailVerified: p.email_verified === true || p.email_verified === "true", nombre: "" };
  };
}
