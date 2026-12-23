/* Where every letter of a page really is. The text layer only knows where a whole piece of text is, so a word inside it can be some letters off. */
import { fold, pdfjs } from "../../core/api.js";
import { map } from "./model.js";

const times = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
/** Letters in the order in which the page draws them, form fields and notes included: [{ text, rect, line }]. line: a number that changes with every new line. */
export async function lettersOf(page) {
  const { fnArray, argsArray } = await page.getOperatorList(), { OPS } = pdfjs, out = [], stack = [], open = [];
  let s = { m: [1, 0, 0, 1, 0, 0], tm: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0, size: 0, dir: 1, char: 0, word: 0, wide: 1, lead: 0, rise: 0, em: 0.001, down: false }, line = 0, last = null;
  const push = () => { stack.push({ ...s }); }, pop = () => { if (stack.length) s = stack.pop(); };
  const enter = (...matrices) => { open.push(stack.length); push(); for (const m of matrices) if (m) s.m = times(s.m, [...m]); };
  const leave = () => { const depth = open.pop(); while (depth !== undefined && stack.length > depth) pop(); };
  const go = (x, y) => { s.x = s.lx += x; s.y = s.ly += y; };
  const show = (glyphs) => {
    if (!s.size) return;
    const place = times(s.m, times(s.tm, [s.wide * s.dir, 0, 0, s.dir, s.x, s.y + s.rise]));
    let at = 0;
    for (const glyph of glyphs) {
      if (typeof glyph === "number") { at += ((s.down ? 1 : -1) * glyph * s.size) / 1000; continue; }
      if (!glyph) continue;
      const gap = (glyph.isSpace ? s.word : 0) + s.char, wide = (s.down ? -(glyph.vmetric?.[0] ?? -1000) : glyph.width) * s.size * s.em;
      const [l, b, r, t] = s.down ? [-s.size / 2, -at - wide, s.size / 2, -at] : [at, -0.25 * s.size, at + wide, 0.92 * s.size];
      const points = [[l, b], [r, b], [r, t], [l, t]].map(([x, y]) => map(place, x, y)), xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
      const text = glyph.unicode ?? "", rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const base = map(place, at, 0), along = Math.hypot(place[0], place[1]) || 1, ux = place[0] / along, uy = place[1] / along;
      if (!last || Math.abs((base[0] - last[0]) * uy - (base[1] - last[1]) * ux) > 0.6 * Math.max(1, rect[3] - rect[1])) line++;
      last = base;
      if (text) out.push({ text, rect, line });
      at += s.down ? wide - gap : wide + gap;
    }
    if (s.down) s.y -= at; else s.x += at * s.wide * s.dir;
  };
  for (let i = 0; i < fnArray.length; i++) {
    const a = argsArray[i];
    switch (fnArray[i]) {
      case OPS.save: push(); break;
      case OPS.restore: if (stack.length > (open.at(-1) ?? -1) + 1 || !open.length) pop(); break;
      case OPS.transform: s.m = times(s.m, [...a]); break;
      case OPS.paintFormXObjectBegin: enter(a[0]); break;
      case OPS.beginAnnotation: enter(a[2], a[3]); break;
      case OPS.paintFormXObjectEnd: case OPS.endAnnotation: leave(); break;
      case OPS.setGState: for (const [key, value] of a[0] ?? []) if (key === "Font") font(value[0], value[1]); break;
      case OPS.beginText: s.tm = [1, 0, 0, 1, 0, 0]; s.x = s.y = s.lx = s.ly = 0; break;
      case OPS.setTextMatrix: { const m = a.length === 6 ? a : a[0]; s.tm = [0, 1, 2, 3, 4, 5].map((k) => m[k]); s.x = s.y = s.lx = s.ly = 0; break; }
      case OPS.moveText: go(a[0], a[1]); break;
      case OPS.setLeadingMoveText: s.lead = a[1]; go(a[0], a[1]); break;
      case OPS.nextLine: go(0, s.lead); break;
      case OPS.setLeading: s.lead = -a[0]; break;
      case OPS.setCharSpacing: s.char = a[0]; break;
      case OPS.setWordSpacing: s.word = a[0]; break;
      case OPS.setHScale: s.wide = a[0] / 100; break;
      case OPS.setTextRise: s.rise = a[0]; break;
      case OPS.setFont: font(a[0], a[1]); break;
      case OPS.showText: case OPS.showSpacedText: show(a[0]); break;
    }
  }
  return out;
  function font(id, size) {
    let face = null;
    try { face = page.commonObjs.get(id); } catch { /* not there: the usual measures are used */ }
    s.size = Math.abs(size); s.dir = size < 0 ? -1 : 1; s.down = !!face?.vertical; s.em = Math.abs(face?.fontMatrix?.[0] || 0.001);
  }
}
/** Text without the things that differ from place to place: spaces, hyphens, capitals, accents. */
export const squash = (text) => fold(String(text ?? "").normalize("NFKC")).toLowerCase().replace(/[\s\p{Cc}\p{Cf}\p{Pd}]+/gu, "");
const union = (list) => list.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
const middle = ([x1, y1, x2, y2]) => [(x1 + x2) / 2, (y1 + y2) / 2];

/** A function that finds a text next to where it should be: (text, rects) => its real rectangles, one for each line, or null. */
export function finder(letters) {
  let all = "";
  const owner = [];
  letters.forEach((letter, i) => { const text = squash(letter.text); all += text; for (let k = 0; k < text.length; k++) owner.push(i); });
  return (text, rects) => {
    const wanted = squash(text), [x, y] = middle(union(rects));
    if (!wanted) return null;
    let best = null, near = Infinity;
    for (let at = all.indexOf(wanted); at >= 0; at = all.indexOf(wanted, at + 1)) {
      const hit = letters.slice(owner[at], owner[at + wanted.length - 1] + 1), [u, v] = middle(union(hit.map((l) => l.rect))), far = Math.hypot(u - x, v - y);
      if (far < near) { near = far; best = hit; }
    }
    return best && [...Map.groupBy(best, (l) => l.line).values()].map((line) => union(line.map((l) => l.rect)));
  };
}
/** What can be read inside a rectangle, line by line. */
export function readInside(letters, [x1, y1, x2, y2]) {
  const hit = letters.filter(({ rect }) => { const [x, y] = middle(rect); return x > x1 && x < x2 && y > y1 && y < y2; });
  return [...Map.groupBy(hit, (l) => l.line).values()].map((line) => line.map((l) => l.text).join("").replace(/\s+/g, " ").trim()).filter(Boolean);
}
/** How often the words can still be read outside the boxes. */
export function countOutside(letters, boxes, words) {
  let all = "";
  const owner = [], seen = new Set();
  letters.forEach((letter, i) => { const text = squash(letter.text); all += text; for (let k = 0; k < text.length; k++) owner.push(i); });
  const covered = ({ rect }) => { const [x, y] = middle(rect); return boxes.some(([x1, y1, x2, y2]) => x >= x1 && x <= x2 && y >= y1 && y <= y2); };
  let count = 0;
  for (const word of words.map(squash).sort((a, b) => b.length - a.length)) for (let at = all.indexOf(word); at >= 0; at = all.indexOf(word, at + 1)) {
    const hit = owner.slice(at, at + word.length);
    if (hit.some((i) => seen.has(i)) || hit.every((i) => covered(letters[i]))) continue;
    hit.forEach((i) => seen.add(i));
    count++;
  }
  return count;
}
