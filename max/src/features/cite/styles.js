/*
 * References in the common styles. Everything here works on plain data, so it can be tested without the app.
 *
 * An item: { type, title, authors: [name], editors: [name], container, year, month, day, volume, issue, pages, publisher, place,
 *            edition, number, doi, isbn, arxiv, url, accessed: "2024-03-05" }. All values except the names and month/day are text.
 * A formatted reference is text in which \uE000 and \uE001 stand around the parts in italics; see plain(), html() and pieces().
 */
import { familyOf, initials, tidy } from "./names.js";

export const TYPES = [["article", "Journal article"], ["book", "Book"], ["chapter", "Chapter in a book"], ["conference", "Conference paper"], ["preprint", "Preprint"], ["thesis", "Thesis"], ["report", "Report or other document"], ["webpage", "Web page"]];
export const STYLES = [["apa", "APA 7"], ["mla", "MLA 9"], ["chicago", "Chicago 17, author-date"], ["harvard", "Harvard (Cite Them Right)"], ["ieee", "IEEE"], ["vancouver", "Vancouver"]];
export const isNumbered = (style) => style === "ieee" || style === "vancouver";

const i = (text) => (text ? `\uE000${text}\uE001` : "");
export const plain = (text) => text.replace(/[\uE000\uE001]/g, "");
const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const html = (text) => escape(text).replaceAll("\uE000", "<i>").replaceAll("\uE001", "</i>");
/** [["text", italic], ...] */
export const pieces = (text) => text.split("\uE000").flatMap((part, n) => { if (!n) return [[part, false]]; const [inside, after = ""] = part.split("\uE001"); return [[inside, true], [after, false]]; }).filter(([part]) => part);

const MONTHS = "January February March April May June July August September October November December".split(" ");
const SHORT = { mla: "Jan. Feb. Mar. Apr. May June July Aug. Sept. Oct. Nov. Dec.".split(" "), ieee: "Jan. Feb. Mar. Apr. May Jun. Jul. Aug. Sep. Oct. Nov. Dec.".split(" "), vancouver: "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ") };
const ends = (text) => /[.?!…]["”’\uE001]*$/.test(text);
const dot = (text) => (text ? (ends(text) ? text : `${text}.`) : "");
/** Puts sentences after each other, each with a full stop. */
const sentences = (...parts) => parts.filter(Boolean).map(dot).join(" ");
const commas = (...parts) => parts.filter(Boolean).join(", ");
/** A title in quotation marks with the punctuation inside: “Title.” */
const quoted = (title, mark = ".") => (title ? `“${title.replace(/[“”]/g, (c) => (c === "“" ? "‘" : "’"))}${/[?!]$/.test(title) ? "" : mark}”` : "");
export const bareDoi = (doi) => tidy(doi).replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:?\s*)/i, "").replace(/[.,;]+$/, "");
export const doiOf = (item) => item.doi || (item.arxiv && item.type === "preprint" ? `10.48550/arXiv.${item.arxiv.replace(/v\d+$/, "")}` : "");
export const linkOf = (item) => { const doi = doiOf(item); return doi ? `https://doi.org/${doi}` : item.url || (item.arxiv ? `https://arxiv.org/abs/${item.arxiv}` : ""); };

