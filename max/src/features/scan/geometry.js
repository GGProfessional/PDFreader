/*
 * Where words are on a page. All boxes here are in "upright units": PDF units of the page as it is shown at rotation `rotation`,
 * origin top left. That way text always runs along x, also on rotated pages.
 */
import { el, pdfjs } from "../../core/api.js";

export const uprightOf = (page, rotation = 0) => page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
export function toUpright(viewport, [x1, y1, x2, y2]) {
  const a = viewport.convertToViewportPoint(x1, y1), b = viewport.convertToViewportPoint(x2, y2);
  return { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
}
export function toPdf(viewport, { x0, y0, x1, y1 }) {
  const a = viewport.convertToPdfPoint(x0, y0), b = viewport.convertToPdfPoint(x1, y1);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}
const pen = el("canvas").getContext("2d");
pen.font = "20px sans-serif";
/** The words of a page with their boxes: [{ text, x0, y0, x1, y1 }]. Text that does not run from left to right is left out. */
export async function wordsOf(page, viewport) {
  const { items } = await page.getTextContent();
  const words = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [a, b, c, d, e, f] = item.transform;
    const at = viewport.convertToViewportPoint(e, f), ahead = viewport.convertToViewportPoint(e + a, f + b);
    const size = Math.hypot(c, d) || Math.hypot(a, b);
    if (ahead[0] - at[0] < Math.abs(ahead[1] - at[1]) * 4) continue;
    const full = pen.measureText(item.str).width || 1;
    for (const match of item.str.matchAll(/\S+/g)) {
      const from = pen.measureText(item.str.slice(0, match.index)).width / full, to = pen.measureText(item.str.slice(0, match.index + match[0].length)).width / full;
      words.push({ text: match[0], x0: at[0] + item.width * from, x1: at[0] + item.width * to, y0: at[1] - size * 0.8, y1: at[1] + size * 0.22 });
    }
  }
  return words;
}
export const inside = (words, box) => words.filter((w) => { const x = (w.x0 + w.x1) / 2, y = (w.y0 + w.y1) / 2; return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1; });
/** Groups words into lines, top to bottom, each from left to right. */
export function linesOf(words) {
  const lines = [];
  for (const word of [...words].sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)) {
    const middle = (word.y0 + word.y1) / 2;
    const line = lines.findLast((l) => middle > l.y0 && middle < l.y1 && (l.y0 + l.y1) / 2 > word.y0 && (l.y0 + l.y1) / 2 < word.y1);
    if (line) { line.words.push(word); line.y0 = Math.min(line.y0, word.y0); line.y1 = Math.max(line.y1, word.y1); } else lines.push({ y0: word.y0, y1: word.y1, words: [word] });
  }
  for (const line of lines) line.words.sort((a, b) => a.x0 - b.x0);
  return lines;
}
/** Joins words again. Pieces of one word (set apart by a font change) have no gap between them. */
export const joinWords = (words) => words.reduce((text, w, i) => text + (i && w.x0 - words[i - 1].x1 > (w.y1 - w.y0) * 0.08 ? " " : "") + w.text, "");
export const textOf = (words) => linesOf(words).map((line) => joinWords(line.words)).join("\n");

/** Draws a part of a page, with what was typed into its form. box in upright units, scale in pixels per unit. */
export async function renderRegion(page, viewport, box, scale) {
  const width = Math.max(1, Math.round((box.x1 - box.x0) * scale)), height = Math.max(1, Math.round((box.y1 - box.y0) * scale));
  const canvas = el("canvas", { width, height });
  canvas.getContext("2d", { willReadFrequently: true }); // its pixels are read afterwards
  await page.render({ canvas, viewport: page.getViewport({ scale, rotation: viewport.rotation, offsetX: -box.x0 * scale, offsetY: -box.y0 * scale }), annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE, background: "#ffffff" }).promise;
  return canvas;
}
