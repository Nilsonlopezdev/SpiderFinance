import { createRequire } from "node:module";
/* Pruebas del panel de administrador, bloqueos, eventos de uso y avisos. Ejecuta:  npm test */
import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";
import { computeStats, financeSummary } from "../src/stats.js";

async function setup() {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  await migrate(pool);
  const repo = createRepo(pool);
  const enviados = [];
  const app = createApp({
    repo,
    config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: ["admin@test.com"], authRateLimit: 1000 },
    sendMail: async m => { enviados.push(m); },
    logger: {},
  });
  const reg = async (email, password = "clave-segura-1") =>
    (await request(app).post("/api/auth/registro").send({ email, password, nombre: email.split("@")[0] })).body;
  const admin = await reg("admin@test.com");
  const A = ["Authorization", `Bearer ${admin.access}`];
  return { app, repo, reg, admin, A, enviados };
}

test("solo el administrador entra a las rutas /api/admin", async () => {
  const { app, reg } = await setup();
  const ana = await reg("ana@test.com");
  for (const ruta of ["/api/admin/estadisticas", "/api/admin/usuarios", "/api/admin/avisos"]) {
    assert.equal((await request(app).get(ruta)).status, 401, ruta);
    assert.equal((await request(app).get(ruta).set("Authorization", `Bearer ${ana.access}`)).status, 403, ruta);
  }
  assert.equal(ana.usuario.admin, undefined);
});

test("lista y búsqueda de usuarios", async () => {
  const { app, reg, A } = await setup();
  await reg("ana@test.com"); await reg("luis@test.com");
  const todos = await request(app).get("/api/admin/usuarios").set(...A);
  assert.equal(todos.body.total, 3);
  assert.equal(todos.body.usuarios[0].password_hash, undefined, "nunca se envían hashes");
  const busq = await request(app).get("/api/admin/usuarios?q=LUIS").set(...A);
  assert.deepEqual(busq.body.usuarios.map(u => u.email), ["luis@test.com"]);
});

test("detalle del usuario con resumen financiero y eventos", async () => {
  const { app, reg, A } = await setup();
  const ana = await reg("ana@test.com");
  const mes = new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" }).slice(0, 7);
  const datos = { seq: 3, rec: { income: [{ id: 1, start: mes, end: null, versions: [{ concept: "Salario", amount: 2000, from: mes, to: null }] }], obligation: [] },
    one: { income: [], obligation: [{ id: 2, month: mes, concept: "Regalo", amount: 300 }] }, goals: [], settings: { currency: "COP" } };
  await request(app).put("/api/datos").set("Authorization", `Bearer ${ana.access}`).send({ datos, version: 0 });
  await request(app).post("/api/eventos").set("Authorization", `Bearer ${ana.access}`)
    .send({ eventos: [{ tipo: "abrir" }, { tipo: "pantalla", detalle: "ingresos" }, { tipo: "pantalla", detalle: "<script>" }, { tipo: "hack" }] });

  const r = await request(app).get(`/api/admin/usuarios/${ana.usuario.id}`).set(...A);
  assert.equal(r.status, 200);
  assert.equal(r.body.finanzas.resumen.ingresos, 2000);
  assert.equal(r.body.finanzas.resumen.obligaciones, 300);
  assert.equal(r.body.finanzas.resumen.moneda, "COP");
  const tipos = r.body.eventos.map(e => e.tipo + ":" + e.detalle).sort();
  assert.deepEqual(tipos, ["abrir:", "guardar:agregó 1 ingreso fijo, agregó 1 gasto puntual", "pantalla:ingresos", "registro:correo"], "solo eventos válidos, y guardar cuenta qué se hizo");
  assert.equal((await request(app).get("/api/admin/usuarios/9999").set(...A)).status, 404);
});

