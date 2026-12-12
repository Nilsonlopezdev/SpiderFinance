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
  const blank = () => ({ seq: 1, rec: { income: [], obligation: [] }, one: { income: [], obligation: [] }, goals: [], settings: { ...DEFAULTS } });

  /** Completa un documento leído de almacenamiento o del servidor con lo que le falte. */
  function normalize(d) {
    const b = blank();
    if (!d || typeof d !== "object") return b;
    return {
      seq: Number.isInteger(d.seq) && d.seq > 0 ? d.seq : 1,
      rec: { income: (d.rec && d.rec.income) || [], obligation: (d.rec && d.rec.obligation) || [] },
      one: { income: (d.one && d.one.income) || [], obligation: (d.one && d.one.obligation) || [] },
      goals: d.goals || [],
      settings: { ...DEFAULTS, ...(d.settings || {}) },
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
      if (v) out.push({ id: r.id, concept: v.concept, amount: v.amount, end: r.end || null });
    }
    return out;
  }

  function monthData(db, month) {
    const fixed = activeRecurring(db, "income", month), recurring = activeRecurring(db, "obligation", month);
    const extras = db.one.income.filter(x => x.month === month).sort((a, b) => b.id - a.id);
    const oneoffs = db.one.obligation.filter(x => x.month === month).sort((a, b) => b.id - a.id);
    const sum = a => a.reduce((t, x) => t + x.amount, 0);
    const fixed_total = sum(fixed), extra_total = sum(extras), rec_total = sum(recurring), one_total = sum(oneoffs);
    const income = fixed_total + extra_total, obligations = rec_total + one_total;
    return { fixed, extras, recurring, oneoffs, fixed_total, extra_total, rec_total, one_total, income, obligations, result: income - obligations };
  }

  function addRecurring(db, kind, concept, amount, start, duration) {
    const end = duration ? addMonths(start, duration - 1) : null;
    const id = nid(db);
    db.rec[kind].push({ id, start, end, versions: [{ concept, amount, from: start, to: end }] });
    return id;
  }

  function addMonthly(db, kind, month, concept, amount, date) {
    const id = nid(db);
    db.one[kind].push({ id, month, concept, amount, date });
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
  function editRecurring(db, kind, id, concept, amount, effective) {
    const r = db.rec[kind].find(x => x.id === id);
    if (!r || (r.end && r.end < effective)) return false;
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

  /** Borra todos los registros y objetivos. Conserva los ajustes. */
  function deleteAll(db) {
    db.rec = { income: [], obligation: [] };
    db.one = { income: [], obligation: [] };
    db.goals = [];
  }

  /* ---------- objetivos ---------- */
  function addGoal(db, name, target) { const id = nid(db); db.goals.push({ id, name, target, saved: 0, active: true }); return id; }
  function contribute(db, id, amount) { const g = db.goals.find(x => x.id === id); if (g) g.saved += amount; return !!g; }
  function removeGoal(db, id) { const g = db.goals.find(x => x.id === id); if (g) g.active = false; return !!g; }
  const activeGoals = db => db.goals.filter(g => g.active !== false);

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

  function alertsOf(d, ratio, threshold) {
    const out = [];
    if (d.result < -0.005) out.push("Tus obligaciones superan tus ingresos en este periodo.");
    else if (d.income > 0 && ratio >= threshold / 100) out.push(`Tus obligaciones ya usan el ${Math.round(ratio * 100)}% de tus ingresos.`);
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
    addGoal, contribute, removeGoal, activeGoals,
    history, status, ratioOf, streakInfo, streakDays, alertsOf, money, parseAmount,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SFCore = api;
})(typeof self !== "undefined" ? self : this);
