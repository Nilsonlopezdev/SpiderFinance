import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";

async function setup() {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool(); await migrate(pool);
  const app = createApp({ repo: createRepo(pool), logger: {}, config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: ["admin@test.com"], authRateLimit: 1000, backupDir: "/no/existe" }, sendMail: null });
  const reg = async (email, nombre) => (await request(app).post("/api/auth/registro").send({ email, password: "clave-segura-1", nombre })).body;
  const as = u => ({ get: p => request(app).get(p).set("Authorization", `Bearer ${u.access}`), post: (p, b) => request(app).post(p).set("Authorization", `Bearer ${u.access}`).send(b) });
  return { app, reg, as };
}

test("el servidor da preguntas nuevas y las que se responden no vuelven a salir", async () => {
  const { reg, as } = await setup();
  const ana = as(await reg("ana@test.com", "Ana"));
  const seen = new Set();
  for (let ronda = 0; ronda < 20; ronda++) {
    const r = await ana.get("/api/trivia/lote?cat=anime&lvl=f&n=5");
    assert.equal(r.status, 200);
    if (!r.body.ids.length) break;
    for (const id of r.body.ids) assert.ok(!seen.has(id), "se repitió " + id);
    r.body.ids.forEach(id => seen.add(id));
    assert.equal((await ana.post("/api/trivia/respuestas", { respuestas: r.body.ids.map((id, i) => ({ id, ok: i % 2 === 0 })) })).body.guardadas, r.body.ids.length);
  }
  assert.equal(seen.size, 9); // el banco tiene 9 de anime facilito
  assert.equal((await ana.get("/api/trivia/lote?cat=anime&lvl=f")).body.ids.length, 0);
  // reenviar la misma respuesta no suma dos veces
  const [id] = [...seen];
  assert.equal((await ana.post("/api/trivia/respuestas", { respuestas: [{ id, ok: true }] })).body.guardadas, 0);
  const sum = (await ana.get("/api/trivia/resumen")).body.vistas.anime.f;
  assert.deepEqual(sum, { n: 9, ok: 5 });
  // otro usuario no se ve afectado
  const beto = as(await reg("beto@test.com", "Beto"));
  assert.equal((await beto.get("/api/trivia/lote?cat=anime&lvl=f&n=20")).body.ids.length, 9);
  // reiniciar libera las preguntas
  assert.equal((await ana.post("/api/trivia/reiniciar", { cat: "anime", lvl: "f" })).status, 204);
  assert.equal((await ana.get("/api/trivia/lote?cat=anime&lvl=f&n=20")).body.ids.length, 9);
});

test("el servidor rechaza ids inventadas, categorías falsas y respeta las excluidas", async () => {
  const { reg, as } = await setup();
  const ana = as(await reg("ana@test.com", "Ana"));
  assert.equal((await ana.get("/api/trivia/lote?cat=zzz")).status, 400);
  assert.equal((await ana.get("/api/trivia/lote?lvl=zzz")).status, 400);
  assert.equal((await ana.post("/api/trivia/respuestas", { respuestas: [{ id: "inventada", ok: true }] })).body.guardadas, 0);
  const a = (await ana.get("/api/trivia/lote?cat=memes&n=3")).body.ids;
  const b = (await ana.get(`/api/trivia/lote?cat=memes&n=20&ex=${a.join(",")}`)).body.ids;
  assert.ok(a.every(id => !b.includes(id)));
  assert.equal((await request((await setup()).app).get("/api/trivia/lote")).status, 401);
});

