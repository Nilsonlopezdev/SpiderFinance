/* Pruebas del banco y el motor del minijuego */
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../../movil/trivia/motor.js");
const BANK = require("../../movil/trivia/preguntas.js");

const all = T.build(BANK);
const seeded = (s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);

test("el banco es válido: 4 opciones distintas y sin ids repetidos", () => {
  let rows = 0;
  for (const cat of Object.keys(BANK))
    for (const l of Object.keys(T.LEVELS))
      for (const r of BANK[cat][l]) {
        rows++;
        assert.ok(r.length >= 5, "faltan opciones: " + r[0]);
        assert.equal(new Set(r.slice(1, 5)).size, 4, "opciones repetidas: " + r[0]);
        assert.ok(r[0].length < 200 && r[1].length < 100);
      }
  assert.equal(all.length, rows, "hay preguntas con texto repetido");
});

test("cada categoría tiene los 3 niveles con al menos 6 preguntas", () => {
  for (const cat of Object.keys(BANK))
    for (const l of Object.keys(T.LEVELS)) assert.ok(T.counts(all, T.normalize(), cat, l).total >= 6, cat + l);
  assert.ok(BANK.memes && BANK.autos);
});

test("pick no repite preguntas y se agota", () => {
  const g = T.normalize();
  const rnd = seeded(7);
  const total = T.counts(all, g, "anime", "f").total;
  const seen = new Set();
  for (let i = 0; i < 5; i++) {
    const r = T.pick(all, g, "anime", "f", 10, rnd);
    for (const q of r) {
      assert.ok(!seen.has(q.id));
      seen.add(q.id);
      assert.equal(q.opts[q.right], q.ok);
      T.record(g, q, true);
    }
  }
  assert.equal(seen.size, total);
  assert.equal(T.pick(all, g, "anime", "f", 10, rnd).length, 0);
  assert.equal(T.counts(all, g, "anime", "f").left, 0);
});

test("reset libera el alcance pero conserva el Top acumulado", () => {
  const g = T.normalize();
  for (const q of T.pick(all, g, "games", "m", 5, seeded(1))) T.record(g, q, true);
  assert.equal(g.t.games.ok, 5);
  T.reset(all, g, "games", "m");
  assert.equal(T.counts(all, g, "games", "m").done, 0);
  assert.equal(g.t.games.ok, 5);
});

test("record cuenta una sola vez y puntos escalan con nivel y racha", () => {
  const g = T.normalize();
  const q = T.pick(all, g, "spidey", "f", 1, seeded(3))[0];
  T.record(g, q, true); T.record(g, q, true);
  assert.deepEqual(g.t.spidey, { ok: 1, n: 1 });
  assert.ok(T.points("p", 0, 10) > T.points("f", 0, 10));
  assert.equal(T.points("f", 5, 10), T.points("f", 0, 10) * 3);
});

test("normalize limpia datos raros", () => {
  const g = T.normalize({ r: { a: "x", b: 0 }, t: { anime: { ok: -3, n: "4" } }, best: "9" });
  assert.deepEqual(g.r, { a: 1, b: 0 });
  assert.deepEqual(g.t.anime, { ok: 0, n: 4 });
  assert.equal(g.best, 9);
});
