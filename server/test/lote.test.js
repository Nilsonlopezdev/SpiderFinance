/* Pruebas de presencia, correos automáticos, plantillas, buzón, estado del servidor y filtros. */
import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";
import { describeChanges } from "../src/cambios.js";
import { renderTemplate } from "../src/plantillas.js";

async function setup({ mail = true } = {}) {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool(); await migrate(pool);
  const repo = createRepo(pool); const enviados = [];
  const app = createApp({
    repo, logger: {},
    config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: ["admin@test.com"], authRateLimit: 1000, backupDir: "/no/existe" },
    sendMail: mail ? async m => { enviados.push(m); } : null,
  });
  const reg = async (email, nombre = email.split("@")[0]) => (await request(app).post("/api/auth/registro").send({ email, password: "clave-segura-1", nombre })).body;
  const admin = await reg("admin@test.com"); const A = ["Authorization", `Bearer ${admin.access}`];
  const U = u => ["Authorization", `Bearer ${u.access}`];
  return { app, repo, reg, A, U, enviados };
}
const activos = async (app, A) => (await request(app).get("/api/admin/estadisticas").set(...A)).body.totales.activosAhora;

test("describeChanges cuenta qué se hizo sin guardar montos ni nombres", () => {
  const vacio = { rec: { income: [], obligation: [] }, one: { income: [], obligation: [] }, goals: [], settings: { currency: "$" } };
  const con = { ...vacio, rec: { income: [{ id: 1, versions: [{ amount: 999 }] }], obligation: [] }, goals: [{ id: 2, name: "Secreto", active: true, log: [{ id: 5, amount: 100 }], rules: [] }] };
  const t = describeChanges(vacio, con);
  assert.match(t, /agregó 1 ingreso fijo/);
  assert.match(t, /creó 1 objetivo de ahorro/);
  assert.doesNotMatch(t, /999|Secreto/, "ni montos ni nombres");
  assert.equal(describeChanges(con, con), "guardó sin cambios");
  const quita = { ...con, rec: { income: [{ id: 1, end: "2026-12", versions: [{ amount: 999 }] }], obligation: [] } };
  assert.match(describeChanges(con, quita), /terminó 1 ingreso fijo/);
  assert.match(describeChanges(con, { ...con, rec: { income: [], obligation: [] } }), /quitó 1 ingreso fijo/);
});

test("renderTemplate pone el nombre y quita la línea del motivo si está vacío", () => {
  const t = "Hola {{nombre}},\n\nMotivo: {{motivo}}\n\nChao";
  assert.equal(renderTemplate(t, { nombre: "Ana", motivo: "Spam" }), "Hola Ana,\n\nMotivo: Spam\n\nChao");
  assert.equal(renderTemplate(t, { nombre: "Ana" }), "Hola Ana,\n\nChao");
});

test("presencia: activo al entrar y con latido; deja de estarlo al salir o cerrar sesión", async () => {
  const { app, reg, A, U } = await setup();
  const ana = await reg("ana@test.com");
  assert.equal(await activos(app, A), 2, "admin y ana acaban de entrar");
  await request(app).post("/api/eventos").set(...U(ana)).send({ eventos: [{ tipo: "salir" }] });
  assert.equal(await activos(app, A), 1, "ana salió de la app");
  assert.equal((await request(app).post("/api/latido").set(...U(ana))).status, 204);
  assert.equal(await activos(app, A), 2, "el latido la marca activa otra vez");
  await request(app).post("/api/auth/logout").send({ refresh: ana.refresh });
  assert.equal(await activos(app, A), 1, "cerrar sesión la saca");
  const ev = (await request(app).get(`/api/admin/usuarios/${ana.usuario.id}`).set(...A)).body.eventos.map(e => e.tipo);
  assert.ok(ev.includes("salir") && ev.includes("logout"));
  assert.equal((await request(app).post("/api/latido")).status, 401);
});

