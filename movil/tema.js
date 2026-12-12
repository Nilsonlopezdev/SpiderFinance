/* Aplica el tema (noche por defecto) antes de pintar, para que no parpadee. */
(function () {
  var t = "dark";
  try { if (localStorage.getItem("sf.theme") === "light") t = "light"; } catch (e) {}
  document.documentElement.dataset.theme = t;
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", t === "light" ? "#F4F7FB" : "#070A10");
})();
