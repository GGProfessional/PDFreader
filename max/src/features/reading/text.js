/*
 * The text of pages as headings and paragraphs, in reading order. Used by the reader view, the speed reader and reading aloud.
 * pageBlocks(doc, n) -> [{ type: "h1" | "h2" | "li" | "p", text, from }]
 *   from[i] = [item, offset]: where character i of the text comes from (item: position among the text pieces of the page).
 */
import { pageText } from "../../core/api.js";

const lineCache = new WeakMap(); // doc -> Map of page -> promise of lines
const blockCache = new WeakMap();
const cacheOf = (cache, doc) => { if (!cache.has(doc)) cache.set(doc, new Map()); return cache.get(doc); };

/** Lines of a page: { text, from, x, right, y, size, rtl, at } with y as distance from the top edge, 0..1 also in `at`. */
function pageLines(doc, n) {
  const cache = cacheOf(lineCache, doc);
  if (!cache.has(n)) cache.set(n, readLines(doc, n).catch(() => []));
  return cache.get(n);
}
/* Arabic letters are often stored as shapes ("ﺒ") and "fi" as one sign. Voices, search and the eye want plain letters. */
const SHAPES = /[\ufb00-\ufdff\ufe70-\ufeff]/;
function plain(str, index) {
  let text = "";
  const from = [];
  for (let i = 0; i < str.length; i++) {
    const letters = SHAPES.test(str[i]) ? str[i].normalize("NFKC") : str[i];
    text += letters;
    for (let k = 0; k < letters.length; k++) from.push([index, i]);
  }
  return { text, from };
}
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/g, LTR = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}]/gu;
const count = (text, letters) => text.match(letters)?.length ?? 0;
/** Pieces of a line with Hebrew or Arabic, from where they stand on the paper into the order in which they are read. */
function readingOrder(pieces, rtl) {
  const runs = [];
  for (const piece of [...pieces].sort((p, q) => p.x - q.x)) {
    const right = count(piece.str, RTL), left = count(piece.str, LTR);
    const way = right > left ? "rtl" : left ? "ltr" : null;
    const run = runs.at(-1);
    if (run && (run.way === way || (!way && run.way === (rtl ? "rtl" : "ltr")))) run.pieces.push(piece); else runs.push({ way: way ?? (rtl ? "rtl" : "ltr"), pieces: [piece] });
  }
  for (let i = 1; i < runs.length;) if (runs[i].way === runs[i - 1].way) { runs[i - 1].pieces.push(...runs[i].pieces); runs.splice(i, 1); } else i++;
  // A space or a dot inside a foreign phrase belongs to the phrase.
  for (let i = 1; i < runs.length - 1; i++) if (runs[i - 1].way === runs[i + 1].way && !runs[i].pieces.some((p) => count(p.str, RTL) || count(p.str, LTR))) { runs[i - 1].pieces.push(...runs[i].pieces, ...runs[i + 1].pieces); runs.splice(i--, 2); }
  for (const run of runs) if (run.way === "rtl") run.pieces.reverse();
  return (rtl ? runs.reverse() : runs).flatMap((run) => run.pieces);
}
/** Puts pieces on lines. gutter: a place that no line may cross. */
function groupLines(pieces, gutter = null) {
  const lines = [], gaps = [];
  let line = null;
  for (const piece of pieces) {
    const { x, y, size, right } = piece;
    const mirrored = piece.rtl || line?.rtl;
    let same = line && Math.abs(y - line.tail) < Math.max(size, line.size) * 0.45 && (mirrored ? x < line.right + size * 6 && right > line.x - size * 6 : x > line.right - size * 2);
    if (same && gutter !== null && (line.x + line.right < 2 * gutter) !== (x + right < 2 * gutter)) same = false;
    if (piece.str.trim()) {
      if (same && !mirrored && x - line.right > size * 1.2) gaps.push([line.right, x, line.chars, piece.str.length]);
      if (!same || x - line.reach > size * 6) { line = { pieces: [], x, right, reach: right, y, tail: y, size: 0, weight: 0, chars: 0, rtl: false }; lines.push(line); }
      if (size * piece.str.length > line.weight) { line.weight = size * piece.str.length; line.size = size; }
    } else if (!same) continue;
    if (Math.abs(y - line.tail) < size * 0.25) line.tail = y; // the lines of a crooked scan climb or fall a little with every word
    line.pieces.push(piece);
    line.chars += piece.str.length;
    line.rtl ||= piece.rtl;
    line.x = Math.min(line.x, x);
    line.reach = Math.max(line.reach, right);
    if (piece.str.trim()) line.right = Math.max(line.right, right); // PDF.js fills a gap between columns with one wide space
  }
  return { lines, gaps };
}
async function readLines(doc, n) {
  const page = await doc.pdf.getPage(n);
  const { items } = await page.getTextContent({ disableNormalization: true });
  // The way most of the text runs is up. Notes along the edge of the paper are left out.
  const turns = [0, 0, 0, 0], upright = page.getViewport({ scale: 1 });
  const turnOf = ([a, b]) => { const [p, q, r, s] = upright.transform; return (Math.round(Math.atan2(q * a + s * b, p * a + r * b) / (Math.PI / 2)) + 4) % 4; };
  for (const item of items) if (item.str?.trim()) turns[turnOf(item.transform)] += item.str.length;
  const turn = turns.indexOf(Math.max(...turns));
  const viewport = turn ? page.getViewport({ scale: 1, rotation: (page.rotate + 360 - turn * 90) % 360 }) : upright;
  const pieces = [];
  let index = -1;
  for (const item of items) {
    if (item.str === undefined) continue;
    index++;
    if (!item.str || (item.str.trim() && turnOf(item.transform) !== turn)) continue;
    const [a, b, , , e, f] = item.transform;
    const [x, y] = viewport.convertToViewportPoint(e, f);
    pieces.push({ str: item.str, index, x, y, right: x + item.width, size: Math.hypot(a, b) || item.height || 1, rtl: item.dir === "rtl" });
  }
  let { lines, gaps } = groupLines(pieces);
  // Two columns that are stored line by line, straight across: the same empty strip runs through many lines of text.
  if (gaps.length >= 5) {
    const middles = gaps.map(([from, to]) => (from + to) / 2).sort((p, q) => p - q), gutter = middles[middles.length >> 1];
    const across = gaps.filter(([from, to, before, after]) => from < gutter && to > gutter && before > 18 && after > 0);
    const texts = pieces.filter((piece) => piece.str.trim());
    const beyond = texts.filter((piece) => piece.x > gutter).reduce((sum, piece) => sum + piece.str.length, 0);
    if (across.length >= 5 && beyond / across.length > 18) {
      const found = groupLines(pieces, gutter).lines, ordered = [];
      let later = [];
      for (const line of found) {
        if (line.x > gutter) later.push(line); else {
          if (line.right > gutter) { ordered.push(...later); later = []; }
          ordered.push(line);
        }
      }
      lines = [...ordered, ...later];
    }
  }
  for (const line of lines) {
    line.at = line.y / viewport.height;
    line.size = Math.round(line.size * 10) / 10;
    const all = line.pieces.map((piece) => piece.str).join("");
    const mixed = line.rtl;
    line.rtl = mixed && count(all, RTL) >= count(all, LTR);
    line.text = "";
    line.from = [];
    let last = null;
    for (const piece of mixed ? readingOrder(line.pieces, line.rtl) : line.pieces) {
      const gap = last ? Math.max(piece.x - last.right, mixed ? last.x - piece.right : -Infinity) : 0;
      if (gap > piece.size * 0.18 && !/\s$/.test(line.text) && !/^\s/.test(piece.str)) { line.text += " "; line.from.push(line.from.at(-1)); }
      const { text, from } = plain(piece.str, piece.index);
      line.text += text;
      line.from.push(...from);
      if (piece.str.trim()) last = piece;
    }
    delete line.pieces;
  }
  return lines;
}
const shape = (line) => line.text.trim().replace(/\d+/g, "#");
const beside = (line, other) => other.x < line.right && other.right > line.x;
/** Headers and footers: lines near an edge which come back on other pages in the same place, and page numbers. */
function isRunning(line, lines, others) {
  if (line.at > 0.1 && line.at < 0.9) return false;
  if (/^[\s\-–|]*(page\s*)?(\d{1,4}|[ivxlc]{1,7})(\s*(of|\/)\s*\d+)?[\s\-–|]*$/i.test(line.text)) return true;
  if (!others.some((list) => list.some((other) => Math.abs(other.at - line.at) < 0.012 && shape(other) === shape(line)))) return false;
  // A line that goes on in the text below or above it belongs to the text.
  const inward = line.at < 0.5 ? 1 : -1;
  return !lines.some((other) => { const gap = (other.y - line.y) * inward; return gap > line.size * 0.5 && gap < line.size * 1.6 && Math.abs(other.size - line.size) < 0.4 && beside(line, other); });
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
const BULLET = /^\s*[•◦▪‣●○■□➢➤✓\uf0b7\uf0a7]/, LIST = /^\s*([•◦▪‣●○■□➢➤✓\uf0b7\uf0a7–—*-]|\(?(\d{1,3}|\p{L}|[ivx]{1,5})[.)])\s+(?=\S)/iu;
async function makeBlocks(doc, n) {
  const near = [n - 2, n - 1, n + 1, n + 2].filter((k) => k >= 1 && k <= doc.pages);
  const [lines, body, ...others] = await Promise.all([pageLines(doc, n), bodySize(doc), ...near.map((k) => pageLines(doc, k))]);
  const kept = lines.filter((line) => !isRunning(line, lines, others));
  if (!kept.length) { // recognised text of a scan has no pieces on the page itself
    const raw = (await pageText(doc, n)).trim();
    if (lines.length || !raw) return [];
    return raw.split(/\n\s*\n/).map((text) => text.replace(/(\p{L})-\n(\p{Ll})/gu, "$1$2").replace(/\s+/g, " ").trim()).filter(Boolean).map((text) => ({ type: "p", text, from: null }));
  }
  const gaps = kept.slice(1).map((line, i) => line.y - kept[i].y).filter((gap) => gap > 0 && gap < body * 3).sort((a, b) => a - b);
  const spacing = gaps[Math.floor(gaps.length / 3)] ?? body * 1.3;
  const spelled = [...kept, ...others.flat()].map((line) => line.text).join(" ").toLowerCase();
  const start = (line) => (line.rtl ? -line.right : line.x), end = (line) => (line.rtl ? -line.x : line.right); // both grow in the reading direction
  const blocks = [];
  let block = null, last = null;
  kept.forEach((line, i) => {
    let type = line.size > body * 1.45 ? "h1" : line.size > body * 1.13 && line.text.length < 160 ? "h2" : "p";
    const gap = last ? line.y - last.y : 0;
    const jumped = gap < -body; // the next column
    const ended = /[.!?:;”"')\]؟。]\s*$/.test(last?.text ?? "");
    const hyphen = /\p{L}[-\u00ad]\s*$/u.test(last?.text ?? "") && /^\s*\p{Ll}/u.test(line.text);
    // The line before was broken on purpose if the first word of this one had fitted on it.
    let broken = false;
    if (last && type === "p" && !jumped && !hyphen && Math.abs(start(line) - start(last)) < body * 4) {
      const near = kept.slice(Math.max(0, i - 4), i + 4).filter((other) => Math.abs(start(other) - start(last)) < body * 2 && Math.abs(other.size - last.size) < 0.6);
      const edge = Math.max(...near.map(end)), word = /^\s*\S+/.exec(line.text)[0].trim().length + 1.5;
      const room = edge - end(last), wide = (line.right - line.x) / Math.max(1, line.text.length);
      broken = room > word * wide * 1.15 && (ended || end(last) - start(last) < (edge - start(last)) * 0.6);
    }
    const mark = type === "p" && LIST.exec(line.text);
    const item = mark && (BULLET.test(mark[0]) || !block || ended || broken || block.type === "li" || block.type[0] === "h" || gap > spacing * 1.35);
    if (item) type = "li";
    const indent = last ? start(line) - start(last) : 0;
    const going = block?.type === "li" && type === "p" && start(line) > block.start - body * 0.5; // the second line of a list item
    const split = !block || item || (block.type !== type && !going) || (jumped ? ended : gap > Math.max(spacing * 1.35, line.size * (type === "p" ? 1.7 : 2)) || broken || (type === "p" && !going && indent > body * 0.9 && indent < body * 4 && ended) || (Math.abs(gap) < body * 0.45));
    if (split) { block = { type, text: "", from: [], start: start(line) }; blocks.push(block); } else if (hyphen && /\p{L}[-\u00ad]\s*$/u.test(block.text)) {
      const cut = block.text.search(/[-\u00ad]\s*$/); // "exam-" + "ple", but "well-" + "known" if the document writes "well-known" elsewhere
      const before = /\p{L}+$/u.exec(block.text.slice(0, cut))[0].toLowerCase(), after = /\p{L}+/u.exec(line.text)[0].toLowerCase();
      const keep = block.text[cut] === "-" && spelled.includes(`${before}-${after}`) ? 1 : 0;
      block.text = block.text.slice(0, cut + keep);
      block.from.length = cut + keep;
    } else if (!/\s$/.test(block.text)) { block.text += " "; block.from.push(block.from.at(-1)); }
    const skip = line.text.length - line.text.trimStart().length;
    block.text += line.text.slice(skip);
    block.from.push(...line.from.slice(skip));
    last = line;
  });
  return blocks.filter((b) => b.text.trim());
}
/** Cuts text into sentences: [{ start, end }]. */
const segmenter = new Intl.Segmenter(document.documentElement.lang || "en", { granularity: "sentence" });
export const sentences = (text) => [...segmenter.segment(text)].map(({ index, segment }) => ({ start: index, end: index + segment.length })).filter(({ start, end }) => text.slice(start, end).trim());
