/* The window with the details of one reference, and the reference made from them. */
import { app, currentSelection, dialog, el, emit } from "../../core/api.js";
import { capitalsBox, capitalsNow, copyRich, exportAs, FILES, shown, styleNow, styleSelect } from "./common.js";
import { detailsOf, saveDetails } from "./data.js";
import { cleanItem, cleanUrl, isbnValid } from "./item.js";
import { nameLine, parseName, parseNames } from "./names.js";
import { inText, reference, TYPES } from "./styles.js";

const only = (...types) => (type) => types.includes(type), except = (...types) => (type) => !types.includes(type);
const CONTAINER = { article: "Journal", chapter: "Book", conference: "Proceedings", webpage: "Website", preprint: "Server" };
const PUBLISHER = { thesis: "University", report: "Institution" };
const FIELDS = [
  ["title", "Title", { area: 2 }], ["authors", "Authors", { area: 3, hint: "One on each line, for example Smith, Anna. For an organization, write its name." }], ["year", "Year", { short: true }],
  ["month", "Month", { show: only("article", "webpage", "conference", "preprint", "report"), months: true }], ["day", "Day", { show: only("webpage"), short: true }],
  ["container", (type) => CONTAINER[type], { show: only("article", "chapter", "conference", "webpage", "preprint") }], ["editors", "Editors", { area: 2, show: only("book", "chapter", "conference") }],
  ["volume", "Volume", { short: true, show: only("article", "book", "chapter", "conference") }], ["issue", "Issue", { short: true, show: only("article") }], ["pages", "Pages", { short: true, show: only("article", "chapter", "conference"), placeholder: "12-34" }],
  ["edition", "Edition", { short: true, show: only("book", "chapter") }], ["number", (type) => (type === "thesis" ? "Kind of thesis" : "Report number"), { show: only("thesis", "report") }],
  ["publisher", (type) => PUBLISHER[type] ?? "Publisher", { show: except("article", "webpage", "preprint") }], ["place", "Place", { show: except("article", "webpage", "preprint") }],
  ["doi", "DOI", { placeholder: "10.1000/xyz123" }], ["arxiv", "arXiv number", { show: only("preprint", "article") }], ["isbn", "ISBN", { show: only("book", "chapter") }], ["url", "Web address", { placeholder: "https://" }], ["accessed", "Visited on", { date: true, show: except("article", "preprint") }],
];
const MONTHS = "January February March April May June July August September October November December".split(" ");

