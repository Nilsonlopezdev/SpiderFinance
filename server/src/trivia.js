/* Trivia Friki en el servidor: decide qué preguntas recibe cada usuario y guarda cuáles ya vio.
   El texto de las preguntas vive en la app (movil/trivia/preguntas.js); aquí solo se manejan sus ids. */
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const BANK = req("../../movil/trivia/preguntas.js"), T = req("../../movil/trivia/motor.js");
const ALL = T.build(BANK), BY_ID = new Map(ALL.map(q => [q.id, q]));

export function mountTrivia(app, { repo, requireAuth, h, fail }) {
  const catOf = v => { const c = String(v || "all"); if (c !== "all" && !BANK[c]) fail(400, "Categoría inválida."); return c; };
  const lvlOf = v => { const l = String(v || "all"); if (l !== "all" && !T.LEVELS[l]) fail(400, "Nivel inválido."); return l; };
  const scope = (c, l) => [c === "all" ? null : c, l === "all" ? null : l];

  /* Entrega ids de preguntas que este usuario nunca ha visto. */
  app.get("/api/trivia/lote", requireAuth, h(async (req, res) => {
    const cat = catOf(req.query.cat), lvl = lvlOf(req.query.lvl);
    const n = Math.min(20, Math.max(1, Number(req.query.n) || 10));
    const skip = new Set(String(req.query.ex || "").split(",").filter(Boolean).slice(0, 100));
    const seen = new Set((await repo.triviaVistas(req.user.id, ...scope(cat, lvl))).map(r => r.pregunta_id));
    const pool = ALL.filter(q => (cat === "all" || q.cat === cat) && (lvl === "all" || q.lvl === lvl) && !seen.has(q.id) && !skip.has(q.id));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const ids = pool.slice(0, n).map(q => q.id);
    res.json({ ids, quedan: pool.length - ids.length });
  }));

  /* Recibe las respuestas y deja marcadas esas ids para que no se vuelvan a dar. */
  app.post("/api/trivia/respuestas", requireAuth, h(async (req, res) => {
    const list = Array.isArray(req.body && req.body.respuestas) ? req.body.respuestas.slice(0, 50) : fail(400, "Faltan respuestas.");
    const items = [], dup = new Set();
    for (const r of list) {
      const q = r && BY_ID.get(String(r.id));
      if (!q || dup.has(q.id)) continue;
      dup.add(q.id); items.push({ id: q.id, cat: q.cat, lvl: q.lvl, ok: r.ok === true || r.ok === 1 });
    }
    res.json({ guardadas: await repo.triviaMarcar(req.user.id, items) });
  }));

  /* Cuántas preguntas ha visto y acertado el usuario por categoría y nivel. */
  app.get("/api/trivia/resumen", requireAuth, h(async (req, res) => {
    const vistas = {};
    for (const r of await repo.triviaVistas(req.user.id)) {
      const c = (vistas[r.cat] = vistas[r.cat] || {}), l = (c[r.lvl] = c[r.lvl] || { n: 0, ok: 0 });
      l.n++; if (r.acierto) l.ok++;
    }
    const totales = {};
    for (const r of await repo.triviaTotalesDe(req.user.id)) totales[r.cat] = { ok: r.ok, n: r.n };
    res.json({ vistas, totales });
  }));

  /* Vuelve a habilitar las preguntas de una categoría/nivel. El Top acumulado no se toca. */
  app.post("/api/trivia/reiniciar", requireAuth, h(async (req, res) => {
    const b = req.body || {};
    await repo.triviaReiniciar(req.user.id, ...scope(catOf(b.cat), lvlOf(b.lvl)));
    res.status(204).end();
  }));
}