/* Numbers */
export function ordinal(edition) {
  const n = /^\d+$/.test(edition) ? Number(edition) : null;
  if (n === null) return edition;
  const tail = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] ?? "th";
  return `${n}${tail}`;
}
const editionOf = ({ edition = "" }, word) => { const bare = edition.replace(/\s*(?:edition|edn|ed)\.?$/i, "").replace(/^(\d+)(?:st|nd|rd|th)$/i, "$1"); return !bare || bare === "1" || /^first$/i.test(bare) ? "" : `${ordinal(bare)} ${word}`; };
/** Page ranges with an en dash or hyphen, the second number shortened as the style asks for. */
export function pageRange(pages = "", { dash = "–", shorten } = {}) {
  return pages.replace(/\s*(?:--+|[-‐‑‒–—])\s*/g, "-").replace(/\b(\d+)-(\d+)\b/g, (all, a, b) => `${a}-${a.length === b.length && Number(b) > Number(a) && shorten ? shorten(a, b) : b}`).replaceAll("-", dash);
}
const same = (a, b) => { let n = 0; while (n < a.length && a[n] === b[n]) n++; return n; };
const SHORTEN = {
  mla: (a, b) => (a.length < 3 ? b : b.slice(Math.min(same(a, b), b.length - 2))),
  chicago: (a, b) => { const n = Number(a), rest = n % 100; if (n < 100 || rest === 0) return b; const changed = b.slice(same(a, b)); return rest < 10 ? changed : b.slice(Math.min(same(a, b), b.length - 2)); },
  vancouver: (a, b) => b.slice(same(a, b)),
};
const manyPages = (pages) => /[-‐‑‒–—,]/.test(pages);
const pp = (pages) => (pages ? `${manyPages(pages) ? "pp." : "p."} ${pageRange(pages)}` : "");

/* Dates */
const dayMonth = ({ year, month, day }, names) => [day && month ? day : "", month ? names[month - 1] : "", year].filter(Boolean).join(" ");
function accessed(item, kind) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(item.accessed ?? "");
  if (!match) return "";
  const [year, month, day] = [match[1], Number(match[2]), Number(match[3])];
  if (kind === "harvard") return `${day} ${MONTHS[month - 1]} ${year}`;
  if (kind === "mla") return `${day} ${SHORT.mla[month - 1]} ${year}`;
  if (kind === "ieee") return `${SHORT.ieee[month - 1]} ${day}, ${year}`;
  if (kind === "vancouver") return `${year} ${SHORT.vancouver[month - 1]} ${day}`;
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

/* Capitals */
const SMALL = new Set("a an the and but or nor for so yet as at by in of off on per to up via from into onto over with than vs vs.".split(" "));
const keepsCase = (word) => /\p{Lu}/u.test(word.slice(1)) || /\d/.test(word) || /^\p{Lu}\.?$/u.test(word.replace(/[^\p{L}.]/gu, "")) && !/^A$/.test(word);
export function sentenceCase(title) {
  const words = title.split(" ");
  const long = words.slice(1).filter((word) => word.replace(/[^\p{L}]/gu, "").length > 3);
  if (long.length && long.filter((word) => /^[^\p{L}]*\p{Lu}/u.test(word)).length < long.length * 0.6) return title; // it is one already: capitals are names
  let start = true;
  return words.map((word) => { const first = start; start = /[:?!.—–]$/.test(word); return first || keepsCase(word) ? word : word.toLowerCase(); }).join(" ");
}
export function titleCase(title) {
  const words = title.split(" ");
  let start = true;
  return words.map((word, n) => { const first = start || n === words.length - 1; start = /[:?!.—–]$/.test(word); return (!first && SMALL.has(word.toLowerCase())) ? (keepsCase(word) ? word : word.toLowerCase()) : word.replace(/(^|-)([^\p{L}\d]*)(\p{Ll})/gu, (all, a, b, c) => (a && SMALL.has(word.slice(word.indexOf(all) + 1).split("-")[0]) ? all : a + b + c.toUpperCase())); }).join(" ");
}

