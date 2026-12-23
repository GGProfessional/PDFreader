/*
 * The text of pages as headings and paragraphs, in reading order. Used by the reader view, the speed reader and reading aloud.
 * pageBlocks(doc, n) -> [{ type: "h1" | "h2" | "p", text, from }]
 *   from[i] = [item, offset]: where character i of the text comes from (item: position among the text pieces of the page).
 */
import { pageText } from "../../core/api.js";

const lineCache = new WeakMap(); // doc -> Map of page -> promise of lines
const blockCache = new WeakMap();
const cacheOf = (cache, doc) => { if (!cache.has(doc)) cache.set(doc, new Map()); return cache.get(doc); };

/** Lines of a page: { text, from, x, right, y, size, height } with y as distance from the top edge, 0..1 also in `at`. */
function pageLines(doc, n) {
  const cache = cacheOf(lineCache, doc);
  if (!cache.has(n)) cache.set(n, readLines(doc, n).catch(() => []));
  return cache.get(n);
}
async function readLines(doc, n) {
  const page = await doc.pdf.getPage(n);
  const { items } = await page.getTextContent({ disableNormalization: true });
  const viewport = page.getViewport({ scale: 1 });
  const lines = [];
  let line = null, index = -1;
  for (const item of items) {
    if (item.str === undefined) continue;
    index++;
    const [a, b, , , e, f] = item.transform;
    const size = Math.hypot(a, b) || item.height || 1;
    const [x, y] = viewport.convertToViewportPoint(e, f);
    const same = line && Math.abs(y - line.y) < Math.max(size, line.size) * 0.45 && x > line.right - size * 2;
    if (item.str.trim()) {
      if (!same || x - line.right > size * 6) { line = { text: "", from: [], x, right: x, y, size: 0, weight: 0 }; lines.push(line); }
      else if (x - line.right > size * 0.18 && !/\s$/.test(line.text) && !/^\s/.test(item.str)) { line.text += " "; line.from.push(line.from.at(-1)); }
      if (size * item.str.length > line.weight) { line.weight = size * item.str.length; line.size = size; }
    } else if (!same) continue;
    for (let i = 0; i < item.str.length; i++) line.from.push([index, i]);
    line.text += item.str;
    line.right = Math.max(line.right, x + item.width);
  }
  for (const each of lines) { each.at = each.y / viewport.height; each.size = Math.round(each.size * 10) / 10; }
  return lines;
}
const shape = (line) => line.text.trim().replace(/\d+/g, "#");
/** Headers and footers: lines near an edge which come back on other pages in the same place, and page numbers. */
function isRunning(line, others) {
  if (line.at > 0.1 && line.at < 0.9) return false;
  if (/^[\s\-–|]*(page\s*)?(\d{1,4}|[ivxlc]{1,7})(\s*(of|\/)\s*\d+)?[\s\-–|]*$/i.test(line.text)) return true;
  return others.some((lines) => lines.some((other) => Math.abs(other.at - line.at) < 0.012 && shape(other) === shape(line)));
}
const sizes = new WeakMap();
/** The size most of the text is set in. */
function bodySize(doc) {
  if (!sizes.has(doc)) sizes.set(doc, (async () => {
    const weight = new Map(), step = Math.max(1, Math.floor(doc.pages / 8));
    for (let n = 1; n <= doc.pages; n += step) for (const line of await pageLines(doc, n)) weight.set(line.size, (weight.get(line.size) ?? 0) + line.text.length);
    return [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12;
  })());
  return sizes.get(doc);
}
export function pageBlocks(doc, n) {
  const cache = cacheOf(blockCache, doc);
  if (!cache.has(n)) cache.set(n, makeBlocks(doc, n));
  return cache.get(n);
}
async function makeBlocks(doc, n) {
  const near = [n - 2, n - 1, n + 1, n + 2].filter((k) => k >= 1 && k <= doc.pages);
  const [lines, body, ...others] = await Promise.all([pageLines(doc, n), bodySize(doc), ...near.map((k) => pageLines(doc, k))]);
  const kept = lines.filter((line) => !isRunning(line, others));
  if (!kept.length) { // recognised text of a scan has no pieces on the page itself
    const raw = (await pageText(doc, n)).trim();
    if (lines.length || !raw) return [];
    return raw.split(/\n\s*\n/).map((text) => text.replace(/(\p{L})-\n(\p{Ll})/gu, "$1$2").replace(/\s+/g, " ").trim()).filter(Boolean).map((text) => ({ type: "p", text, from: null }));
  }
  const gaps = kept.slice(1).map((line, i) => line.y - kept[i].y).filter((gap) => gap > 0 && gap < body * 3).sort((a, b) => a - b);
  const spacing = gaps[Math.floor(gaps.length / 3)] ?? body * 1.3;
  const blocks = [];
  let block = null, last = null;
  for (const line of kept) {
    const type = line.size > body * 1.45 ? "h1" : line.size > body * 1.13 && line.text.length < 160 ? "h2" : "p";
    const gap = last ? line.y - last.y : 0;
    const jumped = gap < -body; // the next column
    const ended = /[.!?:;”"')\]]\s*$/.test(last?.text ?? "");
    const split = !block || block.type !== type || (jumped ? ended : gap > Math.max(spacing * 1.35, line.size * (type === "p" ? 1.7 : 2)) || (type === "p" && line.x - last.x > body * 0.9 && line.x - last.x < body * 4 && ended) || (Math.abs(gap) < body * 0.45));
    if (split) { block = { type, text: "", from: [] }; blocks.push(block); } else if (/\p{L}[-\u00ad]\s*$/u.test(block.text) && /^\s*\p{Ll}/u.test(line.text)) {
      const cut = block.text.search(/[-\u00ad]\s*$/); // "exam-" + "ple"
      block.text = block.text.slice(0, cut);
      block.from.length = cut;
    } else if (!/\s$/.test(block.text)) { block.text += " "; block.from.push(block.from.at(-1)); }
    const start = line.text.length - line.text.trimStart().length;
    block.text += line.text.slice(start);
    block.from.push(...line.from.slice(start));
    last = line;
  }
  return blocks.filter((b) => b.text.trim());
}
/** Cuts text into sentences: [{ start, end }]. */
const segmenter = new Intl.Segmenter(document.documentElement.lang || "en", { granularity: "sentence" });
export const sentences = (text) => [...segmenter.segment(text)].map(({ index, segment }) => ({ start: index, end: index + segment.length })).filter(({ start, end }) => text.slice(start, end).trim());
