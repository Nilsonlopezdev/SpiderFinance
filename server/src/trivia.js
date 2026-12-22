/* Trivia Friki en el servidor.
   - El banco de preguntas vive en la tabla trivia_preguntas (se administra desde el panel). La primera vez se llena
     con el banco que viene en movil/trivia/preguntas.js.
   - Cada usuario recibe lotes de ids y devuelve las que respondió; esas ids ya no se le vuelven a dar. */
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const BANK = req("../../movil/trivia/preguntas.js"), T = req("../../movil/trivia/motor.js");
export const CATS = Object.keys(BANK);
const clean = v => String(v ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();

/** Revisa y limpia una pregunta nueva. Devuelve { fila } o { error }. */
export function validarPregunta(n) {
  const o = n && typeof n === "object" ? n : {};
  const q = clean(o.q), correcta = clean(o.ok), bad = (Array.isArray(o.bad) ? o.bad : []).map(clean), dato = clean(o.fact);
  if (!BANK[o.cat]) return { error: "categoría inválida" };
  if (!T.LEVELS[o.lvl]) return { error: "nivel inválido (f, m o p)" };
  if (q.length < 8 || q.length > 200) return { error: "la pregunta debe tener entre 8 y 200 caracteres" };
  if (bad.length !== 3) return { error: "faltan opciones incorrectas (deben ser 3)" };
  const opts = [correcta, ...bad];
  if (opts.some(x => !x || x.length > 100)) return { error: "cada respuesta debe tener entre 1 y 100 caracteres" };
  if (new Set(opts.map(x => x.toLowerCase())).size !== 4) return { error: "las 4 respuestas deben ser distintas" };
  if (dato.length > 300) return { error: "el dato curioso pasa de 300 caracteres" };
  return { fila: { id: T.qid(q), cat: o.cat, lvl: o.lvl, q, correcta, m1: bad[0], m2: bad[1], m3: bad[2], dato } };
}

export function mountTrivia(app, { repo, requireAuth, h, fail }) {
  let rows = [], byId = new Map(), ready = null;
  const recargar = async () => { rows = await repo.triviaBancoTodo(); byId = new Map(rows.map(r => [r.id, r])); };
  /** Carga el banco; si la tabla está vacía la llena con el banco incluido en la app. */
  const listo = () => (ready = ready || (async () => {
    await recargar();
    // La primera vez llena la tabla; después solo agrega las preguntas incluidas en la app que aún no estén (no toca las demás).
    const nuevas = T.build(BANK).filter(q => !byId.has(q.id));
    if (nuevas.length) {
      await repo.triviaBancoAgregar(nuevas.map(q => ({ id: q.id, cat: q.cat, lvl: q.lvl, q: q.q, correcta: q.ok, m1: q.bad[0], m2: q.bad[1], m3: q.bad[2], dato: q.fact })));
      await recargar();
    }
  })().catch(e => { ready = null; throw e; }));
  const catOf = v => { const c = String(v || "all"); if (c !== "all" && !BANK[c]) fail(400, "Categoría inválida."); return c; };
  const lvlOf = v => { const l = String(v || "all"); if (l !== "all" && !T.LEVELS[l]) fail(400, "Nivel inválido."); return l; };
  const scope = (c, l) => [c === "all" ? null : c, l === "all" ? null : l];

  /* ---------- para la app ---------- */
  /* Preguntas nuevas o cambiadas desde la revisión "desde" (la app guarda una copia y pide solo lo que falta). */
  app.get("/api/trivia/banco", requireAuth, h(async (req, res) => {
    await listo();
    const desde = Math.max(0, Number(req.query.desde) || 0);
    const rev = rows.reduce((m, r) => Math.max(m, r.rev), 0);
    res.json({ rev, preguntas: rows.filter(r => r.rev > desde).map(r => [r.id, r.cat, r.lvl, r.q, r.correcta, r.m1, r.m2, r.m3, r.dato, r.activa ? 1 : 0]) });
  }));

  /* Entrega ids de preguntas que este usuario nunca ha visto. */
  app.get("/api/trivia/lote", requireAuth, h(async (req, res) => {
    await listo();
    const cat = catOf(req.query.cat), lvl = lvlOf(req.query.lvl);
    const n = Math.min(20, Math.max(1, Number(req.query.n) || 10));
    const skip = new Set(String(req.query.ex || "").split(",").filter(Boolean).slice(0, 100));
    const seen = new Set((await repo.triviaVistas(req.user.id, ...scope(cat, lvl))).map(r => r.pregunta_id));
    const pool = rows.filter(q => q.activa && (cat === "all" || q.cat === cat) && (lvl === "all" || q.lvl === lvl) && !seen.has(q.id) && !skip.has(q.id));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const ids = pool.slice(0, n).map(q => q.id);
    res.json({ ids, quedan: pool.length - ids.length });
  }));

  /* Recibe las respuestas y deja marcadas esas ids para que no se vuelvan a dar. */
  app.post("/api/trivia/respuestas", requireAuth, h(async (req, res) => {
    await listo();
    const list = Array.isArray(req.body && req.body.respuestas) ? req.body.respuestas.slice(0, 50) : fail(400, "Faltan respuestas.");
    const items = [], dup = new Set();
    for (const r of list) {
      const q = r && byId.get(String(r.id));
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

  /* ---------- para el panel (las rutas las protege admin.js) ---------- */
  return {
    async listar({ cat, lvl, q, pagina }) {
      await listo();
      const por = 40, pag = Math.max(1, Number(pagina) || 1), txt = clean(q).toLowerCase();
      const filtrado = rows.filter(r => (!cat || cat === "all" || r.cat === cat) && (!lvl || lvl === "all" || r.lvl === lvl) && (!txt || r.q.toLowerCase().includes(txt) || r.correcta.toLowerCase().includes(txt)));
      const conteo = {};
      for (const r of rows) if (r.activa) { const c = (conteo[r.cat] = conteo[r.cat] || { f: 0, m: 0, p: 0 }); c[r.lvl]++; }
      const lista = filtrado.slice().reverse().slice((pag - 1) * por, pag * por);
      return { total: filtrado.length, pagina: pag, porPagina: por, conteo, preguntas: lista.map(r => ({ id: r.id, cat: r.cat, lvl: r.lvl, q: r.q, ok: r.correcta, bad: [r.m1, r.m2, r.m3], fact: r.dato, activa: r.activa })) };
    },
    async agregar(lista) {
      await listo();
      const nuevas = [], saltadas = [], vistos = new Set();
      for (const n of lista.slice(0, 500)) {
        const v = validarPregunta(n);
        if (v.error) { saltadas.push({ q: clean(n && n.q).slice(0, 80), motivo: v.error }); continue; }
        if (byId.has(v.fila.id) || vistos.has(v.fila.id)) { saltadas.push({ q: v.fila.q.slice(0, 80), motivo: "ya existe" }); continue; }
        vistos.add(v.fila.id); nuevas.push(v.fila);
      }
      const agregadas = nuevas.length ? await repo.triviaBancoAgregar(nuevas) : 0;
      await recargar();
      return { agregadas, saltadas };
    },
    async cambiar(id, c) {
      await listo();
      if (!byId.has(id)) return false;
      const campos = {};
      if (typeof c.activa === "boolean") campos.activa = c.activa;
      if (c.ok !== undefined || c.bad !== undefined) {
        const actual = byId.get(id), bad = c.bad ?? [actual.m1, actual.m2, actual.m3];
        const v = validarPregunta({ cat: actual.cat, lvl: actual.lvl, q: actual.q, ok: c.ok ?? actual.correcta, bad, fact: c.fact ?? actual.dato });
        if (v.error) fail(400, "Pregunta inválida: " + v.error + ".");
        Object.assign(campos, { correcta: v.fila.correcta, m1: v.fila.m1, m2: v.fila.m2, m3: v.fila.m3, dato: v.fila.dato });
      }
      const ok = await repo.triviaBancoCambiar(id, campos);
      await recargar();
      return ok;
    },
  };
}
