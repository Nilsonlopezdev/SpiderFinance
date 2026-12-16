/* Pruebas de "olvidé mi contraseña". Ejecuta:  npm test */
import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";

async function setup(opts = {}) {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  await migrate(pool);
  const repo = createRepo(pool);
  const enviados = [];
  const app = createApp({
    repo,
    config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: [], authRateLimit: 1000, loginPerEmailLimit: 1000 },
    sendMail: opts.sinCorreo ? null : async m => { enviados.push(m); },
    logger: {},
  });
  const ana = (await request(app).post("/api/auth/registro").send({ email: "ana@test.com", password: "clave-vieja-1", nombre: "Ana" })).body;
  const codigoDe = () => /: (\d{6})/.exec(enviados[enviados.length - 1].text)[1];
  return { app, repo, enviados, ana, codigoDe };
}
const olvide = (app, email) => request(app).post("/api/auth/olvide").send({ email });
const restablecer = (app, o) => request(app).post("/api/auth/restablecer").send(o);

test("flujo completo: pedir código, cambiar contraseña, la vieja ya no sirve y las sesiones se cierran", async () => {
  const { app, enviados, ana, codigoDe } = await setup();
  assert.equal((await olvide(app, "ana@test.com")).status, 200);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].to, "ana@test.com");
  const r = await restablecer(app, { email: "ana@test.com", codigo: codigoDe(), password: "clave-nueva-99" });
  assert.equal(r.status, 200);
  assert.ok(r.body.access, "entra con la sesión nueva");
  assert.equal((await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "clave-vieja-1" })).status, 401);
  assert.equal((await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "clave-nueva-99" })).status, 200);
  assert.equal((await request(app).post("/api/auth/refresh").send({ refresh: ana.refresh })).status, 401, "la sesión anterior se cerró");
});

test("un correo sin cuenta recibe aviso 'no_existe' y no se manda nada", async () => {
  const { app, enviados } = await setup();
  assert.equal((await olvide(app, "ana@test.com")).status, 200);
  const b = await olvide(app, "nadie@test.com");
  assert.equal(b.status, 404);
  assert.equal(b.body.codigo, "no_existe");
  assert.equal(enviados.length, 1);
});

test("el código no sirve si es incorrecto, y se anula tras 5 intentos", async () => {
  const { app, codigoDe } = await setup();
  await olvide(app, "ana@test.com");
  const bueno = codigoDe(), malo = bueno === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await restablecer(app, { email: "ana@test.com", codigo: malo, password: "clave-nueva-99" })).status, 400);
  assert.equal((await restablecer(app, { email: "ana@test.com", codigo: bueno, password: "clave-nueva-99" })).status, 400, "ya está anulado");
});

test("el código es de un solo uso y vence", async () => {
  const { app, repo, codigoDe, ana } = await setup();
  await olvide(app, "ana@test.com");
  const c = codigoDe();
  assert.equal((await restablecer(app, { email: "ana@test.com", codigo: c, password: "clave-nueva-99" })).status, 200);
  assert.equal((await restablecer(app, { email: "ana@test.com", codigo: c, password: "otra-clave-77" })).status, 400);
  await repo.saveReset(ana.usuario.id, "x", new Date(Date.now() - 1000));
  assert.equal((await restablecer(app, { email: "ana@test.com", codigo: c, password: "otra-clave-77" })).status, 400);
});

test("una contraseña débil se rechaza sin gastar el código", async () => {
  const { app, codigoDe } = await setup();
  await olvide(app, "ana@test.com");
  const c = codigoDe();
  assert.equal((await restablecer(app, { email: "ana@test.com", codigo: c, password: "corta" })).status, 400);
  assert.equal((await restablecer(app, { email: "ana@test.com", codigo: c, password: "clave-nueva-99" })).status, 200);
});

test("como mucho un correo por minuto y cuentas bloqueadas no reciben código", async () => {
  const { app, repo, enviados, ana } = await setup();
  await olvide(app, "ana@test.com"); await olvide(app, "ana@test.com");
  assert.equal(enviados.length, 1);
  await repo.setBlocked(ana.usuario.id, true);
  await repo.deleteReset(ana.usuario.id);
  await olvide(app, "ana@test.com");
  assert.equal(enviados.length, 1, "bloqueada: no se manda nada");
});

test("sin correo configurado responde 503", async () => {
  const { app } = await setup({ sinCorreo: true });
  assert.equal((await olvide(app, "ana@test.com")).status, 503);
});
