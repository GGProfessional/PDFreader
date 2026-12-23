/* The search panel: every match in a list, more ways to search, and search in all files. */
import { app, copyText, db, debounce, el, emit, emptyNote, found, goToHit, iconButton, isOpen, on, openMenu, openPanel, plural, prefs, reopen, saveFile, searchPattern, toast } from "../../core/api.js";
import { engine, NO_TEXT, searchLibrary } from "./client.js";
import { showHits, toCsv } from "./common.js";

const MODES = [["exact", "Exact words"], ["fuzzy", "Allow typing mistakes"], ["near", "Words near each other"], ["regex", "Pattern (regular expression)"], ["all", "All files you have opened"]];
const HINTS = { near: "Finds places where all your words stand close together, in any order.", all: "Looks through every file you have opened before.", fuzzy: "Also finds words that are spelled a little differently." };
const input = el("input", { type: "search", placeholder: "Search", "aria-label": "Search", autocomplete: "off", spellcheck: false });
const mode = el("select", { "aria-label": "How to search" }, ...MODES.map(([value, label]) => el("option", { value, textContent: label })));
const within = el("input", { type: "number", min: 1, max: 100, value: Math.min(100, Math.max(1, Number(prefs.get("study-near", 10)) || 10)), "aria-label": "How many words apart at most" });
const nearRow = el("label", { className: "row note" }, "At most", within, "words apart");
const flags = { matchCase: false, wholeWord: false };
const flag = (label, title, key) => { const button = el("button", { className: "icon text", title, "aria-label": title, "aria-pressed": false, onclick: () => { flags[key] = !flags[key]; button.setAttribute("aria-pressed", flags[key]); run(); } }, label); return button; };
const caseButton = flag("Aa", "Match case", "matchCase"), wordButton = flag(el("u", { textContent: "ab" }), "Whole words only", "wholeWord");
const more = iconButton("more", "History and export", () => menu());
const status = el("p", { className: "note", role: "status" });
const list = el("div", { className: "study-hits" });
const history = () => { const old = prefs.get("study-searches", []); return Array.isArray(old) ? old.filter((item) => typeof item?.query === "string" && MODES.some(([id]) => id === item.mode)).slice(0, 15) : []; };

let mine = false, shown = null, from = 0, to = 0, ticket = 0, libraryFor = null;
const STEP = 120;

export function mount(root) {
  root.append(el("div", { className: "study-search-top" }, el("div", { className: "row" }, input, more), mode, nearRow, el("div", { className: "row" }, caseButton, wordButton, status)), list);
  mode.value = app.tab ? "exact" : "all";
  options();
}
export function show() {
  if (!app.tab) { mode.value = "all"; options(); }
  if (found.query && app.tab && mode.value !== "all") { if (!mine) input.value = found.query; draw(); } else if (!input.value) empty();
  if (!input.value || document.activeElement === document.body) input.focus();
}
const options = () => { nearRow.hidden = mode.value !== "near"; caseButton.hidden = wordButton.hidden = !(mode.value === "exact" || mode.value === "regex"); wordButton.disabled = mode.value === "regex"; };

/** Opens the panel with a search. how: one of MODES. */
export async function openWith(query, how = "exact") {
  await openPanel("search");
  input.value = query;
  mode.value = how;
  options();
  remember(query);
  await run({ go: true });
}
function remember(query) { if (query.trim().length > 1) prefs.set("study-searches", [{ query, mode: mode.value }, ...history().filter((old) => old.query !== query)].slice(0, 15)); }

