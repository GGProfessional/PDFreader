/* The reference lists of a document: where they are and what stands in them. */
import { splitEntries } from "./entries.js";
import { bodyLines } from "./lines.js";

const HEADING = /^\s*(?:(?:chapter\s+)?(?:\d{1,2}(?:\.\d{1,2})*|[IVX]+|[A-Z])\.?\s+)?(?:references?(?: list| cited| and notes| and further reading)?|bibliography|(?:selected )?works cited|literature(?: cited)?|cited literature|list of references|notes and references|literatur(?:verzeichnis)?|quellen(?:verzeichnis)?|références(?: bibliographiques)?|bibliographie|referencias|bibliografía|riferimenti|bibliografia|literatuur(?:lijst)?)\s*:?\s*$/iu;
const AFTER = /^(?:(?:\d{1,2}|[A-Z]|[IVX]+)\.?\s+)?(?:appendi(?:x|ces)|supplement\p{L}*|acknowledge?ments?|about the authors?|authors?[’'] (?:contributions|information)|author (?:contributions|information|biograph\p{L}*)|index|list of (?:figures|tables)|glossary|chapter \d+|notes on contributors|funding|conflicts? of interest|data availability)\b.{0,50}$/iu;
const MOST_PAGES = 80;
const known = new WeakMap();
/** Resolves with [{ page, y, column, end: { page, y }, entries }], in the order of the pages. */
export function referenceLists(doc) {
  if (!known.has(doc) || known.get(doc).index !== doc.index.pages) known.set(doc, { index: doc.index.pages, made: read(doc) });
  return known.get(doc).made;
}
async function read(doc) {
  await doc.index.ready;
  const pages = [];
  doc.index.pages.forEach((raw, i) => { if (/^[^\S\n]*[^\n]{0,14}(?:refer|biblio|works|liter|cited|list of|notes and|selected|quellen|riferim|réf)/imu.test(raw) && raw.split("\n").some((line) => HEADING.test(line))) pages.push(i + 1); });
  const lists = [];
  for (const page of pages.slice(-60)) {
    const before = lists.at(-1);
    if (before && (before.end.page > page)) continue;
    const made = await readFrom(doc, page).catch((error) => { console.warn("A reference list could not be read:", error); return null; });
    if (made) lists.push(made);
  }
  return lists;
}
async function readFrom(doc, page) {
  const first = await bodyLines(doc, page);
  const at = first.findLastIndex((line) => HEADING.test(line.text));
  if (at < 0) return null;
  const heading = first[at], lines = [];
  let end = null, usual = 0;
  for (let n = page; n <= doc.pages && n < page + MOST_PAGES && !end; n++) {
    const part = n === page ? first.slice(at + 1) : await bodyLines(doc, n);
    if (n > page && !part.length) break;
    for (const line of part) {
      if (lines.length === 12) usual = [...lines].map(({ size }) => size).sort((a, b) => a - b)[6];
      if (lines.length > 1 && ((AFTER.test(line.text) && !/[.,]$/.test(line.text)) || HEADING.test(line.text) || (usual && line.size > usual * 1.22 && line.text.length < 90 && !/^\[?\d/.test(line.text)))) { end = line; break; }
      lines.push(line);
    }
    if (!end && n > page + 1 && !part.some((line) => /\b(?:1[6-9]|20)\d{2}\b/.test(line.text))) break; // this page is something else
  }
  const entries = splitEntries(lines);
  const dated = entries.filter(({ text }) => /\b(?:1[6-9]|20)\d{2}[a-z]?\b|n\.d\.|in press|forthcoming/i.test(text)).length;
  if (!entries.length || dated < entries.length * 0.4) return null;
  for (const entry of entries) {
    const own = lines.filter((line) => line.page === entry.page && line.column === (lines.find((l) => l.page === entry.page && l.x === entry.x)?.column ?? 0) && line.y <= entry.y && (entry.end.page !== entry.page || line.y >= entry.end.y - 1));
    entry.rect = [entry.x - 3, Math.min(...own.map(({ y }) => y), entry.y - 10) - 4, Math.max(entry.x + 60, ...own.map(({ right }) => right)) + 3, entry.y + 2];
  }
  return { page, y: heading.y, column: heading.column, end: { page: lines.at(-1).page, y: lines.at(-1).y }, entries };
}
/** The list that belongs to a page: the next one after it, or else the last. */
export const listFor = (lists, page) => lists.find((list) => list.end.page >= page) ?? lists.at(-1) ?? null;
/** Whether a place is inside a reference list. */
export const insideList = (lists, page, y, column = 0) => lists.some((list) => {
  if (page < list.page || page > list.end.page) return false;
  return page > list.page || column > list.column || (column === list.column && y < list.y);
});
