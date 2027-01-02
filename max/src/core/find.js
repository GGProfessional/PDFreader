/* The search bar: results from the index while you type. */
import { app, pageText } from "./docs.js";
import { emit, on } from "./bus.js";
import { command, runCommand } from "./commands.js";
import { $, el, iconButton } from "./dom.js";
import { currentSelection } from "./selection.js";
import { searchPattern } from "./pattern.js";

const input = el("input", { type: "text", placeholder: "Search", "aria-label": "Search this file", autocomplete: "off", spellcheck: false });
const count = el("output", { "aria-live": "polite" });
const toggle = (label, title, key) => { const button = el("button", { type: "button", className: "icon text", title, "aria-label": title, "aria-pressed": false }, label); button.onclick = () => { options[key] = !options[key]; button.setAttribute("aria-pressed", options[key]); run(); }; return button; };
const options = { matchCase: false, wholeWord: false, regex: false };
const bar = el("form", { id: "find", role: "search", hidden: true, onsubmit: (e) => e.preventDefault() }, input, count, iconButton("up", "Previous match (Shift+Enter)", () => step(-1), { type: "button" }), iconButton("down", "Next match (Enter)", () => step(1), { type: "button" }),
  toggle("Aa", "Match case", "matchCase"), toggle(el("u", { textContent: "ab" }), "Whole words only", "wholeWord"), toggle(".*", "Search with a pattern (regular expression)", "regex"),
  iconButton("list", "List all results", () => runCommand("panel-search"), { type: "button" }), iconButton("close", "Close (Esc)", () => closeFind(), { type: "button" }));
$("float").append(bar);

/** The running search: { query, options, hits, at, ms, doc }. "find-change" is sent when it changes. */
export const found = { query: "", options, hits: [], at: -1, ms: 0, doc: null };
let slow = false, turn = 0;
export async function run({ jump = true } = {}) {
  const { doc, view } = app;
  if (!doc) return;
  const query = input.value;
  Object.assign(found, { query, doc, hits: [], at: -1 });
  bar.classList.remove("bad");
  slow = false;
  const mine = ++turn;
  if (query) {
    if (!doc.index.has(view.page)) await pageText(doc, view.page);
    const started = performance.now();
    let hits = [];
    if (options.regex) try { hits = await searchPattern(doc.index, query, options); } catch (error) { if (mine !== turn) return; bar.classList.add("bad"); slow = error.name === "SlowPattern"; }
    else hits = doc.index.search(query, { ...options, limit: 100000 });
    if (mine !== turn || query !== input.value || view !== app.view) return;
    found.hits = hits;
    found.ms = performance.now() - started;
    const next = found.hits.findIndex((hit) => hit.page >= view.page);
    found.at = found.hits.length ? Math.max(0, next) : -1;
  }
  if (query !== input.value || view !== app.view) return;
  view.showMatches(found.hits, -1);
  if (found.at >= 0) view.selectMatch(found.at, jump);
  show();
}
function show() {
  const { hits, at, query, doc } = found;
  const wait = doc && !doc.index.complete ? ` (${Math.round((doc.index.done / doc.pages) * 100)}% read)` : "";
  count.textContent = !query ? "" : hits.length ? `${(at + 1).toLocaleString("en")} of ${hits.length.toLocaleString("en")}${wait}` : bar.classList.contains("bad") ? (slow ? "This pattern takes too long" : "Not a valid pattern") : wait ? `Searching${wait}` : "No matches";
  emit("find-change", found);
}
export function goToHit(i) { if (!found.hits[i]) return; found.at = i; app.view.selectMatch(i); show(); }
export function step(by) { const n = found.hits.length; if (n) goToHit((found.at + by + n) % n); }
/** Opens the search bar, with a query if given. */
export function openFind(query) {
  const picked = query ?? currentSelection()?.text;
  bar.hidden = false;
  if (picked && picked.length < 200) input.value = picked;
  input.focus();
  input.select();
  run({ jump: !!input.value });
}
export function closeFind() {
  if (bar.hidden) return;
  bar.hidden = true;
  turn++;
  app.view?.clearMatches();
  Object.assign(found, { query: "", hits: [], at: -1 });
  emit("find-change", found);
  app.view?.focus();
}
input.oninput = () => run();
bar.onkeydown = (e) => {
  if (e.key === "Enter" && e.target === input) { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
  if (e.key === "Escape") { e.stopPropagation(); closeFind(); }
};
on("escape", closeFind);
on("tab-change", ({ before }) => { before?.view.clearMatches?.(); if (!bar.hidden && app.tab) run({ jump: false }); else if (!app.tab) bar.hidden = true; });
for (const name of ["index-progress", "index-ready"]) on(name, ({ doc }) => {
  if (bar.hidden || doc !== app.doc || !found.query) return;
  if (options.regex) return void (name === "index-ready" && run({ jump: false })); // patterns run in a worker
  const at = found.hits[found.at];
  const before = found.hits.length;
  found.hits = (() => { try { return doc.index.search(found.query, { ...options, limit: 100000 }); } catch { return []; } })();
  if (found.hits.length === before) return show();
  found.at = at ? found.hits.findIndex((hit) => hit.page === at.page && hit.start === at.start) : found.hits.length ? 0 : -1;
  app.view.showMatches(found.hits, -1);
  if (found.at >= 0) app.view.selectMatch(found.at, !at);
  show();
});
command(
  { id: "find", title: "Search this file", label: "Search", group: "Search", icon: "search", keys: ["Ctrl+F", "/"], run: () => openFind() },
  { id: "find-next", title: "Next match", group: "Search", icon: "down", keys: ["F3", "Ctrl+G"], quiet: true, repeat: true, run: () => (found.hits.length ? step(1) : openFind()) },
  { id: "find-previous", title: "Previous match", group: "Search", icon: "up", keys: ["Shift+F3", "Ctrl+Shift+G"], quiet: true, repeat: true, run: () => step(-1) },
);
