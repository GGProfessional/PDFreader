/* Checks the details of a reference, whether they come from the form, a guess, a file or a backup. */
import { tidy } from "./names.js";
import { bareDoi, TYPES } from "./styles.js";

const TEXT = { title: 600, container: 400, year: 20, volume: 40, issue: 40, pages: 60, publisher: 300, place: 120, edition: 60, number: 120, doi: 200, isbn: 40, arxiv: 40, url: 1000, accessed: 10 };
const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
const word = (value, size) => (typeof value === "string" || typeof value === "number" ? tidy(value).slice(0, size) : "");
export function cleanName(name) {
  if (!isObject(name)) return null;
  if (name.literal !== undefined) { const literal = word(name.literal, 300); return literal ? { literal } : null; }
  const family = word(name.family, 120), given = word(name.given, 120), suffix = word(name.suffix, 12);
  return family ? { family, given, ...(suffix && { suffix }) } : given ? { literal: given } : null;
}
export const cleanUrl = (value) => { const text = word(value, 1000); if (!/^https?:\/\//i.test(text)) return ""; try { return new URL(text) && text; } catch { return ""; } };
export function cleanItem(from) {
  if (!isObject(from)) return null;
  const item = { type: TYPES.some(([id]) => id === from.type) ? from.type : "report" };
  for (const [name, size] of Object.entries(TEXT)) { const text = word(from[name], size); if (text) item[name] = text; }
  for (const name of ["authors", "editors"]) item[name] = (Array.isArray(from[name]) ? from[name].slice(0, 500) : []).map(cleanName).filter(Boolean);
  for (const [name, most] of [["month", 12], ["day", 31]]) { const n = Number(from[name]); if (Number.isInteger(n) && n >= 1 && n <= most) item[name] = n; }
  if (item.doi) { item.doi = bareDoi(item.doi); if (!/^10\.\d{3,9}\/\S+$/.test(item.doi)) delete item.doi; }
  if (item.arxiv) { item.arxiv = item.arxiv.replace(/^arxiv:\s*/i, "").replace(/\s.*$/, ""); if (!/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/.test(item.arxiv)) delete item.arxiv; }
  if (item.pages) item.pages = item.pages.replace(/\s*(?:--+|[‐‑‒–—])\s*/g, "-");
  if (item.accessed && !/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(item.accessed)) delete item.accessed;
  if (item.url && !(item.url = cleanUrl(item.url))) delete item.url;
  if (item.url && ((item.arxiv && /arxiv/i.test(item.url)) || (item.doi && item.url.toLowerCase().endsWith(item.doi.toLowerCase())))) delete item.url; // it is made from the number
  if (item.month === undefined) delete item.day;
  return item;
}
export const isbnValid = (text) => {
  const digits = text.replace(/[^\dX]/gi, "").toUpperCase();
  if (/^\d{13}$/.test(digits)) return [...digits].reduce((sum, d, i) => sum + d * (i % 2 ? 3 : 1), 0) % 10 === 0;
  return /^\d{9}[\dX]$/.test(digits) && [...digits].reduce((sum, d, i) => sum + (d === "X" ? 10 : +d) * (10 - i), 0) % 11 === 0;
};
/** Two items that are the same work: the same DOI, or the same title and year. */
export const workKey = (item) => (item.doi ? `doi ${item.doi.toLowerCase()}` : `${(item.title ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")}|${item.year ?? ""}`);