/* Lists of names */
const join = (names, last, two = last) => (names.length < 2 ? names.join("") : names.length === 2 ? names.join(two) : `${names.slice(0, -1).join(", ")}${last}${names.at(-1)}`);
const inverted = (name, options) => name.literal ?? [name.family, initials(name.given, options)].filter(Boolean).join(", ");
const direct = (name, options) => name.literal ?? [initials(name.given, options), name.family].filter(Boolean).join(" ");
const full = (name) => name.literal ?? ([name.given, name.family].filter(Boolean).join(" ") + (name.suffix ? ` ${name.suffix}` : ""));
const fullInverted = (name) => name.literal ?? [name.family, name.given, name.suffix].filter(Boolean).join(", ");
const apaName = (name) => name.literal ?? [inverted(name), name.suffix].filter(Boolean).join(", ");
const vancouverName = (name) => name.literal ?? [name.family, initials(name.given, { dot: "", space: "", hyphen: "", max: 2 }), name.suffix?.replace(".", "")].filter(Boolean).join(" ");
const harvardName = (name) => name.literal ?? inverted(name, { space: "" }) + (name.suffix ? ` ${name.suffix}` : "");
const ieeeName = (name) => name.literal ?? direct(name) + (name.suffix ? ` ${name.suffix}` : "");
const LISTS = {
  apa: (names) => (names.length > 20 ? `${names.slice(0, 19).map(apaName).join(", ")}, … ${apaName(names.at(-1))}` : join(names.map(apaName), ", & ", names[0]?.literal && names.length === 2 ? " & " : ", & ")),
  mla: (names) => (names.length > 2 ? `${fullInverted(names[0])}, et al` : names.map((name, n) => (n ? full(name) : fullInverted(name))).join(", and ")),
  chicago: (names) => { const list = names.map((name, n) => (n ? full(name) : fullInverted(name))); return names.length > 10 ? `${list.slice(0, 7).join(", ")}, et al` : join(list, ", and ", ", and "); },
  harvard: (names) => (names.length > 3 ? `${harvardName(names[0])} ${i("et al.")}` : join(names.map(harvardName), " and ")),
  ieee: (names) => (names.length > 6 ? `${ieeeName(names[0])} ${i("et al.")}` : join(names.map(ieeeName), ", and ", " and ")),
  vancouver: (names) => (names.length > 6 ? `${names.slice(0, 6).map(vancouverName).join(", ")}, et al` : names.map(vancouverName).join(", ")),
};
const EDITOR = { apa: [" (Ed.)", " (Eds.)"], mla: [", editor", ", editors"], chicago: [", ed.", ", eds."], harvard: [" (ed.)", " (eds)"], ieee: [", Ed.", ", Eds."], vancouver: [", editor", ", editors"] };
/** Who comes first in the reference: the authors, or else the editors. */
const lead = (item, style) => (item.authors.length ? LISTS[style](item.authors) : item.editors.length && item.type !== "chapter" && item.type !== "conference" ? LISTS[style](item.editors) + EDITOR[style][item.editors.length > 1 ? 1 : 0] : "");
const editorsAsLead = (item) => !item.authors.length && item.type !== "chapter" && item.type !== "conference";

const yearOf = (item) => (item.year ? item.year + (item.letter ?? "") : "");
const publisherOf = (item) => (item.publisher && item.authors.length === 1 && item.authors[0].literal === item.publisher ? "" : item.publisher);
const siteOf = (item) => item.container || (item.type === "preprint" ? (item.arxiv ? "arXiv" : item.publisher) : item.publisher);
const placed = (item) => [item.place, item.publisher].filter(Boolean).join(": ");
const thesisKind = (item) => (/master|msc|m\.sc|\bma\b/i.test(item.number ?? "") ? "master" : "doctor");