test("al bloquear y al eliminar se envía el correo con el motivo; se puede no avisar", async () => {
  const { app, reg, A, enviados } = await setup();
  const ana = await reg("ana@test.com", "Ana"), beto = await reg("beto@test.com", "Beto");
  const b = await request(app).post(`/api/admin/usuarios/${ana.usuario.id}/bloqueo`).set(...A).send({ bloqueado: true, motivo: "Uso indebido" });
  assert.equal(b.body.correoEnviado, true);
  assert.equal(enviados.at(-1).to, "ana@test.com");
  assert.match(enviados.at(-1).text, /Hola Ana/); assert.match(enviados.at(-1).text, /Motivo: Uso indebido/);
  const n = enviados.length;
  await request(app).post(`/api/admin/usuarios/${ana.usuario.id}/bloqueo`).set(...A).send({ bloqueado: false });
  assert.equal(enviados.length, n, "desbloquear no envía el correo de bloqueo");
  const d = await request(app).delete(`/api/admin/usuarios/${beto.usuario.id}`).set(...A).send({ confirmacion: "beto@test.com", motivo: "Pedido del usuario" });
  assert.equal(d.body.correoEnviado, true);
  assert.match(enviados.at(-1).subject, /eliminada/);
  const sin = await reg("carla@test.com");
  await request(app).delete(`/api/admin/usuarios/${sin.usuario.id}`).set(...A).send({ confirmacion: "carla@test.com", notificar: false });
  assert.notEqual(enviados.at(-1).to, "carla@test.com");
});

test("sin correo configurado, bloquear igual funciona", async () => {
  const { app, reg, A } = await setup({ mail: false });
  const ana = await reg("ana@test.com");
  const b = await request(app).post(`/api/admin/usuarios/${ana.usuario.id}/bloqueo`).set(...A).send({ bloqueado: true });
  assert.equal(b.status, 200); assert.equal(b.body.correoEnviado, false);
});

test("si una persona elimina su cuenta queda el evento con su nombre y se le confirma por correo", async () => {
  const { app, repo, reg, U, enviados } = await setup();
  const ana = await reg("ana@test.com", "Ana Pérez");
  const r = await request(app).delete("/api/cuenta").set(...U(ana)).send({ confirmacion: "ELIMINAR", password: "clave-segura-1" });
  assert.equal(r.status, 204);
  assert.equal(enviados.at(-1).to, "ana@test.com");
  const ev = (await repo.eventsSince(new Date(0))).find(e => e.tipo === "cuenta_eliminada");
  assert.ok(ev, "el evento sobrevive al borrado de la cuenta");
  assert.equal(ev.detalle, "Ana Pérez (ana@test.com) eliminó su cuenta");
  assert.equal(ev.usuario_id, null);
});

test("plantillas: vienen las del sistema, se crean, editan y borran (menos las del sistema)", async () => {
  const { app, A } = await setup();
  const l = (await request(app).get("/api/admin/plantillas").set(...A)).body.plantillas;
  assert.ok(["bloqueo", "eliminacion", "eliminacion_propia"].every(k => l.some(p => p.clave === k)));
  const sis = l.find(p => p.clave === "bloqueo");
  assert.equal((await request(app).delete(`/api/admin/plantillas/${sis.id}`).set(...A)).status, 400);
  const nueva = (await request(app).post("/api/admin/plantillas").set(...A).send({ nombre: "Promo", asunto: "Hola", mensaje: "Texto {{nombre}}" })).body.plantilla;
  assert.equal((await request(app).put(`/api/admin/plantillas/${nueva.id}`).set(...A).send({ nombre: "Promo 2", asunto: "Hola", mensaje: "Otro" })).body.plantilla.nombre, "Promo 2");
  assert.equal((await request(app).delete(`/api/admin/plantillas/${nueva.id}`).set(...A)).status, 204);
  assert.equal((await request(app).post("/api/admin/plantillas").set(...A).send({ nombre: "", asunto: "x", mensaje: "y" })).status, 400);
  assert.equal((await request(app).put(`/api/admin/plantillas/${sis.id}`).set(...A).send({ nombre: "Bloqueo", asunto: "Nuevo asunto", mensaje: "Hola {{nombre}}" })).status, 200);
});

test("correo: saludo automático y {{nombre}} por persona, a varios o a todos", async () => {
  const { app, reg, A, enviados } = await setup();
  const ana = await reg("ana@test.com", "Ana"), beto = await reg("beto@test.com", "Beto");
  await request(app).post("/api/admin/correo").set(...A).send({ asunto: "Hola", mensaje: "Novedades", para: [ana.usuario.id, beto.usuario.id] });
  assert.deepEqual(enviados.map(m => m.to).sort(), ["ana@test.com", "beto@test.com"]);
  assert.match(enviados.find(m => m.to === "beto@test.com").text, /^Hola Beto,/);
  enviados.length = 0;
  const r = await request(app).post("/api/admin/correo").set(...A).send({ asunto: "Aviso", mensaje: "Para {{nombre}}: listo", para: "todos" });
  assert.equal(r.body.enviados, 3);
  assert.match(enviados.find(m => m.to === "ana@test.com").text, /^Para Ana: listo/);
});

