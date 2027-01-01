/* Arranque del servidor: lee la configuración de .env, prepara la base y escucha. */
import "dotenv/config";
import { readFileSync } from "node:fs";
import pg from "pg";
import nodemailer from "nodemailer";
import { createApp } from "./app.js";
import { createRepo, migrate } from "./db.js";
import { appleVerifier, googleVerifier } from "./providers.js";

const list = v => (v || "").split(",").map(s => s.trim()).filter(Boolean);

const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || "127.0.0.1", // solo local: el público entra por Nginx o Cloudflare Tunnel
  jwtSecret: process.env.JWT_SECRET,
  gengarioDir: process.env.GENGARIO_DIR || "",
  deadpriceDir: process.env.DEADPRICE_DIR || "",
  allowedOrigins: list(process.env.ALLOWED_ORIGINS),
  ollamaUrl: process.env.OLLAMA_URL || "",
  nexiModel: process.env.NEXI_MODEL || "",
  backupDir: process.env.BACKUP_DIR || "/var/backups/spiderfinance",
  version: JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version,
  googleConfigurado: list(process.env.GOOGLE_CLIENT_IDS).length > 0,
  adminEmails: list(process.env.ADMIN_EMAILS).map(e => e.toLowerCase()),
  // Confirmar el correo con un código al registrarse (solo si hay correo configurado). VERIFICAR_CORREO=0 lo apaga.
  verifyEmail: process.env.VERIFICAR_CORREO !== "0",
};

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
await migrate(pool);
const repo = createRepo(pool);

// Correo opcional. Ejemplo con Gmail (requiere "contraseña de aplicación"):
// SMTP_URL=smtps://tucorreo@gmail.com:CONTRASEÑA_DE_APLICACION@smtp.gmail.com:465
const mailer = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;
const sendMail = mailer ? msg => mailer.sendMail({ from: process.env.MAIL_FROM || "SpiderFinance", ...msg }) : null;

const app = createApp({
  repo,
  config,
  sendMail,
  verifyGoogle: googleVerifier(list(process.env.GOOGLE_CLIENT_IDS)),
  verifyApple: appleVerifier(list(process.env.APPLE_AUDIENCES)),
});

// Limpieza cada hora: sesiones vencidas y eventos de más de 180 días.
setInterval(() => {
  repo.deleteExpiredSessions().catch(() => {});
  repo.deleteOldEvents().catch(() => {});
  repo.purgeUnverified().catch(() => {}); // cuentas que nunca confirmaron su correo
}, 3600_000).unref();

const server = app.listen(config.port, config.host, () => {
  console.log(`SpiderFinance API escuchando en http://${config.host}:${config.port}`);
  console.log(`Panel de administrador: http://${config.host}:${config.port}/admin/`);
});

process.on("unhandledRejection", err => console.error("Error no controlado:", err?.message || err));
const stop = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
