/* Motor del minijuego Trivia Friki (sin interfaz, fácil de probar).
   Datos del usuario: game = { r: {idPregunta: 1|0}, t: {cat: {ok, n}}, best, played }
   Las preguntas respondidas (bien o mal) no se repiten hasta reiniciar la categoría/nivel. */
(function (root) {
  const LEVELS = {
    f: { name: "Facilito", time: 20, mult: 1 },
    m: { name: "Le sabes", time: 15, mult: 1.5 },
    p: { name: "Profesional", time: 12, mult: 2 },
  };
  const ROUND = 10;

  // Identificador estable a partir del texto (FNV-1a, base 36)
  function qid(text) {
    let h = 0x811c9dc5;
    const s = String(text);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36);
  }

  // Aplana el banco: [{id, cat, lvl, q, ok, bad:[3], fact}]
  function build(bank) {
    const out = [], seen = new Set();
    for (const cat of Object.keys(bank)) {
      for (const lvl of Object.keys(LEVELS)) {
        for (const row of bank[cat][lvl] || []) {
          const id = qid(row[0]);
          if (seen.has(id)) continue;
          seen.add(id);
          out.push({ id, cat, lvl, q: row[0], ok: row[1], bad: row.slice(2, 5), fact: row[5] || "" });
        }
      }
    }
    return out;
  }

  function normalize(g) {
    g = g && typeof g === "object" ? g : {};
    const r = {};
    if (g.r && typeof g.r === "object") for (const k of Object.keys(g.r)) r[k] = g.r[k] ? 1 : 0;
    const t = {};
    if (g.t && typeof g.t === "object") {
      for (const k of Object.keys(g.t)) {
        const v = g.t[k] || {};
        t[k] = { ok: Math.max(0, +v.ok || 0), n: Math.max(0, +v.n || 0) };
      }
    }
    return { r, t, best: Math.max(0, +g.best || 0), played: Math.max(0, +g.played || 0) };
  }

  const inScope = (q, cat, lvl) => (cat === "all" || q.cat === cat) && (!lvl || lvl === "all" || q.lvl === lvl);

  function counts(all, game, cat, lvl) {
    let total = 0, done = 0;
    for (const q of all) {
      if (!inScope(q, cat, lvl)) continue;
      total++;
      if (game.r[q.id] !== undefined) done++;
    }
    return { total, done, left: total - done };
  }

  function shuffle(a, rnd) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor((rnd || Math.random)() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Elige hasta n preguntas sin responder, con opciones barajadas
  function pick(all, game, cat, lvl, n, rnd) {
    const pool = all.filter((q) => inScope(q, cat, lvl) && game.r[q.id] === undefined);
    return shuffle(pool, rnd).slice(0, n || ROUND).map((q) => shape(q, rnd));
  }

  // Baraja las 4 opciones de una pregunta del banco
  function shape(q, rnd) {
    const opts = shuffle([q.ok, ...q.bad], rnd);
    return { ...q, opts, right: opts.indexOf(q.ok) };
  }

  function record(game, q, correct) {
    if (game.r[q.id] !== undefined) return;
    game.r[q.id] = correct ? 1 : 0;
    const t = game.t[q.cat] || (game.t[q.cat] = { ok: 0, n: 0 });
    t.n++;
    if (correct) t.ok++;
  }

  function finish(game, score) {
    game.played++;
    if (score > game.best) game.best = score;
  }

  // Quita las respuestas del alcance indicado para volver a jugarlas (no toca el Top acumulado)
  function reset(all, game, cat, lvl) {
    for (const q of all) if (inScope(q, cat, lvl)) delete game.r[q.id];
  }

  // Quita ids que ya no existen en el banco (si se borraron preguntas)
  function prune(all, game) {
    const ids = new Set(all.map((q) => q.id));
    for (const k of Object.keys(game.r)) if (!ids.has(k)) delete game.r[k];
  }

  function streakMult(s) { return s >= 5 ? 3 : s >= 3 ? 2 : 1; }

  // Puntos por una respuesta correcta
  function points(lvl, streak, secondsLeft) {
    const base = 100 + Math.max(0, Math.round(secondsLeft)) * 5;
    return Math.round(base * LEVELS[lvl].mult * streakMult(streak));
  }

  const api = { LEVELS, ROUND, qid, build, normalize, counts, pick, shape, record, finish, reset, prune, points, streakMult };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SFTrivia = api;
})(typeof self !== "undefined" ? self : globalThis);
