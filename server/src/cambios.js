/* Resume en palabras qué cambió entre dos versiones de los datos de un usuario.
   Solo cuenta qué se hizo (agregó, quitó, editó): nunca guarda montos ni nombres de movimientos. */

const KINDS = [
  ["rec", "income", ["ingreso fijo", "ingresos fijos"]],
  ["rec", "obligation", ["gasto recurrente", "gastos recurrentes"]],
  ["one", "income", ["ingreso adicional", "ingresos adicionales"]],
  ["one", "obligation", ["gasto puntual", "gastos puntuales"]],
];
const plural = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;
const list = (obj, g, k) => ((obj && obj[g] && obj[g][k]) || []);

export function describeChanges(before, after) {
  const a = before || {}, b = after || {}, out = [];
  for (const [g, k, label] of KINDS) {
    const A = new Map(list(a, g, k).map(x => [x.id, x])), B = new Map(list(b, g, k).map(x => [x.id, x]));
    const added = [...B.keys()].filter(id => !A.has(id)).length;
    const removed = [...A.keys()].filter(id => !B.has(id)).length;
    let edited = 0, ended = 0;
    if (g === "rec") for (const [id, r] of B) {
      const o = A.get(id); if (!o) continue;
      if (!o.end && r.end) ended++;
      else if ((o.versions || []).length !== (r.versions || []).length) edited++;
    }
    if (added) out.push(`agregó ${plural(added, label)}`);
    if (edited) out.push(`editó ${plural(edited, label)}`);
    if (ended) out.push(`terminó ${plural(ended, label)}`);
    if (removed) out.push(`quitó ${plural(removed, label)}`);
  }
  const GA = new Map((a.goals || []).map(g => [g.id, g])), GB = new Map((b.goals || []).map(g => [g.id, g]));
  const created = [...GB.keys()].filter(id => !GA.has(id)).length;
  const deleted = [...GB].filter(([id, g]) => g.active === false && GA.has(id) && GA.get(id).active !== false).length;
  if (created) out.push(`creó ${plural(created, ["objetivo de ahorro", "objetivos de ahorro"])}`);
  if (deleted) out.push(`eliminó ${plural(deleted, ["objetivo de ahorro", "objetivos de ahorro"])}`);
  let aportes = 0, retiros = 0, reglas = 0;
  for (const [id, g] of GB) {
    const o = GA.get(id); if (!o) continue;
    const had = new Set((o.log || []).map(x => x.id));
    for (const x of g.log || []) if (!had.has(x.id)) (x.amount < 0 ? retiros++ : aportes++);
    if (JSON.stringify(o.rules || []) !== JSON.stringify(g.rules || [])) reglas++;
  }
  if (aportes) out.push(`hizo ${plural(aportes, ["aporte al ahorro", "aportes al ahorro"])}`);
  if (retiros) out.push(`hizo ${plural(retiros, ["retiro del ahorro", "retiros del ahorro"])}`);
  if (reglas) out.push("cambió un descuento automático de ahorro");
  if (JSON.stringify(a.settings || {}) !== JSON.stringify(b.settings || {}) && a.settings) out.push("cambió ajustes");
  const text = out.join(", ");
  return (text || "guardó sin cambios").slice(0, 190);
}
