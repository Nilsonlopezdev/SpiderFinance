#!/usr/bin/env node
/* Agrega preguntas al banco del minijuego sin escribir código.
   Uso:  node scripts/preguntas-importar.js nuevas.json
   nuevas.json = lista de {"cat":"anime","lvl":"f","q":"¿...?","ok":"Correcta","bad":["m1","m2","m3"],"fact":"dato opcional"}
   cat: spidey | anime | games | memes | autos | mix     lvl: f (facilito) | m (le sabes) | p (profesional)
   Las preguntas con texto repetido o con opciones inválidas se saltan y se avisa. Reescribe movil/trivia/preguntas.js. */
const fs = require("fs"), path = require("path");
const file = path.join(__dirname, "../movil/trivia/preguntas.js");
const BANK = require(file), T = require("../movil/trivia/motor.js");
const input = JSON.parse(fs.readFileSync(process.argv[2] || "", "utf8"));
const seen = new Set(T.build(BANK).map(q => q.id));
let added = 0, skipped = 0;
for (const n of input) {
  const bad = (n.bad || []).map(String);
  const opts = [n.ok, ...bad];
  const valid = BANK[n.cat] && T.LEVELS[n.lvl] && n.q && bad.length === 3 && opts.every(o => o && String(o).length < 100) && new Set(opts).size === 4 && String(n.q).length < 200;
  const id = T.qid(n.q || "");
  if (!valid || seen.has(id)) { skipped++; console.log("Se salta:", String(n.q).slice(0, 70)); continue; }
  seen.add(id); BANK[n.cat][n.lvl].push([n.q, String(n.ok), ...bad, n.fact || ""]); added++;
}
const src = fs.readFileSync(file, "utf8");
const head = src.slice(0, src.indexOf("(function"));
const body = "(function (root) {\n  const BANK = " + JSON.stringify(BANK, null, 1).replace(/\n\s{2,}(?=[^\s{}\[\]])/g, "\n  ") + ";\n\n  if (typeof module !== \"undefined\" && module.exports) module.exports = BANK;\n  else root.SF_BANK = BANK;\n})(typeof self !== \"undefined\" ? self : globalThis);\n";
fs.writeFileSync(file, head + body);
console.log(`Agregadas ${added}, saltadas ${skipped}. Ahora corre: npm test`);
