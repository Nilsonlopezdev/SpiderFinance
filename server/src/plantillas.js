/* Plantillas de correo. {{nombre}} y {{motivo}} se reemplazan al enviar.
   Una línea que contiene {{motivo}} se quita si no se escribió motivo. */

export const BASE = [
  { clave: "bloqueo", nombre: "Cuenta bloqueada", asunto: "Tu cuenta de SpiderFinance fue bloqueada",
    mensaje: "Hola {{nombre}},\n\nBloqueamos tu cuenta de SpiderFinance. Mientras esté bloqueada no podrás iniciar sesión.\n\nMotivo: {{motivo}}\n\nTus datos no se han borrado. Si crees que es un error, responde a este correo y lo revisamos." },
  { clave: "eliminacion", nombre: "Cuenta eliminada por el administrador", asunto: "Tu cuenta de SpiderFinance fue eliminada",
    mensaje: "Hola {{nombre}},\n\nEliminamos tu cuenta de SpiderFinance y todos los datos asociados a ella.\n\nMotivo: {{motivo}}\n\nEsta acción no se puede deshacer. Si necesitas una cuenta nueva, puedes registrarte de nuevo cuando quieras." },
  { clave: "eliminacion_propia", nombre: "Confirmación: eliminaste tu cuenta", asunto: "Confirmación: tu cuenta de SpiderFinance fue eliminada",
    mensaje: "Hola {{nombre}},\n\nTal como lo pediste, eliminamos tu cuenta de SpiderFinance y todos tus datos. Si no fuiste tú, escríbenos de inmediato respondiendo a este correo.\n\nGracias por haber usado la app." },
];
// Ejemplos editables (sin clave): se crean solo la primera vez.
export const EJEMPLOS = [
  { nombre: "Mantenimiento programado", asunto: "Mantenimiento de SpiderFinance", mensaje: "Hola {{nombre}},\n\nVamos a hacer un mantenimiento breve. Durante ese rato la app puede tardar en sincronizar, pero tus datos están a salvo." },
  { nombre: "Novedades de la app", asunto: "Novedades en SpiderFinance", mensaje: "Hola {{nombre}},\n\nActualizamos SpiderFinance con mejoras. Abre la app y toca \"Actualizar\" cuando veas el aviso." },
];

export function renderTemplate(text, { nombre = "", motivo = "" } = {}) {
  const n = String(nombre || "").trim() || "";
  return String(text)
    .split("\n")
    .filter(line => motivo || !line.includes("{{motivo}}"))
    .join("\n")
    .replaceAll("{{nombre}}", n)
    .replaceAll("{{motivo}}", motivo)
    .replace(/Hola ,/g, "Hola,")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
