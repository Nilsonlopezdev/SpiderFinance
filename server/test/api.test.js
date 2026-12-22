/* Pruebas de la API con una base PostgreSQL en memoria (pg-mem). Ejecuta:  npm test */
import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";

async function setup({ google, sendMail } = {}) {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
  await migrate(pool);
  const repo = createRepo(pool);
  const app = createApp({
    repo,
    config: { jwtSecret: "x".repeat(40), allowedOrigins: ["https://app.test"], adminEmails: ["admin@test.com"], authRateLimit: 1000 },
    verifyGoogle: google || null,
    sendMail: sendMail || null,
    logger: {},
  });
  return { app, repo, pool };
}

const registrar = (app, email = "ana@test.com", password = "clave-segura-1") =>
  request(app).post("/api/auth/registro").send({ email, password, nombre: "Ana" });

test("registro, login y datos de la cuenta", async () => {
  const { app } = await setup();
  const r = await registrar(app, "  ANA@Test.com ");
  assert.equal(r.status, 201);
  assert.equal(r.body.usuario.email, "ana@test.com");
  assert.ok(r.body.access && r.body.refresh);
  assert.equal(r.body.usuario.password_hash, undefined, "nunca se envía el hash");

  const dup = await registrar(app);
  assert.equal(dup.status, 409);

  const bad = await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "otra-clave-x" });
  assert.equal(bad.status, 401);
  const nadie = await request(app).post("/api/auth/login").send({ email: "nadie@test.com", password: "otra-clave-x" });
  assert.equal(nadie.status, 404);
  assert.equal(nadie.body.codigo, "no_existe");

  const ok = await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "clave-segura-1" });
  assert.equal(ok.status, 200);
  const yo = await request(app).get("/api/cuenta").set("Authorization", `Bearer ${ok.body.access}`);
  assert.equal(yo.body.usuario.nombre, "Ana");
});

test("validaciones del registro", async () => {
  const { app } = await setup();
  assert.equal((await registrar(app, "no-es-correo")).status, 400);
  assert.equal((await registrar(app, "a@b.co", "corta")).status, 400);
  const sinNombre = await request(app).post("/api/auth/registro").send({ email: "a@b.co", password: "clave-segura-1" });
  assert.equal(sinNombre.status, 400);
});

test("rutas protegidas exigen sesión", async () => {
  const { app } = await setup();
  assert.equal((await request(app).get("/api/datos")).status, 401);
  assert.equal((await request(app).get("/api/datos").set("Authorization", "Bearer basura")).status, 401);
});

test("el refresh rota y el viejo deja de servir; logout cierra la sesión", async () => {
  const { app } = await setup();
  const { body } = await registrar(app);
  const r1 = await request(app).post("/api/auth/refresh").send({ refresh: body.refresh });
  assert.equal(r1.status, 200);
  assert.notEqual(r1.body.refresh, body.refresh);
  assert.equal((await request(app).post("/api/auth/refresh").send({ refresh: body.refresh })).status, 401);

  await request(app).post("/api/auth/logout").send({ refresh: r1.body.refresh });
  assert.equal((await request(app).post("/api/auth/refresh").send({ refresh: r1.body.refresh })).status, 401);
});

test("sincronización con control de versiones", async () => {
  const { app } = await setup();
  const { body } = await registrar(app);
  const auth = ["Authorization", `Bearer ${body.access}`];

  const vacio = await request(app).get("/api/datos").set(...auth);
  assert.deepEqual(vacio.body, { datos: null, version: 0 });

  const p1 = await request(app).put("/api/datos").set(...auth).send({ datos: { seq: 2, goals: [] }, version: 0 });
  assert.deepEqual(p1.body, { version: 1 });

  const p2 = await request(app).put("/api/datos").set(...auth).send({ datos: { seq: 3, goals: [] }, version: 1 });
  assert.equal(p2.body.version, 2);

  // Un segundo teléfono que se quedó en la versión 1 recibe conflicto con lo último.
  const viejo = await request(app).put("/api/datos").set(...auth).send({ datos: { seq: 99 }, version: 1 });
  assert.equal(viejo.status, 409);
  assert.equal(viejo.body.version, 2);
  assert.equal(viejo.body.datos.seq, 3);

  assert.equal((await request(app).put("/api/datos").set(...auth).send({ datos: [1, 2], version: 2 })).status, 400);
});

test("cada usuario solo ve sus propios datos", async () => {
  const { app } = await setup();
  const ana = (await registrar(app, "ana@test.com")).body;
  const luis = (await registrar(app, "luis@test.com")).body;
  await request(app).put("/api/datos").set("Authorization", `Bearer ${ana.access}`).send({ datos: { secreto: "ana" }, version: 0 });
  const r = await request(app).get("/api/datos").set("Authorization", `Bearer ${luis.access}`);
  assert.deepEqual(r.body, { datos: null, version: 0 });
});

