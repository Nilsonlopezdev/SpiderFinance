/* Trivia Friki: pantalla del minijuego. La lógica pura está en trivia/motor.js y las preguntas en trivia/preguntas.js.
   Todo el avance vive en db.game (se guarda en la cuenta junto con el resto de los datos). */
"use strict";
(function () {
  const T = window.SFTrivia, BANK = window.SF_BANK;
  /* El banco viene del servidor (se administra desde el panel) y se guarda una copia en el teléfono.
     Si todavía no hay copia, se usa el banco que trae la app. */
  const BANK_KEY = "tf.banco";
  let cache = null, ALL = [], BY_ID = new Map();
  try { cache = JSON.parse(localStorage.getItem(BANK_KEY)); } catch (e) {}
  if (!cache || typeof cache.rows !== "object" || !cache.rows) cache = null;
  function rebuild() {
    ALL = cache
      ? Object.values(cache.rows).filter(r => r[9]).map(r => ({ id: r[0], cat: r[1], lvl: r[2], q: r[3], ok: r[4], bad: [r[5], r[6], r[7]], fact: r[8] || "" })).filter(q => BANK[q.cat] && LV[q.lvl])
      : T.build(BANK);
    BY_ID = new Map(ALL.map(q => [q.id, q]));
  }
  const CATS = Object.keys(BANK);
  const LV = T.LEVELS;
  rebuild(); // después de LV: con el banco en caché usa LV y antes fallaba al cargar
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };

  let ctx = null;                       // { game(), save(), rerender(), toast(), back() }
  let muted = store.get("tf.muted") === "1";
  let G = { screen: "home" };           // estado de la partida en curso (no se guarda)
  let timer = null, audio = null;
  const catName = c => (c === "all" ? "Todo mezclado" : BANK[c].name);
  const catColor = c => (c === "all" ? "#7C3AED" : BANK[c].color);
  const game = () => ctx.game();

  /* ---------- sonido ---------- */
  function tone(freq, dur, type = "square", vol = 0.06, delay = 0) {
    if (muted) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audio.currentTime + delay, o = audio.createOscillator(), g = audio.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(audio.destination); o.start(t0); o.stop(t0 + dur);
    } catch (e) {}
  }
  const sfx = {
    ok() { tone(660, .09); tone(880, .14, "square", .06, .09); },
    bad() { tone(200, .22, "sawtooth", .07); tone(140, .26, "sawtooth", .07, .1); },
    tick() { tone(1000, .04, "square", .03); },
    win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, .16, "square", .06, i * .11)); },
  };

  /* ---------- partida ---------- */
  /* Con cuenta, el servidor decide qué preguntas das y guarda cuáles ya viste (solo viajan ids).
     Sin cuenta, todo queda en este teléfono (db.game). */
  const remote = () => !!(ctx && ctx.api);
  let SUM = null, sumDirty = true, sumBusy = false, pend = [], flushing = false, pendUid = null;
  const pendKey = () => "tf.pend." + (ctx.api.user ? ctx.api.user.id : 0);
  function loadPend() {
    if (!remote() || pendUid === pendKey()) return;
    pendUid = pendKey();
    try { pend = JSON.parse(localStorage.getItem(pendUid)) || []; } catch (e) { pend = []; }
  }
  const savePend = () => { try { localStorage.setItem(pendUid, JSON.stringify(pend)); } catch (e) {} };
  async function flush() {
    if (!remote() || flushing || !pend.length) return;
    flushing = true;
    try {
      while (pend.length) {
        const b = pend.slice(0, 50);
        try { await ctx.api.triviaResponder(b); } catch (e) { if (e.status !== 400) throw e; }
        pend = pend.slice(b.length); savePend(); sumDirty = true;
      }
    } catch (e) { /* sin conexión: queda guardado y se reintenta con la próxima respuesta */ }
    flushing = false;
  }
  async function refresh() {
    if (!remote() || !sumDirty || sumBusy) return;
    sumBusy = true;
    try {
      await flush(); await syncBank();
      const r = await ctx.api.triviaResumen();
      SUM = r; if (!pend.length) sumDirty = false;
    } catch (e) { sumDirty = false; }
    sumBusy = false;
    if (G.screen !== "play" && document.querySelector(".tf")) ctx.rerender(false);
  }
  /* preguntas vistas y acertadas dentro de un alcance */
  function seen(cat, lvl) {
    const out = { n: 0, ok: 0 };
    if (remote()) {
      const v = (SUM && SUM.vistas) || {};
      for (const c of Object.keys(v)) {
        if (cat !== "all" && c !== cat) continue;
        for (const l of Object.keys(v[c])) if (!lvl || lvl === "all" || l === lvl) { out.n += v[c][l].n; out.ok += v[c][l].ok; }
      }
    } else {
      for (const q of ALL) {
        if ((cat !== "all" && q.cat !== cat) || (lvl && lvl !== "all" && q.lvl !== lvl)) continue;
        const r = game().r[q.id]; if (r !== undefined) { out.n++; out.ok += r; }
      }
    }
    return out;
  }
  function cnt(cat, lvl) {
    const total = ALL.filter(q => (cat === "all" || q.cat === cat) && (!lvl || lvl === "all" || q.lvl === lvl)).length;
    const v = seen(cat, lvl).n;
    return { total, done: v, left: Math.max(0, total - v) };
  }
  const okTotal = c => {
    const t = remote() ? ((SUM && SUM.totales) || {}) : game().t;
    return c === "all" ? Object.values(t).reduce((s, x) => s + (x.ok || 0), 0) : ((t[c] || {}).ok || 0);
  };
  /* Descarga solo lo nuevo o cambiado del banco. Devuelve true si hubo cambios. */
  async function syncBank() {
    if (!remote()) return false;
    try {
      const r = await ctx.api.triviaBanco(cache ? cache.rev : 0);
      if (!r.preguntas.length && cache) return false;
      const rows = cache ? cache.rows : {};
      for (const p of r.preguntas) rows[p[0]] = p;
      cache = { rev: r.rev, rows };
      try { localStorage.setItem(BANK_KEY, JSON.stringify(cache)); } catch (e) {}
      rebuild();
      return true;
    } catch (e) { return false; }
  }
  const toQ = id => { const q = BY_ID.get(id); return q ? T.shape(q) : null; };
  /* Sin conexión con el servidor se juega con las preguntas guardadas en el teléfono. Las respuestas quedan en cola y se
     envían al volver la conexión; el servidor ignora las que ya tenía, así que nada se cuenta dos veces. */
  function pickOffline(cat, lvl, n, skip = []) {
    const tmp = { r: {} };
    for (const p of pend) tmp.r[p.id] = p.ok ? 1 : 0;
    for (const id of skip) tmp.r[id] = 1;
    return T.pick(ALL, tmp, cat, lvl, n);
  }
  async function more() {
    let add;
    if (remote()) {
      const ex = [...G.qs.map(q => q.id), ...pend.map(p => p.id)].slice(-100).join(",");
      try {
        const r = await ctx.api.triviaLote(G.cat, G.lvl, ex);
        add = r.ids.map(toQ).filter(Boolean);
        if (add.length < r.ids.length && await syncBank()) add = r.ids.map(toQ).filter(Boolean); // preguntas nuevas que aún no teníamos
      } catch (e) { add = pickOffline(G.cat, G.lvl, 10, G.qs.map(q => q.id)); }
    } else add = T.pick(ALL, game(), G.cat, G.lvl, 10);
    const have = new Set(G.qs.map(q => q.id));
    add = add.filter(q => !have.has(q.id));
    G.qs.push(...add);
    if (!add.length) G.exhausted = true;
  }

  let starting = false;
  async function start(cat, lvl) {
    if (starting) return false;
    starting = true;
    if (remote()) ctx.toast("Cargando preguntas…");
    try { return await start2(cat, lvl); } finally { starting = false; }
  }
  async function start2(cat, lvl) {
    let qs;
    try {
      if (remote()) { loadPend(); await flush(); await syncBank(); const r = await ctx.api.triviaLote(cat, lvl, pend.map(p => p.id).join(",")); qs = r.ids.map(toQ).filter(Boolean); }
      else qs = T.pick(ALL, game(), cat, lvl, T.ROUND);
    } catch (e) {
      qs = pickOffline(cat, lvl, T.ROUND);
      if (!qs.length) { ctx.toast("No se pudo conectar con el servidor y no hay preguntas guardadas para jugar."); return false; }
      ctx.toast("Sin conexión: juegas con las preguntas guardadas. Tus respuestas se enviarán cuando vuelva.");
    }
    if (!qs.length) { ctx.toast("No quedan preguntas nuevas aquí. Reinicia el nivel para volver a jugarlo."); sumDirty = true; return false; }
    G = { screen: "play", prevBest: game().best, cat, lvl, qs, i: 0, score: 0, streak: 0, bestStreak: 0, okN: 0, ans: null, hist: [], hide: [], total: LV[lvl].time, left: LV[lvl].time, burst: null };
    arm();
    return true;
  }
  function arm() {
    clearInterval(timer);
    G.end = Date.now() + G.left * 1000;
    timer = setInterval(tickTimer, 100);
  }
  function stop() { clearInterval(timer); timer = null; }
  let adv = null;
  const stopAdv = () => { clearTimeout(adv); adv = null; };
  function tickTimer() {
    if (!document.querySelector(".tf-play") || G.screen !== "play" || G.ans !== null) { stop(); return; }
    G.left = Math.max(0, (G.end - Date.now()) / 1000);
    const bar = document.querySelector(".tf-timer div"), box = document.querySelector(".tf-timer"), chip = document.querySelector(".tf-chip");
    if (bar) bar.style.transform = `scaleX(${Math.min(1, G.left / G.total)})`;
    if (box) box.classList.toggle("tf-low", G.left <= 5);
    if (chip) chip.textContent = Math.ceil(G.left) + " s";
    if (G.left <= 5 && Math.ceil(G.left) !== G.lastTick) { G.lastTick = Math.ceil(G.left); sfx.tick(); }
    if (G.left <= 0) answer(-1);
  }
  const WORDS_OK = ["¡BOOM!", "¡POW!", "¡ZAS!", "¡CRACK!"], WORDS_BAD = ["¡UPS!", "¡FALLÓ!", "¡NOOO!"], WORDS_TIME = ["¡TIEMPO!"];
  const rnd = a => a[Math.floor(Math.random() * a.length)];

  function answer(idx) {
    if (G.screen !== "play" || G.ans !== null) return;
    stop();
    const q = G.qs[G.i], ok = idx === q.right;
    G.ans = idx;
    if (ok) {
      G.streak++; G.bestStreak = Math.max(G.bestStreak, G.streak); G.okN++;
      G.gain = T.points(G.lvl, G.streak, G.left); G.score += G.gain;
      G.burst = G.streak >= 3 ? "¡RACHA x" + T.streakMult(G.streak) + "!" : rnd(WORDS_OK); sfx.ok();
    } else {
      G.streak = 0; G.gain = 0;
      G.burst = idx === -1 ? WORDS_TIME[0] : rnd(WORDS_BAD); sfx.bad();
    }
    G.hist.push({ q: q.q, ok, right: q.ok, pick: idx >= 0 ? q.opts[idx] : "Sin respuesta" });
    if (remote()) {
      loadPend(); pend.push({ id: q.id, ok }); savePend(); flush();
      const v = SUM && SUM.vistas && ((SUM.vistas[q.cat] = SUM.vistas[q.cat] || {})[q.lvl] = SUM.vistas[q.cat][q.lvl] || { n: 0, ok: 0 });
      if (v) { v.n++; if (ok) v.ok++; }
      if (G.qs.length - G.i - 1 <= 2 && !G.fetching && !G.exhausted) G.fetching = more().catch(() => {}).finally(() => { G.fetching = null; });
    } else {
      T.record(game(), q, ok);
      if (G.qs.length - G.i - 1 <= 2 && !G.exhausted) more();
    }
    ctx.save();
    ctx.rerender();
    stopAdv(); adv = setTimeout(() => { adv = null; if (document.querySelector(".tf-play")) next(); }, 800);
    const b = document.querySelector(".tf-burst");
    if (b) { b.classList.add("tf-go"); setTimeout(() => b.remove(), 800); }
  }

  function end() {
    stop(); stopAdv();
    if (!G.hist.length) { G = { screen: "home" }; return; }
    T.finish(game(), G.score);
    G.newBest = G.score > 0 && G.score > G.prevBest;
    G.screen = "result"; sumDirty = true; flush(); ctx.save(); sfx.win();
  }

  async function next() {
    if (G.ans === null || G.busy) return;
    const me = G; me.busy = true; stopAdv(); me.burst = null;
    if (me.i + 1 >= me.qs.length && !me.exhausted) {
      try { if (me.fetching) await me.fetching; if (me.i + 1 >= me.qs.length) await more(); } catch (e) { ctx.toast("Sin conexión: no se pudieron cargar más preguntas."); }
    }
    if (G !== me) return;
    me.busy = false;
    if (me.i + 1 >= me.qs.length) end();
    else { me.i++; me.ans = null; me.hide = []; me.left = me.total; me.lastTick = null; me.screen = "play"; arm(); }
    ctx.rerender(false);
  }

  /* ---------- pantallas ---------- */
  const rankFor = (pct, cat) => {
    if (pct >= .9) return cat === "all" ? "¡Leyenda friki!" : BANK[cat].title;
    if (pct >= .7) return "Fanático serio";
    if (pct >= .5) return "Va por buen camino";
    if (pct >= .3) return "Aprendiz";
    return "Novato";
  };

  function home() {
    const g = game();
    const totalOk = okTotal("all");
    const cards = [...CATS, "all"].map(c => {
      const k = cnt(c), ok = okTotal(c);
      const done = k.left === 0;
      return `<button class="tf-cat${c === "mix" ? " tf-light" : ""}" style="--c:${catColor(c)}" data-act="tf-cat" data-cat="${c}">
        <span class="tf-name">${esc(catName(c))}</span><span class="tf-sub">${c === "all" ? "Todas las categorías" : esc(BANK[c].sub)}</span>
        <span class="tf-prog">${done ? "Completado" : k.done + "/" + k.total + " vistas"}${c !== "all" ? " · " + ok + " bien" : ""}</span></button>`;
    }).join("");
    return `<div class="tf tf-enter">${ctx.back()}
      <div class="tf-logo"><h1>TRIVIA <span>FRIKI</span></h1><p>Responde, sube de nivel y gana el título de cada categoría.</p></div>
      <div class="tf-panel tf-best"><div><div class="tf-label">Tu récord</div><b>${g.best}</b></div><div><div class="tf-label">Aciertos</div><b>${totalOk}</b></div><div><div class="tf-label">Partidas</div><b>${g.played}</b></div>
        <button class="tf-iconbtn" data-act="tf-mute" aria-label="${muted ? "Activar sonido" : "Silenciar"}">${muted ? "🔇" : "🔊"}</button></div>
      <div class="tf-cats">${cards}</div>
      <div class="tf-panel tf-how"><span class="tf-label">Cómo se juega</span><ul><li>No hay límite de preguntas: juegas hasta que toques Rendirse o se acaben. Cada pregunta sale una sola vez.</li><li>Más rápido y más difícil, más puntos. Con 3 aciertos seguidos se multiplican.</li><li>Tu avance queda guardado en tu cuenta y el administrador ve el Top.</li></ul></div></div>`;
  }

  function levelPick() {
    const c = G.cat, pal = catColor(c);
    const rows = Object.keys(LV).map(l => {
      const k = cnt(c, l);
      const empty = k.total === 0;
      return `<div class="tf-panel tf-lv"><div><div class="tf-lvname">${LV[l].name}</div><div class="tf-sub2">${LV[l].time} s por pregunta · puntos x${LV[l].mult}</div>
        <div class="tf-sub2"><b>${k.left}</b> de ${k.total} sin ver</div></div>
        ${empty ? "" : k.left > 0
          ? `<button class="tf-next" data-act="tf-go" data-lvl="${l}">Jugar</button>`
          : `<button class="tf-ghost" data-act="tf-reset" data-lvl="${l}">Reiniciar</button>`}</div>${!empty && k.left === 0 ? `<div class="tf-note">Ya viste todo este nivel. Reinícialo para repetirlo; tus aciertos del Top se conservan.</div>` : ""}`;
    }).join("");
    return `<div class="tf tf-enter" style="--cat:${pal}"><button class="tf-ghost tf-small" data-act="tf-home">‹ Categorías</button>
      <div class="tf-panel"><div class="tf-label">Categoría</div><h2 class="tf-h2">${esc(catName(c))}</h2></div>${rows}</div>`;
  }

  function play() {
    const q = G.qs[G.i], locked = G.ans !== null, pal = catColor(G.cat === "all" ? q.cat : G.cat);
    const prog = `<span class="tf-counts"><b class="tf-yes">${G.okN} bien</b> · <b class="tf-no">${G.hist.length - G.okN} mal</b></span>`;
    const opts = q.opts.map((o, k) => {
      let cls = "tf-ans";
      if (locked) cls += k === q.right ? " tf-right" : k === G.ans ? " tf-wrong" : " tf-dim";
      else if (G.hide.includes(k)) cls += " tf-gone";
      return `<button class="${cls}" data-act="tf-ans" data-i="${k}" ${locked || G.hide.includes(k) ? "disabled" : ""}><span class="tf-k">${k + 1}</span><span>${esc(o)}</span></button>`;
    }).join("");
    const streak = G.streak >= 3 && !locked ? `<div class="tf-streak">RACHA x${T.streakMult(G.streak)}</div>` : "";
    const foot = locked
      ? `<div class="tf-panel"><p class="tf-fact"><b>${G.ans === q.right ? "+" + G.gain + " puntos. " : G.ans === -1 ? "Se acabó el tiempo. " : "Era: " + esc(q.ok) + ". "}</b>${esc(q.fact)}</p></div>`
      : "";
    return `<div class="tf tf-play" style="--cat:${pal}"><button class="tf-ghost tf-small tf-quit" data-act="tf-quit">Rendirse</button>${G.burst ? `<div class="tf-burst" style="color:${G.ans === q.right ? "var(--ok)" : "var(--bad)"}">${G.burst}</div>` : ""}
      <div class="tf-hud"><span class="tf-chip">${Math.ceil(G.left)} s</span>${prog}<div class="tf-score"><div class="tf-label">${LV[G.lvl].name}</div><span class="tf-display">${G.score}</span></div></div>
      <div class="tf-timer ${G.left <= 5 && !locked ? "tf-low" : ""}"><div style="transform:scaleX(${Math.min(1, G.left / G.total)})"></div></div>
      <div class="tf-panel tf-question">${streak}<span class="tf-qnum">${esc(catName(q.cat))} · #${G.i + 1}</span><h2>${esc(q.q)}</h2></div>
      <div class="tf-answers">${opts}</div>${foot}</div>`;
  }

  function result() {
    const n = G.hist.length, pct = G.okN / n, pal = catColor(G.cat);
    const k = cnt(G.cat, G.lvl);
    const miss = G.hist.filter(h => !h.ok).map(h => `<div><span class="tf-m tf-n">✗</span><span>${esc(h.q)}<small>Respuesta: ${esc(h.right)}</small></span></div>`).join("");
    return `<div class="tf tf-enter" style="--cat:${pal}"><div class="tf-panel tf-result">
      ${G.newBest ? `<div class="tf-newbest">¡NUEVO RÉCORD!</div>` : ""}
      <div class="tf-label">${esc(catName(G.cat))} · ${LV[G.lvl].name}</div><div class="tf-rank">${esc(rankFor(pct, G.cat))}</div>
      <div class="tf-stats"><div class="tf-stat"><b>${G.score}</b><span class="tf-label">Puntos</span></div><div class="tf-stat"><b>${G.okN}/${n}</b><span class="tf-label">Aciertos</span></div><div class="tf-stat"><b>${G.bestStreak}</b><span class="tf-label">Mejor racha</span></div></div>
      ${miss ? `<div class="tf-review"><span class="tf-label">Para repasar</span>${miss}</div>` : ""}
      <p class="tf-fact">${k.left > 0 ? "Te quedan " + k.left + " preguntas nuevas en este nivel." : "¡Viste todas las preguntas de este nivel! Reinícialo o prueba otro."}</p>
      <div class="tf-row">${k.left > 0 ? `<button class="tf-next" data-act="tf-go" data-lvl="${G.lvl}">Seguir jugando</button>` : `<button class="tf-next" data-act="tf-cat" data-cat="${G.cat}">Niveles</button>`}<button class="tf-ghost" data-act="tf-home">Inicio</button></div></div></div>`;
  }

  /* ---------- API para app.js ---------- */
  function view(c) {
    ctx = c;
    if (!remote()) T.prune(ALL, game());
    else loadPend();
    if (G.screen !== "play") refresh();
    if (G.screen === "play" && !document.querySelector(".tf-play") && G.ans === null) arm(); // volvió a la pantalla
    return G.screen === "play" ? play() : G.screen === "result" ? result() : G.screen === "level" ? levelPick() : home();
  }

  function act(name, el) {
    switch (name) {
      case "tf-cat": G = { screen: "level", cat: el.dataset.cat }; sumDirty = true; break;
      case "tf-home": stop(); stopAdv(); G = { screen: "home" }; sumDirty = true; break;
      case "tf-go": start(G.cat, el.dataset.lvl).then(ok => { if (ok) ctx.rerender(false); }); return true;
      case "tf-reset": {
        const cat = G.cat, lvl = el.dataset.lvl;
        if (remote()) ctx.api.triviaReiniciar(cat, lvl).then(() => { sumDirty = true; ctx.toast("Nivel reiniciado."); refresh(); }).catch(() => ctx.toast("No se pudo reiniciar. Revisa tu conexión."));
        else { T.reset(ALL, game(), cat, lvl); ctx.save(); ctx.toast("Nivel reiniciado."); }
        return true; }
      case "tf-ans": answer(+el.dataset.i); return true;
      case "tf-next": next(); return true;
      case "tf-quit": end(); break;
      case "tf-mute": muted = !muted; store.set("tf.muted", muted ? "1" : "0"); break;
      default: return false;
    }
    ctx.rerender(false);
    return true;
  }

  document.addEventListener("keydown", e => {
    if (!document.querySelector(".tf-play") || G.screen !== "play") return;
    if (e.key >= "1" && e.key <= "4" && G.ans === null) { if (!G.hide.includes(+e.key - 1)) answer(+e.key - 1); }
    else if ((e.key === "Enter" || e.key === " ") && G.ans !== null && !(e.target && e.target.closest && e.target.closest("button"))) { e.preventDefault(); next(); }
  });

  window.SFGame = { view, act, stop, cats: CATS, total: ALL.length };
})();
