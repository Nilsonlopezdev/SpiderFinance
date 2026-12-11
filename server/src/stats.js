/* Estadísticas y patrones de uso, calculados a partir de usuarios y eventos.
   Las horas y días se cuentan en la zona horaria de Colombia. */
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

/** Resumen de los datos financieros de un usuario para el panel (mes actual y tamaño). */
export function financeSummary(datos, now = new Date()) {
  if (!datos) return null;
  const month = dayKey(now).slice(0, 7);
  const rec = datos.rec || {}, one = datos.one || {};
  const activeIn = list => (list || []).map(r => {
    if (r.start > month || (r.end && r.end < month)) return 0;
    const v = (r.versions || []).find(v => v.from <= month && (!v.to || v.to >= month));
    return v ? Number(v.amount) || 0 : 0;
  }).reduce((a, b) => a + b, 0);
  const sumMonth = list => (list || []).filter(x => x.month === month).reduce((a, x) => a + (Number(x.amount) || 0), 0);
  const ingresos = activeIn(rec.income) + sumMonth(one.income);
  const obligaciones = activeIn(rec.obligation) + sumMonth(one.obligation);
  const goals = (datos.goals || []).filter(g => g.active !== false);
  return {
    mes: month,
    ingresos, obligaciones, resultado: ingresos - obligaciones,
    registros: (rec.income || []).length + (rec.obligation || []).length + (one.income || []).length + (one.obligation || []).length,
    objetivos: goals.map(g => ({ nombre: g.name, meta: g.target, ahorrado: g.saved })),
    moneda: (datos.settings && datos.settings.currency) || "$",
  };
}