test("bloquear corta las sesiones e impide entrar; desbloquear lo permite", async () => {
  const { app, reg, A, admin } = await setup();
  const ana = await reg("ana@test.com");
  await request(app).post(`/api/admin/usuarios/${ana.usuario.id}/bloqueo`).set(...A).send({ bloqueado: true });

  const datos = await request(app).get("/api/datos").set("Authorization", `Bearer ${ana.access}`);
  assert.equal(datos.status, 403);
  assert.equal(datos.body.codigo, "bloqueado");
  assert.equal((await request(app).post("/api/auth/refresh").send({ refresh: ana.refresh })).status, 401, "sesiones borradas");
  const login = await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "clave-segura-1" });
  assert.equal(login.status, 403);

  await request(app).post(`/api/admin/usuarios/${ana.usuario.id}/bloqueo`).set(...A).send({ bloqueado: false });
  assert.equal((await request(app).post("/api/auth/login").send({ email: "ana@test.com", password: "clave-segura-1" })).status, 200);

  const yo = await request(app).post(`/api/admin/usuarios/${admin.usuario.id}/bloqueo`).set(...A).send({ bloqueado: true });
  assert.equal(yo.status, 400, "no puede bloquearse a sí mismo");
});

test("cerrar sesiones y eliminar usuario con confirmación", async () => {
  const { app, reg, A } = await setup();
  const ana = await reg("ana@test.com");
  await request(app).post(`/api/admin/usuarios/${ana.usuario.id}/cerrar-sesiones`).set(...A);
  assert.equal((await request(app).post("/api/auth/refresh").send({ refresh: ana.refresh })).status, 401);

  const mal = await request(app).delete(`/api/admin/usuarios/${ana.usuario.id}`).set(...A).send({ confirmacion: "si" });
  assert.equal(mal.status, 400);
  const ok = await request(app).delete(`/api/admin/usuarios/${ana.usuario.id}`).set(...A).send({ confirmacion: "ana@test.com" });
  assert.equal(ok.status, 200);
  assert.equal((await request(app).get("/api/admin/usuarios").set(...A)).body.total, 1);
});

test("estadísticas y patrones de uso", async () => {
  const { app, reg, A } = await setup();
  const ana = await reg("ana@test.com");
  await request(app).post("/api/eventos").set("Authorization", `Bearer ${ana.access}`)
    .send({ eventos: [{ tipo: "abrir" }, { tipo: "pantalla", detalle: "historial" }, { tipo: "pantalla", detalle: "historial" }, { tipo: "pantalla", detalle: "ingresos" }] });
  const r = await request(app).get("/api/admin/estadisticas").set(...A);
  assert.equal(r.status, 200);
  assert.equal(r.body.totales.usuarios, 2);
  assert.equal(r.body.totales.activosAhora, 2);
  assert.equal(r.body.registrosPorDia.at(-1), 2);
  assert.deepEqual(r.body.pantallas[0], ["historial", 2]);
  assert.equal(r.body.mapaHoras.flat().reduce((a, b) => a + b), 6); // 2 registros + abrir + 3 pantallas
  assert.equal(r.body.metodosLogin.correo, 0);
});

test("avisos: el admin publica y la app los ve solo si están activos", async () => {
  const { app, reg, A } = await setup();
  const ana = await reg("ana@test.com");
  const U = ["Authorization", `Bearer ${ana.access}`];
  assert.equal((await request(app).post("/api/admin/avisos").set(...A).send({ titulo: "", mensaje: "x" })).status, 400);
  const { body } = await request(app).post("/api/admin/avisos").set(...A).send({ titulo: "Nueva versión", mensaje: "Actualiza la app." });
  assert.equal((await request(app).get("/api/avisos").set(...U)).body.avisos.length, 1);
  await request(app).post(`/api/admin/avisos/${body.aviso.id}/activo`).set(...A).send({ activo: false });
  assert.equal((await request(app).get("/api/avisos").set(...U)).body.avisos.length, 0);
  await request(app).delete(`/api/admin/avisos/${body.aviso.id}`).set(...A);
  assert.equal((await request(app).get("/api/admin/avisos").set(...A)).body.avisos.length, 0);
});

