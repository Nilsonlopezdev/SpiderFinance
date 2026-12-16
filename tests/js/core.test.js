/* Pruebas de la lógica móvil. Ejecuta desde la raíz del repo:  node --test tests/js/*.test.js */
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../../movil/core.js");

const obligations = (db, m) => C.monthData(db, m).obligations;

test("un recurrente sin duración cuenta desde su inicio", () => {
  const db = C.blank();
  C.addRecurring(db, "obligation", "Internet", 100, "2027-01");
  assert.equal(obligations(db, "2026-12"), 0);
  assert.equal(obligations(db, "2030-06"), 100);
});

test("la duración termina en el mes correcto", () => {
  const db = C.blank();
  C.addRecurring(db, "obligation", "Arriendo", 1000, "2027-01", 6);
  assert.equal(obligations(db, "2027-06"), 1000);
  assert.equal(obligations(db, "2027-07"), 0);
});

test("editar un recurrente con duración aplica el nuevo valor y no duplica", () => {
  const db = C.blank();
  const id = C.addRecurring(db, "obligation", "Arriendo", 1000, "2027-01", 6);
  C.editRecurring(db, "obligation", id, "Arriendo", 1200, "2027-03");
  assert.equal(obligations(db, "2027-02"), 1000);
  assert.equal(obligations(db, "2027-03"), 1200); // antes seguía en 1000
  assert.equal(obligations(db, "2027-07"), 0);
});

test("desactivar un recurrente con duración sí lo desactiva", () => {
  const db = C.blank();
  const id = C.addRecurring(db, "obligation", "Arriendo", 1000, "2027-01", 6);
  C.deactivateRecurring(db, "obligation", id, "2027-05");
  assert.equal(obligations(db, "2027-04"), 1000);
  assert.equal(obligations(db, "2027-05"), 0); // antes seguía sumando
});

test("editar y luego desactivar", () => {
  const db = C.blank();
  const id = C.addRecurring(db, "obligation", "Arriendo", 1000, "2027-01", 6);
  C.editRecurring(db, "obligation", id, "Arriendo", 1200, "2027-03");
  C.deactivateRecurring(db, "obligation", id, "2027-05");
  assert.equal(obligations(db, "2027-04"), 1200);
  assert.equal(obligations(db, "2027-05"), 0);
});

test("editar dos veces el mismo mes deja el último valor", () => {
  const db = C.blank();
  const id = C.addRecurring(db, "income", "Salario", 2000, "2027-01");
  C.editRecurring(db, "income", id, "Salario", 2100, "2027-02");
  C.editRecurring(db, "income", id, "Salario", 2200, "2027-02");
  assert.equal(C.monthData(db, "2027-02").income, 2200);
});

test("borrar todo conserva los ajustes", () => {
  const db = C.blank();
  db.settings.currency = "COP";
  C.addRecurring(db, "income", "Salario", 2000, "2027-01");
  C.addMonthly(db, "obligation", "2027-01", "Regalo", 50, "2027-01-02");
  C.addGoal(db, "Moto", 5000);
  C.deleteAll(db);
  assert.equal(C.hasRecords(db), false);
  assert.equal(db.settings.currency, "COP");
});

test("objetivos: aportar y eliminar", () => {
  const db = C.blank();
  const id = C.addGoal(db, "Moto", 5000);
  C.contribute(db, id, 1500);
  assert.equal(C.activeGoals(db)[0].saved, 1500);
  C.removeGoal(db, id);
  assert.equal(C.activeGoals(db).length, 0);
});

test("racha de 3 meses positivos", () => {
  const db = C.blank();
  C.addRecurring(db, "income", "Salario", 2000, "2027-01");
  C.addRecurring(db, "obligation", "Arriendo", 1000, "2027-01");
  assert.deepEqual(C.streakInfo(db, "2027-03"), ["POSITIVO", 3]);
  assert.equal(C.streakDays(3, new Date(2027, 2, 10)), 31 + 28 + 10);
});

test("leer valores de dinero", () => {
  assert.equal(C.parseAmount("1.250.000"), 1250000);
  assert.equal(C.parseAmount("$ 850.000"), 850000);
  assert.equal(C.parseAmount("12,5"), 12.5);
  assert.ok(Number.isNaN(C.parseAmount("abc")));
  assert.ok(Number.isNaN(C.parseAmount("12abc")));
  assert.equal(C.money(1250000, "$"), "$1.250.000");
  assert.equal(C.money(-500, "COP"), "-COP 500");
});

