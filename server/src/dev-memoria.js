/* Servidor de PRUEBA con base de datos en memoria: no necesita PostgreSQL.
   Útil para probar la app en tu PC. Todo se borra al detenerlo.
   Ejecuta:  npm run dev:memoria   (escucha en http://localhost:3000) */
import { newDb } from "pg-mem";
import { createApp } from "./app.js";
import { createRepo, migrate } from "./db.js";

const { Pool } = newDb().adapters.createPg();
const pool = new Pool();
await migrate(pool);

const app = createApp({
  repo: createRepo(pool),
  config: {
    jwtSecret: "solo-para-pruebas-locales-no-usar-en-produccion",
    allowedOrigins: ["http://localhost:8080", "http://127.0.0.1:8080", "http://localhost:5500", "http://127.0.0.1:5500"],
    adminEmails: (process.env.ADMIN_EMAILS || "admin@prueba.com").split(","),
    authRateLimit: 1000,
    gengarioDir: process.env.GENGARIO_DIR || "",
    deadpriceDir: process.env.DEADPRICE_DIR || "",
  },
  // En pruebas los "correos" se muestran en la terminal en vez de enviarse.
  sendMail: async m => console.log(`[correo de prueba] para ${m.to}: ${m.subject}\n${m.text}`),
});
const port = Number(process.env.PORT || 3000);
app.listen(port, "127.0.0.1", () => {
  console.log(`API de prueba (memoria) en http://localhost:${port}`);
  console.log(`Panel: http://localhost:${port}/admin/  (crea primero una cuenta con el correo admin@prueba.com)`);
});
