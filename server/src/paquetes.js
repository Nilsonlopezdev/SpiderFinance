/* Validación de un paquete de imágenes de estado (nombre, color y las 3 imágenes incrustadas). */
const IMG_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
export const ESTADOS = ["sobra", "alras", "falta"];
export function validarPaquete(body, cleanText, fail) {
  const { name, color, img } = body || {};
  const nombre = cleanText(name, 20) || "Paquete";
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) fail(400, "Color inválido.");
  if (!img || typeof img !== "object" || !ESTADOS.every(k => typeof img[k] === "string" && img[k].length < 400_000 && IMG_RE.test(img[k]))) fail(400, "Se necesitan las 3 imágenes.");
  return { nombre, color, img: Object.fromEntries(ESTADOS.map(k => [k, img[k]])) };
}
