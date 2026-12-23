/* SpiderFinance móvil — mismos cálculos que la versión de escritorio. Los datos quedan en este teléfono. */
"use strict";
const VERSION = "3.8.1";
const C_ = window.SFCore, ACC = window.SFAccount, PK = window.SFPacks;
const CURRENCIES = ["$", "COP", "US$", "€", "S/", "Bs"];
const MONTHS = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
const ABBR = ["ene.","feb.","mar.","abr.","may.","jun.","jul.","ago.","sep.","oct.","nov.","dic."];
const C = { red:"var(--red)", green:"var(--green)", blue:"var(--blue)", amber:"var(--amber)" }; // siguen al modo día/noche
const LOCAL_KEY = "spiderfinance.v1";            // modo local (sin servidor)
const userKey = u => "spiderfinance.v2.u" + u.id; // copia local de cada cuenta

/* ---------- almacenamiento y sincronización ----------
   La app siempre trabaja sobre una copia local (funciona sin internet).
   Con cuenta, cada cambio se marca como pendiente y se envía al servidor. */
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
const sync = { version: 0, dirty: false, state: "ok", pushing: false, timer: null };
let db = C_.blank();

function loadLocal() {
  const u = ACC.user;
  if (ACC.enabled && u) {
    const saved = ls.get(userKey(u)) || {};
    db = C_.normalize(saved.data);
    sync.version = saved.version || 0;
    sync.dirty = !!saved.dirty;
  } else {
    db = C_.normalize(ls.get(LOCAL_KEY));
  }
}
function persist() {
  const u = ACC.user;
  if (ACC.enabled && u) ls.set(userKey(u), { data: db, version: sync.version, dirty: sync.dirty });
  else ls.set(LOCAL_KEY, db);
}
function save() {
  if (ACC.enabled && ACC.user) { sync.dirty = true; schedulePush(); }
  persist();
}
function schedulePush(delay = 700) { clearTimeout(sync.timer); sync.timer = setTimeout(push, delay); }

async function push() {
  if (!ACC.enabled || !ACC.user || !sync.dirty || sync.pushing) return;
  sync.pushing = true;
  const sent = JSON.stringify(db);
  try {
    const r = await ACC.putData(JSON.parse(sent), sync.version);
    sync.version = r.version;
    if (JSON.stringify(db) === sent) sync.dirty = false; else schedulePush();
    sync.state = "ok";
  } catch (e) {
    if (e.status === 409) {
      db = C_.normalize(e.data.datos); sync.version = e.data.version || 0; sync.dirty = false; sync.state = "ok";
      toast("Se cargaron los cambios hechos en otro dispositivo.");
      rerender();
    } else sync.state = e.status === 0 ? "offline" : "error";
  } finally {
    sync.pushing = false;
    if (ACC.user) persist();
    paintSync();
  }
}

/** Trae lo último del servidor al abrir la app o al recuperar internet. */
async function pull() {
  if (!ACC.enabled || !ACC.user) return;
  try {
    const r = await ACC.getData();
    if (r.version === 0) {
      // Cuenta nueva: si este teléfono tenía datos del modo local, se suben a la cuenta.
      const old = C_.normalize(ls.get(LOCAL_KEY));
      if (!C_.hasRecords(db) && C_.hasRecords(old)) { db = old; ls.del(LOCAL_KEY); }
      if (C_.hasRecords(db)) { sync.dirty = true; sync.version = 0; persist(); await push(); }
    } else if (r.version !== sync.version) {
      if (sync.dirty) await push();             // si hay choque, push resuelve con lo del servidor
      else { db = C_.normalize(r.datos); sync.version = r.version; persist(); }
    } else if (sync.dirty) await push();
    sync.state = "ok";
  } catch (e) {
    sync.state = e.status === 0 ? "offline" : e.status === 401 ? sync.state : "error";
  }
  await syncPacks();
  ready = true;
  paintSync();
  rerender();
}
window.addEventListener("online", () => { pull(); });

/* ---------- uso de la app y avisos ----------
   Se envía qué secciones se abren (sin montos ni textos) para mejorar la app. Ver política de privacidad. */
let evq = [];
function trackEvent(tipo, detalle) { if (ACC.enabled && ACC.user) evq.push(detalle ? { tipo, detalle } : { tipo }); }
async function flushEvents() {
  if (!evq.length || !ACC.user) return;
  const lote = evq.splice(0, 50);
  try { await ACC.sendEvents(lote); } catch (e) { if (e.status === 0) evq = lote.concat(evq).slice(0, 200); }
}
setInterval(flushEvents, 15000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushEvents();
  else if (ACC.user) { trackEvent("abrir"); pull().then(loadAvisos); }
});
setInterval(() => { if (document.visibilityState === "visible") loadAvisos(); }, 60e3);
// Presencia: mientras la app está abierta y visible avisa cada minuto; al salir, lo marca.
setInterval(() => { if (document.visibilityState === "visible" && ACC.user) ACC.heartbeat().catch(() => {}); }, 60e3);
addEventListener("pagehide", () => { if (ACC.user) trackEvent("salir"); flushEvents(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && ACC.user) { trackEvent("salir"); flushEvents(); } });

let avisos = [];
const CLOSED_KEY = "spiderfinance.avisos.cerrados";
async function loadAvisos() {
  if (!ACC.enabled || !ACC.user) return;
  try {
    const closed = new Set(ls.get(CLOSED_KEY) || []);
    avisos = (await ACC.getAvisos()).avisos.filter(a => !closed.has(a.id));
    paintNotices();
  } catch (e) {}
}
function paintNotices() {
  let box = $("#notices");
  if (!box) { box = document.createElement("div"); box.id = "notices"; box.className = "notices"; document.body.appendChild(box); }
  const html = avisosHtml();
  if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
}
function avisosHtml() {
  return avisos.map(a => `<div class="card notice float" role="status"><div class="row"><div class="sp"><b>${esc(a.titulo)}</b><p>${esc(a.mensaje)}</p></div>
    <button class="x" data-act="aviso-cerrar" data-id="${a.id}" aria-label="Cerrar aviso">✕</button></div></div>`).join("");
}

const S = () => db.settings;

/* ---------- utilidades ---------- */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const money = v => C_.money(v, S().currency);
const parseAmount = C_.parseAmount;
const MAX_TEXT = 60, MAX_AMOUNT = 1e12; // límites de lo que se acepta al escribir un movimiento
const { nextM, prevM, parts } = C_;
const label = k => { const [y, m] = parts(k); return `${MONTHS[m - 1]} ${y}`; };
const today = () => new Date();
const nowKey = () => C_.keyOf(today());
const isoDate = () => C_.isoDate(today());

