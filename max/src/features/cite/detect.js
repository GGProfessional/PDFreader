/* A first guess at the details of a document, from its properties and the text of its first pages. The person can correct everything. */
import { cleanItem, isbnValid } from "./item.js";
import { pageLines } from "./lines.js";
import { ORGANISATION, parseNames, tidy } from "./names.js";

const MONTHS = "january february march april may june july august september october november december".split(" ");
const BAD_TITLE = /^(?:untitled|microsoft word|microsoft powerpoint|powerpoint|document\d*|title|slide \d|scan|print|layout|main|paper|manuscript|template|book|pii:|doi:|arxiv|https?:)|\.(?:docx?|pdf|tex|dvi|indd|qxd|pptx?|rtf|odt)$|^[\w-]+$|^\d/i;
const NOT_TITLE = /^(?:arxiv:|vol(?:ume)?\b|issn|isbn|doi\b|https?:|www\.|©|copyright|journal of\b|proceedings of\b|international journal|research article|original (?:article|research)|review article|article|open access|available online|contents|abstract|chapter \d+$|working paper|technical report$|preprint)/i;
const NOT_NAME = /@|https?:|\b(?:abstract|introduction|keywords?|received|accepted|published|journal|volume|email|e-mail|corresponding|street|road|usa|uk|china|germany|france|version|draft|page|contents|chapter|edition|supervis\w*|submitted|thesis|dissertation|january|february|march|april|june|july|august|september|october|november|december|table|figure|report|summary|study|the|with|from|this|for)\b/i;
const squash = (text) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const niceName = (word) => (/^\p{Lu}{2,}(?:[-'’]\p{Lu}+)*$/u.test(word) && word.length > 3 ? word.toLowerCase().replace(/(^|[-'’])\p{L}/gu, (c) => c.toUpperCase()) : word);

