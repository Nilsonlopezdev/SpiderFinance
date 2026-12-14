/* Estadísticas y patrones de uso, calculados a partir de usuarios y eventos.
   Las horas y días se cuentan en la zona horaria de Colombia. */
import { createRequire } from "node:module";
// Misma lógica de la app (carpeta movil/ del repositorio): evita calcular dos veces con fórmulas distintas.
const core = createRequire(import.meta.url)("../../movil/core.js");
const TZ = "America/Bogota";
const DAY = 864e5;

const fmtDay = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const fmtHour = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" });
const fmtWeekday = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" });
const WEEK = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

export const dayKey = d => fmtDay.format(new Date(d)); // "2026-12-10"
const hourOf = d => Number(fmtHour.format(new Date(d))) % 24;
const weekdayOf = d => WEEK[fmtWeekday.format(new Date(d))];

/** Tipos de evento que cuentan como "usar la app". */
export const USE_TYPES = new Set(["abrir", "pantalla", "login", "registro", "guardar"]);

export function computeStats({ users, events, now = new Date(), days = 30 }) {
  const t = now.getTime();
  const lastDays = [];
  for (let i = days - 1; i >= 0; i--) lastDays.push(dayKey(t - i * DAY));
  const idx = Object.fromEntries(lastDays.map((k, i) => [k, i]));

  const registros = lastDays.map(() => 0);
  for (const u of users) { const i = idx[dayKey(u.creado_en)]; if (i !== undefined) registros[i]++; }

  const activosSets = lastDays.map(() => new Set());
  const mapa = Array.from({ length: 7 }, () => Array(24).fill(0)); // [lunes..domingo][hora]
  const pantallas = {}, metodos = { correo: 0, google: 0, apple: 0 };
  const ahora = new Set(), hoy = new Set();
  let guardados = 0;

  for (const e of events) {
    const ts = new Date(e.creado_en).getTime();
    if (!USE_TYPES.has(e.tipo)) continue;
    const i = idx[dayKey(ts)];
    if (i !== undefined && e.usuario_id) activosSets[i].add(String(e.usuario_id));
    mapa[weekdayOf(ts)][hourOf(ts)]++;
    if (e.tipo === "pantalla" && e.detalle) pantallas[e.detalle] = (pantallas[e.detalle] || 0) + 1;
    if (e.tipo === "login" && e.detalle in metodos) metodos[e.detalle]++;
    if (e.tipo === "guardar") guardados++;
    if (e.usuario_id && t - ts <= 5 * 60e3) ahora.add(String(e.usuario_id));
    if (e.usuario_id && t - ts <= DAY) hoy.add(String(e.usuario_id));
  }

  return {
    totales: {
      usuarios: users.length,
      bloqueados: users.filter(u => u.bloqueado).length,
      nuevos7dias: registros.slice(-7).reduce((a, b) => a + b, 0),
      activosHoy: hoy.size,
      activosAhora: ahora.size,
      conGoogle: users.filter(u => u.google).length,
      conApple: users.filter(u => u.apple).length,
      guardados30dias: guardados,
    },
    dias: lastDays,
    registrosPorDia: registros,
    activosPorDia: activosSets.map(s => s.size),
    mapaHoras: mapa,
    pantallas: Object.entries(pantallas).sort((a, b) => b[1] - a[1]),
    metodosLogin: metodos,
  };
}

/** Resumen de los datos financieros de un usuario para el panel (mes actual y tamaño).
 *  Usa la misma lógica que la app (movil/core.js) para que las cifras del panel nunca se separen de las que ve la persona. */
export function financeSummary(datos, now = new Date()) {
  if (!datos) return null;
  const month = dayKey(now).slice(0, 7);
  const db = core.normalize(structuredClone(datos));
  const d = core.monthData(db, month);
  const rec = db.rec || {}, one = db.one || {};
  return {
    mes: month,
    ingresos: d.income,
    obligaciones: d.obligations, // incluye el ahorro del mes: cuenta como gasto
    ahorro: d.ahorro,
    resultado: d.result,
    registros: (rec.income || []).length + (rec.obligation || []).length + (one.income || []).length + (one.obligation || []).length,
    objetivos: core.activeGoals(db).map(g => ({ nombre: g.name, meta: g.target, ahorrado: core.goalSaved(db, g) })),
    moneda: (db.settings && db.settings.currency) || "$",
  };
}

/* ---------- Top del minijuego Trivia Friki ----------
   Se calcula con los aciertos que el servidor registró en trivia_totales (cada respuesta se guarda en el servidor). */
const bank = createRequire(import.meta.url)("../../movil/trivia/preguntas.js");
export const GAME_OVERALL_TITLE = "Rey de la trivia";

export function computeTop(rows, limit = 10) {
  const per = {}, all = new Map();
  for (const r of rows) {
    if (!bank[r.cat] || !(r.ok > 0)) continue;
    const nombre = r.nombre || r.email.split("@")[0], id = Number(r.id), ok = Number(r.ok), n = Math.max(ok, Number(r.n));
    (per[r.cat] = per[r.cat] || []).push({ id, nombre, ok, n });
    const t = all.get(id) || { id, nombre, ok: 0, n: 0 };
    t.ok += ok; t.n += n; all.set(id, t);
  }
  const rank = a => a.sort((x, y) => y.ok - x.ok || y.ok / y.n - x.ok / x.n || x.id - y.id).slice(0, limit).map(x => ({ ...x, pct: Math.round(100 * x.ok / x.n) }));
  return {
    general: { titulo: GAME_OVERALL_TITLE, top: rank([...all.values()]) },
    categorias: Object.keys(bank).map(cat => ({ cat, nombre: bank[cat].name, titulo: bank[cat].title, top: rank(per[cat] || []) })),
    jugadores: all.size,
  };
}
