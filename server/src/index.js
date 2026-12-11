/* Arranque del servidor: lee la configuración de .env, prepara la base y escucha. */
import "dotenv/config";
import pg from "pg";
import { createApp } from "./app.js";
import { createRepo, migrate } from "./db.js";
import { appleVerifier, googleVerifier } from "./providers.js";

const list = v => (v || "").split(",").map(s => s.trim()).filter(Boolean);

const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || "127.0.0.1", // solo local: el público entra por Nginx o Cloudflare Tunnel
  jwtSecret: process.env.JWT_SECRET,
  allowedOrigins: list(process.env.ALLOWED_ORIGINS),
  adminEmails: list(process.env.ADMIN_EMAILS).map(e => e.toLowerCase()),
};

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
await migrate(pool);
const repo = createRepo(pool);

const app = createApp({
  repo,
  config,
  verifyGoogle: googleVerifier(list(process.env.GOOGLE_CLIENT_IDS)),
  verifyApple: appleVerifier(list(process.env.APPLE_AUDIENCES)),
});

// Limpieza de sesiones vencidas una vez por hora.
setInterval(() => repo.deleteExpiredSessions().catch(() => {}), 3600_000).unref();

const server = app.listen(config.port, config.host, () => {
  console.log(`SpiderFinance API escuchando en http://${config.host}:${config.port}`);
});

const stop = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