test("buzón: el usuario envía, el administrador lo ve y lo gestiona; hay límite por hora", async () => {
  const { app, reg, A, U } = await setup();
  const ana = await reg("ana@test.com", "Ana");
  assert.equal((await request(app).post("/api/sugerencias").set(...U(ana)).send({ tipo: "problema", mensaje: "ab" })).status, 400);
  assert.equal((await request(app).post("/api/sugerencias").send({ mensaje: "sin sesión aquí" })).status, 401);
  const ok = await request(app).post("/api/sugerencias").set(...U(ana)).send({ tipo: "problema", mensaje: "No me carga <b>la pantalla</b>" });
  assert.equal(ok.status, 201);
  const l = (await request(app).get("/api/admin/buzon").set(...A)).body.mensajes;
  assert.equal(l.length, 1); assert.equal(l[0].email, "ana@test.com"); assert.equal(l[0].estado, "nueva");
  assert.doesNotMatch(l[0].mensaje, /[<>]/);
  assert.equal((await request(app).get("/api/admin/estadisticas").set(...A)).body.buzonNuevas, 1);
  assert.equal((await request(app).post(`/api/admin/buzon/${l[0].id}/estado`).set(...A).send({ estado: "resuelta" })).body.estado, "resuelta");
  assert.equal((await request(app).get("/api/admin/buzon?estado=nueva").set(...A)).body.mensajes.length, 0);
  assert.equal((await request(app).post(`/api/admin/buzon/${l[0].id}/estado`).set(...A).send({ estado: "x" })).status, 400);
  assert.equal((await request(app).get("/api/admin/buzon").set(...U(ana))).status, 403);
  for (let i = 0; i < 4; i++) await request(app).post("/api/sugerencias").set(...U(ana)).send({ mensaje: "otro mensaje " + i });
  assert.equal((await request(app).post("/api/sugerencias").set(...U(ana)).send({ mensaje: "uno más de la hora" })).status, 429);
  assert.equal((await request(app).delete(`/api/admin/buzon/${l[0].id}`).set(...A)).status, 204);
});

test("estado del servidor: datos básicos y copia de seguridad sin carpeta", async () => {
  const { app, A, U, reg } = await setup();
  const r = await request(app).get("/api/admin/servidor").set(...A);
  assert.equal(r.status, 200);
  assert.ok(r.body.node.startsWith("v") && r.body.memoria.procesoMB > 0 && r.body.encendidoHace >= 0);
  assert.equal(r.body.copia.estado, "sin-carpeta");
  assert.equal(r.body.correoConfigurado, true);
  assert.equal(r.body.baseDatos.usuarios, 1);
  const ana = await reg("ana@test.com");
  assert.equal((await request(app).get("/api/admin/servidor").set(...U(ana))).status, 403);
});

test("filtros de usuarios: bloqueados, nuevos, activos ahora, inactivos y búsqueda", async () => {
  const { app, repo, reg, A, U } = await setup();
  const ana = await reg("ana@test.com"), beto = await reg("beto@test.com");
  await request(app).post(`/api/admin/usuarios/${beto.usuario.id}/bloqueo`).set(...A).send({ bloqueado: true });
  const f = async (filtro, q = "") => (await request(app).get("/api/admin/usuarios").query({ filtro, q }).set(...A)).body.usuarios.map(u => u.email).sort();
  assert.deepEqual(await f("bloqueados"), ["beto@test.com"]);
  assert.deepEqual(await f("nuevos"), ["admin@test.com", "ana@test.com", "beto@test.com"]);
  assert.deepEqual(await f("inactivos"), []);
  await request(app).post("/api/eventos").set(...U(ana)).send({ eventos: [{ tipo: "salir" }] });
  assert.deepEqual(await f("activos"), ["admin@test.com", "beto@test.com"].filter(e => e !== "beto@test.com"));
  assert.deepEqual(await f("todos", "ANA"), ["ana@test.com"]);
  assert.deepEqual(await f("correo"), ["admin@test.com", "ana@test.com", "beto@test.com"]);
  assert.equal((await request(app).get("/api/admin/usuarios").query({ filtro: "'; DROP TABLE usuarios;--" }).set(...A)).status, 200, "filtro desconocido se ignora");
  void repo;
});