test("eliminar la cuenta pide confirmación y contraseña, y borra todo", async () => {
  const { app } = await setup();
  const { body } = await registrar(app);
  const auth = ["Authorization", `Bearer ${body.access}`];
  await request(app).put("/api/datos").set(...auth).send({ datos: { seq: 2 }, version: 0 });

  assert.equal((await request(app).delete("/api/cuenta").set(...auth).send({ confirmacion: "si" })).status, 400);
  assert.equal((await request(app).delete("/api/cuenta").set(...auth).send({ confirmacion: "ELIMINAR", password: "mala-clave-1" })).status, 401);
  assert.equal((await request(app).delete("/api/cuenta").set(...auth).send({ confirmacion: "ELIMINAR", password: "clave-segura-1" })).status, 204);

  assert.equal((await request(app).get("/api/cuenta").set(...auth)).status, 401);
  assert.equal((await request(app).post("/api/auth/refresh").send({ refresh: body.refresh })).status, 401);
  assert.equal((await registrar(app)).status, 201, "el correo queda libre otra vez");
});

test("Google: crea la cuenta, luego entra a la misma y enlaza por correo", async () => {
  const google = async token => ({ sub: `g-${token}`, email: `${token}@gmail.com`, emailVerified: true, nombre: "G" });
  const { app } = await setup({ google });

  const r1 = await request(app).post("/api/auth/google").send({ idToken: "pepe" });
  assert.equal(r1.status, 201);
  assert.equal(r1.body.usuario.google, true);
  assert.equal(r1.body.usuario.tienePassword, false);
  const r2 = await request(app).post("/api/auth/google").send({ idToken: "pepe" });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.usuario.id, r1.body.usuario.id);

  // Alguien con cuenta de correo y contraseña entra luego con Google: misma cuenta.
  const ana = (await registrar(app, "ana@gmail.com")).body;
  const r3 = await request(app).post("/api/auth/google").send({ idToken: "ana" });
  assert.equal(r3.body.usuario.id, ana.usuario.id);
  assert.equal(r3.body.usuario.google, true);
});

test("Google sin configurar responde 503", async () => {
  const { app } = await setup();
  assert.equal((await request(app).post("/api/auth/google").send({ idToken: "x" })).status, 503);
});

test("resumen de administrador solo para el admin", async () => {
  const { app } = await setup();
  const user = (await registrar(app, "ana@test.com")).body;
  const admin = (await registrar(app, "admin@test.com")).body;
  assert.equal((await request(app).get("/api/admin/resumen").set("Authorization", `Bearer ${user.access}`)).status, 403);
  const r = await request(app).get("/api/admin/resumen").set("Authorization", `Bearer ${admin.access}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.usuarios, 2);
});

test("paquetes de imágenes: son privados, validados y limitados", async () => {
  const { app } = await setup();
  const tok = async email => (await registrar(app, email)).body.access;
  const a = await tok("a@test.com"), b = await tok("b@test.com");
  const i = "data:image/webp;base64,AAAA", img = { sobra: i, alras: i, falta: i };
  const post = (t, body) => request(app).post("/api/paquetes").set("Authorization", "Bearer " + t).send(body);
  assert.equal((await post(a, { name: "Baki", color: "#112233", img: { sobra: i, alras: i } })).status, 400);
  assert.equal((await post(a, { name: "Baki", color: "rojo", img })).status, 400);
  assert.equal((await post(a, { name: "Baki", color: "#112233", img: { ...img, falta: "https://x.com/a.png" } })).status, 400);
  const ok = await post(a, { name: "Baki", color: "#112233", img });
  assert.equal(ok.status, 201);
  const mias = await request(app).get("/api/paquetes").set("Authorization", "Bearer " + a);
  assert.deepEqual(mias.body.paquetes.map(p => p.name), ["Baki"]);
  assert.deepEqual((await request(app).get("/api/paquetes").set("Authorization", "Bearer " + b)).body.paquetes, []);
  assert.equal((await request(app).delete("/api/paquetes/" + ok.body.paquete.id).set("Authorization", "Bearer " + b)).status, 204);
  assert.equal((await request(app).get("/api/paquetes").set("Authorization", "Bearer " + a)).body.paquetes.length, 1);
  for (let n = 1; n < 8; n++) await post(a, { name: "P" + n, color: "#112233", img });
  assert.equal((await post(a, { name: "Extra", color: "#112233", img })).status, 409);
  assert.equal((await request(app).get("/api/paquetes")).status, 401);
});

test("paquetes para todos: los publica el administrador y los ve cualquier usuario", async () => {
  const { app } = await setup();
  const admin = (await registrar(app, "admin@test.com")).body.access, otro = (await registrar(app, "otro@test.com")).body.access;
  const i = "data:image/webp;base64,AAAA", img = { sobra: i, alras: i, falta: i };
  const H = t => ({ Authorization: "Bearer " + t });
  assert.equal((await request(app).post("/api/admin/paquetes").set(H(otro)).send({ name: "X", color: "#112233", img })).status, 403);
  assert.equal((await request(app).post("/api/admin/paquetes").set(H(admin)).send({ name: "X", color: "#112233", img: { sobra: i } })).status, 400);
  const ok = await request(app).post("/api/admin/paquetes").set(H(admin)).send({ name: "Baki", color: "#112233", img });
  assert.equal(ok.status, 201);
  const ve = async t => (await request(app).get("/api/paquetes").set(H(t))).body.globales.map(p => p.name);
  assert.deepEqual(await ve(otro), ["Baki"]);
  await request(app).post(`/api/admin/paquetes/${ok.body.id}/activo`).set(H(admin)).send({ activo: false });
  assert.deepEqual(await ve(otro), []);
  assert.equal((await request(app).delete(`/api/admin/paquetes/${ok.body.id}`).set(H(admin))).status, 204);
});
