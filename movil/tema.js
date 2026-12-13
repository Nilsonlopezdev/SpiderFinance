/* Aplica el tema (noche por defecto) y el estilo visual antes de pintar, para que no parpadee. */
(function () {
  var t = "dark", k = "clasico";
  try { if (localStorage.getItem("sf.theme") === "light") t = "light"; if (localStorage.getItem("sf.skin") === "moderno") k = "moderno"; } catch (e) {}
  document.documentElement.dataset.theme = t;
  document.documentElement.dataset.skin = k;
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", k === "moderno" ? (t === "light" ? "#EEF0F4" : "#0B0B0D") : (t === "light" ? "#F4F7FB" : "#070A10"));
})();