const DOI = /\b10\.\d{4,9}\/[^\s"<>“”|]+/;
const cleanDoi = (text) => { let doi = text?.replace(/[.,;:'’\]}]+$/, "") ?? ""; while (/\)$/.test(doi) && (doi.match(/\(/g) ?? []).length < (doi.match(/\)/g) ?? []).length) doi = doi.slice(0, -1).replace(/[.,;:]+$/, ""); return doi; };
export function findIds(text) {
  const at = DOI.exec(text), doi = at && !/\bsee(?: also)?:?\s+(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:?\s*)?$/i.test(text.slice(Math.max(0, at.index - 40), at.index)) ? cleanDoi(at[0]) : "";
  const arxiv = /arxiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/i.exec(text)?.[1] ?? "";
  const isbn = [...text.matchAll(/ISBN(?:-1[03])?(?:\s*\([^)]{1,20}\))?[:\s]*([\dX][\dX\s–-]{8,20}[\dX])/gi)].map((match) => match[1].replace(/[–\s]+/g, "-")).find(isbnValid) ?? "";
  return { doi, arxiv, isbn };
}
export function findDate(text) {
  const now = new Date().getFullYear() + 1, fits = (year) => year >= 1500 && year <= now;
  const name = `(${MONTHS.map((month) => `${month.slice(0, 3)}(?:${month.slice(3) || "$"}${month === "september" ? "|t" : ""})?`).join("|")})\\.?`;
  const month = (word) => MONTHS.findIndex((full) => full.startsWith(word.toLowerCase().slice(0, 3))) + 1;
  for (const lead of ["(?:first )?published(?: online| on)?:?\\s*", "publication date:?\\s*", "available online:?\\s*", "\\[[\\w.-]+\\]\\s*", ""]) {
    let match = new RegExp(`${lead}(\\d{1,2})(?:st|nd|rd|th)?\\s+${name},?\\s+(\\d{4})\\b`, "i").exec(text);
    if (match && fits(+match[3])) return { day: +match[1], month: month(match[2]), year: match[3] };
    match = new RegExp(`${lead}${name}(?:\\s+(\\d{1,2}))?,?\\s+(\\d{4})\\b`, "i").exec(text);
    if (match && fits(+match[3])) return { month: month(match[1]), day: match[2] ? +match[2] : undefined, year: match[3] };
    match = lead && !lead.startsWith("\\[") && new RegExp(`${lead}(\\d{4})\\b`, "i").exec(text);
    if (match && fits(+match[1])) return { year: match[1] };
  }
  const match = /(?:©|\(c\)|copyright)\s*(?:the author\(?s?\)?,?\s*)?((?:19|20)\d{2})\b/i.exec(text) ?? /\b(?:vol(?:ume)?\.?\s*)?\d{1,4}\s*(?:\(\d{1,3}\))?,?\s*\(((?:19|20)\d{2})\)/i.exec(text) ?? /\((19\d{2}|20\d{2})\)/.exec(text) ?? /^\s*((?:19|20)\d{2})\s*$/m.exec(text);
  return match && fits(+match[1]) ? { year: match[1] } : {};
}
/** "Journal of Things 12 (2019) 123–134", "Journal of Things, Vol. 12, No. 3, pp. 1-20" */
export function findJournal(lines) {
  for (const line of lines.slice(0, 40)) {
    const text = line.slice(0, 260);
    let match = /^(\p{Lu}[\p{L}&:.\s-]{3,90}?),?\s+(\d{1,4})\s*(?:[(:]\s*(\d{1,3}(?:[-–]\d{1,3})?)\s*\)?)?\s*[,]?\s*\((?:\p{L}+\.?\s+)?((?:19|20)\d{2})\)[,:]?\s*(?:pp?\.?\s*)?(\d{1,6}\s*[-–]\s*\d{1,6}|\d{4,7})?/u.exec(text);
    if (match && !/\b(?:vol|volume|section|table|figure|page|chapter|by|in)\.?$/i.test(match[1])) return { container: match[1].trim(), volume: match[2], issue: match[3], year: match[4], pages: match[5] };
    match = /^(\p{Lu}[\p{L}&:.\s-]{3,90}?),?\s*(?:\(?((?:19|20)\d{2})\)?,?\s*)?\bvol(?:ume)?\.?\s*(\d{1,4})/iu.exec(text);
    if (match) return { container: match[1].trim(), volume: match[3], issue: /\b(?:no|issue|number|iss)\.?\s*(\d{1,4}(?:[-–]\d{1,3})?)/i.exec(text)?.[1], pages: /\b(?:pp?|pages)\.?\s*(\d{1,6}(?:\s*[-–]\s*\d{1,6})?)/i.exec(text)?.[1], year: match[2] ?? /\b((?:19|20)\d{2})\b/.exec(text.slice(match[0].length))?.[1] };
    match = /^(\p{Lu}[\p{L}&:.\s-]{3,90}?)[,.]?\s+((?:19|20)\d{2})[;,]\s*(\d{1,4})\s*(?:\((\d{1,4}(?:[-–]\d{1,3})?)\))?\s*[:,]\s*(e?\d{1,7}(?:\s*[-–]\s*\d{1,7})?)/u.exec(text);
    if (match) return { container: match[1].trim(), year: match[2], volume: match[3], issue: match[4], pages: match[5] };
  }
  return null;
}
/** The names in lines of text below the title. Small raised numbers are left out already. */
export function findAuthors(lines) {
  const names = [];
  let read = 0;
  for (const raw of lines.slice(0, 14)) {
    const line = tidy(raw.replace(/[*†‡§¶#∗✉]+/g, " ").replace(/(?<=\p{L})\d+(?:\s*,\s*\d+)*(?=[\s,;]|$)/gu, " ").replace(/\((?:[^)]*)\)/g, " ")).replace(/^by\s+/i, "").replace(/\s+,/g, ",").replace(/[,\s]+$/, "");
    if (!line) continue;
    if (/^(?:abstract|summary|introduction|contents|1\.?\s+introduction|keywords)\b/i.test(line)) break;
    const found = NOT_NAME.test(line) || ORGANISATION.test(line) || line.length > 400 ? [] : parseNames(line.split(" ").map(niceName).join(" "));
    const good = found.length > 0 && found.every((name) => name.family && name.given && /^\p{L}/u.test(name.family) && !/\d/.test(name.family + name.given) && /\p{Lu}/u.test(name.family) && /^\p{Lu}/u.test(name.given) && `${name.given} ${name.family}`.split(" ").length <= 6);
    if (good) names.push(...found); else if (names.length && ++read > 3) break; else if (!names.length && ++read > 5) break;
  }
  return names.slice(0, 100);
}
function visualTitle({ lines, height, base }) {
  const usable = lines.filter((line) => line.y - base[1] > height * 0.25 && (line.text.match(/\p{L}/gu)?.length ?? 0) > 2);
  const groups = [];
  for (const line of usable) {
    const last = groups.at(-1);
    if (last && Math.abs(last.size - line.size) < last.size * 0.06 && last.bottom - line.y < line.size * 1.9 && last.bottom > line.y) { last.text += /[\p{L}]-$/u.test(last.text) ? line.text : ` ${line.text}`; last.bottom = line.y; last.lines.push(line); } else groups.push({ text: line.text, size: line.size, bottom: line.y, lines: [line] });
  }
  return groups.filter(({ text }) => text.length > 5 && text.length < 320 && !NOT_TITLE.test(text)).sort((a, b) => b.size - a.size || b.bottom - a.bottom)[0] ?? null;
}
const plainText = (value) => (typeof value === "string" ? tidy(value) : Array.isArray(value) ? value.map(plainText).filter(Boolean).join("; ") : "");

/** From texts only, for files that are not open: { name, title, author, pages: [text of the first pages] } */
export function guessFromText({ name = "", title = "", author = "", pages = [], count = 0 }) {
  const text = pages.join("\n").slice(0, 20000), lines = text.split("\n").map(tidy).filter(Boolean);
  const { doi, arxiv, isbn } = findIds(text);
  const journal = findJournal(lines);
  return finish({ title: BAD_TITLE.test(title.trim()) ? "" : title, authors: authorsFrom(author), doi, arxiv, isbn, journal, date: findDate(text), text, name, count });
}
const authorsFrom = (author) => (author && !/^(?:user|admin\w*|owner|unknown|author|anonymous|microsoft\b.*|\w+\d+|[a-z]+)$/i.test(author.trim()) ? parseNames(author).filter((name) => name.family || ORGANISATION.test(name.literal) || name.literal.includes(" ")) : []);
function finish({ title, authors, doi, arxiv, isbn, journal, date, text, name, count, meta = {} }) {
  const start = text.slice(0, 6000);
  const proceedings = /^(?:in\s+)?((?:the\s+)?(?:proceedings|proc\.) of [^\n]{8,160})/im.exec(start)?.[1] ?? /^\s*(\p{Lu}[\p{L}&-]{2,15}\s?[’'‘]\s?\d{2}),?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*\.?\s+\d/imu.exec(text)?.[1]; // "PLDI’09, June 15–20"
  const thesis = /\b(?:(?:ph\.?\s?d\.?|doctoral|master[’']?s?|bachelor[’']?s?)\s+(?:thesis|dissertation)|(?:thesis|dissertation)\s+(?:submitted|presented)|in partial fulfil?lment)\b/i.exec(start);
  if (arxiv && !date.year && /^\d{4}\./.test(arxiv)) date = { year: `20${arxiv.slice(0, 2)}`, month: Number(arxiv.slice(2, 4)) };
  const container = meta.journal || journal?.container || "";
  const type = container ? "article" : arxiv ? "preprint" : isbn ? "book" : thesis ? "thesis" : proceedings ? "conference" : doi && count < 60 ? "article" : "report";
  const year = meta.year || journal?.year || (type === "conference" && /\b(?:19|20)\d{2}\b/.exec(proceedings)?.[0]) || date.year || "";
  const university = type === "thesis" ? /^[^\n]{0,60}\buniversit\p{L}*[^\n]{0,60}$/imu.exec(start)?.[0] : "";
  return cleanItem({ type, title: title || name.replace(/\.pdf$/i, "").replace(/[_]+/g, " "), authors, container: container || (type === "conference" ? proceedings.replace(/[.,]\s*$/, "") : ""), year, ...(date.year === year ? { month: date.month, day: date.day } : {}),
    volume: meta.volume || journal?.volume, issue: meta.issue || journal?.issue, pages: meta.pages || journal?.pages, publisher: meta.publisher || (university ? tidy(university) : ""), number: type === "thesis" && /master/i.test(thesis[0]) ? "Master’s thesis" : "", doi: meta.doi || doi, arxiv, isbn });
}
/** Resolves with an item for an open document. */
export async function guess(doc) {
  const { info = {}, metadata } = await doc.pdf.getMetadata().catch(() => ({}));
  const pages = await Promise.all(Array.from({ length: Math.min(3, doc.pages) }, (_, i) => pageLines(doc, i + 1)));
  const raw = pages.map(({ lines }) => lines.map((line) => line.text).join("\n"));
  const side = await doc.index.page(1).catch(() => ""); // has the turned text too, such as arXiv's stamp
  const get = (...names) => { for (const name of names) { const value = plainText(metadata?.get?.(name)); if (value) return value; } return ""; };
  const head = visualTitle(pages[0]);
  const wanted = tidy(info.Title) || get("dc:title");
  let title = head?.text ?? "";
  if (wanted && !BAD_TITLE.test(wanted) && (!title || squash(raw[0]).includes(squash(wanted)) || wanted.length > 25)) title = wanted;
  // An ID in the body can belong to a cited work: the first page counts, and later pages only for the ISBN.
  const first = findIds(`${side}\n${raw[0]}`), later = findIds(raw.join("\n"));
  const colophon = later.isbn && !first.isbn ? raw.find((text) => text.includes("ISBN")) : "";
  let authors = authorsFrom(tidy(info.Author) || get("dc:creator"));
  if (!authors.length || (authors.length === 1 && head)) {
    const { lines } = pages[0], at = head ? lines.indexOf(head.lines.at(-1)) : -1;
    const below = lines.slice(at + 1).filter((line) => line.y < (head?.bottom ?? Infinity)).map((line) => line.runs.map((run) => (run.raised ? " " : run.text)).join(""));
    const seen = findAuthors(below);
    if (seen.length > authors.length) authors = seen;
  }
  const date = findDate(`${side}\n${raw[0]}\n${colophon || ""}`);
  if (!date.year) { const made = /^D:(\d{4})(\d\d)/.exec(info.CreationDate ?? ""); if (made && +made[1] > 1990) date.year = made[1]; }
  const meta = { journal: get("prism:publicationname"), volume: get("prism:volume"), issue: get("prism:number"), year: /^\d{4}/.exec(get("prism:publicationdate", "prism:coverdate"))?.[0], doi: cleanDoi(DOI.exec(get("prism:doi", "dc:identifier", "pdfx:doi"))?.[0]), publisher: later.isbn || first.isbn ? get("dc:publisher") : "", pages: [get("prism:startingpage"), get("prism:endingpage")].filter(Boolean).join("-") };
  return finish({ title, authors, doi: first.doi, arxiv: first.arxiv, isbn: first.isbn || later.isbn, journal: findJournal([...raw[0].split("\n")]), date, text: raw.slice(0, 2).join("\n"), name: doc.name, count: doc.pages, meta });
}
