/* Carga en TU cuenta los paquetes de imágenes de un archivo .json (el que te entregó Claude).
   Las imágenes quedan en la base de datos de tu servidor, no en GitHub.
   Uso (en la laptop, dentro de /opt/spiderfinance/server):
     node scripts/cargar-paquetes.js tu@correo.com "/ruta/mis paquetes SpiderFinance.json"   */
import "dotenv/config";
import { readFileSync } from "node:fs";
import pg from "pg";

const [email, file] = process.argv.slice(2);
if (!email || !file) { console.error("Uso: node scripts/cargar-paquetes.js correo archivo.json"); process.exit(1); }
const IMG = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const packs = (JSON.parse(readFileSync(file, "utf8")).packs || []).filter(p => /^#[0-9a-f]{6}$/i.test(p.color)
  && ["sobra", "alras", "falta"].every(k => IMG.test(p.img?.[k] || "")));
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const u = (await pool.query("SELECT id FROM usuarios WHERE email = $1", [email.toLowerCase()])).rows[0];
if (!u) { console.error("No existe una cuenta con ese correo."); process.exit(1); }
for (const p of packs.slice(0, 8)) {
  await pool.query("DELETE FROM paquetes WHERE usuario_id = $1 AND nombre = $2", [u.id, String(p.name).slice(0, 20)]);
  const img = Object.fromEntries(["sobra", "alras", "falta"].map(k => [k, p.img[k]]));
  await pool.query("INSERT INTO paquetes (usuario_id, nombre, color, img) VALUES ($1,$2,$3,$4)", [u.id, String(p.name).slice(0, 20), p.color, JSON.stringify(img)]);
}
console.log(`Listo: ${Math.min(packs.length, 8)} paquetes cargados en ${email}.`);
await pool.end();
