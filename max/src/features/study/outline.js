/* Makes a contents list for a file that has none, from the size, the font and the numbering of its lines. */
import { idle } from "../../core/api.js";

const NUMBERED = /^(\d{1,4}(?:\.\d{1,2}){0,4})[.)]?\s+\p{L}/u;
const NAMED = /^(chapter|part|section|appendix|kapitel|teil|chapitre|capítulo)\s+([\divxlc]+|[a-z])\b/i;
export async function makeOutline(doc) {
  const lines = [];
  const sizes = new Map(), fonts = new Map();
  const pages = Math.min(doc.pages, 3000);
  const read = async (n) => {
    const page = await doc.pdf.getPage(n);
    const { items } = await page.getTextContent();
    let line = null;
    const own = [];
    for (const item of items) {
      if (item.str === undefined) continue;
      const size = Math.round(Math.hypot(item.transform[2], item.transform[3]) * 2) / 2;
      if (item.str.trim()) {
        sizes.set(size, (sizes.get(size) ?? 0) + item.str.length);
        fonts.set(item.fontName, (fonts.get(item.fontName) ?? 0) + item.str.length);
        if (!line || Math.abs(line.y - item.transform[5]) > size * 0.5) { line = { page: n, text: "", size: 0, font: item.fontName, mixed: false, x: item.transform[4], y: item.transform[5] }; own.push(line); }
        if (line.font !== item.fontName) line.mixed = true;
        line.size = Math.max(line.size, size);
      }
      if (line) { line.text += item.str; if (item.hasEOL) { line.text += " "; } }
    }
    page.cleanup();
    return own;
  };
  for (let n = 1; n <= pages; n += 8) {
    const group = await Promise.all(Array.from({ length: Math.min(8, pages - n + 1) }, (_, i) => read(n + i).catch(() => [])));
    if (doc.closed) return [];
    lines.push(...group.flat());
    if (n % 200 === 1) await idle();
  }
  const most = (map) => [...map].sort((a, b) => b[1] - a[1])[0]?.[0];
  const usual = most(sizes), font = most(fonts);
  if (!usual) return [];

  const headings = [];
  for (const [i, line] of lines.entries()) {
    const text = line.text.replace(/\s+/g, " ").trim();
    if (text.length < 2 || text.length > 140 || !/\p{L}{2}/u.test(text)) continue;
    const number = NUMBERED.exec(text), named = NAMED.test(text);
    const big = line.size >= usual * 1.14;
    const other = line.font !== font && !line.mixed && line.size >= usual * 0.98;
    const next = lines[i + 1];
    const alone = !next || next.page !== line.page || Math.abs(line.y - next.y) > line.size * 1.15 || next.size !== line.size;
    const sentence = /[.,;:]$/.test(text) && !number;
    if (!(big || (other && alone && !sentence && text.length < 90 && /^[\p{Lu}\d]/u.test(text)) || ((number || named) && other))) continue;
    if (sentence && !big) continue;
    const last = headings.at(-1);
    if (last && last.page === line.page && last.size === line.size && last.font === line.font && last.y - line.y > 0 && last.y - line.y < line.size * 1.7 && !number && last.i === i - 1 && last.text.length + text.length < 160) { last.text += ` ${text}`; last.y = line.y; last.i = i; continue; } // a heading on two lines
    headings.push({ ...line, text, big, top: line.y, level: number ? number[1].split(".").length : 0, i });
  }
  // Running headers and footers come back on many pages, with or without the page number.
  const often = new Map();
  for (const h of headings) { const key = h.text.replace(/\d+/g, "#").toLowerCase(); (often.get(key) ?? often.set(key, new Set()).get(key)).add(h.page); }
  let list = headings.filter((h) => { const n = often.get(h.text.replace(/\d+/g, "#").toLowerCase()).size; return n <= 2 || (n <= Math.max(3, doc.pages * 0.04)) || NUMBERED.test(h.text) || NAMED.test(h.text); });
  // Too many "headings" means that the smaller ones are something else, such as bold words or table heads.
  if (list.length > doc.pages * 6 + 20) list = list.filter((h) => h.big);
  if (list.length > doc.pages * 8 + 40) return [];

  // Levels: larger letters stand higher; among equal ones the numbering decides.
  const steps = [...new Set(list.map((h) => (h.big ? h.size : 0)))].sort((a, b) => b - a).slice(0, 5);
  const root = [];
  const path = [];
  for (const h of list.slice(0, 5000)) {
    const at = steps.findIndex((size) => (h.big ? h.size : 0) >= size);
    const depth = (at < 0 ? steps.length : at) * 10 + h.level;
    const item = { title: h.text, page: h.page, point: { x: h.x, y: h.top + h.size }, items: [] };
    while (path.length && path.at(-1).depth >= depth) path.pop();
    (path.at(-1)?.item.items ?? root).push(item);
    path.push({ depth, item });
  }
  return root;
}
