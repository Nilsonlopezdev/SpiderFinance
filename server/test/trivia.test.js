import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";

test("el Top del minijuego ordena por aciertos y valida los datos", async () => {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool(); await migrate(pool);
  const repo = createRepo(pool);
  const app = createApp({ repo, logger: {}, config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: ["admin@test.com"], authRateLimit: 1000, backupDir: "/no/existe" }, sendMail: null });
  const reg = async (email, nombre) => (await request(app).post("/api/auth/registro").send({ email, password: "clave-segura-1", nombre })).body;
  const admin = await reg("admin@test.com", "Admin"), ana = await reg("ana@test.com", "Ana"), beto = await reg("beto@test.com", "Beto");
  const put = (u, game) => request(app).put("/api/datos").set("Authorization", `Bearer ${u.access}`).send({ version: 0, datos: { game } });
  assert.equal((await put(ana, { r: {}, t: { anime: { ok: 12, n: 15 }, games: { ok: 3, n: 4 } }, best: 1, played: 1 })).status, 200);
  assert.equal((await put(beto, { r: {}, t: { anime: { ok: 5, n: 5 }, inventada: { ok: 99, n: 99 }, memes: { ok: 900, n: 2 } } })).status, 200);
  assert.equal((await request(app).get("/api/admin/top").set("Authorization", `Bearer ${ana.access}`)).status, 403);
  const r = await request(app).get("/api/admin/top").set("Authorization", `Bearer ${admin.access}`);
  assert.equal(r.status, 200);
  const anime = r.body.categorias.find(c => c.cat === "anime");
  assert.equal(anime.titulo, "El más otaku");
  assert.deepEqual(anime.top.map(x => x.nombre), ["Ana", "Beto"]);
  assert.equal(r.body.categorias.find(c => c.cat === "games").titulo, "El más friki");
  assert.deepEqual(r.body.categorias.find(c => c.cat === "memes").top[0], { id: beto.user ? beto.user.id : r.body.categorias.find(c => c.cat === "memes").top[0].id, nombre: "Beto", ok: 2, n: 2, pct: 100 });
  assert.ok(!r.body.categorias.some(c => c.cat === "inventada"));
  assert.equal(r.body.general.top[0].nombre, "Ana");
  assert.equal(r.body.jugadores, 2);
});

test("una cuenta con decenas de miles de preguntas vistas se guarda sin problema", async () => {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool(); await migrate(pool);
  const app = createApp({ repo: createRepo(pool), logger: {}, config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: [], authRateLimit: 1000, backupDir: "/no/existe" }, sendMail: null });
  const u = (await request(app).post("/api/auth/registro").send({ email: "g@test.com", password: "clave-segura-1", nombre: "G" })).body;
  const r = {}; for (let i = 0; i < 30000; i++) r["q" + i.toString(36)] = i % 2;
  const res = await request(app).put("/api/datos").set("Authorization", `Bearer ${u.access}`).send({ version: 0, datos: { game: { r, t: {}, best: 0, played: 0 } } });
  assert.equal(res.status, 200);
});