test("correo a todos y a usuarios elegidos (no a bloqueados)", async () => {
  const { app, reg, A, enviados } = await setup();
  const ana = await reg("ana@test.com");
  const luis = await reg("luis@test.com");
  await request(app).post(`/api/admin/usuarios/${luis.usuario.id}/bloqueo`).set(...A).send({ bloqueado: true });

  const todos = await request(app).post("/api/admin/correo").set(...A).send({ para: "todos", asunto: "Hola", mensaje: "Novedades" });
  assert.deepEqual(todos.body, { enviados: 2, fallidos: 0 }); // admin + ana
  assert.ok(enviados.every(m => !m.to.includes(",")), "un correo por persona");

  enviados.length = 0;
  await request(app).post("/api/admin/correo").set(...A).send({ para: [ana.usuario.id], asunto: "Hola", mensaje: "Solo tú" });
  assert.deepEqual(enviados.map(m => m.to), ["ana@test.com"]);
  assert.equal((await request(app).post("/api/admin/correo").set(...A).send({ para: "nadie", asunto: "a", mensaje: "b" })).status, 400);
});

test("en vivo exige token de administrador", async () => {
  const { app, reg } = await setup();
  const ana = await reg("ana@test.com");
  assert.equal((await request(app).get("/api/admin/en-vivo")).status, 401);
  assert.equal((await request(app).get(`/api/admin/en-vivo?token=${ana.access}`)).status, 401);
});

test("cálculos de estadísticas en hora de Colombia", () => {
  // 2026-12-10 02:00 UTC = 2026-12-09 21:00 en Bogotá (miércoles)
  const now = new Date("2026-12-10T03:00:00Z");
  const s = computeStats({
    users: [{ creado_en: "2026-12-10T02:00:00Z" }],
    events: [{ usuario_id: 1, tipo: "abrir", detalle: "", creado_en: "2026-12-10T02:00:00Z" }],
    now, days: 7,
  });
  assert.equal(s.dias.at(-1), "2026-12-09");
  assert.equal(s.registrosPorDia.at(-1), 1);
  assert.equal(s.mapaHoras[2][21], 1); // miércoles, 21 h
  assert.equal(financeSummary(null), null);
});

test("actividad reciente por consulta (respaldo del tiempo real)", async () => {
  const { app, reg, A } = await setup();
  const ana = await reg("ana@test.com");
  await request(app).post("/api/eventos").set("Authorization", `Bearer ${ana.access}`).send({ eventos: [{ tipo: "abrir" }, { tipo: "pantalla", detalle: "historial" }] });
  const all = (await request(app).get("/api/admin/actividad").set(...A)).body.eventos;
  assert.ok(all.length >= 2);
  assert.ok(all.every((e, i) => i === 0 || e.id > all[i - 1].id), "del más viejo al más nuevo");
  const last = all[all.length - 1].id;
  assert.equal((await request(app).get(`/api/admin/actividad?despues=${last}`).set(...A)).body.eventos.length, 0);
  await request(app).post("/api/eventos").set("Authorization", `Bearer ${ana.access}`).send({ eventos: [{ tipo: "salir" }] });
  const nuevos = (await request(app).get(`/api/admin/actividad?despues=${last}`).set(...A)).body.eventos;
  assert.equal(nuevos.length, 1); assert.equal(nuevos[0].tipo, "salir"); assert.equal(nuevos[0].nombre, "ana");
  assert.equal((await request(app).get("/api/admin/actividad").set("Authorization", `Bearer ${ana.access}`)).status, 403);
});

test("el resumen financiero del panel cuenta el ahorro como gasto y usa lo realmente ahorrado", () => {
  const C = createRequire(import.meta.url)("../../movil/core.js");
  const db = C.blank(), now = new Date(), month = C.keyOf(now);
  C.addRecurring(db, "income", "Sueldo", 3000000, C.addMonths(month, -1), null);
  C.addRecurring(db, "obligation", "Arriendo", 1000000, C.addMonths(month, -1), null);
  const gid = C.addGoal(db, "Celular", 1000000);
  C.contribute(db, gid, 300000, month, C.isoDate(now));
  const r = financeSummary(db, now);
  assert.equal(r.ahorro, 300000);
  assert.equal(r.obligaciones, 1300000);
  assert.equal(r.resultado, 1700000);
  assert.deepEqual(r.objetivos, [{ nombre: "Celular", meta: 1000000, ahorrado: 300000 }]);
});
