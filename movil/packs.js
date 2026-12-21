/* Imágenes de estado: paquetes incluidos, imágenes propias y el color que sale de ellas.
   Las imágenes propias se quedan en este teléfono (no se suben al servidor). */
(function (root) {
  "use strict";
  const STATES = [["sobra", "Te sobra dinero"], ["alras", "Estás al ras"], ["falta", "Te falta dinero"]];
  const art = dir => ({ sobra: `assets/packs/${dir}_sobra.svg`, alras: `assets/packs/${dir}_alras.svg`, falta: `assets/packs/${dir}_falta.svg` });
  // Spider es el de siempre: sin color propio, la app se ve como antes.
  const PACKS = [
    { id: "spider", name: "Spider", color: null },
    { id: "futbol", name: "Fútbol", color: "#17794A", img: art("futbol") },
    { id: "gato", name: "Gato", color: "#7446C8", img: art("gato") },
  ];

  /* ---------- color ---------- */
  function toHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function toRgb(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    return [f(0), f(8), f(4)];
  }
  const lum = rgb => rgb.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; })
    .reduce((t, v, i) => t + v * [.2126, .7152, .0722][i], 0);
  const contrastWhite = rgb => 1.05 / (lum(rgb) + .05);
  const hex = rgb => "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("");

  /** Color principal de unos píxeles RGBA, oscurecido lo necesario para que el texto blanco se lea. */
  function accentFrom(pixels) {
    const bins = Array.from({ length: 24 }, () => ({ w: 0, h: 0, s: 0 }));
    let total = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 128) continue;
      total++;
      const [h, s, l] = toHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
      const w = s * (1 - Math.abs(2 * l - 1));
      if (w < .15) continue; // grises, blancos y negros no cuentan
      const b = bins[Math.floor(h / 15) % 24];
      b.w += w; b.h += h * w; b.s += s * w;
    }
    const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
    // Si casi no hay color (fotos en blanco y negro) se usa un azul acero.
    const gray = !total || best.w < total * .01;
    const h = gray ? 215 : best.h / best.w, s = gray ? .25 : Math.min(.85, Math.max(.55, best.s / best.w));
    let l = .55;
    while (contrastWhite(toRgb(h, s, l)) < 4.5 && l > .15) l -= .01;
    return hex(toRgb(h, s, l));
  }

  /** Paquetes válidos de un archivo importado: nombre, color y las 3 imágenes incrustadas. */
  function readFile(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { return []; }
    if (!data || !Array.isArray(data.packs)) return [];
    const okImg = v => typeof v === "string" && v.length < 400000 && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(v);
    return data.packs.filter(p => p && p.img && STATES.every(([k]) => okImg(p.img[k])) && /^#[0-9a-f]{6}$/i.test(p.color))
      .map(p => ({ name: String(p.name || "Mis imágenes").slice(0, 20), color: p.color, img: Object.fromEntries(STATES.map(([k]) => [k, p.img[k]])) }));
  }

  const api = { STATES, PACKS, accentFrom, contrastWhite, readFile };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SFPacks = api;
})(this);