test("normalize repara documentos incompletos", () => {
  const d = C.normalize({ goals: [{ id: 1 }], settings: { currency: "€" } });
  assert.deepEqual(d.rec, { income: [], obligation: [] });
  assert.equal(d.settings.alert_threshold, 90);
  assert.equal(d.settings.currency, "€");
  assert.equal(C.normalize(null).seq, 1);
});

test("animLevel acepta el valor viejo (true/false) y los niveles 0 a 2", () => {
  const C = require("../../movil/core.js");
  assert.equal(C.animLevel(true), 2);
  assert.equal(C.animLevel(false), 0);
  assert.equal(C.animLevel(undefined), 2);
  assert.equal(C.animLevel(0), 0);
  assert.equal(C.animLevel(1), 1);
  assert.equal(C.animLevel(7), 2);
  assert.equal(C.animLevel("x"), 2);
});

test("quitar un recurrente desde este mes lo oculta ya, y desde el próximo mes lo deja hasta este mes", () => {
  const db = C.blank();
  const a = C.addRecurring(db, "income", "Sueldo", 1000, "2026-06", null);
  const b = C.addRecurring(db, "income", "Extra", 500, "2026-06", null);
  C.deactivateRecurring(db, "income", a, "2026-12");           // desde este mes
  C.deactivateRecurring(db, "income", b, C.nextM("2026-12"));  // desde el próximo
  const dic = C.activeRecurring(db, "income", "2026-12");
  assert.deepEqual(dic.map(x => x.concept), ["Extra"], "Sueldo ya no aparece en diciembre");
  assert.equal(dic[0].end, "2026-12", "Extra se marca como terminando este mes");
  assert.equal(C.activeRecurring(db, "income", "2026-11").length, 2, "los meses anteriores no cambian");
  assert.equal(C.activeRecurring(db, "income", "2027-01").length, 0);
});

test("la versión de la app y la del service worker coinciden (si no, nadie recibe el aviso de actualización)", () => {
  const fs = require("node:fs");
  const app = fs.readFileSync(__dirname + "/../../movil/app.js", "utf8").match(/^const VERSION = "([^"]+)"/m)[1];
  const sw = fs.readFileSync(__dirname + "/../../movil/sw.js", "utf8").match(/const VERSION = "sf-([^"]+)"/)[1];
  assert.equal(sw, app);
});

test("sw.js, app.js y cuenta.js tienen sintaxis válida (un error en sw.js deja la app sin actualizaciones)", () => {
  const { execFileSync } = require("node:child_process");
  for (const f of ["sw.js", "app.js", "cuenta.js", "core.js", "tema.js"]) execFileSync(process.execPath, ["--check", __dirname + "/../../movil/" + f]);
});

/* ---------- ahorro v2 ---------- */
function ahorroBase() {
  const db = C.blank();
  const sueldo = C.addRecurring(db, "income", "Sueldo", 3000000, "2026-01", null);
  const bono = C.addRecurring(db, "income", "Bono", 200000, "2026-01", null);
  C.addRecurring(db, "obligation", "Arriendo", 1000000, "2026-01", null);
  const meta = C.addGoal(db, "Viaje", 1000000);
  return { db, sueldo, bono, meta };
}

test("ahorrar 1.000.000 con 200.000 al mes tarda 5 meses y un aporte extra lo acorta", () => {
  assert.equal(C.monthsToGoal(1000000, 0, 200000), 5);
  assert.equal(C.monthsToGoal(1000000, 0, 200000, 200000), 4);
  assert.equal(C.monthsToGoal(1000000, 0, 150000), 7, "redondea hacia arriba");
  assert.equal(C.monthsToGoal(1000000, 1200000, 200000), 0, "ya llegó");
  assert.equal(C.monthsToGoal(1000000, 0, 0), null, "sin ritmo no hay fecha");
});

