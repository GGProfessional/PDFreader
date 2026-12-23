/* Drawing text on PDF pages. The standard PDF fonts only know Western letters; other text is drawn as a picture. */
import { blobBytes, toBlob } from "./engine.js";

/** Embeds a standard font and says which text it can write. */
export async function fontFor(pdf, lib, name) {
  const font = await pdf.embedFont(lib.StandardFonts[name]);
  const known = new Set(font.getCharacterSet());
  return { font, name, can: (text) => [...text].every((c) => known.has(c.codePointAt(0))), known };
}
const css = (name) => `${/Oblique|Italic/.test(name) ? "italic " : ""}${/Bold/.test(name) ? "bold " : ""}{size}px ${/Courier/.test(name) ? "monospace" : /Times/.test(name) ? "serif" : "sans-serif"}`;
/**
 * Makes a line of text ready to draw: { width, height, picture, draw(page, { x, y, angle, opacity }) }, x and y being the start of the base line.
 * color: [r, g, b] from 0 to 1
 */
export async function lineOf(pdf, lib, kind, text, size, color = [0, 0, 0]) {
  const paint = lib.rgb(...color);
  if (kind.can(text)) return { width: kind.font.widthOfTextAtSize(text, size), height: size, picture: false, draw: (page, { x, y, angle = 0, opacity = 1 }) => page.drawText(text, { x, y, size, font: kind.font, color: paint, rotate: lib.degrees(angle), opacity }) };
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d"), font = (k) => css(kind.name).replace("{size}", String(size * k));
  pen.font = font(1);
  const wide = pen.measureText(text).width || 1, deep = size * 0.3, side = size * 0.15; // some letters reach over their edges
  const k = Math.min(4, 1600 / size, 12000 / (wide + 2 * side)); // a long line gets fewer dots, but is never cut off
  pen.font = font(k);
  const width = pen.measureText(text).width;
  canvas.width = Math.max(1, Math.ceil(width + 2 * side * k));
  canvas.height = Math.max(1, Math.ceil(size * 1.35 * k));
  const again = canvas.getContext("2d");
  again.font = font(k);
  again.fillStyle = `rgb(${color.map((c) => Math.round(c * 255)).join(" ")})`;
  again.fillText(text, side * k, (size * 1.35 - deep) * k);
  const image = await pdf.embedPng(await blobBytes(await toBlob(canvas)));
  return { width: width / k, height: size, picture: true, draw: (page, { x, y, angle = 0, opacity = 1 }) => {
    const turn = (angle * Math.PI) / 180;
    page.drawImage(image, { x: x + Math.sin(turn) * deep - Math.cos(turn) * side, y: y - Math.cos(turn) * deep - Math.sin(turn) * side, width: canvas.width / k, height: canvas.height / k, rotate: lib.degrees(angle), opacity });
  } };
}
export const hexColor = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);

/** Lays the text of a page over its picture without showing it, so that it can still be searched and copied. items: from PDF.js, viewport at scale 1 */
export function hiddenText(page, lib, kind, items, viewport) {
  const { font, known } = kind;
  const key = page.node.newFontDictionary("Hidden", font.ref), height = page.getHeight();
  const list = [lib.pushGraphicsState(), lib.beginText(), lib.setTextRenderingMode(3)];
  const T = viewport.transform;
  let lost = 0;
  for (const { str, width, transform: m } of items) {
    if (!str?.trim()) continue;
    const text = [...str].filter((c) => known.has(c.codePointAt(0)) || (lost++, false)).join("");
    if (!text.trim()) continue;
    const a = T[0] * m[0] + T[2] * m[1], b = T[1] * m[0] + T[3] * m[1], c = T[0] * m[2] + T[2] * m[3], d = T[1] * m[2] + T[3] * m[3];
    const x = T[0] * m[4] + T[2] * m[5] + T[4], y = T[1] * m[4] + T[3] * m[5] + T[5];
    const size = Math.hypot(c, d) || 1, turn = Math.atan2(b, a), natural = font.widthOfTextAtSize(text, size);
    const stretch = natural && width ? width / natural : 1;
    const cos = Math.cos(turn), sin = Math.sin(turn);
    list.push(lib.setFontAndSize(key, size), lib.setTextMatrix(cos * stretch, -sin * stretch, sin, cos, x, height - y), lib.showText(font.encodeText(text)));
  }
  list.push(lib.endText(), lib.popGraphicsState());
  if (list.length > 5) page.pushOperators(...list);
  return lost;
}
