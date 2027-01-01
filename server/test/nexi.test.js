/* Pruebas de las rutas de NEXI. Ejecuta:  npm test */
import test from "node:test";
import assert from "node:assert/strict";
import { newDb } from "pg-mem";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createRepo, migrate } from "../src/db.js";

async function setup(nexiFetch, extra = {}) {
  const { Pool } = newDb().adapters.createPg();
  const pool = new Pool();
  await migrate(pool);
  const app = createApp({ repo: createRepo(pool), config: { jwtSecret: "x".repeat(40), allowedOrigins: [], adminEmails: [], nexiFetch, ...extra }, logger: {} });
  const user = (await request(app).post("/api/auth/registro").send({ email: "ana@test.com", password: "clave-segura-1", nombre: "Ana" })).body;
  return { app, auth: ["Authorization", `Bearer ${user.access}`] };
}

const answer = content => async () => ({ ok: true, json: async () => ({ message: { content } }) });

test("NEXI exige sesión", async () => {
  const { app } = await setup(answer("{}"));
  assert.equal((await request(app).post("/api/nexi/responder").send({ incoming: "hola" })).status, 401);
  assert.equal((await request(app).get("/api/nexi/estado")).status, 401);
});

test("NEXI devuelve sugerencias y oculta fallos del modelo", async () => {
  let content = '{"options":[{"text":"bien, y tú?"}],"uncertainty":"low"}';
  const { app, auth } = await setup(async (...a) => answer(content)(...a), { nexiRateLimit: 3 });
  const post = body => request(app).post("/api/nexi/responder").set(...auth).send(body);
  assert.equal((await post({ incoming: "cómo vas?" })).body.options[0].text, "bien, y tú?");
  assert.equal((await post({})).status, 400);
  content = "no es json";
  assert.equal((await post({ incoming: "hola" })).status, 502);
  assert.equal((await post({ incoming: "hola" })).status, 429);
});