test("el descuento automático suma cada mes y cuenta como gasto y baja el resultado", () => {
  const { db, bono, meta } = ahorroBase();
  assert.deepEqual(C.setAuto(db, meta, bono, 200000, "2026-01"), { ok: true });
  const g = db.goals[0];
  assert.equal(C.goalSaved(db, g, "2026-05"), 1000000, "enero a mayo = 5 meses");
  const d = C.monthData(db, "2026-03");
  assert.equal(d.result, 2000000, "el ahorro baja el resultado");
  assert.equal(d.ahorro, 200000);
  assert.equal(d.available, 2000000);
  assert.equal(d.obligations, d.rec_total + d.one_total + 200000);
});

test("no se puede apartar más de lo que tiene el ingreso elegido", () => {
  const { db, bono, meta } = ahorroBase();
  const otra = C.addGoal(db, "Moto", 500000);
  assert.equal(C.setAuto(db, meta, bono, 150000, "2026-01").ok, true);
  const r = C.setAuto(db, otra, bono, 100000, "2026-01");
  assert.equal(r.ok, false, "solo quedan 50.000 libres del bono");
  assert.equal(C.setAuto(db, otra, bono, 50000, "2026-01").ok, true);
  assert.equal(C.setAuto(db, meta, 999, 1000, "2026-01").ok, false, "ingreso inexistente");
});

test("quitar o cambiar el descuento desde un mes no toca los meses anteriores", () => {
  const { db, bono, meta } = ahorroBase();
  C.setAuto(db, meta, bono, 200000, "2026-01");
  C.setAuto(db, meta, bono, 100000, "2026-04");      // baja a 100.000 desde abril
  const g = db.goals[0];
  assert.equal(C.goalSaved(db, g, "2026-03"), 600000);
  assert.equal(C.goalSaved(db, g, "2026-05"), 800000, "abril y mayo a 100.000");
  C.stopAuto(db, meta, "2026-06");                    // se quita desde junio
  assert.equal(C.goalSaved(db, g, "2026-12"), 800000, "desde junio ya no suma");
});

test("si el ingreso fijo termina, el descuento deja de aplicarse solo", () => {
  const { db, bono, meta } = ahorroBase();
  C.setAuto(db, meta, bono, 200000, "2026-01");
  C.deactivateRecurring(db, "income", bono, "2026-04");
  assert.equal(C.goalSaved(db, db.goals[0], "2026-12"), 600000, "solo enero a marzo");
  assert.equal(C.monthData(db, "2026-06").ahorro, 0);
});

test("aportes voluntarios y retiros cambian lo ahorrado y el disponible del mes", () => {
  const { db, meta } = ahorroBase();
  assert.equal(C.contribute(db, meta, 300000, "2026-02", "2026-02-10"), true);
  assert.equal(C.monthData(db, "2026-02").available, 2200000 - 300000);
  assert.equal(C.withdraw(db, meta, 100000, "2026-03", "2026-03-05"), true);
  assert.equal(C.goalSaved(db, db.goals[0], "2026-03"), 200000);
  assert.equal(C.monthData(db, "2026-03").available, 2200000 + 100000, "un retiro devuelve dinero al mes");
  assert.equal(C.withdraw(db, meta, 500000, "2026-03"), false, "no se puede sacar más de lo ahorrado");
  assert.equal(C.withdraw(db, meta, 0, "2026-03"), false);
});

test("las metas viejas (sin reglas ni movimientos) se normalizan y siguen funcionando", () => {
  const db = C.normalize({ seq: 5, goals: [{ id: 1, name: "Moto", target: 5000, saved: 1500, active: true }] });
  assert.deepEqual(db.goals[0].rules, []);
  assert.equal(C.goalSaved(db, db.goals[0], "2026-12"), 1500);
  assert.equal(C.monthData(db, "2026-12").ahorro, 0);
});

test("alertas: texto distinto al pasar de 100% y de 150%", () => {
  const mk = (inc, obl) => ({ income: inc, obligations: obl, result: inc - obl });
  assert.equal(C.alertsOf(mk(1000, 500), .5, 90).length, 0);
  assert.match(C.alertsOf(mk(1000, 950), .95, 90)[0], /95%/);
  assert.match(C.alertsOf(mk(1000, 1300), 1.3, 90)[0], /130%.*faltan/);
  assert.match(C.alertsOf(mk(1000, 1600), 1.6, 90)[0], /Alerta alta/);
  assert.match(C.alertsOf(mk(0, 300), 0, 90)[0], /no has registrado ingresos/);
});

