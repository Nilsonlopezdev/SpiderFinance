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
