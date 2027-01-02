/* BibTeX, RIS and CSL-JSON: writing all three, reading the first two. Files from elsewhere are untrusted: every value is cut to a sensible size and checked. */
import { familyOf, parseName, tidy } from "./names.js";
import { linkOf } from "./styles.js";
import { cleanItem } from "./item.js";

const asDash = (pages = "") => pages.replace(/\s*[-‐‑‒–—]+\s*/g, "--");
const fold = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/ø/gi, "o").replace(/ł/gi, "l").replace(/æ/gi, "ae");
const bibName = (name) => (name.literal !== undefined ? `{${name.literal}}` : [name.family, name.suffix, name.given].filter(Boolean).join(", "));
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

/* ---- BibTeX */
const BIB_TYPE = { article: "article", book: "book", chapter: "incollection", conference: "inproceedings", preprint: "misc", thesis: "phdthesis", report: "techreport", webpage: "misc" };
const bibText = (text) => text.replace(/[\\{}~^]/g, (c) => ({ "\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" })[c]).replace(/[&%$#_]/g, "\\$&");
/** Words with capitals inside, such as DNA, keep them in every style when they stand in braces. */
const bibTitle = (text) => text.split(" ").map((word) => (/\p{L}\p{Lu}/u.test(word) ? `{${bibText(word)}}` : bibText(word))).join(" ");
export function bibKey(item) {
  const word = (item.title ?? "").split(/[^\p{L}\p{N}]+/u).find((part) => part.length > 3) ?? "";
  const first = item.authors?.[0] ?? item.editors?.[0];
  return fold(`${first ? familyOf(first).split(" ").at(-1) : ""}${(item.year ?? "").replace(/\D/g, "")}${word}`).toLowerCase().replace(/[^a-z0-9]/g, "") || "untitled";
}
export function toBibtex(items) {
  const used = new Set();
  return items.map((item) => {
    const base = bibKey(item);
    let key = base;
    for (let n = 0; used.has(key); n++) key = base + (n < 26 ? String.fromCharCode(97 + n) : n);
    used.add(key);
    const inside = item.type === "chapter" || item.type === "conference";
    const where = { article: "journal", chapter: "booktitle", conference: "booktitle", webpage: "howpublished" }[item.type];
    const house = { thesis: "school", report: "institution" }[item.type] ?? "publisher";
    const people = (list) => list?.map((name) => bibText(bibName(name)).replace(/^\\\{(.*)\\\}$/s, "{$1}")).join(" and ");
    const fields = { author: people(item.authors), title: item.title && bibTitle(item.title), editor: people(item.editors), [where ?? "journal"]: item.container && bibText(item.container), year: item.year, month: item.month && months[item.month - 1], date: item.day && /^\d{4}$/.test(item.year ?? "") && `${item.year}-${String(item.month).padStart(2, "0")}-${String(item.day).padStart(2, "0")}`, volume: item.volume, number: item.issue || (!inside && item.number), pages: item.pages && asDash(item.pages),
      [house]: item.publisher && bibText(item.publisher), address: item.place && bibText(item.place), edition: item.edition && bibText(item.edition), doi: item.doi, isbn: item.isbn, eprint: item.arxiv, archiveprefix: item.arxiv && "arXiv", url: item.url };
    const type = item.type === "thesis" && /master|msc/i.test(item.number ?? "") ? "mastersthesis" : BIB_TYPE[item.type] ?? "misc";
    return `@${type}{${key},\n${Object.entries(fields).filter(([, value]) => value).map(([name, value]) => `  ${name} = ${name === "month" ? value : `{${value}}`}`).join(",\n")}\n}\n`;
  }).join("\n");
}

const ACCENTS = { "`": "\u0300", "'": "\u0301", "^": "\u0302", "~": "\u0303", "=": "\u0304", u: "\u0306", ".": "\u0307", '"': "\u0308", r: "\u030a", H: "\u030b", v: "\u030c", d: "\u0323", c: "\u0327", k: "\u0328", b: "\u0331" };
const LETTERS = { ss: "ß", o: "ø", O: "Ø", l: "ł", L: "Ł", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", aa: "å", AA: "Å", i: "i", j: "j", dh: "ð", DH: "Ð", th: "þ", TH: "Þ", dj: "đ", DJ: "Đ", textendash: "–", textemdash: "—", textquoteright: "’", textquoteleft: "‘", textquotedblleft: "“", textquotedblright: "”", textbackslash: "\\", textasciitilde: "~", textasciicircum: "^", ldots: "…", dots: "…", copyright: "©", textregistered: "®", S: "§", P: "¶", alpha: "α", beta: "β", gamma: "γ", delta: "δ", mu: "μ", pi: "π", times: "×" };
export function fromLatex(text) {
  const keep = { "\\{": "\uE002", "\\}": "\uE003" };
  return text.replace(/[\uE000-\uE00F]/g, "").replace(/\\[{}]/g, (c) => keep[c])
    .replace(/\\([`'^~=."])\s*(?:\{\s*(?:\\([ij])\b|(\p{L}))\s*\}|\\([ij])(?![A-Za-z])|(\p{L}))/gu, (all, accent, a, b, c, d) => ((a ?? b ?? c ?? d) + ACCENTS[accent]).normalize("NFC"))
    .replace(/\\([uvHcdbkr])(?:\s*\{\s*(?:\\([ij])\b|(\p{L}))\s*\}|\s+(\p{L}))/gu, (all, accent, a, b, c) => ((a ?? b ?? c) + ACCENTS[accent]).normalize("NFC"))
    .replace(/\\([A-Za-z]+)(\{\}|\s+|(?![A-Za-z]))/g, (all, name, after) => (name in LETTERS ? LETTERS[name] : after === "{}" ? "" : ""))
    .replace(/\\([&%$#_ ,;:!-])/g, (all, c) => (/[&%$#_]/.test(c) ? c : c === "-" || c === "!" ? "" : " ")).replace(/\\\\/g, " ")
    .replace(/~/g, " ").replace(/---/g, "—").replace(/--/g, "–").replace(/``/g, "“").replace(/''/g, "”").replace(/[{}]/g, "").replace(/\$([^$]*)\$/g, "$1").replace(/\uE002/g, "{").replace(/\uE003/g, "}").replace(/\s+/g, " ").trim();
}
/** Splits at a word such as "and", but not inside braces. */
function splitOutside(text, pattern) {
  const out = [""];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") { out[out.length - 1] += c + (text[++i] ?? ""); continue; }
    if (c === "{") depth++; else if (c === "}") depth--;
    if (depth <= 0) { pattern.lastIndex = i; const match = pattern.exec(text); if (match?.index === i) { out.push(""); i += match[0].length - 1; continue; } }
    out[out.length - 1] += c;
  }
  return out;
}
export const bibNames = (text) => splitOutside(text, /\s+and\s+/gyi).map((part) => part.trim()).filter((part) => part && part !== "others").map((part) => {
  if (/^\{[^]*\}$/.test(part) && splitOutside(part, /,/gy).length === 1 && part.indexOf("}") === part.length - 1) return { literal: fromLatex(part) };
  return /\{/.test(part) || !part.includes(",") ? personOf(fromLatex(part)) : parseName(fromLatex(part));
}).filter(Boolean);
/** In BibTeX a name without braces is a person, whatever words are in it. */
function personOf(text) {
  const name = parseName(text);
  if (name?.literal === undefined || !/^\S+ \S+$/.test(text)) return name;
  const [given, family] = text.split(" ");
  return { family, given };
}
/** Reads the entries of a BibTeX file: [{ type, key, fields: { name: raw value } }]. Damaged entries are left out. */
export function parseBibtex(text) {
  const entries = [], strings = Object.fromEntries(months.map((name) => [name, name]));
  let at = 0;
  const skip = () => { while (/\s/.test(text[at] ?? "")) at++; };
  const word = () => { const match = /[^\s=,{}()"#%]+/y; match.lastIndex = at; const found = match.exec(text); if (!found) return ""; at += found[0].length; return found[0]; };
  const braced = (open, close) => { // at stands on the opening sign
    const from = ++at;
    for (let depth = open === "{" ? 1 : 0; at < text.length; at++) {
      const c = text[at];
      if (c === "\\") { at++; continue; }
      if (c === "{" ) depth++;
      else if (open === '"' && c === '"' && depth === 0) return text.slice(from, at++);
      else if (c === "}" && --depth === 0 && close === "}") return text.slice(from, at++);
    }
    throw new Error("open value");
  };
  const value = () => {
    let out = "";
    for (;;) {
      skip();
      if (text[at] === "{") out += braced("{", "}"); else if (text[at] === '"') out += braced('"', '"'); else { const name = word(); if (!name) throw new Error("no value"); out += strings[name.toLowerCase()] ?? name; }
      skip();
      if (text[at] !== "#") return out;
      at++;
    }
  };
  while ((at = text.indexOf("@", at)) >= 0 && entries.length < 20000) {
    const begin = ++at;
    try {
      const type = word().toLowerCase();
      skip();
      if (type === "comment" || type === "preamble") { if (text[at] === "{") braced("{", "}"); continue; }
      if (!type || !/[{(]/.test(text[at] ?? "")) continue;
      at++;
      skip();
      if (type === "string") { const name = word().toLowerCase(); skip(); if (text[at++] === "=") strings[name] = value(); continue; }
      const key = /[^,}\s]*/y;
      key.lastIndex = at;
      const entry = { type, key: key.exec(text)[0], fields: {} };
      at += entry.key.length;
      for (;;) {
        skip();
        if (text[at] === ",") { at++; continue; }
        if (text[at] === "}" || text[at] === ")") { at++; break; }
        const name = word().toLowerCase();
        skip();
        if (!name || text[at] !== "=") throw new Error("no field");
        at++;
        entry.fields[name] ??= value();
      }
      entries.push(entry);
    } catch { at = begin; }
  }
  return entries;
}
const FROM_BIB = { article: "article", book: "book", mvbook: "book", collection: "book", proceedings: "book", booklet: "book", manual: "report", incollection: "chapter", inbook: "chapter", inproceedings: "conference", conference: "conference", phdthesis: "thesis", mastersthesis: "thesis", thesis: "thesis", techreport: "report", report: "report", online: "webpage", electronic: "webpage", www: "webpage", unpublished: "report", misc: "report" };
export function readBibtex(text) {
  return parseBibtex(text).map(({ type, fields }) => {
    const get = (...names) => { for (const name of names) if (fields[name]) { const read = fromLatex(fields[name]); if (read) return read; } return ""; };
    const raw = (...names) => tidy(names.map((name) => fields[name]).find(Boolean) ?? "").replace(/[{}]/g, "").replace(/\\([_%&#])/g, "$1");
    const [year, month, day] = (/^(\d{4})(?:-(\d\d))?(?:-(\d\d))?/.exec(raw("date")) ?? []).slice(1);
    const how = /https?:\/\/[^\s}]+/.exec(fields.howpublished ?? "")?.[0];
    const eprint = /arxiv/i.test(raw("archiveprefix", "eprinttype")) || /^\d{4}\.\d{4,5}/.test(raw("eprint")) ? raw("eprint") : "";
    let kind = FROM_BIB[type] ?? "report";
    if (type === "misc" && eprint) kind = "preprint"; else if (type === "misc" && (raw("url") || how)) kind = "webpage";
    const journal = get("journal", "journaltitle"), arxiv = /arXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?)/i.exec(journal)?.[1];
    if (type === "article" && arxiv) kind = "preprint";
    const written = raw("month").toLowerCase(), named = months.indexOf(written.slice(0, 3)) + 1;
    return cleanItem({ type: kind, title: [get("title"), get("subtitle")].filter(Boolean).join(": "), authors: bibNames(fields.author ?? ""), editors: bibNames(fields.editor ?? ""), container: kind === "preprint" ? (arxiv ? "" : journal) : journal || get("booktitle", "maintitle") || (how ? "" : kind === "webpage" ? get("howpublished", "organization") : ""), year: year || get("year"), month: month || named || written, day,
      volume: get("volume"), issue: kind === "article" ? get("number", "issue") : "", number: kind === "article" ? "" : type === "mastersthesis" ? "Master’s thesis" : get("number", "type"), pages: get("pages", "eid"), publisher: get("publisher", "school", "institution", "organization"), place: get("address", "location"), edition: get("edition"), doi: raw("doi"), isbn: raw("isbn"), arxiv: arxiv || eprint, url: raw("url") || how, accessed: raw("urldate") });
  }).filter((item) => item && (item.title || item.authors.length));
}

/* ---- RIS */
const RIS_TYPE = { article: "JOUR", book: "BOOK", chapter: "CHAP", conference: "CPAPER", preprint: "UNPB", thesis: "THES", report: "RPRT", webpage: "ELEC" };
const FROM_RIS = { JOUR: "article", JFULL: "article", MGZN: "article", NEWS: "article", EJOUR: "article", ABST: "article", BOOK: "book", EBOOK: "book", EDBOOK: "book", CHAP: "chapter", ECHAP: "chapter", CONF: "conference", CPAPER: "conference", THES: "thesis", RPRT: "report", GOVDOC: "report", ELEC: "webpage", WEB: "webpage", BLOG: "webpage", UNPB: "preprint", UNPD: "preprint" };
const risName = (name) => name.literal ?? [name.family, name.given, name.suffix].filter(Boolean).join(", ");
export function toRis(items) {
  return items.map((item) => {
    const [first, last] = (item.pages ?? "").split(/\s*[-–—]+\s*/);
    const date = item.month && item.year ? `${item.year}/${String(item.month).padStart(2, "0")}/${item.day ? String(item.day).padStart(2, "0") : ""}/` : "";
    const lines = [["TY", RIS_TYPE[item.type] ?? "GEN"], ...(item.authors ?? []).map((name) => ["AU", risName(name)]), ["TI", item.title], ...(item.editors ?? []).map((name) => [item.type === "book" ? "A3" : "A2", risName(name)]), ["T2", item.container], ["PY", item.year], ["DA", date], ["VL", item.volume], ["IS", item.issue], ["M1", item.number], ["SP", first], ["EP", last], ["PB", item.publisher], ["CY", item.place], ["ET", item.edition], ["DO", item.doi], ["SN", item.isbn], ["AN", item.arxiv && `arXiv:${item.arxiv}`], ["UR", item.url || (item.arxiv ? linkOf(item) : "")]];
    return `${lines.filter(([, value]) => value).map(([tag, value]) => `${tag}  - ${tidy(value)}`).join("\r\n")}\r\nER  - \r\n`;
  }).join("\r\n");
}
export function readRis(text) {
  const items = [];
  let now = null, last = null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const match = /^\s*([A-Z][A-Z0-9]) {1,2}- ?(.*)$/.exec(line);
    if (!match) { if (now && last && line.trim()) last.push(` ${last.pop()} ${line.trim()}`.trim()); continue; }
    const [, tag, value] = match;
    if (tag === "TY") { now = { TY: [value.trim()] }; last = null; continue; }
    if (!now) continue;
    if (tag === "ER") { items.push(now); now = null; if (items.length >= 20000) break; continue; }
    last = now[tag] ??= [];
    if (last.length < 2000) last.push(value.trim());
  }
  if (now?.TI || now?.T1) items.push(now);
  return items.map((ris) => {
    const get = (...tags) => tags.map((tag) => ris[tag]?.find(Boolean)).find(Boolean) ?? "";
    const people = (...tags) => tags.flatMap((tag) => ris[tag] ?? []).filter(Boolean).map(parseName);
    const [year, month, day] = get("PY", "Y1", "DA").split("/"), date = get("DA", "Y1", "PY").split("/");
    const type = FROM_RIS[get("TY").toUpperCase()] ?? "report";
    const [first, end] = [get("SP"), get("EP")];
    const arxiv = /arxiv[:/.\s]*(?:abs\/)?(\d{4}\.\d{4,5}(?:v\d+)?)/i.exec([get("AN"), get("DO"), get("UR"), get("M1")].join(" "))?.[1] ?? "";
    return cleanItem({ type, title: get("TI", "T1", "CT", "BT"), authors: people("AU", "A1"), editors: people(...(type === "book" ? ["ED", "A3", "A2"] : ["ED", "A2"])), container: get("T2", "JO", "JF", "JA", "J2", "BT"), year, month: month || date[1], day: day || date[2], volume: get("VL"), issue: get("IS"), number: type === "article" ? "" : get("M1").startsWith("arXiv") ? "" : get("M1"), pages: end && !first.includes("-") && end !== first ? `${first}-${end}` : first, publisher: get("PB"), place: get("CY", "PP"), edition: get("ET"), doi: get("DO") || /10\.\d{4,9}\/\S+/.exec(get("M3", "N1"))?.[0], isbn: /^[\d-]{9,17}X?$/i.test(get("SN")) && get("SN").replace(/\D/g, "").length > 8 ? get("SN") : "", arxiv, url: get("UR", "L2") });
  }).filter((item) => item && (item.title || item.authors.length));
}

/* ---- CSL-JSON, which Zotero and others read */
const CSL_TYPE = { article: "article-journal", book: "book", chapter: "chapter", conference: "paper-conference", preprint: "article", thesis: "thesis", report: "report", webpage: "webpage" };
export function toCsl(items) {
  const used = new Set();
  return JSON.stringify(items.map((item) => {
    let id = bibKey(item);
    for (let n = 2; used.has(id); n++) id = `${bibKey(item)}-${n}`;
    used.add(id);
    const people = (list) => (list?.length ? list.map((name) => (name.literal !== undefined ? { literal: name.literal } : { family: name.family, given: name.given || undefined, suffix: name.suffix })) : undefined);
    const year = Number(item.year);
    const issued = !item.year ? undefined : Number.isInteger(year) ? { "date-parts": [[year, item.month, item.month && item.day].filter(Boolean)] } : { raw: item.year };
    const seen = /^(\d{4})-(\d\d)-(\d\d)$/.exec(item.accessed ?? "");
    const text = (value) => value || undefined;
    return { id, type: CSL_TYPE[item.type] ?? "document", title: text(item.title), author: people(item.authors), editor: people(item.editors), "container-title": text(item.container), issued, volume: text(item.volume), issue: text(item.issue), page: item.pages ? item.pages.replace(/[–—]/g, "-") : undefined, publisher: text(item.publisher) ?? (item.type === "preprint" && item.arxiv ? "arXiv" : undefined), "publisher-place": text(item.place), edition: text(item.edition), number: text(item.number) ?? (item.arxiv ? `arXiv:${item.arxiv}` : undefined), DOI: text(item.doi), ISBN: text(item.isbn), URL: text(item.url), accessed: seen ? { "date-parts": [seen.slice(1).map(Number)] } : undefined };
  }), null, 2);
}