async function run({ go = false } = {}) {
  const query = input.value, how = mode.value, now = ++ticket;
  libraryFor = null;
  if (!query.trim()) { if (app.tab && found.hits.length) { mine = true; showHits([], ""); mine = false; app.view.clearMatches(); } return empty(); }
  if (how === "all") return runLibrary(query, now);
  if (!app.doc) return void (status.textContent = "Open a file first, or search in all files.");
  const { doc } = app;
  let hits = [], extra = "";
  try {
    if (how === "exact") hits = doc.index.search(query, { ...flags, limit: 100000 });
    else if (how === "regex") {
      const slow = setTimeout(() => { if (now === ticket) status.textContent = "Searching…"; }, 300);
      try { hits = await searchPattern(doc.index, query, flags); } finally { clearTimeout(slow); }
    }
    else {
      if (!doc.index.complete) status.textContent = "Reading the file…";
      const result = await engine(doc, how, { query, within: Number(within.value) || 10 });
      hits = result.hits;
      if (result.few) extra = "Type two words or more.";
      if (result.words?.length) extra = `Also found: ${result.words.slice(0, 6).join(", ")}${result.words.length > 6 ? "…" : ""}`;
    }
  } catch (error) {
    if (now !== ticket) return;
    if (error.name === "AbortError") return void (status.textContent = "");
    mine = true;
    showHits([], query);
    mine = false;
    shown = null;
    status.textContent = error instanceof SyntaxError ? "This is not a valid pattern." : error.name === "SlowPattern" ? "This pattern takes too long, so the search was stopped. Try a simpler one." : "The search did not work.";
    list.replaceChildren();
    return;
  }
  if (now !== ticket || app.doc !== doc) return;
  mine = true;
  showHits(hits, query);
  mine = false;
  draw(extra);
  if (go && hits.length) goToHit(found.at);
}
const later = debounce(() => run(), 160);
input.oninput = () => (["fuzzy", "near", "regex", "all"].includes(mode.value) ? later() : run());
input.onkeydown = (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  remember(input.value);
  if (mode.value === "all") return list.querySelector(".study-hit")?.focus();
  if (!found.hits.length || found.query !== input.value) return run({ go: true });
  goToHit((found.at + (e.shiftKey ? -1 : 1) + found.hits.length) % found.hits.length);
};
input.onblur = () => remember(input.value);
mode.onchange = () => { options(); if (!input.value.trim()) empty(); else run(); };
within.onchange = () => { prefs.set("study-near", Number(within.value) || 10); run(); };

function empty() {
  shown = null;
  status.textContent = "";
  const old = history();
  list.replaceChildren(HINTS[mode.value] ? el("p", { className: "note", textContent: HINTS[mode.value] }) : "", ...(old.length ? [el("h3", { textContent: "Earlier searches" }), ...old.map((item) => el("button", { className: "study-hit", textContent: item.query, onclick: () => { input.value = item.query; mode.value = !app.tab ? "all" : item.mode; options(); run({ go: true }); } }))] : [emptyNote("Search", "Type a word or a phrase. Every place where it stands is listed here.")]));
}

/* ---- Matches in this file. Only a part of a long list is on the page at a time. */
const row = (i) => {
  const hit = shown[i], { before, match, after } = app.doc.index.context(hit, 34);
  return el("button", { className: "study-hit", dataset: { i }, "aria-current": i === found.at || undefined, onclick: () => goToHit(i) }, before, el("mark", { textContent: match.length > 160 ? `${match.slice(0, 80)} … ${match.slice(-70)}` : match }), after);
};
function rows(a, b) {
  const nodes = [];
  for (let i = a; i < b; i++) { if (i === a || shown[i].page !== shown[i - 1].page) nodes.push(el("h3", { textContent: `Page ${shown[i].page}` })); nodes.push(row(i)); }
  return nodes;
}
const watcher = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting) && shown && to < shown.length) { const end = Math.min(shown.length, to + STEP); tail.before(...rows(to, end)); to = end; watcher.unobserve(tail); if (to < shown.length) watcher.observe(tail); else tail.remove(); } }, { rootMargin: "300px" });
const tail = el("p", { className: "note", textContent: "More below…" });
function draw(extra = "") {
  const { hits, query, at, doc } = found;
  if (doc !== app.doc || !query) return empty();
  shown = hits;
  const pages = new Set(hits.map((hit) => hit.page)).size;
  status.textContent = [hits.length ? `${plural(hits.length, "match", "matches")} on ${plural(pages, "page")}` : doc.index.complete ? "No matches" : "Searching…", extra].filter(Boolean).join(". ");
  from = at > STEP - 10 ? at - 20 : 0;
  to = Math.min(hits.length, from + STEP);
  watcher.unobserve(tail);
  list.replaceChildren(from > 0 ? el("button", { className: "button", textContent: `Show the ${from.toLocaleString("en")} matches before these`, onclick: (e) => { const start = Math.max(0, from - STEP); e.target.after(...rows(start, from)); from = start; if (from) e.target.textContent = `Show the ${from.toLocaleString("en")} matches before these`; else e.target.remove(); } }) : "", ...rows(from, to), to < hits.length ? tail : "");
  if (to < hits.length) watcher.observe(tail);
  if (!hits.length && doc.index.complete && !doc.index.text("").trim()) list.append(emptyNote("Nothing to search", NO_TEXT));
  reveal();
}
function reveal() {
  const node = list.querySelector("[aria-current]");
  if (!node) return;
  const box = list.parentNode.getBoundingClientRect(), at = node.getBoundingClientRect();
  if (at.top < box.top + 130 || at.bottom > box.bottom) node.scrollIntoView({ block: "center" });
}
on("find-change", () => {
  if (mine || !isOpen("search") || mode.value === "all") return;
  if (!found.query) { if (!input.value || input !== document.activeElement) empty(); return; }
  if (found.hits !== shown) {
    if (input !== document.activeElement) input.value = found.query;
    if (!document.getElementById("find").hidden) { mode.value = found.options.regex ? "regex" : "exact"; options(); }
    return draw();
  }
  if (found.at < from || found.at >= to) return draw();
  list.querySelector("[aria-current]")?.removeAttribute("aria-current");
  list.querySelector(`[data-i="${found.at}"]`)?.setAttribute("aria-current", "true");
  reveal();
});
on("tab-change", ({ tab }) => { if (!isOpen("search") || mode.value === "all") return; shown = null; if (tab && document.getElementById("find").hidden) run(); else if (!tab) { mode.value = "all"; options(); empty(); } });
on("index-ready", ({ doc }) => { if (doc === app.doc && isOpen("search") && mode.value !== "all" && input.value && document.getElementById("find").hidden) run(); });