const FORMATS = {
  apa(item) {
    const who = lead(item, "apa"), link = linkOf(item);
    const date = item.year ? `(${yearOf(item)}${item.type === "webpage" && item.month ? `, ${MONTHS[item.month - 1]}${item.day ? ` ${item.day}` : ""}` : ""})` : `(n.d.${item.letter ? `-${item.letter}` : ""})`;
    const { title } = item;
    const edition = editionOf(item, "ed.");
    const start = (name) => (who ? sentences(who, date, name) : sentences(name, date));
    const withNote = (note) => i(title) + (note ? ` ${note}` : "");
    const close = (...parts) => [...parts, link].filter(Boolean).join(" ");
    switch (item.type) {
      case "article": {
        const place = item.volume ? `${i(item.volume)}${item.issue ? `(${item.issue})` : ""}` : item.issue ? `(${item.issue})` : "";
        return close(start(title), dot(commas(i(item.container), place, /^e\d+$/i.test(item.pages ?? "") ? `Article ${item.pages}` : pageRange(item.pages))));
      }
      case "chapter": case "conference": {
        const editors = item.editors.length ? `${join(item.editors.map((name) => name.literal ?? direct(name) + (name.suffix ? `, ${name.suffix}` : "")), ", & ", " & ")} (${item.editors.length > 1 ? "Eds." : "Ed."})` : "";
        const note = commas(edition, item.volume && `Vol. ${item.volume}`, pp(item.pages));
        return close(start(title), item.container && dot(`In ${commas(editors, i(item.container))}${note ? ` (${note})` : ""}`), dot(item.publisher));
      }
      case "thesis": { const kind = thesisKind(item) === "master" ? "Master’s thesis" : "Doctoral dissertation"; return close(start(withNote(`[${link ? commas(kind, item.publisher) : `Unpublished ${kind.toLowerCase()}`}]`)), !link && dot(item.publisher)); }
      case "preprint": return close(start(withNote(item.arxiv && `(arXiv:${item.arxiv})`)), dot(siteOf(item)));
      case "webpage": return close(start(i(title)), item.container && !item.authors.some((name) => name.literal === item.container) && dot(item.container));
      default: { const note = commas(edition, item.volume && `Vol. ${item.volume}`, item.type === "report" && item.number && (/^\d/.test(item.number) ? `Report No. ${item.number}` : item.number)); return close(start(withNote(note && `(${note})`)), dot(publisherOf(item))); }
    }
  },
  mla(item) {
    const who = lead(item, "mla"), doi = doiOf(item);
    const link = doi ? `https://doi.org/${doi}` : linkOf(item).replace(/^https?:\/\//, "");
    const seen = !doi && link && accessed(item, "mla");
    const pages = item.pages && `${manyPages(item.pages) ? "pp." : "p."} ${pageRange(item.pages, { shorten: SHORTEN.mla })}`;
    const finish = (...parts) => [sentences(...parts), seen && `Accessed ${seen}.`].filter(Boolean).join(" ");
    const editors = item.editors.length ? `edited by ${item.editors.length > 2 ? `${full(item.editors[0])} et al.` : join(item.editors.map(full), " and ", " and ")}` : "";
    const edition = editionOf(item, "ed.");
    switch (item.type) {
      case "article": return finish(who, quoted(item.title), commas(i(item.container), item.volume && `vol. ${item.volume}`, item.issue && `no. ${item.issue}`, dayMonth(item, SHORT.mla), pages, link));
      case "chapter": case "conference": return finish(who, quoted(item.title), commas(i(item.container), editors, edition, item.volume && `vol. ${item.volume}`, item.publisher, item.year, pages, link));
      case "preprint": case "webpage": return finish(who, quoted(item.title), commas(i(siteOf(item)), dayMonth(item, SHORT.mla), link));
      case "thesis": return finish(who, i(item.title), item.year, commas(item.publisher, thesisKind(item) === "master" ? "Master’s thesis" : "PhD dissertation", link));
      default: return finish(who, i(item.title), commas(item.authors.length ? editors : "", edition, item.volume && `vol. ${item.volume}`, publisherOf(item), item.year, link));
    }
  },
  chicago(item) {
    const who = lead(item, "chicago"), link = linkOf(item), date = yearOf(item) || "n.d.";
    const pages = pageRange(item.pages, { shorten: SHORTEN.chicago });
    const start = (name) => (who ? [who, date, name] : [name, date]);
    const editors = item.editors.length ? `edited by ${join(item.editors.map(full), ", and ", " and ")}` : "";
    const edition = editionOf(item, "ed.");
    switch (item.type) {
      case "article": {
        const where = [i(item.container), item.volume && ` ${item.volume}`, item.issue && (item.volume ? ` (${item.issue})` : `, no. ${item.issue}`)].filter(Boolean).join("");
        return sentences(...start(quoted(item.title)), pages ? `${where}${item.volume || item.issue ? ":" : ","} ${pages}` : where, link);
      }
      case "chapter": case "conference": return sentences(...start(quoted(item.title)), item.container && `In ${commas(i(item.container), edition, editors, pages)}`, placed(item), link);
      case "thesis": return sentences(...start(quoted(item.title)), commas(thesisKind(item) === "master" ? "Master’s thesis" : "PhD diss.", item.publisher), link);
      case "preprint": return sentences(...start(quoted(item.title)), item.arxiv ? `Preprint, arXiv:${item.arxiv}` : commas("Preprint", siteOf(item)), link);
      case "webpage": return sentences(...start(quoted(item.title)), item.container, item.month && item.year ? `${MONTHS[item.month - 1]}${item.day ? ` ${item.day}` : ""}, ${item.year}` : accessed(item, "chicago") && `Accessed ${accessed(item, "chicago")}`, link);
      default: return sentences(...start(i(item.title)), item.authors.length && editors && editors.replace("edited", "Edited"), edition, item.volume && `Vol. ${item.volume}`, item.type === "report" && item.number, placed(item), link);
    }
  },
  harvard(item) {
    const who = lead(item, "harvard"), link = linkOf(item), date = `(${yearOf(item) || `no date${item.letter ? ` ${item.letter}` : ""}`})`, seen = !doiOf(item) && accessed(item, "harvard");
    const available = link && `Available at: ${link}${seen ? ` (Accessed: ${seen})` : ""}`;
    const title = `‘${item.title}’`;
    const start = (name) => (who ? `${who} ${date} ${name}` : `${name} ${date}`);
    const edition = editionOf(item, "edn");
    switch (item.type) {
      case "article": return sentences(commas(start(title), i(item.container), item.volume ? item.volume + (item.issue ? `(${item.issue})` : "") : item.issue && `(${item.issue})`, pp(item.pages)), available);
      case "chapter": case "conference": {
        const editors = item.editors.length ? `${item.editors.length > 3 ? `${ieee1(item.editors[0])} ${i("et al.")}` : join(item.editors.map(ieee1), " and ")} (${item.editors.length > 1 ? "eds" : "ed."}) ` : "";
        const rest = [edition, placed(item)].filter(Boolean).join(". ");
        return sentences(commas(start(title), item.container && `${item.type === "conference" && !editors ? "" : "in "}${editors}${i(item.container)}`) + (rest ? `. ${commas(rest, pp(item.pages))}` : item.pages ? `, ${pp(item.pages)}` : ""), available);
      }
      case "thesis": return sentences(start(i(item.title)), thesisKind(item) === "master" ? "Master’s thesis" : "PhD thesis", item.publisher, available);
      case "preprint": return sentences(start(title), i(siteOf(item)), available);
      case "webpage": return sentences(start(i(item.title)), item.container && !item.authors.some((name) => name.literal === item.container) && item.container, available);
      default: return sentences(start(i(item.title)), edition, item.type === "report" && item.number, item.place || publisherOf(item) ? placed(item) : "", available);
    }
  },
  ieee(item) {
    const who = lead(item, "ieee"), doi = doiOf(item);
    const pages = pp(item.pages);
    const date = [item.month && SHORT.ieee[item.month - 1], item.year].filter(Boolean).join(" ");
    const seen = accessed(item, "ieee");
    const online = item.doi ? "" : item.url ? `${seen ? `Accessed: ${seen}. ` : ""}[Online]. Available: ${item.url}` : "";
    const ending = (text) => [dot(text), online].filter(Boolean).join(" ");
    const title = quoted(item.title, ",");
    // After a title that ends in a question mark there is no comma: “What is it?” in ...
    const open = (rest) => `${commas(who, title)} ${rest}`.trim();
    const edition = editionOf(item, "ed.");
    const about = item.doi ? `doi: ${doi}` : "";
    switch (item.type) {
      case "article": return ending(open(commas(i(item.container), item.volume && `vol. ${item.volume}`, item.issue && `no. ${item.issue}`, /^e\d+$/i.test(item.pages ?? "") ? `Art. no. ${item.pages}` : pages, date, about)));
      case "chapter": {
        const editors = item.editors.length ? `${LISTS.ieee(item.editors)}, ${item.editors.length > 1 ? "Eds." : "Ed."}` : "";
        const book = commas(i(item.container), item.volume && `vol. ${item.volume}`, edition, editors);
        return ending(open(`in ${placed(item) ? `${dot(book)} ${commas(placed(item), item.year, pages, about)}` : commas(book, item.year, pages, about)}`));
      }
      case "conference": return ending(open(`in ${commas(i(item.container), item.place, date, pages, about)}`));
      case "thesis": return ending(open(commas(thesisKind(item) === "master" ? "M.S. thesis" : "Ph.D. dissertation", item.publisher, item.place, item.year, about)));
      case "preprint": return ending(open(commas(item.year, item.arxiv ? i(`arXiv:${item.arxiv}`) : siteOf(item), about)));
      case "webpage": return [sentences(who, quoted(item.title), item.container), online].filter(Boolean).join(" ");
      case "report": return ending(open(commas(publisherOf(item), item.place, item.number, date, about)));
      default: { const book = commas(who, i(item.title), item.volume && `vol. ${item.volume}`, edition); return ending(placed(item) ? `${dot(book)} ${commas(placed(item), item.year, about)}` : commas(book, item.year, about)); }
    }
  },
  vancouver(item) {
    const who = lead(item, "vancouver"), doi = doiOf(item), pages = pageRange(item.pages, { dash: "-", shorten: SHORTEN.vancouver });
    const about = doi ? `doi: ${doi}` : item.url ? `Available from: ${item.url}` : "";
    const online = item.type === "webpage" || (!doi && item.url) ? " [Internet]" : "";
    const seen = online && accessed(item, "vancouver") ? ` [cited ${accessed(item, "vancouver")}]` : "";
    const finish = (...parts) => { const text = sentences(...parts); return about ? `${text} ${about}` : text; };
    const imprint = [placed(item), item.year && item.year + seen].filter(Boolean).join("; ");
    const edition = editionOf(item, "ed.");
    switch (item.type) {
      case "article": { const date = [item.year, item.month && !item.volume && SHORT.vancouver[item.month - 1]].filter(Boolean).join(" "); const at = (item.volume ?? "") + (item.issue ? `(${item.issue})` : ""); return finish(who, item.title, item.container && item.container.replace(/\.$/, "") + online, `${date}${seen}${at ? `;${at}` : ""}${pages ? `:${pages}` : ""}`); }
      case "chapter": case "conference": return finish(who, item.title, item.container && `In: ${sentences(item.editors.length && LISTS.vancouver(item.editors) + EDITOR.vancouver[item.editors.length > 1 ? 1 : 0], item.container + online, edition)}`, imprint, pages && `p. ${pages}`);
      case "thesis": return finish(who, `${item.title}${online} [${thesisKind(item) === "master" ? "master’s thesis" : "dissertation"}]`, imprint);
      case "preprint": return finish(who, `${item.title} [Preprint]`, siteOf(item), item.year);
      default: return finish(who, item.title + online, edition, item.type === "report" && item.number && `Report No.: ${item.number}`, item.type === "webpage" && !item.publisher && item.container ? `${item.container}; ${item.year ?? ""}${seen}`.replace(/; $/, "") : imprint);
    }
  },
};
function ieee1(name) { return name.literal ?? direct(name, { space: "" }) + (name.suffix ? ` ${name.suffix}` : ""); }

/** Fills in what is missing, so that the styles can rely on it. capitals: change the capitals of the title as the style asks for. */
function ready(item, style, capitals) {
  const made = { ...item, authors: item.authors ?? [], editors: item.editors ?? [], title: item.title || "Untitled" };
  made.title = made.title.replace(/\.$/, "");
  if (capitals) {
    const change = style === "mla" || style === "chicago" ? titleCase : sentenceCase;
    made.title = change(made.title);
    if (made.type === "chapter" && made.container) made.container = change(made.container);
  }
  return made;
}
/** The reference for the list at the end. options: { capitals } */
export const reference = (item, style, { capitals = false } = {}) => FORMATS[style](ready(item, style, capitals)).replace(/ {2,}/g, " ").trim();

/** The form used in the text. options: { page, number, narrative } */
export function inText(item, style, { page = "", number = 1, narrative = false } = {}) {
  const people = item.authors?.length ? item.authors : item.editors ?? [];
  const where = page ? pageRange(String(page)) : "";
  const at = where && `${manyPages(where) ? "pp." : "p."} ${where}`;
  const names = people.map(familyOf);
  const others = style === "harvard" ? i("et al.") : "et al.";
  const limit = { apa: 2, mla: 2, chicago: 3, harvard: 3, ieee: 2, vancouver: 2 }[style];
  let who = names.length > limit ? `${names[0]} ${others}` : join(names, style === "harvard" ? " and " : ", and ", style === "apa" && !narrative ? " & " : " and ");
  if (!who) { // no author: the first words of the title
    const words = (item.title || "Untitled").split(/[:?]/)[0].split(" "), short = words.slice(0, 4).join(" ");
    who = ["article", "chapter", "conference", "preprint"].includes(item.type) ? (style === "harvard" ? `‘${short}’` : `“${short}${style === "apa" && !narrative ? "," : ""}”`) : i(short);
  }
  if (style === "ieee") return narrative ? `${who} [${number}${at && `, ${at}`}]` : `[${number}${at && `, ${at}`}]`;
  if (style === "vancouver") return narrative ? `${who} (${number}${at && `, ${at}`})` : `(${number}${at && `, ${at}`})`;
  const year = yearOf(item) || (style === "harvard" ? "no date" : "n.d.") + (item.letter ? `-${item.letter}` : "");
  if (style === "mla") return narrative ? who + (where && ` (${where})`) : `(${[who, where].filter(Boolean).join(" ")})`;
  if (style === "chicago") return narrative ? `${who} (${commas(year, where)})` : `(${commas(`${who} ${year}`, where)})`;
  return narrative ? `${who} (${commas(year, at)})` : `(${who}${who.endsWith(",”") ? " " : ", "}${commas(year, at)})`;
}

const sortKey = (item) => tidy(((item.authors?.length ? item.authors : item.editors?.length ? item.editors : null)?.map((name) => `${familyOf(name)} ${name.given ?? ""}`).join(" ") || (item.title ?? "").replace(/^(?:the|an?)\s+/i, "")));
const compare = new Intl.Collator("en", { sensitivity: "base", numeric: true, ignorePunctuation: true }).compare;
export const byAuthor = (a, b) => compare(sortKey(a), sortKey(b)) || compare(a.year || "9999", b.year || "9999") || compare(a.title ?? "", b.title ?? "");
export const byTitle = (a, b) => compare((a.title ?? "").replace(/^(?:the|an?)\s+/i, ""), (b.title ?? "").replace(/^(?:the|an?)\s+/i, ""));
export const byYear = (a, b) => compare(b.year || "0", a.year || "0") || byAuthor(a, b);
/** Gives works of the same authors and year the letters a, b, c. Returns new items in the same order. */
export function withLetters(items, style) {
  if (!["apa", "chicago", "harvard"].includes(style)) return items;
  const groups = new Map();
  for (const item of items) { if (!item.authors?.length) continue; const key = `${sortKey(item).toLowerCase()}|${item.year ?? ""}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(item); }
  const letters = new Map();
  for (const group of groups.values()) if (group.length > 1) [...group].sort(byTitle).forEach((item, n) => letters.set(item, n < 26 ? String.fromCharCode(97 + n) : ""));
  return items.map((item) => (letters.get(item) ? { ...item, letter: letters.get(item) } : item));
}