test("sugerencias: sin datos pide empezar; con déficit lo dice", () => {
  assert.equal(C.suggestions(C.blank(), "2026-12")[0].titulo, "Empieza por tus ingresos");
  const db = C.blank(); C.addRecurring(db, "income", "Sueldo", 1000, "2026-12", null); C.addRecurring(db, "obligation", "Renta", 1400, "2026-12", null);
  assert.ok(C.suggestions(db, "2026-12").some(x => /superan/.test(x.titulo)));
});

/* ---------- etapas ---------- */
test("stageOfDay y stageDays con inicios 16 y 30", () => {
  const s = [16, 30];
  assert.equal(C.stageOfDay(s, 20), 0);
  assert.equal(C.stageOfDay(s, 30), 1);
  assert.equal(C.stageOfDay(s, 5), 1);
  assert.equal(C.stageDays(s, 0), "16–29");
  assert.equal(C.stageDays(s, 1), "30–15");
  assert.equal(C.stageDays([1, 16], 1), "16–fin");
});

test("monthData por etapa separa ingresos, obligaciones y descuentos de ahorro", () => {
  const db = C.blank();
  db.etapas = { starts: [1, 16], listo: true, cerradas: {} };
  const i1 = C.addRecurring(db, "income", "Quincena 1", 1000, "2027-01", 0, 1);
  C.addRecurring(db, "income", "Quincena 2", 1000, "2027-01", 0, 16);
  C.addRecurring(db, "obligation", "Arriendo", 300, "2027-01", 0, 1);
  C.addMonthly(db, "obligation", "2027-01", "Mercado", 50, "2027-01-20", 20);
  const g = C.addGoal(db, "Viaje", 5000);
  C.setAuto(db, g, i1, 100, "2027-01");
  const a = C.monthData(db, "2027-01", 0), b = C.monthData(db, "2027-01", 1), m = C.monthData(db, "2027-01");
  assert.equal(a.income, 1000); assert.equal(a.obligations, 400); assert.equal(a.result, 600);
  assert.equal(b.income, 1000); assert.equal(b.obligations, 50); assert.equal(b.result, 950);
  assert.equal(m.result, a.result + b.result);
});

test("normalize conserva etapas y limpia valores raros", () => {
  const e = C.normalize({ etapas: { starts: [30, 16, 99, "x"], listo: true } }).etapas;
  assert.deepEqual(e.starts, [16, 30]);
  assert.equal(C.normalize({}).etapas.listo, false);
});

test("cambiar la división borra el mes actual y deja los anteriores", () => {
  const db = C.blank();
  db.etapas.listo = true;
  C.addRecurring(db, "income", "Sueldo", 1000, "2026-11");
  C.addRecurring(db, "obligation", "Luz", 80, "2027-01");
  C.addMonthly(db, "income", "2027-01", "Extra", 10, "2027-01-03");
  C.addMonthly(db, "income", "2026-12", "Extra", 10, "2026-12-03");
  assert.equal(C.setStages(db, [1, 16], "2027-01"), true);
  assert.equal(C.monthData(db, "2027-01").income, 0);
  assert.equal(C.monthData(db, "2026-12").income, 1010);
  assert.equal(C.monthData(db, "2026-11").income, 1000);
  assert.equal(C.setStages(db, [1, 16], "2027-01"), false); // sin cambio, no borra
});

test("primera vez no borra nada y el sobrante pasa como ingreso", () => {
  const db = C.blank();
  C.addRecurring(db, "income", "Sueldo", 1000, "2027-01");
  assert.equal(C.setStages(db, [1, 16], "2027-01"), false);
  assert.equal(C.monthData(db, "2027-01").income, 1000);
  const hoy = new Date(2027, 0, 16);
  const c = C.pendingCarry(db, hoy);
  assert.equal(c.result, 1000);
  C.resolveCarry(db, c, true, hoy);
  assert.equal(C.pendingCarry(db, hoy), null);
  const b = C.monthData(db, "2027-01", 1);
  assert.equal(b.extras[0].concept, "Sobrante de la etapa anterior");
  assert.equal(b.income, 1000);
});
