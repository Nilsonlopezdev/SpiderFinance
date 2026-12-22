/* Servicio para usar SpiderFinance sin conexión. Sube VERSION al publicar cambios. */
const VERSION = "sf-3.6.0";
const SHELL = [
  "./", "index.html", "style.css", "trivia.css", "trivia.js", "tour.js", "trivia/preguntas.js", "trivia/motor.js", "config.js", "tema.js", "core.js", "packs.js", "cuenta.js", "app.js", "manifest.webmanifest", "privacidad.html",
  "fonts/plus-jakarta-sans-latin-600-normal.woff2", "fonts/plus-jakarta-sans-latin-700-normal.woff2", "fonts/plus-jakarta-sans-latin-800-normal.woff2",
  "fonts/bangers-latin-400-normal.woff2", "fonts/rubik-latin-500-normal.woff2", "fonts/rubik-latin-700-normal.woff2", "fonts/rubik-latin-800-normal.woff2",
  "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/apple-touch-icon.png", "assets/logo.png",
  ...["estado_al_ras", "estado_falta_dinero", "estado_sobra_dinero", "estado_sin_datos", "racha_al_ras", "racha_falta_dinero", "racha_sobra_dinero",
      "seccion_ajustes", "seccion_historial", "seccion_ingresos", "seccion_juego", "seccion_objetivos", "seccion_obligaciones", "seccion_proyeccion"]
    .map(n => `assets/${n}.webp`),
  ...["futbol", "gato"].flatMap(p => ["sobra", "alras", "falta"].map(k => `assets/packs/${p}_${k}.svg`)),
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)));
  // Sin skipWaiting: la versión nueva espera a que la persona toque "Actualizar" (mensaje SKIP_WAITING).
});

self.addEventListener("message", e => { if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting(); });

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  // Solo se guardan en caché los archivos de la propia app; la API y Google van siempre a internet.
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).catch(() => caches.match("index.html")))
  );
});
