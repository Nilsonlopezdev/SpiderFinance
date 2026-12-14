/* Trivia Friki: pantalla del minijuego. La lógica pura está en trivia/motor.js y las preguntas en trivia/preguntas.js.
   Todo el avance vive en db.game (se guarda en la cuenta junto con el resto de los datos). */
"use strict";
(function () {
  const T = window.SFTrivia, BANK = window.SF_BANK;
  const ALL = T.build(BANK);
  const CATS = Object.keys(BANK);
  const LV = T.LEVELS;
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
  function start(cat, lvl) {
    const qs = T.pick(ALL, game(), cat, lvl, T.ROUND);
    if (!qs.length) { ctx.toast("No quedan preguntas nuevas aquí. Reinicia el nivel para volver a jugarlo."); return; }
    G = { screen: "play", prevBest: game().best, cat, lvl, qs, i: 0, score: 0, streak: 0, bestStreak: 0, okN: 0, ans: null, hist: [], hide: [], p50: true, pT: true, total: LV[lvl].time, left: LV[lvl].time, burst: null };
    arm();
  }
  function arm() {
    clearInterval(timer);
    G.end = Date.now() + G.left * 1000;
    timer = setInterval(tickTimer, 100);
  }
  function stop() { clearInterval(timer); timer = null; }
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
    T.record(game(), q, ok);
    ctx.save();
    ctx.rerender();
    const b = document.querySelector(".tf-burst");
    if (b) { b.classList.add("tf-go"); setTimeout(() => b.remove(), 800); }
  }

  function next() {
    if (G.ans === null) return;
    G.burst = null;
    if (G.i + 1 >= G.qs.length) {
      T.finish(game(), G.score);
      G.newBest = G.score > 0 && G.score > G.prevBest;
      G.screen = "result"; ctx.save(); sfx.win();
    } else {
      G.i++; G.ans = null; G.hide = []; G.left = G.total; G.lastTick = null; G.screen = "play"; arm();
    }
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
    const totalOk = Object.values(g.t).reduce((s, x) => s + x.ok, 0);
    const cards = [...CATS, "all"].map(c => {
      const k = T.counts(ALL, g, c), ok = (g.t[c] || {}).ok || 0;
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
      <div class="tf-panel tf-how"><span class="tf-label">Cómo se juega</span><ul><li>Cada ronda son 10 preguntas y no se repiten.</li><li>Más rápido y más difícil, más puntos. Con 3 aciertos seguidos se multiplican.</li><li>Tu avance queda guardado en tu cuenta y el administrador ve el Top.</li></ul></div></div>`;
  }

  function levelPick() {
    const g = game(), c = G.cat, pal = catColor(c);
    const rows = Object.keys(LV).map(l => {
      const k = T.counts(ALL, g, c, l);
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
    const q = G.qs[G.i], n = G.qs.length, locked = G.ans !== null, pal = catColor(G.cat === "all" ? q.cat : G.cat);
    const prog = G.qs.map((_, k) => `<i class="${k < G.hist.length ? (G.hist[k].ok ? "tf-ok" : "tf-bad") : k === G.i ? "tf-now" : ""}"></i>`).join("");
    const opts = q.opts.map((o, k) => {
      let cls = "tf-ans";
      if (locked) cls += k === q.right ? " tf-right" : k === G.ans ? " tf-wrong" : " tf-dim";
      else if (G.hide.includes(k)) cls += " tf-gone";
      return `<button class="${cls}" data-act="tf-ans" data-i="${k}" ${locked || G.hide.includes(k) ? "disabled" : ""}><span class="tf-k">${k + 1}</span><span>${esc(o)}</span></button>`;
    }).join("");
    const streak = G.streak >= 3 && !locked ? `<div class="tf-streak">RACHA x${T.streakMult(G.streak)}</div>` : "";
    const foot = locked
      ? `<div class="tf-panel"><p class="tf-fact"><b>${G.ans === q.right ? "+" + G.gain + " puntos. " : G.ans === -1 ? "Se acabó el tiempo. " : "Era: " + esc(q.ok) + ". "}</b>${esc(q.fact)}</p><button class="tf-next tf-full" data-act="tf-next">${G.i + 1 >= n ? "Ver resultado" : "Siguiente"}</button></div>`
      : `<div class="tf-powers"><button class="tf-power" data-act="tf-5050" ${G.p50 ? "" : "disabled"}><b>50/50</b> quitar 2</button><button class="tf-power" data-act="tf-time" ${G.pT ? "" : "disabled"}><b>+5 s</b> más tiempo</button></div>`;
    return `<div class="tf tf-play" style="--cat:${pal}">${G.burst ? `<div class="tf-burst" style="color:${G.ans === q.right ? "var(--ok)" : "var(--bad)"}">${G.burst}</div>` : ""}
      <div class="tf-hud"><span class="tf-chip">${Math.ceil(G.left)} s</span><div class="tf-progress">${prog}</div><div class="tf-score"><div class="tf-label">${LV[G.lvl].name}</div><span class="tf-display">${G.score}</span></div></div>
      <div class="tf-timer ${G.left <= 5 && !locked ? "tf-low" : ""}"><div style="transform:scaleX(${Math.min(1, G.left / G.total)})"></div></div>
      <div class="tf-panel tf-question">${streak}<span class="tf-qnum">${esc(catName(q.cat))} · ${G.i + 1}/${n}</span><h2>${esc(q.q)}</h2></div>
      <div class="tf-answers">${opts}</div>${foot}</div>`;
  }

  function result() {
    const n = G.qs.length, pct = G.okN / n, pal = catColor(G.cat);
    const k = T.counts(ALL, game(), G.cat, G.lvl);
    const miss = G.hist.filter(h => !h.ok).map(h => `<div><span class="tf-m tf-n">✗</span><span>${esc(h.q)}<small>Respuesta: ${esc(h.right)}</small></span></div>`).join("");
    return `<div class="tf tf-enter" style="--cat:${pal}"><div class="tf-panel tf-result">
      ${G.newBest ? `<div class="tf-newbest">¡NUEVO RÉCORD!</div>` : ""}
      <div class="tf-label">${esc(catName(G.cat))} · ${LV[G.lvl].name}</div><div class="tf-rank">${esc(rankFor(pct, G.cat))}</div>
      <div class="tf-stats"><div class="tf-stat"><b>${G.score}</b><span class="tf-label">Puntos</span></div><div class="tf-stat"><b>${G.okN}/${n}</b><span class="tf-label">Aciertos</span></div><div class="tf-stat"><b>${G.bestStreak}</b><span class="tf-label">Mejor racha</span></div></div>
      ${miss ? `<div class="tf-review"><span class="tf-label">Para repasar</span>${miss}</div>` : ""}
      <p class="tf-fact">${k.left > 0 ? "Te quedan " + k.left + " preguntas nuevas en este nivel." : "¡Completaste este nivel! Reinícialo o prueba otro."}</p>
      <div class="tf-row">${k.left > 0 ? `<button class="tf-next" data-act="tf-go" data-lvl="${G.lvl}">Otra ronda</button>` : `<button class="tf-next" data-act="tf-cat" data-cat="${G.cat}">Niveles</button>`}<button class="tf-ghost" data-act="tf-home">Inicio</button></div></div></div>`;
  }

  /* ---------- API para app.js ---------- */
  function view(c) {
    ctx = c;
    T.prune(ALL, game());
    if (G.screen === "play" && !document.querySelector(".tf-play") && G.ans === null) arm(); // volvió a la pantalla
    return G.screen === "play" ? play() : G.screen === "result" ? result() : G.screen === "level" ? levelPick() : home();
  }

  function act(name, el) {
    switch (name) {
      case "tf-cat": G = { screen: "level", cat: el.dataset.cat }; break;
      case "tf-home": stop(); G = { screen: "home" }; break;
      case "tf-go": start(G.cat, el.dataset.lvl); break;
      case "tf-reset": T.reset(ALL, game(), G.cat, el.dataset.lvl); ctx.save(); ctx.toast("Nivel reiniciado."); break;
      case "tf-ans": answer(+el.dataset.i); return true;
      case "tf-next": next(); return true;
      case "tf-5050": {
        if (!G.p50 || G.ans !== null) return true;
        const q = G.qs[G.i], wrong = q.opts.map((_, k) => k).filter(k => k !== q.right);
        G.hide = wrong.sort(() => Math.random() - .5).slice(0, 2); G.p50 = false; break; }
      case "tf-time":
        if (!G.pT || G.ans !== null) return true;
        G.pT = false; G.left = Math.min(G.total + 5, G.left + 5); G.total = Math.max(G.total, G.left); G.end = Date.now() + G.left * 1000; break;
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
