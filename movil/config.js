/* Configuración de SpiderFinance móvil.
   - API_URL vacío  → modo local: sin cuentas, los datos quedan solo en este teléfono (como antes).
   - API_URL lleno  → se exige iniciar sesión y los datos se sincronizan con tu servidor.
   Ejemplo: API_URL: "https://api.tudominio.com" (sin "/" al final). */
window.SF_CONFIG = {
  API_URL: "https://pc-nilson.tail06618d.ts.net",
  // ID de cliente OAuth "Aplicación web" de Google Cloud (termina en .apps.googleusercontent.com)
  GOOGLE_CLIENT_ID: "249142446267-blam31di5emjckgvikdo90cudjb5agdi.apps.googleusercontent.com",
};
