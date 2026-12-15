import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";

async function setup(verifyEmail = true) {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool(); await migrate(pool);
  const mails = [];
  const app = createApp({ repo: createRepo(pool), logger: {}, sendMail: async m => { if (m.to.startsWith("rebota")) throw new Error("rechazado"); mails.push(m); },
    config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: [], authRateLimit: 1000, loginPerEmailLimit: 1000, backupDir: "/no/existe", verifyEmail } });
  const code = () => /es: (\d{6})/.exec(mails.at(-1).text)[1];
  return { app, mails, code };
}
const reg = (app, email = "ana@test.com") => request(app).post("/api/auth/registro").send({ email, password: "clave-segura-1", nombre: "Ana" });

test("registrarse pide confirmar el correo con un código y recién ahí da sesión", async () => {
  const { app, mails, code } = await setup();
  const r = await reg(app);
  assert.equal(r.status, 201);
  assert.deepEqual(r.body, { pendiente: true, email: "ana@test.com" });
  assert.equal(r.body.access, undefined);
  assert.equal(mails.length, 1);
  // sin confirmar no puede entrar
  const l = await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "clave-segura-1" });
  assert.equal(l.status, 403); assert.equal(l.body.codigo, "sin_verificar");
  // código malo y bueno
  assert.equal((await request(app).post("/api/auth/verificar").send({ email: "ana@test.com", codigo: "000000" })).status, 400);
  const v = await request(app).post("/api/auth/verificar").send({ email: "ana@test.com", codigo: code() });
  assert.equal(v.status, 201); assert.ok(v.body.access && v.body.usuario.email === "ana@test.com");
  // ya confirmada: el login funciona y el código no se puede reusar
  assert.equal((await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "clave-segura-1" })).status, 200);
  assert.equal((await request(app).post("/api/auth/verificar").send({ email: "ana@test.com", codigo: "123456" })).status, 400);
});

test("un registro sin confirmar se puede repetir y 5 intentos malos bloquean el código", async () => {
  const { app, mails, code } = await setup();
  await reg(app);
  assert.equal((await reg(app)).status, 201); // mismo correo, sigue pendiente
  assert.equal(mails.length, 2);
  const good = code();
  for (let i = 0; i < 5; i++) await request(app).post("/api/auth/verificar").send({ email: "ana@test.com", codigo: "111111" });
  assert.equal((await request(app).post("/api/auth/verificar").send({ email: "ana@test.com", codigo: good })).status, 400);
  // pedir otro código lo habilita (el reenvío espera 1 minuto, así que se prueba con un registro nuevo)
  assert.equal((await reg(app)).status, 201);
  assert.equal((await request(app).post("/api/auth/verificar").send({ email: "ana@test.com", codigo: code() })).status, 201);
  // una cuenta confirmada no se puede pisar
  assert.equal((await reg(app)).status, 409);
});

test("si el correo no se puede enviar, el registro avisa y no deja entrar", async () => {
  const { app } = await setup();
  const r = await reg(app, "rebota@test.com");
  assert.equal(r.status, 503);
  assert.equal((await request(app).post("/api/auth/login").send({ email: "rebota@test.com", password: "clave-segura-1" })).status, 403);
});

test("con la verificación apagada todo sigue como antes, y recuperar la clave confirma el correo", async () => {
  const off = await setup(false);
  assert.ok((await reg(off.app)).body.access);
  const { app, code, mails } = await setup();
  await reg(app);
  await request(app).post("/api/auth/olvide").send({ email: "ana@test.com" });
  assert.equal(mails.length, 2);
  const r = await request(app).post("/api/auth/restablecer").send({ email: "ana@test.com", codigo: /es: (\d{6})/.exec(mails.at(-1).text)[1], password: "otra-clave-9" });
  assert.equal(r.status, 200);
  assert.equal((await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "otra-clave-9" })).status, 200);
});
