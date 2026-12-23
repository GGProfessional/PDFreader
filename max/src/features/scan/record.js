/*
 * Recognised text. It is handed to PDF.js as if it were in the PDF, so selecting, highlighting, copying, search, tables
 * and everything else that reads text work on scans without knowing about them.
 *
 * Record: { version, pages: { [page]: { rotation, angle?, words: [[text, x0, x1, baseline, size, endOfLine], ...] } } }, in upright units (geometry.js).
 * rotation: how the page has to be turned to read it (a page can be scanned sideways or upside down). angle: how crooked its lines are, in degrees.
 */
import { db, emit, setPageTexts } from "../../core/api.js";
import { uprightOf } from "./geometry.js";

const VERSION = 1;
const records = new WeakMap(); // Doc -> record
const patched = new WeakSet();
export const recordOf = (doc) => records.get(doc) ?? null;
export const pageRaw = (entry) => entry.words.map(([text, , , , , end], i) => text + (end ? (i < entry.words.length - 1 ? "\n" : "") : " ")).join("");

/** The words in a part of a page, for tables and snips: [{ text, end, x0, y0, x1, y1 }], with the lines straight and the page the right way up. */
export function wordsFrom(page, entry, viewport, box) {
  const own = uprightOf(page, entry.rotation), a = ((entry.angle || 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), words = [];
  for (const [text, x0, x1, base, size, end] of entry.words) {
    const [x, y] = viewport.convertToViewportPoint(...own.convertToPdfPoint((x0 + x1) / 2, base - size * 0.3));
    if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) continue;
    const left = x0 * cos + base * sin, line = base * cos - x0 * sin;
    words.push({ text, end: !!end, x0: left, x1: left + (x1 - x0) / cos, y0: line - size * 0.8, y1: line + size * 0.22 });
  }
  return words;
}

/** The words of a page as text items of PDF.js. */
export function itemsOf(page, entry) {
  const viewport = uprightOf(page, entry.rotation);
  const items = [];
  const add = (str, x0, x1, base, size, hasEOL) => {
    const at = viewport.convertToPdfPoint(x0, base), right = viewport.convertToPdfPoint(x0 + 1, base), up = viewport.convertToPdfPoint(x0, base - 1);
    const u = [right[0] - at[0], right[1] - at[1]], v = [up[0] - at[0], up[1] - at[1]];
    items.push({ str, dir: "ltr", transform: [u[0] * size, u[1] * size, v[0] * size, v[1] * size, at[0], at[1]], width: (x1 - x0) * Math.hypot(...u), height: size * Math.hypot(...v), fontName: "scan", hasEOL });
  };
  entry.words.forEach(([text, x0, x1, base, size, end], i) => {
    add(text, x0, x1, base, size, !!end && i < entry.words.length - 1);
    if (!end) add(" ", x1, Math.max(x1, entry.words[i + 1]?.[1] ?? x1), base, size, false);
  });
  return items;
}
function patch(doc, page) {
  if (patched.has(page)) return page;
  patched.add(page);
  const original = page.streamTextContent.bind(page);
  page.streamTextContent = (options) => {
    const entry = records.get(doc)?.pages[page.pageNumber];
    if (!entry) return original(options);
    return new ReadableStream({ start(out) { out.enqueue({ items: itemsOf(page, entry), styles: { scan: { ascent: 0.8, descent: -0.2, vertical: false, fontFamily: "sans-serif" } }, lang: "en" }); out.close(); } });
  };
  return page;
}
/** Gives a document its recognised text. */
export function attach(doc, record, changed) {
  if (record?.version !== VERSION || !record.pages || typeof record.pages !== "object") return;
  if (!records.has(doc)) {
    const get = doc.pdf.getPage.bind(doc.pdf);
    doc.pdf.getPage = async (n) => patch(doc, await get(n));
  }
  records.set(doc, record);
  redraw(doc, changed ?? Object.keys(record.pages).map(Number));
  emit("scan-change", { doc, pages: Object.keys(record.pages).length });
  refreshTexts(doc);
}
/** Makes the search index agree with the record (for example after the index was made again). */
export function refreshTexts(doc) {
  const texts = {};
  for (const [n, entry] of Object.entries(records.get(doc)?.pages ?? {})) {
    const raw = pageRaw(entry);
    if (doc.index.has(+n) && doc.index.pages[n - 1] !== raw) texts[n] = raw;
  }
  if (Object.keys(texts).length) setPageTexts(doc, texts);
}
/** Pages that are on screen have to make their text layer again. */
function redraw(doc, pages) {
  for (const tab of doc.tabs) {
    if (tab.view.closed) continue;
    for (const n of pages) {
      const view = tab.view.pageView(n);
      if (!view?.pdfPage) continue;
      patch(doc, view.pdfPage);
      if (view.renderingState !== 0) view.reset();
    }
    tab.view.viewer.update();
  }
}
/** Adds pages: { [n]: entry }. An entry without words is kept too: the page was read, and is empty. */
export async function addPages(doc, entries) {
  const record = records.get(doc) ?? { version: VERSION, pages: {} }, all = { version: VERSION, pages: { ...record.pages, ...entries } };
  if (doc.closed || !doc.tabs.length) { records.set(doc, all); return keep(doc); } // closed while its pages were read: they are there the next time
  attach(doc, all, Object.keys(entries).map(Number));
  await keep(doc);
}
const keep = (doc) => (doc.locked ? null : db.set("scan", doc.id, records.get(doc))); // the text of a locked file is not kept, like its index
export async function removeAll(doc) {
  const pages = Object.keys(records.get(doc)?.pages ?? {}).map(Number);
  records.set(doc, { version: VERSION, pages: {} });
  emit("scan-change", { doc, pages: 0 });
  redraw(doc, pages);
  setPageTexts(doc, Object.fromEntries(pages.map((n) => [n, ""])));
  await db.delete("scan", doc.id);
}
