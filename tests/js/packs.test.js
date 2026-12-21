const test = require("node:test");
const assert = require("node:assert");
const PK = require("../../movil/packs.js");

const fill = (r, g, b, n = 100) => Uint8ClampedArray.from({ length: n * 4 }, (_, i) => [r, g, b, 255][i % 4]);
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

test("el color sale de la imagen y el texto blanco se lee encima", () => {
  for (const [r, g, b] of [[255, 0, 0], [255, 230, 0], [0, 200, 90], [40, 90, 255], [250, 250, 250], [0, 0, 0]]) {
    const c = PK.accentFrom(fill(r, g, b));
    assert.match(c, /^#[0-9a-f]{6}$/);
    assert.ok(PK.contrastWhite(rgb(c)) >= 4.5, `${r},${g},${b} -> ${c}`);
  }
  const [r, g, b] = rgb(PK.accentFrom(fill(0, 200, 90)));
  assert.ok(g > r && g > b);
});

test("Spider no cambia colores y los demás paquetes traen los 3 estados", () => {
  assert.strictEqual(PK.PACKS[0].color, null);
  const fs = require("node:fs"), path = require("node:path");
  for (const p of PK.PACKS.slice(1))
    for (const [k] of PK.STATES) assert.ok(fs.existsSync(path.join(__dirname, "../../movil", p.img[k])), p.img[k]);
});

test("importar solo acepta paquetes con los 3 estados incrustados", () => {
  const i = "data:image/webp;base64,AAAA", img = { sobra: i, alras: i, falta: i };
  const bad = [{ name: "a", color: "#112233", img: { sobra: i, alras: i } }, { name: "b", color: "red", img },
    { name: "c", color: "#112233", img: { ...img, falta: "https://ejemplo.com/x.png" } }];
  const out = PK.readFile(JSON.stringify({ packs: [{ name: "Bien", color: "#112233", img }, ...bad] }));
  assert.deepStrictEqual(out.map(p => p.name), ["Bien"]);
  assert.deepStrictEqual(PK.readFile("no es json"), []);
});