/** Opens the window. Resolves with the new item, or null if nothing was changed. */
export async function editItem(item, { title = "Reference", note = "", page = "", name = "reference" } = {}) {
  const inputs = new Map(), rows = [];
  let type = item.type, wrong = [];
  const kind = el("select", { "aria-label": "Kind", onchange: () => { type = kind.value; arrange(); draw(); } }, ...TYPES.map(([id, label]) => el("option", { value: id, textContent: label, selected: id === type })));
  for (const [key, label, options] of FIELDS) {
    const value = key === "authors" || key === "editors" ? (item[key] ?? []).map(nameLine).join("\n") : String(item[key] ?? "");
    let input;
    if (options.area) input = el("textarea", { rows: options.area, value });
    else if (options.months) input = el("select", {}, el("option", { value: "", textContent: "Not given" }), ...MONTHS.map((month, i) => el("option", { value: String(i + 1), textContent: month, selected: String(i + 1) === value })));
    else input = el("input", { type: options.date ? "date" : "text", value, placeholder: options.placeholder, autocomplete: "off", spellcheck: false });
    if (key === "title") input.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });
    input.name = key;
    inputs.set(key, input);
    const caption = el("span", { className: "label" });
    const row = el("label", { className: `cite-field${options.area ? " wide" : ""}` }, caption, input, options.hint && el("small", { textContent: options.hint }));
    rows.push({ row, show: options.show, setLabel: () => { caption.textContent = typeof label === "function" ? label(type) ?? "Published in" : label; } });
  }
  const names = (key) => inputs.get(key).value.split("\n").flatMap((line) => (!line.trim() ? [] : /;|\band\b|&/.test(line) && !/^\s*\{/.test(line) ? parseNames(line) : [parseName(line)])).filter(Boolean);
  const read = () => { // hidden fields keep what they had
    const made = { ...item, type };
    for (const [key] of FIELDS) made[key] = key === "authors" || key === "editors" ? names(key) : inputs.get(key).value;
    const clean = cleanItem(made), at = (key) => inputs.get(key).value.trim();
    wrong = [at("doi") && !clean.doi && "The DOI should look like 10.1000/xyz123.", at("url") && !cleanUrl(at("url")) && "The web address should start with https://.", at("arxiv") && !clean.arxiv && "The arXiv number should look like 1706.03762.", at("isbn") && !isbnValid(at("isbn")) && "The ISBN does not seem right: its check digit does not fit.", at("day") && !clean.day && "The day needs a number from 1 to 31 and a month."].filter(Boolean);
    return clean;
  };
  const result = el("p", { className: "cite-result" }), inside = el("p", { className: "cite-inside" }), told = el("small", { role: "status" }), error = el("p", { className: "error", role: "alert" });
  const draw = () => {
    const now = read(), style = styleNow();
    error.textContent = wrong[0] ?? "";
    result.replaceChildren(...shown(reference(now, style, { capitals: capitalsNow() })));
    inside.replaceChildren(...shown(inText(now, style, { page })), " or ", ...shown(inText(now, style, { page, narrative: true })));
  };
  const arrange = () => { for (const { row, show, setLabel } of rows) { row.hidden = show ? !show(type) : false; setLabel(); } };
  let clear;
  const say = (text) => { told.textContent = text; clearTimeout(clear); clear = setTimeout(() => { told.textContent = ""; }, 2500); };
  const button = (label, action) => el("button", { type: "button", className: "button", textContent: label, onclick: action });
  const box = el("div", { className: "cite-edit", oninput: draw },
    el("div", { className: "cite-out" }, el("div", { className: "row" }, styleSelect(draw), capitalsBox(draw)), result,
      el("div", { className: "cite-line" }, el("span", { textContent: "In the text: " }), inside),
      el("div", { className: "row cite-wrap" }, button("Copy the reference", async () => { await copyRich([reference(read(), styleNow(), { capitals: capitalsNow() })]); say("Reference copied"); }), button("Copy for the text", async () => { await copyRich([inText(read(), styleNow(), { page })]); say("Copied"); }), button("Copy as BibTeX", async () => { const { toBibtex } = await import("./formats.js"); await navigator.clipboard.writeText(toBibtex([read()])); say("BibTeX copied"); }), ...FILES.map(([id]) => button(`Save .${id}`, () => exportAs(id, [read()], name))), told)),
    note && el("p", { className: "note", textContent: note }),
    el("div", { className: "cite-fields" }, el("label", { className: "cite-field wide" }, el("span", { className: "label", textContent: "Kind" }), kind), ...rows.map(({ row }) => row)), error);
  arrange();
  draw();
  const before = JSON.stringify(read());
  const saved = await dialog({ title, className: "cite-dialog", wide: true, body: box, actions: [["Cancel"], ["Save", () => { const now = read(); return { item: now, changed: JSON.stringify(now) !== before }; }, { primary: true }]] });
  clearTimeout(clear);
  return saved;
}

/** "Cite this PDF" */
export async function citePdf(doc = app.doc) {
  const { item, checked } = await detailsOf(doc);
  const page = currentSelection() ? await printedPage(doc, currentSelection().page, item) : "";
  const saved = await editItem(item, { title: "Cite this PDF", page, name: doc.baseName, note: checked ? "" : "These details were guessed from the file. Please check them before you use them, then press Save." });
  if (saved && (saved.changed || !checked)) { saveDetails(doc, saved.item); emit("cite-change"); }
}
/** The page number that is printed on a page: from the labels in the PDF, or from the pages of the article. */
export async function printedPage(doc, n, item) {
  doc.pageLabels ??= doc.pdf.getPageLabels().catch(() => null);
  const labels = await doc.pageLabels;
  if (labels && labels.some((label, i) => label !== String(i + 1)) && labels[n - 1]) return labels[n - 1];
  const range = /^(\d+)-(\d+)$/.exec(item.pages ?? "");
  if (range && Number(range[2]) - Number(range[1]) + 1 === doc.pages) return String(Number(range[1]) + n - 1);
  return String(n);
}
