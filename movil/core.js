/* SpiderFinance — lógica pura (sin pantalla). La usan la app (navegador) y las pruebas (Node).
   Mismos cálculos que telarana/database.py y telarana/finance.py de escritorio. */
(function (root) {
  "use strict";

  const DEFAULTS = { currency: "$", alert_threshold: 90, animations: true };

  /** Nivel de animaciones: 0 sin, 1 suaves, 2 divertidas. Acepta el valor viejo (true/false). */
  function animLevel(v) {
    if (v === false) return 0;
    const n = Math.round(Number(v));
    return v == null || v === true || !(n >= 0 && n <= 2) ? 2 : n;
  }

  /* ---------- meses "AAAA-MM" ---------- */
  const mk = (y, m) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
  const parts = k => k.split("-").map(Number);
  const nextM = k => { const [y, m] = parts(k); return m === 12 ? mk(y + 1, 1) : mk(y, m + 1); };
  const prevM = k => { const [y, m] = parts(k); return m === 1 ? mk(y - 1, 12) : mk(y, m - 1); };
  const addMonths = (k, n) => { const [y, m] = parts(k); const t = y * 12 + m - 1 + n; return mk(Math.floor(t / 12), t % 12 + 1); };
  const keyOf = d => mk(d.getFullYear(), d.getMonth() + 1);
  const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  /* ---------- documento de datos ---------- */
  const blank = () => ({ seq: 1, rec: { income: [], obligation: [] }, one: { income: [], obligation: [] }, goals: [], settings: { ...DEFAULTS }, etapas: { starts: [1], listo: false, cerradas: {} }, game: { r: {}, t: {}, best: 0, played: 0 } });

  /** Completa un documento leído de almacenamiento o del servidor con lo que le falte. */
  /** Etapas del mes: `starts` son los días en que empieza cada etapa (1 = mes completo, 2 = por etapas). */
  function cleanEtapas(e) {
    const o = e && typeof e === "object" ? e : {};
    let s = Array.isArray(o.starts) ? [...new Set(o.starts.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 31))].sort((a, b) => a - b).slice(0, 2) : [];
    if (!s.length) s = [1];
    const c = {};
    if (o.cerradas && typeof o.cerradas === "object") for (const k of Object.keys(o.cerradas).slice(0, 400)) if (o.cerradas[k]) c[k] = 1;
    return { starts: s, listo: o.listo === true, cerradas: c };
  }
  const nStages = db => db.etapas.starts.length;
  /** Etapa a la que pertenece un día del mes. Con inicios [16, 30]: 16–29 es la etapa 0 y 30–15 la etapa 1. */
  function stageOfDay(starts, day) {
    let idx = -1;
    starts.forEach((s, i) => { if (s <= day) idx = i; });
    return idx < 0 ? starts.length - 1 : idx;
  }
  /** Texto de los días de una etapa, p. ej. "1–15", "16–fin" o "30–15". */
  function stageDays(starts, i) {
    if (starts.length < 2) return "Todo el mes";
    const a = starts[i], b = starts[(i + 1) % starts.length], end = b - 1 === 0 ? "fin" : b - 1;
    return `${a}–${end}`;
  }
  const dayOfDate = iso => { const n = Number(String(iso || "").slice(8, 10)); return n >= 1 && n <= 31 ? n : 1; };

  function normalize(d) {
    const b = blank();
    if (!d || typeof d !== "object") return b;
    return {
      seq: Number.isInteger(d.seq) && d.seq > 0 ? d.seq : 1,
      rec: { income: (d.rec && d.rec.income) || [], obligation: (d.rec && d.rec.obligation) || [] },
      one: { income: (d.one && d.one.income) || [], obligation: (d.one && d.one.obligation) || [] },
      goals: (d.goals || []).map(g => ({ ...g, rules: Array.isArray(g.rules) ? g.rules : [], log: Array.isArray(g.log) ? g.log : [] })),
      settings: { ...DEFAULTS, ...(d.settings || {}) },
      etapas: cleanEtapas(d.etapas),
      game: d.game && typeof d.game === "object" && !Array.isArray(d.game) ? d.game : b.game, // el minijuego lo ordena trivia/motor.js
    };
  }

  const hasRecords = db => db.rec.income.length + db.rec.obligation.length + db.one.income.length + db.one.obligation.length + db.goals.length > 0;
  const nid = db => db.seq++;

  /* ---------- registros ---------- */
  function activeRecurring(db, kind, month) {
    const out = [];
    for (const r of db.rec[kind]) {
      if (r.start > month || (r.end && r.end < month)) continue;
      const v = r.versions.find(v => v.from <= month && (!v.to || v.to >= month));
      if (v) out.push({ id: r.id, concept: v.concept, amount: v.amount, end: r.end || null, day: r.day || 1 });
    }
    return out;
  }

  /** Totales de un mes. Con `stage` (número) solo cuenta lo que cae en esa etapa; sin él, el mes completo. */
  function monthData(db, month, stage = null) {
    const starts = db.etapas.starts, cut = stage !== null && stage !== undefined && starts.length > 1;
    const inStage = day => !cut || stageOfDay(starts, day || 1) === stage;
    const fixed = activeRecurring(db, "income", month).filter(x => inStage(x.day)), recurring = activeRecurring(db, "obligation", month).filter(x => inStage(x.day));
    const extras = db.one.income.filter(x => x.month === month && inStage(x.day)).sort((a, b) => b.id - a.id);
    const oneoffs = db.one.obligation.filter(x => x.month === month && inStage(x.day)).sort((a, b) => b.id - a.id);
    const sum = a => a.reduce((t, x) => t + x.amount, 0);
    const fixed_total = sum(fixed), extra_total = sum(extras), rec_total = sum(recurring), one_total = sum(oneoffs);
    const income = fixed_total + extra_total;
    const goals = activeGoals(db);
    const ahorro_auto = goals.reduce((t, g) => t + autoAmountIn(db, g, month, cut ? stage : null), 0);
    const ahorro_manual = goals.reduce((t, g) => t + (g.log || []).filter(x => x.month === month && inStage(dayOfDate(x.date))).reduce((a, x) => a + x.amount, 0), 0);
    const ahorro = ahorro_auto + ahorro_manual;
    // El ahorro cuenta como gasto: sube las obligaciones y baja el resultado (un retiro lo devuelve).
    const obligations = Math.max(rec_total + one_total + ahorro, 0), result = income - obligations;
    return { fixed, extras, recurring, oneoffs, fixed_total, extra_total, rec_total, one_total, income, obligations, result, ahorro_auto, ahorro_manual, ahorro, available: result };
  }

  function addRecurring(db, kind, concept, amount, start, duration, day = 1) {
    const end = duration ? addMonths(start, duration - 1) : null;
    const id = nid(db);
    db.rec[kind].push({ id, start, end, day: cleanDay(day), versions: [{ concept, amount, from: start, to: end }] });
    return id;
  }

  function addMonthly(db, kind, month, concept, amount, date, day = null) {
    const id = nid(db);
    db.one[kind].push({ id, month, concept, amount, date, day: cleanDay(day === null ? dayOfDate(date) : day) });
    return id;
  }

  /** Cierra las versiones vigentes desde `effective` (también las que tienen fecha final)
      y descarta las que empezaban en `effective` o después. */
  function closeVersions(r, effective) {
    const last = prevM(effective);
    r.versions = r.versions.filter(v => v.from < effective);
    r.versions.forEach(v => { if (!v.to || v.to >= effective) v.to = last; });
  }

  /** Cambia concepto y valor desde `effective`, respetando la fecha final original. */
  function editRecurring(db, kind, id, concept, amount, effective, day = null) {
    const r = db.rec[kind].find(x => x.id === id);
    if (!r || (r.end && r.end < effective)) return false;
    if (day !== null) r.day = cleanDay(day);
    closeVersions(r, effective);
    r.versions.push({ concept, amount, from: effective, to: r.end });
    return true;
  }

  /** Deja de contar el recurrente desde `effective`. Los meses anteriores no cambian. */
  function deactivateRecurring(db, kind, id, effective) {
    const r = db.rec[kind].find(x => x.id === id);
    if (!r) return false;
    closeVersions(r, effective);
    const last = prevM(effective);
    if (!r.end || r.end > last) r.end = last;
    return true;
  }

  function deleteMonthly(db, kind, id) { db.one[kind] = db.one[kind].filter(x => x.id !== id); }

  const cleanDay = d => { const n = Math.round(Number(d)); return n >= 1 && n <= 31 ? n : 1; };

  /** Borra lo del mes `month` para poder reorganizarlo por etapas: movimientos puntuales, aportes de ahorro de ese mes
      y los recurrentes y descuentos automáticos desde ese mes en adelante. Los meses anteriores no cambian. */
  function clearMonth(db, month) {
    for (const k of ["income", "obligation"]) {
      db.one[k] = db.one[k].filter(x => x.month !== month);
      db.rec[k] = db.rec[k].filter(r => r.start < month);
      for (const r of db.rec[k]) if (!r.end || r.end >= month) { closeVersions(r, month); r.end = prevM(month); }
    }
    for (const g of db.goals) { g.log = (g.log || []).filter(x => x.month !== month); closeRules(g, month); }
    db.etapas.cerradas = {};
  }

  /** Guarda cómo organiza el mes la persona. Devuelve true si hubo que borrar el mes actual. */
  function setStages(db, starts, month) {
    const nuevo = cleanEtapas({ starts }).starts, viejo = db.etapas.starts;
    const cambia = nuevo.length > 1 && (nuevo.length !== viejo.length || nuevo.some((s, i) => s !== viejo[i]));
    const borrar = db.etapas.listo && cambia;
    if (borrar) clearMonth(db, month);
    db.etapas.starts = nuevo; db.etapas.listo = true; if (!borrar) db.etapas.cerradas = {};
    return borrar;
  }

  /** Etapa anterior a (mes, i). */
  const prevStage = (db, month, i) => (i > 0 ? { month, i: i - 1 } : { month: prevM(month), i: nStages(db) - 1 });
  const stageKey = (month, i) => `${month}:${i}`;

  /** Sobrante (o faltante) de la etapa que acaba de cerrar y todavía no se ha revisado. Solo con 2 etapas. */
  function pendingCarry(db, today = new Date()) {
    if (!db.etapas.listo || nStages(db) < 2) return null;
    const month = keyOf(today), cur = stageOfDay(db.etapas.starts, today.getDate());
    const p = prevStage(db, month, cur), key = stageKey(p.month, p.i);
    if (db.etapas.cerradas[key]) return null;
    const d = monthData(db, p.month, p.i);
    if (!d.income && !d.obligations) return null;
    return { key, month: p.month, stage: p.i, result: d.result, toMonth: month, toStage: cur, label: stageDays(db.etapas.starts, p.i) };
  }
  /** Responde al aviso. `pasar` crea el ingreso "Sobrante de la etapa anterior" en la etapa actual. */
  function resolveCarry(db, carry, pasar, today = new Date()) {
    db.etapas.cerradas[carry.key] = 1;
    if (pasar && carry.result > 0) return addMonthly(db, "income", carry.toMonth, "Sobrante de la etapa anterior", carry.result, isoDate(today), db.etapas.starts[carry.toStage]);
    return null;
  }

  /** Borra todos los registros y objetivos. Conserva los ajustes. */
  function deleteAll(db) {
    db.rec = { income: [], obligation: [] };
    db.one = { income: [], obligation: [] };
    db.goals = [];
  }

  /* ---------- objetivos y ahorro ---------- */
  const activeGoals = db => db.goals.filter(g => g.active !== false);
  const monthsBetween = (from, to) => { const out = []; for (let m = from, i = 0; m <= to && i < 600; m = nextM(m), i++) out.push(m); return out; };

  function addGoal(db, name, target) {
    const id = nid(db);
    db.goals.push({ id, name, target, saved: 0, active: true, rules: [], log: [] });
    return id;
  }

  /** Aporte voluntario. Con `month` queda anotado y descuenta del dinero disponible de ese mes. */
  function contribute(db, id, amount, month = null, date = null) {
    const g = db.goals.find(x => x.id === id); if (!g) return false;
    if (month) { g.log = g.log || []; g.log.push({ id: nid(db), month, date, amount }); } else g.saved += amount;
    return true;
  }

  /** Dinero que el descuento automático de una meta aparta en un mes (nunca más que el ingreso elegido). */
  function autoAmountIn(db, g, month, stage = null) {
    let total = 0;
    for (const r of g.rules || []) {
      if (r.from > month || (r.to && r.to < month)) continue;
      const inc = activeRecurring(db, "income", month).find(x => x.id === r.incomeId);
      // el descuento cae en la etapa del ingreso del que sale
      if (inc && (stage === null || stageOfDay(db.etapas.starts, inc.day) === stage)) total += Math.min(r.amount, inc.amount);
    }
    return total;
  }
  const autoTotal = (db, g, upto) => {
    let t = 0;
    for (const r of g.rules || []) for (const m of monthsBetween(r.from, r.to && r.to < upto ? r.to : upto)) t += autoAmountIn(db, { rules: [r] }, m);
    return t;
  };

  /** Lo ahorrado en una meta hasta `upto`: base + aportes y retiros + descuentos automáticos. */
  function goalSaved(db, g, upto = keyOf(new Date())) {
    const logged = (g.log || []).filter(x => x.month <= upto).reduce((t, x) => t + x.amount, 0);
    return (g.saved || 0) + logged + autoTotal(db, g, upto);
  }

  /** Saca dinero del ahorro. No deja retirar más de lo que hay. */
  function withdraw(db, id, amount, month, date = null) {
    const g = db.goals.find(x => x.id === id);
    if (!g || !(amount > 0) || amount > goalSaved(db, g, month) + 0.005) return false;
    g.log = g.log || []; g.log.push({ id: nid(db), month, date, amount: -amount });
    return true;
  }

  /** Cierra la regla vigente desde `effective` (los meses anteriores no cambian). */
  function closeRules(g, effective) {
    g.rules = (g.rules || []).filter(r => !(r.from >= effective && (!r.to || r.to >= effective)));
    for (const r of g.rules) if (!r.to || r.to >= effective) r.to = prevM(effective);
  }

  /** Dinero del ingreso fijo que ya está comprometido con otras metas en un mes. */
  function allocated(db, incomeId, month, exceptGoalId = null) {
    let t = 0;
    for (const g of activeGoals(db)) if (g.id !== exceptGoalId) for (const r of g.rules || []) if (r.incomeId === incomeId && r.from <= month && (!r.to || r.to >= month)) t += r.amount;
    return t;
  }

  /** Activa o cambia el descuento automático de una meta desde `from`. Devuelve { ok, error }. */
  function setAuto(db, goalId, incomeId, amount, from) {
    const g = db.goals.find(x => x.id === goalId);
    if (!g) return { ok: false, error: "La meta no existe." };
    if (!(amount > 0)) return { ok: false, error: "Escribe un valor mayor que cero." };
    const inc = activeRecurring(db, "income", from).find(x => x.id === incomeId);
    if (!inc) return { ok: false, error: "Elige un ingreso fijo vigente en ese mes." };
    if (amount + allocated(db, incomeId, from, goalId) > inc.amount) return { ok: false, error: "Ese descuento supera lo que queda libre de ese ingreso." };
    closeRules(g, from);
    g.rules.push({ id: nid(db), incomeId, amount, from, to: null });
    return { ok: true };
  }
  function stopAuto(db, goalId, effective) {
    const g = db.goals.find(x => x.id === goalId); if (!g) return false;
    closeRules(g, effective); return true;
  }
  const currentRule = (g, month) => (g.rules || []).find(r => r.from <= month && (!r.to || r.to >= month)) || null;

  /** Meses que faltan para llegar a la meta. 0 si ya llegaste, null si no hay ritmo de ahorro. */
  function monthsToGoal(target, saved, monthly, extra = 0) {
    const left = target - saved - extra;
    if (left <= 0.005) return 0;
    return monthly > 0 ? Math.ceil(left / monthly - 1e-9) : null;
  }

  function removeGoal(db, id) { const g = db.goals.find(x => x.id === id); if (g) g.active = false; return !!g; }

  /* ---------- análisis ---------- */
  function history(db, nowKey, n = 18) {
    const out = []; let k = nowKey;
    for (let i = 0; i < n; i++) { const d = monthData(db, k); out.push([k, d.income, d.obligations, d.result]); k = prevM(k); }
    return out.reverse();
  }
  const status = r => r > 0.005 ? "POSITIVO" : r < -0.005 ? "NEGATIVO" : "NEUTRO";
  const ratioOf = d => d.income <= 0 ? (d.obligations > 0 ? 1 : 0) : Math.min(d.obligations / d.income, 1);

  function streakInfo(db, nowKey) {
    let cur = null, count = 0;
    for (const [, inc, obl, res] of history(db, nowKey, 36).reverse()) {
      if (!inc && !obl) break;
      const st = status(res);
      if (cur === null) { cur = st; count = 1; } else if (st === cur) count++; else break;
    }
    return [cur || "SIN DATOS", count];
  }

  function streakDays(count, today) {
    if (count < 3) return 0;
    const total = today.getFullYear() * 12 + today.getMonth() - (count - 1);
    const start = new Date(Math.floor(total / 12), total % 12, 1);
    const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.round((t0 - start) / 864e5) + 1;
  }

  function alertsOf(d, ratio, threshold, sym = "$") {
    const out = [], pct = Math.round(ratio * 100), gap = Math.abs(d.result);
    if (d.income <= 0 && d.obligations > 0) out.push("Tienes obligaciones este mes pero no has registrado ingresos. Agrégalos para ver tu resultado real.");
    else if (d.income > 0 && ratio >= 1.5) out.push(`Alerta alta: tus obligaciones son el ${pct}% de tus ingresos y te faltan ${money(gap, sym)} para cubrirlas. Revisa primero los gastos recurrentes más grandes.`);
    else if (d.income > 0 && ratio > 1) out.push(`Estás gastando más de lo que ingresa: llevas el ${pct}% de tus ingresos comprometido y te faltan ${money(gap, sym)}.`);
    else if (d.income > 0 && ratio >= threshold / 100) out.push(`Tus obligaciones ya usan el ${pct}% de tus ingresos. Te quedan ${money(d.result, sym)} libres este mes.`);
    return out;
  }

  /** Sugerencias de uso según los datos del mes. Cada una: { titulo, texto }. */
  function suggestions(db, month, sym = "$") {
    const d = monthData(db, month), out = [], ratio = d.income > 0 ? d.obligations / d.income : 0, goals = activeGoals(db);
    if (!hasRecords(db)) out.push({ titulo: "Empieza por tus ingresos", texto: "Registra primero tu sueldo como ingreso fijo y luego tus obligaciones de cada mes. Con eso la app ya calcula tu resultado." });
    if (d.income > 0 && ratio > 1) out.push({ titulo: "Tus gastos superan tus ingresos", texto: `Este mes te faltan ${money(d.obligations - d.income, sym)}. Empieza por revisar las obligaciones recurrentes más altas: a veces una sola tarifa o suscripción se puede bajar.` });
    else if (d.income > 0 && ratio >= 0.8) out.push({ titulo: "Estás cerca del límite", texto: `Llevas el ${Math.round(ratio * 100)}% de tus ingresos comprometido. Evita sumar nuevos gastos fijos hasta que baje del 80%.` });
    if (d.income > 0 && !goals.length) out.push({ titulo: "Crea una meta de ahorro", texto: "Define algo concreto (un viaje, un fondo de emergencia) y activa un descuento automático desde tu ingreso fijo para ahorrar sin pensarlo." });
    if (goals.length && !goals.some(g => currentRule(g, month))) out.push({ titulo: "Automatiza tu ahorro", texto: "Tus metas dependen de aportes manuales. Elige un ingreso fijo y deja un descuento mensual: puedes quitarlo cuando quieras." });
    if (d.income > 0 && d.result > 0 && ratio < 0.8) out.push({ titulo: "Te está sobrando dinero", texto: `Este mes te quedan ${money(d.available, sym)} disponibles. Podrías destinar una parte a tus metas.` });
    out.push({ titulo: "Cambios en gastos fijos", texto: "Al editar o quitar un movimiento recurrente eliges desde qué mes aplica; los meses anteriores no cambian." });
    out.push({ titulo: "Tus datos están a salvo", texto: "Tu información se guarda en tu cuenta y la app funciona sin conexión; al volver internet se sincroniza sola." });
    return out;
  }

  /* ---------- formato ---------- */
  function money(v, sym) {
    const sep = /[A-Za-z]$/.test(sym) ? " " : "";
    const sign = Math.round(v) < 0 ? "-" : "";
    return sign + sym + sep + Math.abs(Math.round(v)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }
  /** "1.250.000" -> 1250000 ; "12,5" -> 12.5 ; texto inválido -> NaN */
  function parseAmount(t) {
    const s = String(t).trim().replace(/\$|\s/g, "").replace(/\./g, "").replace(",", ".");
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    return parseFloat(s);
  }

  const api = {
    DEFAULTS, mk, parts, nextM, prevM, addMonths, keyOf, isoDate,
    blank, normalize, hasRecords, animLevel,
    activeRecurring, monthData, addRecurring, addMonthly, editRecurring, deactivateRecurring, deleteMonthly, deleteAll,
    addGoal, contribute, removeGoal, activeGoals, goalSaved, withdraw, setAuto, stopAuto, currentRule, allocated, autoAmountIn, monthsToGoal, suggestions,
    cleanEtapas, nStages, stageOfDay, stageDays, dayOfDate, clearMonth, setStages, pendingCarry, resolveCarry,
    history, status, ratioOf, streakInfo, streakDays, alertsOf, money, parseAmount,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SFCore = api;
})(typeof self !== "undefined" ? self : this);
