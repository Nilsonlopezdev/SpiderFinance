/* Pruebas de seguridad y validación de entradas. */
import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp, cleanText, validShape } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";

async function setup(extra = {}) {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
  await migrate(pool);
  const repo = createRepo(pool);
  const app = createApp({
    repo, logger: {},
    config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: ["admin@test.com"], authRateLimit: 1000, ...extra },
  });
  return { app };
}
const reg = (app, o = {}) => request(app).post("/api/auth/registro").send({ email: "ana@test.com", password: "clave-segura-1", nombre: "Ana", ...o });

test("cleanText quita marcas, controles y espacios repetidos", () => {
  assert.equal(cleanText("  <b>Ana</b>\n\n  Pérez\u0000 ", 80), "b Ana /b Pérez");
  assert.equal(cleanText("x".repeat(200), 10).length, 10);
  assert.equal(cleanText(123, 10), "");
});

test("validShape rechaza claves peligrosas, exceso de profundidad y números raros", () => {
  assert.ok(validShape({ seq: 1, rec: { income: [{ id: 1, versions: [{ amount: 5 }] }] } }));
  assert.equal(validShape(JSON.parse('{"__proto__":{"x":1}}')), false);
  let deep = {}; let cur = deep; for (let i = 0; i < 12; i++) { cur.a = {}; cur = cur.a; }
  assert.equal(validShape(deep), false);
  assert.equal(validShape({ a: "x".repeat(501) }), false);
  assert.equal(validShape({ a: Infinity }), false);
});

test("registro valida nombre, contraseña y tamaño del correo", async () => {
  const { app } = await setup();
  assert.equal((await reg(app, { nombre: "<b>Ana</b>" })).body.usuario.nombre, "b Ana /b");
  const { app: a2 } = await setup();
  assert.equal((await reg(a2, { nombre: "<>" })).status, 400, "solo marcas = sin nombre");
  assert.equal((await reg(a2, { nombre: "   " })).status, 400);
  assert.equal((await reg(a2, { password: "a".repeat(73) })).status, 400, "más de 72 bytes");
  assert.equal((await reg(a2, { password: "ñ".repeat(40) })).status, 400, "72 bytes, no letras");
  assert.equal((await reg(a2, { password: "aaaaaaaa" })).status, 400, "todo igual");
  assert.equal((await reg(a2, { password: "ANA@test.com" })).status, 400, "igual al correo");
  assert.equal((await reg(a2, { email: "a".repeat(60) + "@" + "b".repeat(250) + ".com" })).status, 400);
  assert.equal((await reg(a2, { email: { $ne: 1 } })).status, 400, "no acepta objetos");
});

test("las respuestas de la API no se guardan en caché", async () => {
  const { app } = await setup();
  const r = await request(app).get("/api/salud");
  assert.equal(r.headers["cache-control"], "no-store");
});

test("datos con forma peligrosa se rechazan", async () => {
  const { app } = await setup();
  const { access } = (await reg(app)).body;
  const put = body => request(app).put("/api/datos").set("Authorization", `Bearer ${access}`).type("json").send(body);
  assert.equal((await put('{"datos":{"__proto__":{"x":1}},"version":0}')).status, 400);
  assert.equal((await put({ datos: { a: "x".repeat(600) }, version: 0 })).status, 400);
  assert.equal((await put({ datos: { seq: 1 }, version: 0 })).status, 200);
});

test("límite de intentos por cuenta, aunque cambie la IP", async () => {
  const { app } = await setup({ loginPerEmailLimit: 3 });
  await reg(app);
  const intento = ip => request(app).post("/api/auth/login").set("X-Forwarded-For", ip).send({ email: "ana@test.com", password: "mala-clave-1" });
  for (let i = 0; i < 3; i++) assert.equal((await intento("1.1.1." + i)).status, 401);
  assert.equal((await intento("9.9.9.9")).status, 429);
});

test("el panel en vivo usa un ticket de un solo uso, no el token de sesión", async () => {
  const { app } = await setup();
  const admin = (await reg(app, { email: "admin@test.com" })).body.access;
  const user = (await reg(app)).body.access;
  assert.equal((await request(app).post("/api/admin/ticket-en-vivo").set("Authorization", `Bearer ${user}`)).status, 403);
  const { ticket } = (await request(app).post("/api/admin/ticket-en-vivo").set("Authorization", `Bearer ${admin}`)).body;
  assert.ok(ticket);
  assert.equal((await request(app).get("/api/admin/en-vivo").query({ token: admin })).status, 401, "el token ya no sirve en la URL");
  assert.equal((await request(app).get("/api/admin/en-vivo").query({ ticket: "falso" })).status, 401);
});