test("el Top sale de las respuestas guardadas en el servidor", async () => {
  const { app, reg, as } = await setup();
  const admin = await reg("admin@test.com", "Admin"), ana = as(await reg("ana@test.com", "Ana")), beto = as(await reg("beto@test.com", "Beto"));
  const jugar = async (u, cat, aciertos, total) => {
    const ids = (await u.get(`/api/trivia/lote?cat=${cat}&lvl=f&n=${total}`)).body.ids;
    await u.post("/api/trivia/respuestas", { respuestas: ids.map((id, i) => ({ id, ok: i < aciertos })) });
  };
  await jugar(ana, "anime", 6, 8); await jugar(ana, "games", 3, 4); await jugar(beto, "anime", 2, 2);
  assert.equal((await request(app).get("/api/admin/top").set("Authorization", `Bearer ${(await reg("x@test.com", "X")).access}`)).status, 403);
  const r = await request(app).get("/api/admin/top").set("Authorization", `Bearer ${admin.access}`);
  assert.equal(r.status, 200);
  const anime = r.body.categorias.find(c => c.cat === "anime");
  assert.equal(anime.titulo, "El más otaku");
  assert.deepEqual(anime.top.map(x => [x.nombre, x.ok]), [["Ana", 6], ["Beto", 2]]);
  assert.equal(r.body.categorias.find(c => c.cat === "games").titulo, "El más friki");
  assert.equal(r.body.general.top[0].nombre, "Ana");
  assert.equal(r.body.general.top[0].ok, 9);
  assert.equal(r.body.jugadores, 2);
  // reiniciar no borra el Top
  await ana.post("/api/trivia/reiniciar", { cat: "anime", lvl: "all" });
  const r2 = await request(app).get("/api/admin/top").set("Authorization", `Bearer ${admin.access}`);
  assert.equal(r2.body.categorias.find(c => c.cat === "anime").top[0].ok, 6);
});

test("el panel agrega preguntas, la app las descarga por revisiones y se pueden desactivar", async () => {
  const { app, reg, as } = await setup();
  const admin = await reg("admin@test.com", "Admin"), ana = as(await reg("ana@test.com", "Ana"));
  const A = (m, p, b) => request(app)[m](p).set("Authorization", `Bearer ${admin.access}`).send(b);
  const base = (await ana.get("/api/trivia/banco?desde=0")).body;
  assert.ok(base.preguntas.length >= 150 && base.rev > 0);
  assert.equal((await ana.get(`/api/trivia/banco?desde=${base.rev}`)).body.preguntas.length, 0);
  // solo admin
  assert.equal((await request(app).post("/api/admin/preguntas").set("Authorization", `Bearer ${(await reg("z@test.com", "Z")).access}`).send({ preguntas: [] })).status, 403);
  const nueva = { cat: "memes", lvl: "f", q: "¿Cuál es el meme de prueba número uno?", ok: "Este", bad: ["Aquel", "Otro", "Ninguno"], fact: "Dato." };
  const r = await A("post", "/api/admin/preguntas", { preguntas: [nueva, nueva, { ...nueva, q: "¿Otra pregunta con respuestas repetidas?", bad: ["Este", "A", "B"] }, { ...nueva, cat: "xx" }] });
  assert.equal(r.status, 200);
  assert.equal(r.body.agregadas, 1);
  assert.deepEqual(r.body.saltadas.map(s => s.motivo).sort(), ["categoría inválida", "las 4 respuestas deben ser distintas", "ya existe"]);
  const inc = (await ana.get(`/api/trivia/banco?desde=${base.rev}`)).body;
  assert.equal(inc.preguntas.length, 1);
  const id = inc.preguntas[0][0];
  // la pregunta nueva se reparte
  const lote = (await ana.get("/api/trivia/lote?cat=memes&lvl=f&n=20")).body.ids;
  assert.ok(lote.includes(id));
  // desactivarla: ya no se reparte y la app recibe el cambio
  assert.equal((await A("patch", `/api/admin/preguntas/${id}`, { activa: false })).status, 200);
  assert.ok(!(await ana.get("/api/trivia/lote?cat=memes&lvl=f&n=20")).body.ids.includes(id));
  const inc2 = (await ana.get(`/api/trivia/banco?desde=${inc.rev}`)).body;
  assert.equal(inc2.preguntas[0][9], 0);
  // corregir respuestas
  assert.equal((await A("patch", `/api/admin/preguntas/${id}`, { ok: "Nueva correcta" })).status, 200);
  const lista = (await A("get", "/api/admin/preguntas?cat=memes&q=prueba número")).body;
  assert.equal(lista.preguntas[0].ok, "Nueva correcta");
  assert.ok(lista.conteo.memes.f >= 8);
  assert.equal((await A("patch", "/api/admin/preguntas/noexiste", { activa: true })).status, 404);
});