/* ---- All files */
async function runLibrary(query, now) {
  status.textContent = "Searching your files…";
  let answer;
  try { answer = await searchLibrary(query); } catch (error) { console.error(error); status.textContent = "Your files could not be searched."; return; }
  if (now !== ticket) return;
  const named = await Promise.all(answer.results.map(async (result) => ({ ...result, file: await db.get("files", result.id).catch(() => null) })));
  if (now !== ticket) return;
  libraryFor = named;
  status.textContent = named.length ? `Found in ${named.length} of ${plural(answer.files, "file")}` : answer.files ? `Not in any of your ${plural(answer.files, "file")}` : "";
  list.replaceChildren(...named.map(({ id, count, hits, file }) => el("section", {}, el("h3", { textContent: `${file?.name ?? "File no longer in the library"} (${count.toLocaleString("en")})` }),
    ...hits.map((hit) => el("button", { className: "study-hit", disabled: !file, onclick: () => openHit(id, hit, query) }, el("small", { textContent: `${hit.page}  ` }), hit.before, el("mark", { textContent: hit.text }), hit.after)),
    count > hits.length && file ? el("button", { className: "study-more", textContent: `Show all ${count.toLocaleString("en")} in this file`, onclick: () => openHit(id, hits[0], query, true) }) : "")));
  if (!answer.files) list.append(emptyNote("No files yet", "Files you open are searched here from then on."));
}
async function openHit(id, hit, query, all) {
  const tab = await reopen(id, { page: hit.page });
  if (!tab) return toast("This file has been moved or deleted, so it could not be opened.");
  await tab.doc.index.ready;
  if (app.tab !== tab) return;
  if (all) { mode.value = "exact"; options(); return run({ go: true }); }
  let hits = tab.doc.index.search(query, { limit: 100000 });
  let at = hits.findIndex((other) => other.page === hit.page && Math.abs(other.start - hit.start) < 3);
  if (at < 0) { hits = [{ page: hit.page, start: hit.start, end: hit.end }]; at = 0; }
  mine = true;
  showHits(hits, query, at);
  mine = false;
}

function menu() {
  const rowsOf = () => (libraryFor ? [["File", "Page", "Before", "Match", "After"], ...libraryFor.flatMap(({ file, hits }) => hits.map((hit) => [file?.name ?? "", hit.page, hit.before, hit.text, hit.after]))]
    : [["Page", "Before", "Match", "After"], ...(shown ?? []).map((hit) => { const c = app.doc.index.context(hit); return [hit.page, c.before, c.match, c.after]; })]);
  const any = libraryFor?.length || shown?.length;
  openMenu(more, [
    any && ["Save the results as a table (CSV)", () => saveFile(toCsv(rowsOf()), `Search ${input.value}.csv`, "text/csv")],
    any && ["Copy the results", () => copyText(rowsOf().slice(1).map((r) => r.join("  ")).join("\n"))],
    any && null,
    ...history().slice(0, 8).map((item) => [item.query, () => { input.value = item.query; mode.value = app.tab ? item.mode : "all"; options(); run({ go: true }); }, MODES.find(([id]) => id === item.mode)?.[1] ?? ""]),
    history().length > 0 && ["Forget earlier searches", () => { prefs.set("study-searches", []); if (!input.value) empty(); }],
    !any && !history().length && ["Nothing here yet", () => {}],
  ]);
}