/* ---------- atajos a la lógica (core.js) ---------- */
const monthData = month => C_.monthData(db, month);
/* Etapas: st.stage es undefined (automático), null (mes completo) o el número de etapa que se está viendo. */
const nStages = () => C_.nStages(db);
const curStage = () => C_.stageOfDay(db.etapas.starts, today().getDate());
function viewStage() {
  if (nStages() < 2) return null;
  if (st.stage !== undefined) return st.stage;
  return st.month === nowKey() ? curStage() : null;
}
const viewData = () => C_.monthData(db, st.month, viewStage());
const stageName = i => `Etapa ${i + 1} · ${C_.stageDays(db.etapas.starts, i)}`;
function stageTabs() {
  if (nStages() < 2) return "";
  const v = viewStage(), tabs = [[0, "Etapa 1", C_.stageDays(db.etapas.starts, 0)], [1, "Etapa 2", C_.stageDays(db.etapas.starts, 1)], [null, "Mes completo", "todas las etapas"]];
  return `<div class="seg stg" role="tablist" aria-label="Etapa del mes">${tabs.map(([i, t, s]) => `<button role="tab" aria-selected="${v === i}" data-act="stage" data-val="${i === null ? "all" : i}"><b>${t}</b><small>${s}</small></button>`).join("")}</div>`;
}
let ready = !ACC.enabled; // con cuenta, no se pregunta cómo organizar el mes hasta traer lo del servidor
const dayOptions = sel => Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${i + 1 === sel ? "selected" : ""}>${i + 1}</option>`).join("");
function carryCard() {
  const c = C_.pendingCarry(db, today()); if (!c) return "";
  const pos = c.result > 0, goal = C_.activeGoals(db)[0];
  return `<div class="card carry"><h3>Cerró la etapa ${c.stage + 1} (${C_.stageDays(db.etapas.starts, c.stage)})</h3>
    <div class="small muted">${pos ? `Te sobraron <b>${money(c.result)}</b>. Revisa que tus gastos estén al día y decide qué hacer con ese dinero.` : c.result < 0 ? `Quedó un faltante de <b>${money(-c.result)}</b>. Revisa que todo esté bien anotado.` : "Quedaste al ras. Revisa que tus gastos estén al día."}</div>
    <div class="acts">${pos ? `<button class="btn sm" data-act="carry" data-val="pasar">Pasarlo a esta etapa</button>${goal ? `<button class="btn sm sec2" data-act="carry" data-val="ahorrar">Ahorrarlo</button>` : ""}` : ""}<button class="btn sm sec2" data-act="carry" data-val="no">${pos ? "No, gracias" : "Entendido"}</button></div></div>`;
}
function etapasOverlay(first) {
  if ($("#etapas-ob")) return;
  const s = db.etapas.starts, two = s.length > 1;
  const back = document.createElement("div"); back.id = "etapas-ob"; back.className = "modal-back";
  back.innerHTML = `<div class="modal ob" role="dialog" aria-modal="true" aria-labelledby="ob-t">
    <h2 id="ob-t">${first ? "¿Cómo organizas tu mes?" : "Organización del mes"}</h2>
    <p>${first ? "Elige cómo cobras y pagas. Podrás cambiarlo en Ajustes." : "Cambia cómo se divide tu mes."}</p>
    <div class="types">
      <button type="button" class="chip ${two ? "" : "on"}" data-ob="1" aria-pressed="${!two}"><b>Mensual</b><small>Un solo periodo</small></button>
      <button type="button" class="chip ${two ? "on" : ""}" data-ob="2" aria-pressed="${two}"><b>Por etapas</b><small>Quincenal: dos periodos</small></button></div>
    <div id="ob-days" ${two ? "" : "hidden"}>
      <p class="small muted">¿En qué día del mes empieza cada etapa? Ej.: 1 y 16, o 30 y 16.</p>
      <div class="row"><div class="sp"><label class="lbl" for="ob-a">Etapa 1 desde el día</label><select class="field" id="ob-a">${dayOptions(s[0] || 1)}</select></div>
      <div class="sp"><label class="lbl" for="ob-b">Etapa 2 desde el día</label><select class="field" id="ob-b">${dayOptions(s[1] || 16)}</select></div></div></div>
    ${first ? "" : `<div class="modal-tip" id="ob-warn" hidden><b>Se borra el mes actual</b><span>Al cambiar la división se eliminan los ingresos, gastos y aportes de ahorro de ${label(nowKey())} y los recurrentes desde este mes, porque no se sabría en qué etapa va cada peso. Los meses anteriores no cambian. No hay respaldo.</span></div>
    <label class="opt" id="ob-conf" hidden><input type="checkbox" id="ob-ok"> <span>Entiendo que se borra el mes actual</span></label>`}
    <div class="err" id="ob-err" role="alert"></div>
    <div class="modal-acts">${first ? "" : `<button type="button" class="btn sec2" data-obact="cancel">Cancelar</button>`}<button type="button" class="btn" data-obact="save">${first ? "Continuar" : "Guardar"}</button></div></div>`;
  let two2 = two;
  const read = () => { const a = Number($("#ob-a").value), b = Number($("#ob-b").value); return two2 ? [a, b] : [1]; };
  const warn = () => {
    if (first) return;
    const n = C_.cleanEtapas({ starts: read() }).starts, o = db.etapas.starts;
    const changes = n.length > 1 && (n.length !== o.length || n.some((v, i) => v !== o[i])) && db.etapas.listo;
    $("#ob-warn").hidden = !changes; $("#ob-conf").hidden = !changes;
  };
  back.addEventListener("click", e => {
    const t = e.target.closest("[data-ob]"), a = e.target.closest("[data-obact]");
    if (t) { two2 = t.dataset.ob === "2"; back.querySelectorAll("[data-ob]").forEach(x => { const on = x === t; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); }); $("#ob-days").hidden = !two2; warn(); return; }
    if (!a) return;
    if (a.dataset.obact === "cancel") return back.remove();
    const starts = read(), n = C_.cleanEtapas({ starts }).starts;
    if (two2 && n.length < 2) { $("#ob-err").textContent = "Elige dos días distintos para las dos etapas."; return; }
    const o = db.etapas.starts, changes = db.etapas.listo && n.length > 1 && (n.length !== o.length || n.some((v, i) => v !== o[i]));
    if (changes && !$("#ob-ok").checked) { $("#ob-err").textContent = "Marca la casilla para confirmar que se borra el mes actual."; return; }
    const wiped = C_.setStages(db, n, nowKey());
    st.stage = undefined; st.form = null; save(); back.remove(); rerender();
    if (wiped) toast("Mes reorganizado. Se borraron los datos del mes actual.");
  });
  back.addEventListener("change", warn);
  document.body.appendChild(back);
}
/** Aviso en medio de la pantalla: el día antes de que cierre la etapa, y cuando hay un sobrante por decidir. */
function stageNotice() {
  if (nStages() < 2 || !db.etapas.listo || $("#etapas-ob") || $("#stage-msg") || st.page === "auth") return;
  const t = today(), tom = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1), cur = curStage();
  try { if (!localStorage.getItem("sf.tour")) return; } catch (e) { return; } // primero el tutorial
  const carry = C_.pendingCarry(db, t);
  let html = "", mark = "";
  if (carry) {
    const pos = carry.result > 0;
    mark = "c" + carry.key;
    html = `<h2>Cerró la etapa ${carry.stage + 1}</h2><p>${pos ? `Te sobraron <b>${money(carry.result)}</b>. ¿Quieres ahorrarlo y pasarlo a esta etapa? Se crea como ingreso "Sobrante de la etapa anterior".` : carry.result < 0 ? `Quedó un faltante de <b>${money(-carry.result)}</b>. Revisa que todo esté anotado.` : "Quedaste al ras en la etapa anterior."}</p>
      <div class="modal-acts">${pos ? `<button class="btn sec2" data-sm="no">Ahora no</button><button class="btn" data-sm="pasar">Sí, pasarlo</button>` : `<button class="btn" data-sm="no">Entendido</button>`}</div>`;
  } else if (C_.stageOfDay(db.etapas.starts, tom.getDate()) !== cur && (() => { const x = C_.monthData(db, nowKey(), cur); return x.income > 0 || x.obligations > 0; })()) {
    const d = C_.monthData(db, nowKey(), cur);
    mark = "d" + isoDate();
    html = `<h2>Mañana termina tu etapa ${cur + 1}</h2><p>Asegúrate de tener todos tus gastos al día. Ahora mismo te quedan <b>${money(d.result)}</b> en esta etapa.</p>
      <div class="modal-acts"><button class="btn sec2" data-sm="no">Más tarde</button><button class="btn" data-sm="gastos">Revisar gastos</button></div>`;
  }
  if (!html || ls.get("sf.aviso") === mark) return;
  const back = document.createElement("div"); back.id = "stage-msg"; back.className = "modal-back";
  back.innerHTML = `<div class="modal ob" role="dialog" aria-modal="true">${html}</div>`;
  back.addEventListener("click", e => {
    const a = e.target.closest("[data-sm]"); if (!a && e.target !== back) return;
    ls.set("sf.aviso", mark); back.remove();
    if (a && a.dataset.sm === "pasar") { C_.resolveCarry(db, carry, true, t); save(); toast("Sobrante pasado a esta etapa."); rerender(); }
    else if (a && a.dataset.sm === "no" && carry) { C_.resolveCarry(db, carry, false, t); save(); rerender(); }
    else if (a && a.dataset.sm === "gastos") setHash("obligaciones");
  });
  document.body.appendChild(back);
}
function maybeOnboard() {
  if (!db.etapas.listo && (ready || sync.version > 0)) etapasOverlay(true);
}
const activeRecurring = (kind, month) => C_.activeRecurring(db, kind, month);
const history = (n = 18) => C_.history(db, nowKey(), n);
const status = C_.status, ratioOf = C_.ratioOf;
const streakInfo = () => C_.streakInfo(db, nowKey());
const streakDays = count => C_.streakDays(count, today());
const alertsOf = (d, ratio) => C_.alertsOf(d, ratio, S().alert_threshold, S().currency);

let toastTimer = null;
function toast(text) {
  let el = $("#toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
  el.textContent = text; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

/* ---------- estado de la interfaz ---------- */
const st = { page: "inicio", month: nowKey(), form: null, confirm: null };
const PAGES = { auth: 0, inicio: 0, ingresos: 0, obligaciones: 0, historial: 0, mas: 0, rachas: 1, proyeccion: 1, objetivos: 1, sugerencias: 1, juego: 1, ajustes: 1 };
const WITH_MONTH = new Set(["inicio", "ingresos", "obligaciones", "proyeccion"]);
const $ = (s, el = document) => el.querySelector(s);
const IC = {
  home: '<path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  income: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18M16 15h2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  more: '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>',
  chev: '<path d="M9 6l6 6-6 6"/>', back: '<path d="M15 6l-6 6 6 6"/>',
  flame: '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 013-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 01-3 3H3"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  google: '<path d="M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5a4.3 4.3 0 0 1-1.9 2.8v2.3h3A9 9 0 0 0 21 12.2z"/><path d="M12 21a8.9 8.9 0 0 0 6.1-2.2l-3-2.3a5.6 5.6 0 0 1-8.3-2.9H3.7v2.4A9 9 0 0 0 12 21z"/><path d="M6.8 13.6a5.4 5.4 0 0 1 0-3.4V7.8H3.7a9 9 0 0 0 0 8.2z"/><path d="M12 6.6a4.9 4.9 0 0 1 3.4 1.3l2.6-2.6A8.7 8.7 0 0 0 12 3a9 9 0 0 0-8.3 4.8l3.1 2.4A5.4 5.4 0 0 1 12 6.6z"/>',
};
const ico = n => `<svg viewBox="0 0 24 24">${IC[n]}</svg>`;
const img = (n, cls = "", alt = "") => `<img src="assets/${n}.webp" class="${cls}" alt="${alt}" decoding="async">`;

function setHash(p) { if (location.hash !== "#/" + p) location.hash = "#/" + p; else render(); }
function route() {
  const p = (location.hash.replace("#/", "") || "inicio");
  st.page = needsLogin() ? "auth" : (p in PAGES && p !== "auth" ? p : "inicio"); st.enter = true;
  if (st.page !== "auth") trackEvent("pantalla", st.page); st.form = null; st.confirm = null; render(); window.scrollTo(0, 0); }

/* ---------- vistas ---------- */
function secTitle(title, sub, art) {
  return `<div class="sec"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>${art ? img(art, "", "") : ""}</div>`;
}
const kpi = (l, v, c = "var(--text)") => `<div class="kpi"><small>${l}</small><b style="color:${c}">${v}</b></div>`;
const bar = (ratio, color) => `<div class="bar"><i data-w="${Math.max(0, Math.min(ratio, 1))}" style="--c:${color}"></i></div>`;
const backBtn = () => `<button class="back" data-act="go" data-to="mas">${ico("back")} Más</button>`;

function viewInicio() {
  const d = viewData(), ratio = ratioOf(d), has = d.income > 0 || d.obligations > 0;
  const state = has ? status(d.result) : "SIN DATOS";
  const accent = state === "POSITIVO" ? C.green : state === "NEGATIVO" ? C.red : C.blue;
  const art = { POSITIVO: "estado_sobra_dinero", NEGATIVO: "estado_falta_dinero", NEUTRO: "estado_al_ras", "SIN DATOS": "estado_sin_datos" }[state];
  const cap = { POSITIVO: ["+" + money(d.result), "Te sobró dinero"], NEGATIVO: ["-" + money(Math.abs(d.result)), "Te faltó dinero"], NEUTRO: [money(0), "Estás al ras"], "SIN DATOS": [money(0), "Sin datos aún"] }[state];
  const [sState, sCount] = streakInfo(), days = streakDays(sCount), found = alertsOf(d, ratio);
  const R = 88, CIRC = 2 * Math.PI * R;
  const first = ACC.user && ACC.user.nombre ? esc(ACC.user.nombre.split(" ")[0]) : "";
  const vs = viewStage();
  return `<section class="page">
  ${first ? `<div class="hello"><span>Hola, <b>${first}</b></span><small>${vs === null || vs === undefined ? "Así va tu mes." : "Así va tu " + stageName(vs).toLowerCase().replace(" ·", " (") + ")."}</small></div>` : ""}
  ${stageTabs()}${carryCard()}
  <div class="hero" style="--c:${accent}">
    <svg class="ring" viewBox="0 0 200 200"><circle class="ring-track" cx="100" cy="100" r="${R}"/>
      <circle class="ring-prog" cx="100" cy="100" r="${R}" transform="rotate(-90 100 100)" stroke-dasharray="${CIRC}" stroke-dashoffset="${CIRC}" data-ring="${ratio}" data-circ="${CIRC}"/></svg>
    <div class="glow"></div>
    <div class="art">${stateImg(STATE_KEY[state] || "alras", art, "", "Estado financiero")}</div>
    <div class="plaque"><small>${vs === null || vs === undefined ? "RESULTADO DEL MES" : "RESULTADO DE LA ETAPA " + (vs + 1)}</small><b>${cap[0]}</b><span>${cap[1]}</span></div>
  </div>
  <div class="pill">${ico("flame")}<div><b>Racha: ${days} día${days === 1 ? "" : "s"}</b><small>${days ? "¡Sigue así!" : "¡Tú puedes lograrlo!"}</small></div></div>

  <div class="card flat"><div class="row"><div class="tile-ico" style="--c:${C.green};--bg-c:var(--green-dark)">${ico("income")}</div>
    <div><div class="small muted">Ingresos totales</div><div class="big">${money(d.income)}</div></div></div>
    <div style="--c:${C.green};margin-top:6px"><div class="list-dot"><span>Fijo mensual</span><b>${money(d.fixed_total)}</b></div><div class="list-dot"><span>Adicionales</span><b>${money(d.extra_total)}</b></div></div></div>

  <div class="card flat"><div class="row"><div class="tile-ico" style="--c:${C.red};--bg-c:var(--red-dark)">${ico("wallet")}</div>
    <div><div class="small muted">Obligaciones totales</div><div class="big">${money(d.obligations)}</div></div></div>
    <div style="--c:${C.red};margin-top:6px"><div class="list-dot"><span>Recurrentes</span><b>${money(d.rec_total)}</b></div><div class="list-dot"><span>Puntuales</span><b>${money(d.one_total)}</b></div>${d.ahorro ? `<div class="list-dot"><span>Ahorro</span><b>${money(d.ahorro)}</b></div>` : ""}</div></div>

  <div class="card"><div class="row"><div class="tile-ico" style="--c:var(--purple);--bg-c:var(--purple-dark)">${ico("bell")}</div>
    <div class="sp"><b>Alertas</b><div class="small muted">${found.length ? found[0] : "Todo en orden por ahora."}</div></div></div>
    ${has ? `<div style="margin-top:10px">${bar(ratio, ratio >= S().alert_threshold / 100 ? C.red : C.green)}<div class="small muted" style="margin-top:6px">${Math.round(ratio * 100)}% de tus ingresos comprometidos</div></div>` : ""}</div>

  <div class="grid2">
    <button class="card link" data-act="go" data-to="rachas" style="margin:0"><div class="tile-ico" style="--c:#FF5A6E;--bg-c:var(--red-dark)">${ico("flame")}</div><div><b>Rachas</b><div class="small muted">${sCount >= 3 ? sCount + " meses" : "Sin racha activa"}</div></div></button>
    <button class="card link" data-act="go" data-to="objetivos" style="margin:0"><div class="tile-ico" style="--c:${C.green};--bg-c:var(--green-dark)">${ico("income")}</div><div><b>Ahorro</b><div class="small muted">Tus objetivos</div></div></button>
  </div></section>`;
}

function recCard(rec, kind, recurrent, total, color) {
  const pct = total ? Math.round(rec.amount / total * 100) : 0;
  const conf = st.confirm && st.confirm.id === rec.id && st.confirm.kind === kind;
  const acts = conf
    ? (recurrent
      ? `<div class="small muted" style="width:100%">¿Desde cuándo quieres quitarlo? Los meses anteriores no cambian.</div><button class="btn sm sec2" data-act="confirm-no">Cancelar</button><button class="btn sm danger" data-act="confirm-yes" data-from="next">Desde el próximo mes</button><button class="btn sm danger" data-act="confirm-yes" data-from="now">Desde este mes</button>`
      : `<div class="small muted" style="width:100%">Se eliminará de este mes. ¿Continuar?</div><button class="btn sm sec2" data-act="confirm-no">Cancelar</button><button class="btn sm danger" data-act="confirm-yes">Sí, eliminar</button>`)
    : recurrent
      ? `<button class="btn sm sec2" data-act="edit-rec" data-kind="${kind}" data-id="${rec.id}">Editar próximo mes</button><button class="btn sm danger" data-act="ask" data-kind="${kind}" data-id="${rec.id}" data-rec="1">Quitar</button>`
      : `<button class="btn sm danger" data-act="ask" data-kind="${kind}" data-id="${rec.id}" data-rec="0">Eliminar</button>`;
  const endTag = recurrent && rec.end ? (rec.end === st.month ? ` <span class="tag">Termina este mes</span>` : ` <span class="tag">Hasta ${label(rec.end)}</span>`) : "";
  const editing = st.form && st.form.mode === "edit" && st.form.id === rec.id && st.form.kind === kind;
  return `<div class="card rec flat" style="--c:${color}"><div class="row"><div class="sp"><div class="t">${esc(rec.concept)}${endTag}</div><div class="small muted">${pct}% del total${nStages() > 1 ? ` · Etapa ${C_.stageOfDay(db.etapas.starts, rec.day || 1) + 1}` : ""}</div></div><div class="a">${money(rec.amount)}</div></div>
    ${editing ? formHtml(kind, color) : `<div class="acts">${acts}</div>`}</div>`;
}

/* Ideas rápidas para el concepto: un toque y se escribe solo. */
const IDEAS = {
  income: ["Sueldo", "Freelance", "Ventas", "Regalo", "Inversión", "Otro"],
  obligation: ["Arriendo", "Comida", "Transporte", "Servicios", "Ocio", "Deuda"],
};
const chip = (act, attrs, inner, on) => `<button type="button" class="chip${on ? " on" : ""}" data-act="${act}" ${attrs} aria-pressed="${on ? "true" : "false"}">${inner}</button>`;

function defaultDay() { return st.month === nowKey() ? today().getDate() : 1; }
function formHtml(kind, color) {
  const f = st.form, inc = kind === "income", edit = f.mode === "edit";
  const title = edit ? "Modificar movimiento" : inc ? "Nuevo ingreso" : "Nuevo gasto";
  const sub = edit ? `El cambio aplica desde ${label(nextM(st.month))}.` : inc ? "Registra el dinero que llega o llegará." : "Anótalo para tenerlo presente en tu mes.";
  const types = inc
    ? [["Fijo mensual", "repeat", "Fijo mensual", "Llega cada mes"], ["Adicional", "bolt", "Adicional", "Solo esta vez"]]
    : [["Recurrente", "repeat", "Recurrente", "Se repite cada mes"], ["Puntual", "bolt", "Puntual", "Solo esta vez"]];
  const months = [`<option value="">Sin fin (indefinido)</option>`, ...Array.from({ length: 24 }, (_, i) => `<option value="${i + 1}">${i + 1} ${i ? "meses" : "mes"}</option>`)].join("");
  return `<div class="form fun" style="--c:${color}">
    <div class="fun-head"><span class="fun-emoji" aria-hidden="true">${ico(inc ? "income" : "wallet")}</span><div><h4>${title}</h4><p>${sub}</p></div></div>
    ${edit ? "" : `<div class="chips" aria-label="Ideas rápidas">${IDEAS[kind].map(t => chip("chip-concept", `data-val="${t}"`, t)).join("")}</div>`}
    <label class="lbl" for="f-concept">Concepto</label>
    <input class="field" id="f-concept" maxlength="60" placeholder="${inc ? "Ej. Pago de la quincena" : "Ej. Recibo de la luz"}" value="${edit ? esc(f.concept) : ""}" autocomplete="off">
    <label class="lbl" for="f-amount">Valor</label>
    <div class="money"><span aria-hidden="true">$</span><input class="field" id="f-amount" placeholder="0" inputmode="decimal" value="${edit ? esc(f.amount) : ""}" autocomplete="off"></div>
    <div class="preview" id="f-preview" aria-live="polite"></div>
    ${nStages() > 1 ? (() => { const cur = edit ? C_.stageOfDay(db.etapas.starts, f.day) : C_.stageOfDay(db.etapas.starts, defaultDay()); return `<div class="lbl">Etapa en que ${inc ? "llega" : "se paga"}</div><input type="hidden" id="f-day" value="${db.etapas.starts[cur]}"><div class="chips">${db.etapas.starts.map((d, i) => chip("chip-stage", `data-val="${d}"`, `Etapa ${i + 1} · ${C_.stageDays(db.etapas.starts, i)}`, i === cur)).join("")}</div>`; })() : ""}
    ${edit ? "" : `<input type="hidden" id="f-type" value="${types[0][0]}"><input type="hidden" id="f-start" value="Mes actual">
    <div class="lbl">Frecuencia</div>
    <div class="types">${types.map(([v, ic, t, d], i) => chip("chip-type", `data-val="${v}"`, `<span class="big-e">${ico(ic)}</span><b>${t}</b><small>${d}</small>`, i === 0)).join("")}</div>
    <div id="f-rec">
      <div class="lbl">Desde cuándo</div>
      <div class="chips">${chip("chip-start", 'data-val="Mes actual"', "Este mes", true)}${chip("chip-start", 'data-val="Mes siguiente"', "El próximo mes", false)}</div>
      <label class="lbl" for="f-dur">Duración</label>
      <select class="field" id="f-dur" aria-label="Duración en meses">${months}</select>
    </div>`}
    <div class="err" id="f-err" role="alert"></div>
    <div class="row"><button class="btn sec2" data-act="form-cancel">Cancelar</button><button class="btn fun-save" data-act="form-save" data-kind="${kind}">${edit ? "Guardar cambios" : inc ? "Guardar ingreso" : "Guardar gasto"}</button></div></div>`;
}

/** Confeti sutil al guardar: puntos de color que suben y se desvanecen. */
function burst(kind) {
  if (C_.animLevel(S().animations) < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const colors = kind === "income" ? ["var(--green)", "var(--blue)", "var(--purple)"] : ["var(--red)", "var(--amber)", "var(--purple)"];
  const box = document.createElement("div"); box.className = "burst"; box.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 16; i++) {
    const el = document.createElement("span");
    el.style.background = colors[i % colors.length];
    el.style.setProperty("--dx", `${Math.round((Math.random() - 0.5) * 240)}px`);
    el.style.setProperty("--dy", `${-80 - Math.round(Math.random() * 150)}px`);
    el.style.setProperty("--r", `${Math.round((Math.random() - 0.5) * 200)}deg`);
    el.style.animationDelay = `${Math.round(Math.random() * 100)}ms`;
    box.appendChild(el);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 1200);
}

function viewRecords(kind) {
  const inc = kind === "income", d = monthData(st.month), color = inc ? C.green : C.red;
  const total = inc ? d.income : d.obligations, a = inc ? d.fixed_total : d.rec_total, b = inc ? d.extra_total : d.one_total;
  const n1 = inc ? "Fijos mensuales" : "Recurrentes", n2 = inc ? "Adicionales" : "Puntuales";
  const share = total ? a / total : 0;
  const adding = st.form && st.form.mode === "add" && st.form.kind === kind;
  const lists = [[n1, inc ? d.fixed : d.recurring, true], [n2, inc ? d.extras : d.oneoffs, false]];
  return `<section class="page">${secTitle(inc ? "Ingresos" : "Obligaciones", "Administra tus movimientos. Editar un recurrente aplica desde el próximo mes; al quitarlo eliges desde cuándo.", inc ? "seccion_ingresos" : "seccion_obligaciones")}
  <div class="kpis">${kpi("Total del mes", money(total), color)}${kpi(n1, money(a))}${kpi(n2, money(b))}</div>
  <div class="card flat"><div class="row"><h3 class="sp" style="margin:0">Composición del mes</h3><b class="small">${total ? `${Math.round(share * 100)}% · ${Math.round((1 - share) * 100)}%` : "Sin movimientos"}</b></div><div style="margin-top:10px">${bar(total ? share : 0, color)}</div></div>
  <button class="btn block ${adding ? "sec2" : ""}" data-act="add" data-kind="${kind}">${adding ? "✕  Cerrar formulario" : "+  Agregar " + (inc ? "ingreso" : "gasto u obligación")}</button>
  ${adding ? formHtml(kind, color) : ""}
  ${lists.map(([name, recs, recurrent]) => `<div class="heading">${name}</div>${recs.length ? recs.map(r => recCard(r, kind, recurrent, total, color)).join("") : '<div class="card empty flat">Sin registros en este periodo.</div>'}`).join("")}
  </section>`;
}

function chartSvg(rows) {
  const W = 360, H = 170, pl = 6, pr = 6, pt = 8, pb = 24, top = Math.max(1, ...rows.map(r => Math.max(r[1], r[2])));
  const slot = (W - pl - pr) / rows.length, bw = slot * 0.26, base = H - pb, ph = base - pt;
  let g = "";
  for (let i = 0; i < 4; i++) g += `<line x1="${pl}" x2="${W - pr}" y1="${pt + ph * i / 3}" y2="${pt + ph * i / 3}" style="stroke:var(--border-soft)"/>`;
  rows.forEach(([k, inc, obl], i) => {
    const cx = pl + slot * (i + .5);
    [[-bw * .55, inc, C.green], [bw * .55, obl, C.red]].forEach(([o, v, c]) => { if (v > 0) { const h = Math.max(ph * v / top, 3); g += `<rect x="${cx + o - bw / 2}" y="${base - h}" width="${bw}" height="${h}" rx="2.5" style="fill:${c}"/>`; } });
    g += `<text x="${cx}" y="${H - 7}" text-anchor="middle" font-size="9" style="fill:var(--muted)">${ABBR[parts(k)[1] - 1].replace(".", "")}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="stroke:none" role="img" aria-label="Ingresos y obligaciones de los últimos 12 meses">${g}</svg>`;
}

function viewHistorial() {
  const rows = history(24), recent = rows.slice(-12);
  const items = rows.slice().reverse().map(([k, inc, obl, res]) => {
    const has = inc || obl, state = has ? status(res) : "NEUTRO", c = state === "POSITIVO" ? C.green : state === "NEGATIVO" ? C.red : C.blue;
    const arrow = state === "POSITIVO" ? "▲ " : state === "NEGATIVO" ? "▼ " : "● ";
    return `<div class="card flat hist" style="${has ? "" : "opacity:.5"}"><span class="m">${label(k)}</span><span class="r" style="color:${has ? c : "var(--dim)"}">${has ? arrow + money(res) : "—"}</span>
      ${has ? `<span class="sub"><span class="green">Ingresos ${money(inc)}</span><span class="red">Obligaciones ${money(obl)}</span></span>` : ""}</div>`;
  }).join("");
  return `<section class="page">${secTitle("Historial", "Evolución de tus ingresos, obligaciones y resultado mensual.", "seccion_historial")}
  <div class="card flat"><div class="row"><h3 class="sp" style="margin:0">Últimos 12 meses</h3><div class="legend"><span><i style="background:${C.green}"></i>Ingresos</span><span><i style="background:${C.red}"></i>Obligaciones</span></div></div>${chartSvg(recent)}</div>
  ${items}</section>`;
}

function viewMas() {
  const items = [["rachas", "racha_al_ras", "Rachas", "Meses seguidos con el mismo resultado"], ["proyeccion", "seccion_proyeccion", "Proyección", "Anticipa el resultado del mes"], ["objetivos", "seccion_objetivos", "Objetivos de ahorro", "Metas y aportes"], ["sugerencias", "seccion_objetivos", "Buzón de sugerencias", "Cuéntanos qué mejorar o qué falla"], ["juego", "seccion_juego", "Mini juego", "Un reto para tu criterio financiero"], ["ajustes", "seccion_ajustes", "Configuración", "Moneda, alertas y más"]];
  return `<section class="page">${secTitle("Más", "Todas las secciones de SpiderFinance.")}
  ${items.map(([to, a, t, s]) => `<button class="card link" data-act="go" data-to="${to}">${img(a)}<div><b>${t}</b><div class="small muted">${s}</div></div>${ico("chev").replace("<svg", '<svg class="chev"')}</button>`).join("")}</section>`;
}

function viewRachas() {
  const [state, count] = streakInfo();
  const pretty = { POSITIVO: "Te sobró dinero", NEGATIVO: "Te faltó dinero", NEUTRO: "Estás al ras", "SIN DATOS": "Sin datos" }[state];
  const art = { POSITIVO: "racha_sobra_dinero", NEGATIVO: "racha_falta_dinero" }[state] || "racha_al_ras";
  const c = state === "NEGATIVO" ? C.red : state === "POSITIVO" ? C.green : C.blue;
  return `<section class="page">${backBtn()}${secTitle("Rachas", "Mantén el mismo resultado durante tres meses consecutivos para activar una racha.")}
  <div class="card flat center" style="--c:${c}"><div class="small muted" style="letter-spacing:.08em">RACHA ACTUAL</div>${stateImg(STATE_KEY[state] || "alras", art, "streak-art")}
    <div class="big">${pretty}</div>
    <div class="steps">${[0, 1, 2].map(i => `<div class="step ${i < Math.min(count, 3) ? "on" : ""}">${i < Math.min(count, 3) ? "✓" : i + 1}</div>`).join("")}</div>
    ${bar(Math.min(count, 3) / 3, c)}
    <div class="small" style="margin-top:8px;color:${c};font-weight:700">${count} mes(es) consecutivos · ${count >= 3 ? "¡Racha activa!" : "faltan " + (3 - count) + " para la racha"}</div></div>
  <div class="kpis">${kpi("Meses seguidos", count, c)}${kpi("Días de racha", streakDays(count))}${kpi("Meta", "3 meses")}</div></section>`;
}

function viewProyeccion() {
  const d = monthData(st.month), ratio = ratioOf(d), has = d.income > 0 || d.obligations > 0, lim = S().alert_threshold / 100;
  const col = ratio >= lim ? C.red : ratio >= lim - .2 ? C.amber : C.green, found = alertsOf(d, ratio);
  const note = !has ? "Aún no hay datos en este periodo. Agrega ingresos y obligaciones para ver la proyección." : found.length ? "⚠ " + found[0] : "Todo en orden: tus obligaciones están por debajo del límite recomendado.";
  const rc = d.result > .005 ? C.green : d.result < -.005 ? C.red : C.blue;
  return `<section class="page">${backBtn()}${secTitle("Proyección", "Estimación con tus ingresos y obligaciones del periodo seleccionado.", "seccion_proyeccion")}
  <div class="kpis">${kpi("Ingresos", money(d.income), C.green)}${kpi("Obligaciones", money(d.obligations), C.red)}${kpi("Resultado", money(d.result), rc)}</div>
  <div class="card flat"><div class="row"><h3 class="sp" style="margin:0">Ingresos comprometidos</h3><b class="big" style="color:${has ? col : "var(--muted)"};font-size:22px">${has ? Math.round(ratio * 100) + "%" : "—"}</b></div>
    <div style="margin:10px 0">${bar(has ? ratio : 0, col)}</div><div class="small">${note}</div>
    <div class="small dim" style="margin-top:8px">La proyección no crea ni modifica registros.</div></div></section>`;
}

const GOAL_IDEAS = ["Viaje", "Emergencias", "Celular", "Moto", "Estudios", "Casa"];
const nextKey = () => nextM(nowKey());
const fixedIncomes = (month = nowKey()) => activeRecurring("income", month);
const monthsText = (n, extra) => n === null ? "Activa un descuento automático para calcular cuánto falta." : n === 0 ? "¡Ya alcanzas la meta!" : `${extra ? "Con este aporte llegarías" : "Llegarías"} en ${n} ${n === 1 ? "mes" : "meses"}.`;
function goalInfo(g) {
  const saved = C_.goalSaved(db, g), monthly = C_.autoAmountIn(db, g, nowKey()), rule = C_.currentRule(g, nowKey());
  return { saved, monthly, rule, months: C_.monthsToGoal(g.target, saved, monthly) };
}
function incomeSelect(id, selected) {
  const list = fixedIncomes();
  return list.length ? `<select class="field" id="${id}">${list.map(i => `<option value="${i.id}" ${i.id === selected ? "selected" : ""}>${esc(i.concept)} · ${money(i.amount)}</option>`).join("")}</select>`
    : `<div class="small muted">Para descontar solo necesitas un ingreso fijo (por ejemplo tu sueldo). Regístralo en Ingresos y vuelve aquí.</div>`;
}
function goalForm() {
  const f = st.form;
  const head = (emoji, title, sub) => `<div class="fun-head"><span class="fun-emoji" aria-hidden="true">${emoji}</span><div><h4>${title}</h4><p>${sub}</p></div></div>`;
  const money$ = (id, ph, val = "") => `<div class="money"><span aria-hidden="true">$</span><input class="field" id="${id}" placeholder="${ph}" value="${val}" inputmode="decimal" autocomplete="off"></div>`;
  const prev = `<div class="preview" id="f-preview" aria-live="polite"></div>`;
  const btns = (ok, label, id = "") => `<div class="row"><button class="btn sec2" data-act="form-cancel">Cancelar</button><button class="btn blue fun-save" data-act="${ok}" ${id ? `data-id="${id}"` : ""}>${label}</button></div>`;
  if (f.mode === "new") return `<div class="form fun" style="--c:${C.blue}">${head(ico("target"), "Nuevo objetivo", "Ponle nombre y define cuánto quieres ahorrar.")}
    <div class="chips" aria-label="Ideas rápidas">${GOAL_IDEAS.map(t => chip("chip-goal", `data-val="${t}"`, t)).join("")}</div>
    <label class="lbl" for="g-name">¿Para qué?</label><input class="field" id="g-name" maxlength="60" placeholder="Ej. Viaje a la costa" autocomplete="off">
    <label class="lbl" for="g-target">¿Cuánto necesitas?</label>${money$("g-target", "0")}${prev}
    <label class="lbl">¿Cómo vas a ahorrar?</label>
    <div class="chips">${chip("chip-how", 'data-val="manual"', "Aportes cuando quiera", !f.auto)}${chip("chip-how", 'data-val="auto"', "Descuento automático", f.auto)}</div>
    ${f.auto ? `<label class="lbl" for="g-inc">De qué ingreso fijo</label>${incomeSelect("g-inc")}
      <label class="lbl" for="g-auto">Cuánto por mes</label>${money$("g-auto", "0")}<div class="preview" id="a-preview" aria-live="polite"></div><div class="small muted" id="g-auto-prev"></div>` : ""}
    <div class="err" id="f-err" role="alert"></div>${btns("goal-save", "Crear objetivo")}</div>`;
  const g = db.goals.find(x => x.id === f.id); if (!g) return "";
  const info = goalInfo(g);
  if (f.mode === "contribute") return `<div class="form fun" style="--c:${C.blue}">${head(ico("income"), `Aportar a «${esc(g.name)}»`, `Faltan ${money(Math.max(g.target - info.saved, 0))}. Cuenta como gasto de este mes.`)}
    <label class="lbl" for="g-amount">¿Cuánto aportas?</label>${money$("g-amount", "0")}${prev}<div class="small muted" id="g-calc"></div><div class="err" id="f-err" role="alert"></div>${btns("goal-contribute", "Guardar aporte", g.id)}</div>`;
  if (f.mode === "withdraw") return `<div class="form fun" style="--c:${C.amber}">${head(ico("wallet"), `Retirar de «${esc(g.name)}»`, `Tienes ${money(info.saved)} ahorrados. Lo que retires vuelve a tu resultado del mes.`)}
    <label class="lbl" for="g-amount">¿Cuánto retiras?</label>${money$("g-amount", "0")}${prev}<div class="err" id="f-err" role="alert"></div>${btns("goal-withdraw", "Retirar", g.id)}</div>`;
  if (f.mode === "auto") {
    const cur = info.rule;
    return `<div class="form fun" style="--c:${C.green}">${head(ico("repeat"), `Descuento automático · «${esc(g.name)}»`, "Se aparta cada mes de un ingreso fijo. Cuenta como gasto y baja tu resultado del mes.")}
    <label class="lbl" for="g-inc">De qué ingreso fijo</label>${incomeSelect("g-inc", cur && cur.incomeId)}
    <label class="lbl" for="g-auto">Cuánto por mes</label>${money$("g-auto", "0", cur ? cur.amount : "")}<div class="preview" id="a-preview" aria-live="polite"></div><div class="small muted" id="g-auto-prev"></div>
    <label class="lbl">¿Desde cuándo?</label><div class="chips">${chip("chip-from", 'data-val="now"', "Este mes", f.from !== "next")}${chip("chip-from", 'data-val="next"', "Desde el próximo mes", f.from === "next")}</div>
    <div class="err" id="f-err" role="alert"></div>
    <div class="row"><button class="btn sec2" data-act="form-cancel">Cancelar</button>${cur ? `<button class="btn sec2" data-act="goal-auto-stop" data-id="${g.id}">Quitar descuento</button>` : ""}<button class="btn blue fun-save" data-act="goal-auto-save" data-id="${g.id}">Guardar</button></div></div>`;
  }
  return `<div class="form fun" style="--c:${C.red}">${head(ico("trash"), `Eliminar «${esc(g.name)}»`, "El objetivo dejará de mostrarse y el descuento automático se detiene.")}
    <div class="row"><button class="btn sec2" data-act="form-cancel">Cancelar</button><button class="btn danger" data-act="goal-delete" data-id="${g.id}">Sí, eliminar</button></div></div>`;
}

function viewObjetivos() {
  const goals = db.goals.filter(g => g.active !== false).slice().reverse(), infos = new Map(goals.map(g => [g.id, goalInfo(g)]));
  const saved = goals.reduce((t, g) => t + infos.get(g.id).saved, 0), target = goals.reduce((t, g) => t + g.target, 0), creating = st.form && st.form.mode === "new";
  return `<section class="page">${backBtn()}${secTitle("Objetivos de ahorro", "Ahorra a tu ritmo: aportes libres o un descuento automático. Cuenta como gasto y baja tu resultado del mes.", "seccion_objetivos")}
  <div class="kpis">${kpi("Objetivos", goals.length)}${kpi("Ahorrado", money(saved), C.green)}${kpi("Progreso", (target ? Math.round(Math.min(saved / target, 1) * 100) : 0) + "%", C.blue)}</div>
  <button class="btn block ${creating ? "sec2" : ""}" data-act="goal-new">${creating ? "✕  Cerrar formulario" : "＋  Crear objetivo"}</button>
  ${creating ? goalForm() : ""}
  ${goals.length ? goals.map(g => {
    const info = infos.get(g.id), r = Math.max(0, Math.min(info.saved / g.target, 1)), done = r >= 1, c = done ? C.green : r < .5 ? C.blue : r < .8 ? C.amber : C.green, open = st.form && st.form.id === g.id;
    const inc = info.rule && activeRecurring("income", nowKey()).find(i => i.id === info.rule.incomeId);
    return `<div class="card flat" style="margin-top:10px"><div class="row"><div class="sp"><b style="color:${done ? C.green : "inherit"}">${done ? "✓ " : ""}${esc(g.name)}</b>
      <div class="small muted">${money(info.saved)} de ${money(g.target)}${done ? " · ¡Meta cumplida!" : " · faltan " + money(g.target - info.saved)}</div></div><b style="color:${c};font-size:18px">${Math.round(r * 100)}%</b></div>
      <div style="margin:10px 0">${bar(r, c)}</div>
      ${info.rule ? `<div class="small"><span class="tag">Automático</span> ${money(info.monthly)} al mes${inc ? " de " + esc(inc.concept) : ""}</div>` : ""}
      ${!done ? `<div class="small muted" style="margin-top:4px">${monthsText(info.months)}</div>` : ""}
      ${open ? goalForm() : `<div class="acts"><button class="btn sm" data-act="goal-contrib" data-id="${g.id}">＋ Aportar</button><button class="btn sm sec2" data-act="goal-withdraw-open" data-id="${g.id}">Retirar</button><button class="btn sm sec2" data-act="goal-auto" data-id="${g.id}">Automático</button><button class="btn sm sec2" data-act="goal-del" data-id="${g.id}">✕</button></div>`}</div>`;
  }).join("") : `<div class="card empty flat" style="margin-top:10px">Todavía no tienes objetivos de ahorro.<br>Crea el primero con el botón de arriba.</div>`}</section>`;
}

const SUG_TIPOS = [["sugerencia", "Sugerencia"], ["problema", "Algo falla"], ["otro", "Otro"]];
function viewSugerencias() {
  if (!ACC.user) return `<section class="page">${backBtn()}${secTitle("Buzón de sugerencias", "Inicia sesión para escribirnos.")}</section>`;
  return `<section class="page">${backBtn()}${secTitle("Buzón de sugerencias", "Cuéntanos qué mejorar o qué no funciona. Lo leemos.")}
  <div class="form fun" style="--c:${C.blue}">
    <div class="chips">${SUG_TIPOS.map(([v, t]) => chip("chip-sug", `data-val="${v}"`, t, (st.sugTipo || "sugerencia") === v)).join("")}</div>
    <label class="lbl" for="s-msg">Tu mensaje</label><textarea class="field" id="s-msg" rows="5" maxlength="1000" placeholder="Escribe aquí…"></textarea>
    <div class="err" id="f-err" role="alert"></div>
    <button class="btn blue block" data-act="sug-send" ${st.busy ? "disabled" : ""}>Enviar</button></div></section>`;
}

function viewJuego() {
  db.game = window.SFTrivia.normalize(db.game);
  if (!window.SFGame) return `<section class="page"><div class="card flat"><h3>El minijuego no cargó</h3><div class="small muted">Cierra la app por completo y ábrela de nuevo. Si sigue igual, borra los datos del sitio o actualiza la app.</div></div></section>`;
  return `<section class="page">${window.SFGame.view({ game: () => db.game, api: ACC.enabled && ACC.user ? ACC : null, save, rerender: keep => rerender(keep !== false), toast, back: backBtn })}</section>`;
}

/* ---------- cuenta: iniciar sesión / crear cuenta ---------- */
const needsLogin = () => ACC.enabled && !ACC.user;
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

function viewOlvide() {
  const step2 = st.resetStep === 2, busy = st.busy;
  return `<section class="page auth">
  <div class="auth-hero"><img src="assets/logo.png" alt="" width="84" height="84"><h1>Recupera tu cuenta</h1>
    <p>${step2 ? "Te enviamos un código de 6 dígitos. Escríbelo y elige tu nueva contraseña." : "Escribe tu correo y te enviamos un código para cambiar la contraseña."}</p></div>
  <form class="card flat" id="reset-form" novalidate>
    <label class="lbl" for="r-email">Correo</label>
    <input class="field" id="r-email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" value="${esc(st.resetEmail || "")}" ${step2 ? "readonly" : ""} required>
    ${step2 ? `<label class="lbl" for="r-code">Código</label>
    <input class="field" id="r-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Aquí va tu código de recuperación" required>
    <label class="lbl" for="r-pass">Nueva contraseña</label>
    <div class="pass"><input class="field" id="r-pass" type="password" autocomplete="new-password" minlength="8" maxlength="72" required>
      <button type="button" class="eye" data-act="toggle-pass" aria-label="Mostrar contraseña">${ico("eye")}</button></div>
    <div class="small muted">Mínimo 8 caracteres. El código vale 15 minutos. Si no llega, mira en spam.</div>` : ""}
    <div class="err" id="a-err" role="alert">${esc(st.authNotice || "")}</div>
    <button class="btn block" type="submit" ${busy ? "disabled" : ""}>${busy ? "Un momento…" : step2 ? "Cambiar contraseña" : "Enviar código"}</button>
    ${step2 ? `<button type="button" class="btn block sec2" data-act="reset-resend" ${busy ? "disabled" : ""}>Enviar otro código</button>` : ""}
  </form>
  <p class="legal"><button type="button" class="linkbtn" data-act="auth-mode" data-mode="login">← Volver a iniciar sesión</button></p>
  </section>`;
}

function viewVerificar() {
  const busy = st.busy;
  return `<section class="page auth">
  <div class="auth-hero"><img src="assets/logo.png" alt="" width="84" height="84"><h1>Confirma tu correo</h1>
    <p>Te enviamos un código de 6 dígitos a <b>${esc(st.verifyEmail || "")}</b>. Escríbelo para terminar de crear tu cuenta.</p></div>
  <form class="card flat" id="verify-form" novalidate>
    <label class="lbl" for="v-code">Código</label>
    <input class="field" id="v-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Aquí va tu código de verificación" required>
    <div class="small muted">Vale 15 minutos. Si no llega, mira en spam. Si el correo está mal escrito, vuelve atrás y regístrate de nuevo.</div>
    <button class="btn block" type="submit" ${busy ? "disabled" : ""}>${busy ? "Un momento…" : "Confirmar"}</button>
    <button type="button" class="btn block sec2" data-act="verify-resend" ${busy ? "disabled" : ""}>Enviar otro código</button>
  </form>
  <p class="legal"><button type="button" class="linkbtn" data-act="auth-mode" data-mode="registro">← Corregir mi correo</button></p>
  </section>`;
}
function viewAuth() {
  if (st.authMode === "verificar") return viewVerificar();
  if (st.authMode === "olvide") return viewOlvide();
  const reg = st.authMode === "registro", busy = st.busy;
  return `<section class="page auth">
  <div class="auth-hero"><img src="assets/logo.png" alt="" width="84" height="84"><h1>SpiderFinance</h1>
    <p>${reg ? "Únete: guarda tus finanzas y míralas desde cualquier dispositivo." : "Qué bueno verte. Entra para ver cómo va tu mes."}</p></div>
  <div class="seg" role="tablist">
    <button role="tab" aria-selected="${!reg}" data-act="auth-mode" data-mode="login">Iniciar sesión</button>
    <button role="tab" aria-selected="${reg}" data-act="auth-mode" data-mode="registro">Regístrate</button>
  </div>
  <form class="card flat" id="auth-form" novalidate>
    ${reg ? `<label class="lbl" for="a-name">Nombre</label><input class="field" id="a-name" autocomplete="name" maxlength="80" required>` : ""}
    <label class="lbl" for="a-email">Correo</label>
    <input class="field" id="a-email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" required>
    <label class="lbl" for="a-pass">Contraseña</label>
    <div class="pass"><input class="field" id="a-pass" type="password" autocomplete="${reg ? "new-password" : "current-password"}" minlength="8" maxlength="72" required>
      <button type="button" class="eye" data-act="toggle-pass" aria-label="Mostrar contraseña">${ico("eye")}</button></div>
    ${reg ? `<div class="small muted">Mínimo 8 caracteres.</div>` : `<button type="button" class="linkbtn" data-act="auth-mode" data-mode="olvide">¿Olvidaste tu contraseña?</button>`}
    <div class="err" id="a-err" role="alert">${esc(st.authNotice || "")}</div>
    <button class="btn block" type="submit" ${busy ? "disabled" : ""}>${busy ? "Un momento…" : reg ? "Regístrate" : "Iniciar sesión"}</button>
  </form>
  ${ACC.googleClientId || isNative() ? `<div class="or"><span>o</span></div>
    ${isNative() ? `<button class="btn block sec2" data-act="google-native">${ico("google")} Continuar con Google</button>` : `<div id="gbtn" class="gbtn"></div>`}` : ""}
  <p class="legal">${reg ? "Al crear tu cuenta aceptas la" : "Consulta nuestra"} <a href="privacidad.html" target="_blank" rel="noopener">Política de privacidad</a>.</p>
  </section>`;
}

let gisLoading = null;
function mountGoogleButton() {
  const el = $("#gbtn"); if (!el || !ACC.googleClientId) return;
  gisLoading = gisLoading || new Promise((ok, bad) => {
    const sc = document.createElement("script"); sc.src = "https://accounts.google.com/gsi/client"; sc.async = true;
    sc.onload = ok; sc.onerror = bad; document.head.appendChild(sc);
  });
  gisLoading.then(() => {
    const target = $("#gbtn"); if (!target || !window.google) return;
    google.accounts.id.initialize({ client_id: ACC.googleClientId, callback: r => authRun(() => ACC.google(r.credential)) });
    google.accounts.id.renderButton(target, { theme: "filled_black", size: "large", shape: "pill", text: "continue_with", locale: "es", width: Math.min(360, target.clientWidth || 320) });
  }).catch(() => { const t = $("#gbtn"); if (t) t.innerHTML = '<div class="small muted center">No se pudo cargar el botón de Google. Revisa tu conexión.</div>'; });
}

/* Ventana emergente centrada con el error y cómo corregirlo. */
function authHelp(message, status, data) {
  const m = String(message || "").toLowerCase();
  if (data && data.codigo === "no_existe") return { t: "Esa cuenta no existe", tip: "No hay ninguna cuenta con ese correo. Revisa que esté bien escrito o crea una cuenta nueva con él.", extra: ["Crear cuenta", "registro"] };
  if (status === 0) return { t: "Sin conexión", tip: "Revisa que tengas internet o datos móviles y vuelve a intentarlo. Si sigue igual, el servidor puede estar apagado: prueba de nuevo en unos minutos." };
  if (status === 429) return { t: "Demasiados intentos", tip: "Por seguridad, espera unos minutos antes de intentarlo otra vez." };
  if (status === 403) return { t: "Cuenta bloqueada", tip: "Si crees que es un error, escribe a soporte y revisamos tu caso." };
  if (status === 401) return { t: "No pudimos iniciar sesión", tip: "Revisa que el correo esté bien escrito y que la contraseña tenga las mayúsculas y minúsculas correctas. Si no la recuerdas, puedes cambiarla.", extra: ["Recuperar contraseña", "olvide"] };
  if (status === 409) return { t: "Ese correo ya tiene cuenta", tip: "Inicia sesión con ese correo. Si olvidaste la contraseña, la puedes recuperar.", extra: ["Ir a iniciar sesión", "login"] };
  if (m.startsWith("escribe tu correo y tu contraseña")) return { t: "Faltan datos", tip: "Completa tu correo y tu contraseña para entrar." };
  if (m.includes("código")) return { t: "Código incorrecto", tip: "Escribe los 6 números del correo (mira también en spam). Si ya venció, pide otro código." };
  if (m.includes("contraseña")) return { t: "Revisa tu contraseña", tip: "Usa al menos 8 caracteres, mezcla letras y números y evita claves obvias como 12345678." };
  if (m.includes("nombre")) return { t: "Falta tu nombre", tip: "Escribe tu nombre (hasta 80 letras)." };
  if (m.includes("correo")) return { t: "Revisa tu correo", tip: "Escríbelo completo, por ejemplo nombre@gmail.com." };
  return { t: "Algo salió mal", tip: "Inténtalo de nuevo en un momento. Si se repite, avísanos desde el buzón de sugerencias." };
}
function showModal({ title, message, tip, extra }) {
  closeModal();
  const back = document.createElement("div"); back.id = "modal"; back.className = "modal-back";
  back.innerHTML = `<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="m-t" aria-describedby="m-d">
    <div class="modal-ico" aria-hidden="true">!</div><h2 id="m-t">${esc(title)}</h2><p id="m-d">${esc(message)}</p>
    ${tip ? `<div class="modal-tip"><b>Cómo solucionarlo</b><span>${esc(tip)}</span></div>` : ""}
    <div class="modal-acts">${extra ? `<button type="button" class="btn sec2" data-modal="extra">${esc(extra[0])}</button>` : ""}<button type="button" class="btn" data-modal="ok">Entendido</button></div></div>`;
  back.addEventListener("click", e => {
    const a = e.target.closest("[data-modal]");
    if (a && a.dataset.modal === "extra") { closeModal(); st.authMode = extra[1]; st.authNotice = ""; st.resetStep = 1; render(); }
    else if (a || e.target === back) closeModal();
  });
  document.body.appendChild(back);
  const ok = back.querySelector('[data-modal="ok"]'); if (ok) ok.focus();
}
function closeModal() { const m = $("#modal"); if (m) m.remove(); }
document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); });
function authFail(message, status, data) { const h = authHelp(message, status, data); showModal({ title: h.t, message, tip: h.tip, extra: h.extra }); }

/* Google dentro de la app instalada: usa el plugin nativo (Credential Manager de Android) y manda el ID token al servidor. */
let googleReady = false;
async function googleNative() {
  const SL = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SocialLogin;
  if (!SL || !ACC.googleClientId) { showModal({ title: "Google no está listo", message: "Esta versión de la app todavía no tiene Google configurado.", tip: "Entra con tu correo y contraseña. Si acabas de configurarlo, actualiza la app." }); return; }
  let idToken = "";
  try {
    if (!googleReady) { await SL.initialize({ google: { webClientId: ACC.googleClientId } }); googleReady = true; }
    const r = await SL.login({ provider: "google", options: {} });
    idToken = r && r.result && r.result.idToken;
    if (!idToken) throw new Error("sin token");
  } catch (e) {
    const msg = String((e && (e.message || e.code)) || e).toLowerCase();
    if (msg.includes("cancel")) return; // la persona cerró la ventana de Google: no es un error
    showModal({ title: "No pudimos entrar con Google", message: "Google no completó el inicio de sesión.",
      tip: msg.includes("28444") || msg.includes("developer") ? "La app aún no está autorizada en Google (llave o paquete no coinciden). Entra con correo y contraseña mientras se corrige." : "Revisa tu conexión y que tengas una cuenta de Google en el teléfono, y vuelve a intentarlo." });
    return;
  }
  authRun(() => ACC.google(idToken));
}

async function authRun(fn) {
  const keep = {}; ["a-name", "a-email", "r-code", "r-pass", "a-pass", "v-code"].forEach(i => { const el = $("#" + i); if (el) keep[i] = el.value; });
  const restore = () => { for (const i in keep) { const el = $("#" + i); if (el && !el.readOnly) el.value = keep[i]; } };
  st.busy = true; st.authNotice = ""; render(); restore();
  try {
    const r = await fn();
    if (r && r.pendiente) { // el servidor mandó un código al correo: falta confirmarlo antes de entrar
      st.busy = false; st.authMode = "verificar"; st.verifyEmail = r.email; render(); toast("Te enviamos un código. Revisa tu correo.");
      return;
    }
    st.busy = false;
    loadLocal();
    setHash("inicio");
    trackEvent("abrir");
    pull().then(loadAvisos);
  } catch (e) {
    st.busy = false;
    if (e.status === 403 && e.data && e.data.codigo === "sin_verificar") { st.authMode = "verificar"; st.verifyEmail = e.data.email; render(); toast("Falta confirmar tu correo. Te enviamos un código."); return; }
    render(); restore();
    authFail(e.message, e.status, e.data);
  }
}

/* ---------- imágenes de estado ---------- */
const packKey = () => "sf.pack." + (ACC.user ? ACC.user.id : "local");
const packPrefs = () => ls.get(packKey()) || {};
const myPacks = () => packPrefs().mine || (window.__packsMem && window.__packsMem[packKey()]) || [];
const globalPacks = () => (window.__globalPacks || ls.get("sf.packs.globales") || []);
const allPacks = () => [...PK.PACKS, ...globalPacks(), ...myPacks()];
const currentPack = () => allPacks().find(x => x.id === packPrefs().id) || PK.PACKS[0];
const SPIDER_ART = { sobra: "estado_sobra_dinero", alras: "estado_al_ras", falta: "estado_falta_dinero" };
/** Imagen de un estado según lo elegido; con Spider se usan los dibujos originales (`fallback`). */
function stateImg(key, fallback, cls = "", alt = "") {
  const pack = currentPack();
  return pack.img ? `<img src="${esc(pack.img[key])}" class="${cls}" alt="${alt}" decoding="async">` : img(fallback, cls, alt);
}
const STATE_KEY = { POSITIVO: "sobra", NEGATIVO: "falta" };
/** Pinta la app con el color del paquete. El estilo Moderno lo ignora (ver style.css). */
function applyPack() {
  const color = st.page === "auth" ? null : currentPack().color, el = document.documentElement;
  if (color) { el.dataset.pack = "1"; el.style.setProperty("--pa", color); }
  else { delete el.dataset.pack; el.style.removeProperty("--pa"); }
}
function choosePack(id) {
  ls.set(packKey(), { ...packPrefs(), id });
  trackEvent("abrir", "imagenes");
  rerender();
}

let draft = {}, draftName = "", draftFull = false; // lo que aún no se guarda
const MAX_MINE = 8;
const clearDraft = () => { draft = {}; draftName = ""; };
function packCard() {
  const cur = currentPack().id, mine = myPacks();
  const thumbs = pk => PK.STATES.map(([k]) => `<img src="${pk.img ? esc(pk.img[k]) : `assets/${SPIDER_ART[k]}.webp`}" alt="">`).join("");
  const ready = PK.STATES.every(([k]) => draft[k]);
  return `<div class="card flat"><h3>Imágenes de estado</h3>
    <div class="small muted" style="margin-bottom:10px">Elige cómo se ve tu estado. En el estilo Clásico los colores de la app se adaptan.</div>
    <div class="packs">${allPacks().map(pk => `<button type="button" class="pack" aria-pressed="${pk.id === cur}" data-act="pack" data-val="${pk.id}"><b>${esc(pk.name)}</b>${thumbs(pk)}</button>`).join("")}</div>
    ${mine.some(x => x.id === cur) ? `<div class="acts"><button class="btn sm sec2" data-act="pack-del">Borrar este paquete</button></div>` : ""}
    <div class="opt" style="margin-top:10px"><div><b>Agregar mis imágenes</b><small>Sube las 3. Se guardan solo en este teléfono.</small></div></div>
    <input class="field" id="pack-name" maxlength="20" placeholder="Nombre del paquete" aria-label="Nombre del paquete" value="${esc(draftName)}">
    <label class="opt"><div><b>Ver imagen completa</b><small>Márcalo antes de elegir una foto que no quieras recortar.</small></div><input type="checkbox" id="pack-full" ${draftFull ? "checked" : ""}></label>
    <div class="slots">${PK.STATES.map(([k, t]) => `<label class="slot"><span class="ph">${draft[k] ? `<img src="${esc(draft[k])}" alt="">` : "+"}</span>${t}<input type="file" accept="image/*" data-slot="${k}" aria-label="Imagen: ${t}"></label>`).join("")}</div>
    <div class="small muted">${ready ? "Listas. Toca Guardar para usarlas." : "Se necesitan las 3 imágenes para guardar."}</div>
    <div class="acts"><button class="btn sm" data-act="pack-save" ${ready ? "" : "disabled style=\"opacity:.45\""}>Guardar paquete</button></div></div>`;
}
const loadImage = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
const readFile = file => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); });
/** Deja la foto cuadrada y liviana. `full` la muestra entera, un poco arriba para que el letrero del resultado no la tape;
    si no, se recorta (las verticales, hacia arriba para no cortar la cabeza). */
async function shrink(file, full) {
  const im = await loadImage(await readFile(file)), w = im.naturalWidth, h = im.naturalHeight, side = Math.min(w, h);
  if (!side) throw new Error("vacía");
  const c = document.createElement("canvas"); c.width = c.height = Math.min(Math.max(w, h), 512);
  const n = c.width, g = c.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, n, n);
  if (full) {
    const k = Math.min(n * .9 / w, n * .74 / h);
    g.drawImage(im, (n - w * k) / 2, n * .04 + (n * .74 - h * k) / 2, w * k, h * k);
  } else g.drawImage(im, (w - side) / 2, (h - side) * .15, side, side, 0, 0, n, n);
  const webp = c.toDataURL("image/webp", .82);
  return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/jpeg", .85);
}
async function colorOf(images) {
  const c = document.createElement("canvas"); c.width = 48 * images.length; c.height = 48;
  const g = c.getContext("2d");
  (await Promise.all(images.map(loadImage))).forEach((im, i) => g.drawImage(im, i * 48, 0, 48, 48));
  return PK.accentFrom(g.getImageData(0, 0, c.width, c.height).data);
}
async function saveCustom() {
  if (!PK.STATES.every(([k]) => draft[k])) { toast("Se necesitan las 3 imágenes."); return; }
  const mine = myPacks();
  if (mine.length >= MAX_MINE) { toast("Ya tienes " + MAX_MINE + " paquetes. Borra uno para agregar otro."); return; }
  const images = Object.fromEntries(PK.STATES.map(([k]) => [k, draft[k]]));
  const pack = { id: "mio" + Date.now(), name: draftName.trim() || "Mis imágenes " + (mine.length + 1), img: images, color: await colorOf(Object.values(images)) };
  if (ACC.enabled && ACC.user) {
    try { const r = await ACC.addPaquete(pack.name, pack.color, images); pack.id = "s" + r.paquete.id; }
    catch (e) { toast(e.message || "No se pudo guardar en el servidor."); return; }
  }
  try { localStorage.setItem(packKey(), JSON.stringify({ id: pack.id, mine: [...mine, pack] })); }
  catch (e) { if (!(ACC.enabled && ACC.user)) { toast("No hay espacio en el teléfono para guardar las imágenes."); return; } }
  clearDraft(); rerender(); toast("¡Listo! Ya se ven tus imágenes.");
}
/** Con cuenta, los paquetes viven en el servidor: se traen al abrir la app y al iniciar sesión. */
async function syncPacks() {
  if (!ACC.enabled || !ACC.user) return;
  try {
    const r = await ACC.getPaquetes(), p = packPrefs();
    const mine = r.paquetes.map(x => ({ ...x, id: "s" + x.id }));
    window.__globalPacks = (r.globales || []).map(x => ({ ...x, id: "g" + x.id }));
    ls.set("sf.packs.globales", window.__globalPacks);
    const keep = allPacks().some(x => x.id === p.id) ? p.id : "spider";
    try { localStorage.setItem(packKey(), JSON.stringify({ id: keep, mine })); } catch (e) {}
    if (!window.__packsMem) window.__packsMem = {};
    window.__packsMem[packKey()] = mine;
  } catch (e) {}
}
async function deleteCustom() {
  const id = currentPack().id;
  if (ACC.enabled && ACC.user && String(id).startsWith("s")) { try { await ACC.delPaquete(id.slice(1)); } catch (e) { toast("No se pudo borrar en el servidor."); return; } }
  ls.set(packKey(), { id: "spider", mine: myPacks().filter(x => x.id !== id) });
  rerender();
}
document.addEventListener("input", e => { if (e.target.id === "pack-name") draftName = e.target.value; });
document.addEventListener("change", async e => {
  if (e.target.id === "pack-full") { draftFull = e.target.checked; return; }
  const slot = e.target.dataset && e.target.dataset.slot; if (!slot || !e.target.files[0]) return;
  try { draft[slot] = await shrink(e.target.files[0], draftFull); rerender(); }
  catch (x) { toast("No se pudo leer esa imagen. Prueba con JPG o PNG."); }
});

/* ---------- ajustes ---------- */
const SYNC_TXT = { ok: ["Sincronizado", "green"], pendiente: ["Cambios pendientes", "amber"], offline: ["Sin conexión: se enviará al volver", "amber"], error: ["No se pudo sincronizar", "red"] };
function syncLabel() {
  const k = sync.dirty && sync.state === "ok" ? "pendiente" : sync.state;
  return `<span class="${SYNC_TXT[k][1]}" id="sync-state">${SYNC_TXT[k][0]}</span>`;
}
function paintSync() { const el = $("#sync-state"); if (el) el.outerHTML = syncLabel(); }

function dangerStep(type, title, text, word, btn, extra = "") {
  return `<div class="danger-box"><b>${title}</b><p>${text}</p>${extra}
    ${word ? `<input class="field" id="confirm-word" autocomplete="off" autocapitalize="characters" placeholder="Escribe ${word}" aria-label="Escribe ${word} para confirmar">` : ""}
    <div class="err" id="d-err" role="alert"></div>
    <div class="acts"><button class="btn sm sec2" data-act="confirm-no">Cancelar</button><button class="btn sm danger" data-act="${type}">${btn}</button></div></div>`;
}

const ANIM_TXT = ["Todo quieto: sin movimientos.", "Suaves: barras y transiciones, sin adornos.", "Divertidas: movimiento y pequeñas celebraciones."];
const skin = () => { try { return localStorage.getItem("sf.skin") === "moderno" ? "moderno" : "clasico"; } catch (e) { return "clasico"; } };
function setSkin(k) {
  try { localStorage.setItem("sf.skin", k); } catch (e) {}
  document.documentElement.dataset.skin = k;
  setTheme(theme());
}
const skinTabs = () => `<div class="seg" role="tablist" aria-label="Estilo visual">
    <button type="button" role="tab" aria-selected="${skin() === "clasico"}" data-act="skin" data-val="clasico">Clásico</button>
    <button type="button" role="tab" aria-selected="${skin() === "moderno"}" data-act="skin" data-val="moderno">Moderno</button></div>`;
const theme = () => { try { return localStorage.getItem("sf.theme") === "light" ? "light" : "dark"; } catch (e) { return "dark"; } };
function setTheme(t) {
  try { localStorage.setItem("sf.theme", t); } catch (e) {}
  document.documentElement.dataset.theme = t;
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", skin() === "moderno" ? (t === "light" ? "#EEF0F4" : "#0B0B0D") : (t === "light" ? "#F4F7FB" : "#070A10"));
}
function applyAnim() {
  const lv = C_.animLevel(S().animations);
  document.body.classList.toggle("noanim", lv === 0);
  document.body.classList.toggle("softanim", lv === 1);
}

function viewAjustes() {
  const s = S(), u = ACC.user, c = st.confirm && st.confirm.type;
  const account = ACC.enabled && u ? `<div class="card flat"><h3>Cuenta</h3>
    <div class="opt"><div><b>${esc(u.nombre || "Sin nombre")}</b><small>${esc(u.email)}${u.google ? " · Google" : ""}${u.apple ? " · Apple" : ""}</small></div></div>
    <div class="opt"><div><b>Sincronización</b><small>${syncLabel()}</small></div><button class="btn sm sec2" data-act="sync-now">Sincronizar</button></div>
    ${c === "logout" ? dangerStep("logout-yes", "Hay cambios sin enviar", "Si cierras sesión ahora, los cambios que no se han sincronizado se perderán.", "", "Cerrar sesión igual")
      : `<div class="acts"><button class="btn sm sec2" data-act="logout">Cerrar sesión</button></div>`}</div>` : "";

  let wipe = `<div class="acts"><button class="btn sm danger" data-act="wipe1">Borrar todos los registros</button></div>`;
  if (c === "wipe1") wipe = dangerStep("wipe2", "¿Borrar todos los registros?", "Se eliminarán tus ingresos, obligaciones y objetivos" + (u ? " en todos tus dispositivos" : " de este teléfono") + ". Tus ajustes se conservan.", "", "Sí, continuar");
  if (c === "wipe2") wipe = dangerStep("wipe-yes", "Confirmación final", "Esta acción no se puede deshacer.", "BORRAR", "Borrar todo");

  let del = "";
  if (ACC.enabled && u) {
    del = `<div class="acts"><button class="btn sm danger" data-act="del1">Eliminar mi cuenta</button></div>`;
    if (c === "del1") del = dangerStep("del2", "¿Eliminar tu cuenta?", "Se borrarán tu cuenta y todos tus datos del servidor de forma permanente.", "", "Sí, continuar");
    if (c === "del2") del = dangerStep("del-yes", "Confirmación final", "No podrás recuperar la cuenta ni sus datos.", "ELIMINAR", "Eliminar cuenta",
      u.tienePassword ? `<input class="field" id="confirm-pass" type="password" autocomplete="current-password" placeholder="Tu contraseña" aria-label="Tu contraseña">` : "");
  }

  return `<section class="page">${backBtn()}${secTitle("Configuración", "Los cambios se aplican al instante y se guardan solos.", "seccion_ajustes")}
  ${account}
  <div class="card flat"><h3>Alertas</h3><div class="opt"><div><b>Umbral de alerta</b><small>Avisa cuando las obligaciones llegan a este porcentaje de tus ingresos.</small></div><b class="red" id="thr-val">${s.alert_threshold}%</b></div>
    <input type="range" id="thr" min="50" max="100" step="5" value="${s.alert_threshold}" aria-label="Umbral de alerta"></div>
  <div class="card flat"><h3>Formato</h3><div class="opt"><div><b>Símbolo de moneda</b><small>Ejemplo: ${money(1250000)}</small></div>
    <select class="field" id="cur" style="width:110px;margin:0" aria-label="Símbolo de moneda">${CURRENCIES.map(c => `<option ${c === s.currency ? "selected" : ""}>${c}</option>`).join("")}</select></div></div>
  <div class="card flat"><h3>Apariencia</h3>
    <div class="opt"><div><b>Estilo</b><small>Misma app, dos estilos. Cambia al instante.</small></div></div>
    ${skinTabs()}
    <div class="opt" style="margin-top:6px"><div><b>Modo</b><small>Noche viene activado hasta que lo cambies.</small></div></div>
    <div class="seg" role="tablist" aria-label="Modo de color">
      <button role="tab" aria-selected="${theme() === "dark"}" data-act="theme" data-val="dark">Noche</button>
      <button role="tab" aria-selected="${theme() === "light"}" data-act="theme" data-val="light">Día</button></div>
    <div class="opt" style="margin-top:14px"><div><b>Animaciones</b><small id="anim-txt">${ANIM_TXT[C_.animLevel(s.animations)]}</small></div></div>
    <input type="range" id="anim" min="0" max="2" step="1" value="${C_.animLevel(s.animations)}" aria-label="Nivel de animaciones">
    <div class="range-lbl"><span>Sin</span><span>Suaves</span><span>Divertidas</span></div></div>
  ${packCard()}
  <div class="card flat"><h3>Organización del mes</h3><div class="opt"><div><b>${nStages() > 1 ? "Por etapas" : "Mensual"}</b><small>${nStages() > 1 ? `Etapa 1: días ${C_.stageDays(db.etapas.starts, 0)} · Etapa 2: días ${C_.stageDays(db.etapas.starts, 1)}` : "Todo el mes en un solo periodo."}</small></div><button class="btn sm sec2" data-act="etapas">Cambiar</button></div></div>
  <div class="card flat"><h3>Comportamiento</h3>
    <div class="acts">${c === "reset" ? `<div class="small muted" style="width:100%">¿Volver los ajustes a sus valores originales? Tus registros no se modifican.</div><button class="btn sm sec2" data-act="confirm-no">Cancelar</button><button class="btn sm danger" data-act="reset-yes">Sí, restablecer</button>`
      : `<button class="btn sm sec2" data-act="reset">Restablecer ajustes</button>`}</div></div>
  <div class="card flat"><h3>Ayuda</h3><div class="opt"><div><b>Tutorial</b><small>Un recorrido corto por todas las funciones.</small></div><button class="btn sm sec2" data-act="tour">Ver tutorial</button></div></div>
  <div class="card flat"><h3>Tus datos</h3><div class="small muted">Borra todo para empezar de cero.</div>${wipe}</div>
  ${del ? `<div class="card flat"><h3>Eliminar cuenta</h3><div class="small muted">Cierra tu cuenta y borra todo lo que guardamos de ti.</div>${del}</div>` : ""}
  <div class="card flat"><h3>Acerca de</h3><div class="small muted">SpiderFinance v${VERSION}. ${ACC.enabled ? "Tus datos se guardan en este teléfono y en tu cuenta." : "Tus datos se guardan solo en este teléfono. Si borras los datos del sitio, se pierden."}
    <a href="privacidad.html" target="_blank" rel="noopener">Política de privacidad</a>.</div></div></section>`;
}

const VIEWS = { auth: viewAuth, inicio: viewInicio, ingresos: () => viewRecords("income"), obligaciones: () => viewRecords("obligation"), historial: viewHistorial, mas: viewMas, rachas: viewRachas, sugerencias: viewSugerencias, proyeccion: viewProyeccion, objetivos: viewObjetivos, juego: viewJuego, ajustes: viewAjustes };
const TABS = [["inicio", "Inicio", "home"], ["ingresos", "Ingresos", "income"], ["obligaciones", "Obligaciones", "wallet"], ["historial", "Historial", "clock"], ["mas", "Más", "more"]];

function render() {
  const auth = st.page === "auth";
  applyAnim();
  applyPack();
  if (st.page !== "ajustes") clearDraft();
  document.body.classList.toggle("is-auth", auth);
  $(".top").classList.toggle("nomonth", auth || !WITH_MONTH.has(st.page));
  $(".top").hidden = auth;
  $("#monthLabel").textContent = label(st.month);
  const group = PAGES[st.page] ? "mas" : st.page;
  $("#tabs").hidden = auth;
  $("#tabs").innerHTML = auth ? "" : `<div class="tabs-in">${TABS.map(([id, t, i]) => `<button class="tab ${id === group ? "on" : ""}" data-act="go" data-to="${id}" ${id === group ? 'aria-current="page"' : ""}>${ico(i)}<span>${t}</span></button>`).join("")}</div>`;
  const keep = window.scrollY;
  try { $("#view").innerHTML = VIEWS[st.page](); }
  catch (e) { // si una pantalla falla, se muestra el motivo en vez de quedarse sin responder
    console.error(e);
    $("#view").innerHTML = `<section class="page"><div class="card flat"><h3>No se pudo abrir esta pantalla</h3><div class="small muted">Toma una captura de este mensaje y envíasela a soporte.</div><pre class="small" style="white-space:pre-wrap;word-break:break-word;margin-top:8px">${esc(String(e && e.stack || e).slice(0, 600))}</pre><button class="btn" data-act="go" data-to="inicio">Volver al inicio</button></div></section>`;
  }
  const entering = st.enter; st.enter = false;
  $("#view").classList.toggle("enter", !!entering); // las animaciones de entrada solo al cambiar de pantalla o de mes
  if (entering && C_.animLevel(S().animations) === 2) countUp();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.querySelectorAll(".bar i[data-w]").forEach(el => { el.style.width = (parseFloat(el.dataset.w) * 100) + "%"; });
    document.querySelectorAll("[data-ring]").forEach(el => { const c = parseFloat(el.dataset.circ); el.style.strokeDashoffset = c * (1 - Math.max(parseFloat(el.dataset.ring), .02)); });
  }));
  if (st.keepScroll) { window.scrollTo(0, keep); st.keepScroll = false; }
  const first = $("#view .field"); if (first && st.form && st.focus) { first.focus({ preventScroll: false }); st.focus = false; }
  if (auth) mountGoogleButton();
  applyTypeState();
  if (!auth) { maybeOnboard(); stageNotice(); }
  if (!auth && st.page === "inicio" && db.etapas.listo) window.SFTour.maybe();
}
/** Los montos grandes suben desde cero al entrar a una pantalla (solo en nivel "Divertidas"). */
function countUp() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll(".plaque b, .kpi b, .card .big, .card .a, .card .row > b").forEach(el => {
    const t = el.textContent, m = /^([^\d]*)(\d{1,3}(?:\.\d{3})*)(\D*)$/.exec(t);
    if (!m || t.includes("%") || el.children.length) return;
    const target = Number(m[2].replace(/\./g, "")); if (!(target >= 100)) return;
    const t0 = performance.now(), dur = 650;
    const step = now => {
      const k = Math.min(1, (now - t0) / dur), v = Math.round(target * (1 - Math.pow(1 - k, 3)));
      el.textContent = m[1] + String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + m[3];
      if (k < 1) requestAnimationFrame(step); else el.textContent = t;
    };
    requestAnimationFrame(step);
  });
}
function rerender(keep = true) { if (st.page === "auth") return; st.keepScroll = keep; render(); }

/** Marca un chip como elegido y suelta los demás de su grupo. */
function pick(btn) {
  btn.parentElement.querySelectorAll(".chip").forEach(c => { const on = c === btn; c.classList.toggle("on", on); c.setAttribute("aria-pressed", String(on)); });
}
function applyTypeState() {
  const t = $("#f-type"); if (!t) return;
  const rec = ["Recurrente", "Fijo mensual"].includes(t.value);
  const w = $("#f-rec"); if (w) w.hidden = !rec; // inicio y duración solo aplican a lo que se repite
}

/* ---------- eventos ---------- */
const confirmWord = w => ($("#confirm-word") && $("#confirm-word").value.trim().toUpperCase()) === w;
const dErr = t => { const e = $("#d-err"); if (e) e.textContent = t; };

async function sendResetCode(email) {
  st.busy = true; st.authNotice = ""; render();
  try { await ACC.forgot(email); st.resetEmail = email; st.resetStep = 2; st.busy = false; render(); toast("Código enviado. Revisa tu correo."); }
  catch (e) { st.busy = false; render(); authFail(e.message, e.status, e.data); }
}
document.addEventListener("submit", e => {
  if (e.target.id === "verify-form") {
    e.preventDefault();
    const code = $("#v-code").value.trim();
    if (!/^\d{6}$/.test(code)) { authFail("El código tiene 6 números.", 400); return; }
    authRun(() => ACC.verifyEmail(st.verifyEmail, code));
    return;
  }
  if (e.target.id === "reset-form") {
    e.preventDefault();
    const email = $("#r-email").value.trim(), err = $("#a-err");
    if (st.resetStep !== 2) { if (!email) { authFail("Escribe tu correo.", 400); return; } sendResetCode(email); return; }
    const code = $("#r-code").value.trim(), pass = $("#r-pass").value;
    if (!/^\d{6}$/.test(code)) { authFail("El código tiene 6 números.", 400); return; }
    if (pass.length < 8) { authFail("La contraseña debe tener al menos 8 caracteres.", 400); return; }
    if (new TextEncoder().encode(pass).length > 72) { authFail("La contraseña es demasiado larga (máximo 72 caracteres).", 400); return; }
    authRun(() => ACC.resetPassword(st.resetEmail || email, code, pass));
    return;
  }
  if (e.target.id !== "auth-form") return;
  e.preventDefault();
  const email = $("#a-email").value.trim(), pass = $("#a-pass").value, err = $("#a-err");
  if (st.authMode === "registro") {
    const name = $("#a-name").value.trim();
    if (!name) { authFail("Escribe tu nombre.", 400); return; }
    if (name.length > 80) { authFail("El nombre es demasiado largo.", 400); return; }
    if (new TextEncoder().encode(pass).length > 72) { authFail("La contraseña es demasiado larga (máximo 72 caracteres).", 400); return; }
    if (pass.length < 8) { authFail("La contraseña debe tener al menos 8 caracteres.", 400); return; }
    authRun(() => ACC.register(name, email, pass));
  } else {
    if (!email || !pass) { authFail("Escribe tu correo y tu contraseña.", 400); return; }
    authRun(() => ACC.login(email, pass));
  }
});

document.addEventListener("click", async e => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  const a = b.dataset.act, kind = b.dataset.kind, id = Number(b.dataset.id);
  if (a.startsWith("tf-")) { window.SFGame.act(a, b); return; }
  switch (a) {
    case "go": setHash(b.dataset.to); break;
    case "auth-mode": st.authMode = b.dataset.mode; st.authNotice = ""; st.resetStep = 1; if (b.dataset.mode !== "olvide") st.resetEmail = ""; render(); break;
    case "tour": window.SFTour.start(); break;
    case "etapas": etapasOverlay(false); break;
    case "stage": st.stage = b.dataset.val === "all" ? null : Number(b.dataset.val); st.form = null; st.confirm = null; rerender(); break;
    case "carry": {
      const c = C_.pendingCarry(db, today()); if (!c) break;
      const v = b.dataset.val;
      if (v === "ahorrar") { const g = C_.activeGoals(db)[0]; if (g && c.result > 0) C_.contribute(db, g.id, c.result, c.month, `${c.month}-${String(db.etapas.starts[c.stage]).padStart(2, "0")}`); C_.resolveCarry(db, c, false, today()); toast("Guardado en " + g.name); }
      else { C_.resolveCarry(db, c, v === "pasar", today()); if (v === "pasar") toast("Sobrante pasado a esta etapa."); }
      save(); rerender(); break; }
    case "reset-resend": sendResetCode(st.resetEmail); break;
    case "verify-resend": ACC.resendCode(st.verifyEmail).then(() => toast("Si el correo existe, el código va en camino. Revisa spam.")).catch(x => authFail(x.message, x.status)); break;
    case "toggle-pass": { const p = $("#a-pass") || $("#r-pass"); p.type = p.type === "password" ? "text" : "password"; b.setAttribute("aria-label", p.type === "password" ? "Mostrar contraseña" : "Ocultar contraseña"); break; }
    case "google-native": googleNative(); break;
    case "month-prev": st.enter = true; st.month = prevM(st.month); st.form = null; st.confirm = null; render(); break;
    case "month-next": st.enter = true; st.month = nextM(st.month); st.form = null; st.confirm = null; render(); break;
    case "chip-concept": { $("#f-concept").value = b.dataset.val; pick(b); $("#f-concept").focus(); break; }
    case "chip-goal": { $("#g-name").value = b.dataset.val; pick(b); $("#g-name").focus(); break; }
    case "chip-type": $("#f-type").value = b.dataset.val; pick(b); applyTypeState(); break;
    case "chip-stage": $("#f-day").value = b.dataset.val; pick(b); break;
    case "chip-start": $("#f-start").value = b.dataset.val; pick(b); break;
    case "add": st.form = st.form && st.form.mode === "add" && st.form.kind === kind ? null : { mode: "add", kind }; st.confirm = null; st.focus = true; rerender(); break;
    case "edit-rec": {
      const r = activeRecurring(kind, st.month).find(x => x.id === id); if (!r) break;
      st.form = { mode: "edit", kind, id, concept: r.concept, amount: String(r.amount), day: r.day || 1 }; st.confirm = null; st.focus = true; rerender(); break; }
    case "form-cancel": st.form = null; rerender(); break;
    case "form-save": saveForm(kind); break;
    case "ask": st.confirm = { kind, id, rec: b.dataset.rec === "1" }; st.form = null; rerender(); break;
    case "confirm-no": st.confirm = null; rerender(); break;
    case "confirm-yes": {
      const c = st.confirm; st.confirm = null;
      if (c.rec) C_.deactivateRecurring(db, c.kind, c.id, b.dataset.from === "now" ? st.month : nextM(st.month)); else C_.deleteMonthly(db, c.kind, c.id);
      save(); rerender(); break; }
    case "chip-sug": st.sugTipo = b.dataset.val; pick(b); break;
    case "sug-send": {
      const m = $("#s-msg").value.trim();
      if (m.length < 5) { $("#f-err").textContent = "Escribe al menos 5 letras."; break; }
      st.busy = true; ACC.sendSuggestion(st.sugTipo || "sugerencia", m).then(() => { st.busy = false; toast("¡Gracias! Lo recibimos."); location.hash = "#/mas"; }).catch(err => { st.busy = false; const e2 = $("#f-err"); if (e2) e2.textContent = err.status === 429 ? "Has enviado varios mensajes. Inténtalo más tarde." : err.message; }); break; }
    case "goal-new": st.form = st.form && st.form.mode === "new" ? null : { mode: "new", auto: false }; st.focus = true; rerender(); break;
    case "goal-contrib": st.form = st.form && st.form.mode === "contribute" && st.form.id === id ? null : { mode: "contribute", id }; st.focus = true; rerender(); break;
    case "goal-withdraw-open": st.form = { mode: "withdraw", id }; st.focus = true; rerender(); break;
    case "goal-auto": st.form = { mode: "auto", id, from: "now" }; st.focus = true; rerender(); break;
    case "goal-del": st.form = { mode: "delete", id }; rerender(); break;
    case "chip-how": st.form.auto = b.dataset.val === "auto"; st.form.draft = { n: $("#g-name").value, t: $("#g-target").value }; rerender(); { const n = $("#g-name"), t = $("#g-target"); if (n) n.value = st.form.draft.n; if (t) t.value = st.form.draft.t; } break;
    case "chip-from": st.form.from = b.dataset.val; pick(b); break;
    case "goal-save": {
      const name = $("#g-name").value.trim(), t = parseAmount($("#g-target").value);
      if (!name || !(t > 0)) { $("#f-err").textContent = "Escribe un nombre y una meta mayor que cero."; break; }
      if (name.length > MAX_TEXT || t > MAX_AMOUNT) { $("#f-err").textContent = `Usa un nombre de hasta ${MAX_TEXT} letras y una meta razonable.`; break; }
      let rule = null;
      if (st.form.auto) {
        const inc = $("#g-inc"), v = parseAmount($("#g-auto").value);
        if (!inc || !(v > 0) || v > MAX_AMOUNT) { $("#f-err").textContent = "Elige un ingreso fijo y un descuento mayor que cero."; break; }
        rule = { inc: Number(inc.value), v };
      }
      const gid = C_.addGoal(db, name, t);
      if (rule) { const r = C_.setAuto(db, gid, rule.inc, rule.v, nowKey()); if (!r.ok) { C_.removeGoal(db, gid); db.goals = db.goals.filter(x => x.id !== gid); $("#f-err").textContent = r.error; break; } }
      save(); st.form = null; rerender(); break; }
    case "goal-contribute": {
      const v = parseAmount($("#g-amount").value);
      if (!(v > 0) || v > MAX_AMOUNT) { $("#f-err").textContent = "Escribe un valor mayor que cero y razonable."; break; }
      C_.contribute(db, id, v, nowKey(), isoDate()); save(); st.form = null; rerender(); break; }
    case "goal-withdraw": {
      const v = parseAmount($("#g-amount").value);
      if (!(v > 0) || v > MAX_AMOUNT) { $("#f-err").textContent = "Escribe un valor mayor que cero y razonable."; break; }
      if (!C_.withdraw(db, id, v, nowKey(), isoDate())) { $("#f-err").textContent = "No puedes retirar más de lo que tienes ahorrado."; break; }
      save(); st.form = null; rerender(); break; }
    case "goal-auto-save": {
      const inc = $("#g-inc"), v = parseAmount($("#g-auto").value);
      if (!inc || !(v > 0) || v > MAX_AMOUNT) { $("#f-err").textContent = "Elige un ingreso fijo y un descuento mayor que cero."; break; }
      const r = C_.setAuto(db, id, Number(inc.value), v, st.form.from === "next" ? nextKey() : nowKey());
      if (!r.ok) { $("#f-err").textContent = r.error; break; }
      save(); st.form = null; rerender(); toast("Descuento automático guardado"); break; }
    case "goal-auto-stop": C_.stopAuto(db, id, st.form.from === "next" ? nextKey() : nowKey()); save(); st.form = null; rerender(); toast("Descuento automático quitado"); break;
    case "goal-delete": C_.removeGoal(db, id); save(); st.form = null; rerender(); break;
    case "aviso-cerrar": {
      const closed = ls.get(CLOSED_KEY) || []; closed.push(id); ls.set(CLOSED_KEY, closed.slice(-100));
      avisos = avisos.filter(a => a.id !== id); paintNotices(); break; }
    case "skin": setSkin(b.dataset.val === "moderno" ? "moderno" : "clasico"); rerender(); break;
    case "theme": setTheme(b.dataset.val === "light" ? "light" : "dark"); rerender(); break;
    case "reset": st.confirm = { type: "reset" }; rerender(); break;
    case "pack": choosePack(b.dataset.val); break;
    case "pack-save": saveCustom(); break;
    case "pack-del": deleteCustom(); break;
    case "reset-yes": db.settings = { ...C_.DEFAULTS }; save(); st.confirm = null; rerender(); break;

    /* sincronización y sesión */
    case "sync-now": sync.state = "ok"; if (sync.dirty) push(); else pull(); toast("Sincronizando…"); break;
    case "logout": if (sync.dirty) { await push(); } if (sync.dirty) { st.confirm = { type: "logout" }; rerender(); } else signOut(); break;
    case "logout-yes": signOut(); break;

    /* borrar todos los registros: dos pasos + palabra */
    case "wipe1": st.confirm = { type: "wipe1" }; rerender(); break;
    case "wipe2": st.confirm = { type: "wipe2" }; rerender(); setTimeout(() => $("#confirm-word") && $("#confirm-word").focus(), 50); break;
    case "wipe-yes":
      if (!confirmWord("BORRAR")) { dErr("Escribe BORRAR para confirmar."); break; }
      C_.deleteAll(db); save(); st.confirm = null; toast("Se borraron todos los registros."); rerender(); break;

    /* eliminar cuenta: dos pasos + palabra + contraseña */
    case "del1": st.confirm = { type: "del1" }; rerender(); break;
    case "del2": st.confirm = { type: "del2" }; rerender(); break;
    case "del-yes": {
      if (!confirmWord("ELIMINAR")) { dErr("Escribe ELIMINAR para confirmar."); break; }
      const u = ACC.user, pass = $("#confirm-pass") ? $("#confirm-pass").value : undefined;
      b.disabled = true;
      try { await ACC.deleteAccount(pass); ls.del(userKey(u)); ls.del("sf.pack." + u.id); st.confirm = null; toast("Tu cuenta fue eliminada."); signedOut(); }
      catch (err) { b.disabled = false; dErr(err.message); }
      break; }
  }
});
document.addEventListener("change", e => {
  if (e.target.id === "f-type") applyTypeState();
  if (e.target.id === "cur") { S().currency = e.target.value; save(); rerender(); }
});
document.addEventListener("input", e => {
  if (e.target.id === "anim") { S().animations = Number(e.target.value); applyAnim(); $("#anim-txt").textContent = ANIM_TXT[C_.animLevel(S().animations)]; save(); }
  if (["f-amount", "g-target", "g-amount", "g-auto"].includes(e.target.id)) { // vista previa del valor con puntos de miles
    const v = parseAmount(e.target.value), p = $(e.target.id === "g-auto" ? "#a-preview" : "#f-preview");
    if (p) p.textContent = v > 0 && v <= MAX_AMOUNT ? "→ " + money(v) : "";
    const gc = $("#g-calc"), g = st.form && db.goals.find(x => x.id === st.form.id);
    if (gc && g) { const i = goalInfo(g); gc.textContent = v > 0 ? monthsText(C_.monthsToGoal(g.target, i.saved, i.monthly, v), true) : ""; }
  }
  if (e.target.id === "g-auto") {
    const v = parseAmount(e.target.value), t = parseAmount(($("#g-target") || {}).value), g = st.form && st.form.id && db.goals.find(x => x.id === st.form.id), pv = $("#g-auto-prev");
    const target = g ? g.target - C_.goalSaved(db, g) : t;
    if (pv) pv.textContent = v > 0 && target > 0 ? monthsText(C_.monthsToGoal(target, 0, v)) : "";
  }
  if (e.target.id === "thr") { S().alert_threshold = Number(e.target.value); $("#thr-val").textContent = e.target.value + "%"; save(); }
});
window.addEventListener("hashchange", route);

function saveForm(kind) {
  const f = st.form, name = $("#f-concept").value.trim(), val = parseAmount($("#f-amount").value), err = $("#f-err");
  const bad = "Escribe un concepto y un valor mayor que cero. La duración debe ser un número entero.";
  if (!name || !(val > 0)) { err.textContent = bad; return; }
  if (name.length > MAX_TEXT) { err.textContent = `El concepto es demasiado largo (máximo ${MAX_TEXT} letras).`; return; }
  if (val > MAX_AMOUNT) { err.textContent = "Ese valor es demasiado grande."; return; }
  const dayVal = $("#f-day") ? Number($("#f-day").value) : null;
  if (f.mode === "edit") {
    if (!C_.editRecurring(db, kind, f.id, name, val, nextM(st.month), dayVal)) { err.textContent = "Este movimiento termina antes del próximo mes; no se puede modificar."; return; }
  } else if (["Recurrente", "Fijo mensual"].includes($("#f-type").value)) {
    const start = $("#f-start").value === "Mes actual" ? st.month : nextM(st.month), raw = $("#f-dur").value.trim();
    let dur = null; if (raw) { dur = Number(raw); if (!Number.isInteger(dur) || dur <= 0 || dur > 600) { err.textContent = bad; return; } }
    C_.addRecurring(db, kind, name, val, start, dur, dayVal || 1);
  } else C_.addMonthly(db, kind, st.month, name, val, isoDate(), dayVal);
  save(); burst(kind); st.form = null; rerender();
}

/* ---------- sesión ---------- */
function signOut() {
  const u = ACC.user;
  ACC.logout();
  if (u) ls.del(userKey(u)); // no dejamos datos financieros de la cuenta en el teléfono
  signedOut();
}
function signedOut() {
  clearTimeout(sync.timer);
  Object.assign(sync, { version: 0, dirty: false, state: "ok" });
  db = C_.blank(); ready = !ACC.enabled; st.stage = undefined; st.confirm = null; st.authMode = "login"; avisos = []; evq = [];
  st.authNotice = ACC.takeNotice(); // p. ej. "Tu cuenta está bloqueada…"
  setHash("auth");
  route();
}
// Si el servidor rechaza la sesión (expiró o la cuenta se borró en otro equipo), vuelve al login.
ACC.onChange(a => { if (!a && st.page !== "auth" && ACC.enabled) signedOut(); });

/* ---------- arranque ---------- */
/* ---------- actualizaciones: avisa y se aplican con un toque, sin tocar tus datos ---------- */
let swReg = null;
function showUpdate() {
  if ($("#update-bar")) return;
  const bar = document.createElement("div"); bar.id = "update-bar"; bar.className = "update-bar"; bar.setAttribute("role", "status");
  bar.innerHTML = `<div><b>Hay una versión nueva</b><small>Tus datos no se tocan.</small></div><button class="btn sm" id="update-now">Actualizar</button><button class="x" id="update-later" aria-label="Más tarde">✕</button>`;
  document.body.appendChild(bar);
  $("#update-later").onclick = () => bar.remove();
  $("#update-now").onclick = async () => {
    const b = $("#update-now"); b.disabled = true; b.textContent = "Actualizando…";
    try { if (sync.dirty) await push(); } catch (e) {} // primero se envía lo pendiente
    if (swReg && swReg.waiting) swReg.waiting.postMessage({ type: "SKIP_WAITING" }); else location.reload();
  };
}
if ("serviceWorker" in navigator && !isNative()) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
  window.addEventListener("load", async () => {
    try {
      swReg = await navigator.serviceWorker.register("sw.js");
      if (swReg.waiting && navigator.serviceWorker.controller) showUpdate();
      swReg.addEventListener("updatefound", () => {
        const w = swReg.installing;
        if (w) w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) showUpdate(); });
      });
      const check = () => swReg.update().catch(() => {});
      document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
      setInterval(check, 30 * 60 * 1000);
    } catch (e) {}
  });
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
st.authMode = "login";
loadLocal();
trackEvent("abrir");
route();
pull().then(loadAvisos);
