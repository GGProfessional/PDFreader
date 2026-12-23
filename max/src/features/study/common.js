/* Small things that several study tools share. */
import { app, el, found, goToHit, emit } from "../../core/api.js";

/** Shows a place in the current document and marks it: { page, start, end }. */
export function jump(hit, doc = app.doc) {
  if (!app.view || app.doc !== doc) return;
  if (hit.start === undefined) return app.view.goTo(hit.page);
  app.view.remember();
  showHits([{ page: hit.page, start: hit.start, end: hit.end }], "", 0);
}
/** Makes a list of matches the current search, as if the search bar had found them. */
export function showHits(hits, query, at = null) {
  const { doc, view } = app;
  document.getElementById("find").hidden = true;
  const start = at ?? hits.findIndex((hit) => hit.page >= view.page);
  Object.assign(found, { query, doc, hits, at: hits.length ? Math.max(0, start) : -1, ms: 0 });
  view.showMatches(hits, -1);
  if (hits.length && at !== null) goToHit(found.at);
  else { if (hits.length) view.selectMatch(found.at, false); emit("find-change", found); }
}
/** Searches for a word or phrase in the search panel. */
export async function searchFor(text) { const { openWith } = await import("./search.js"); openWith(text); }

// A cell that starts like a formula would be run by a spreadsheet program.
const cell = (value) => { let text = String(value ?? ""); if (/^[=+\-@\t\r]/.test(text) && !/^[+-]?\d[\d\s.,()-]*$/.test(text)) text = `'${text}`; return /[",\n\r;]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
export const toCsv = (rows) => `\ufeff${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;

/** A column chart with one series. values: numbers; onpick(index of the first page). */
export function columns(values, { label, unit, onpick }) {
  const bins = Math.min(values.length, 80), size = values.length / bins;
  const bars = Array.from({ length: bins }, (_, i) => {
    const from = Math.floor(i * size), to = Math.max(from + 1, Math.floor((i + 1) * size));
    return { from, to, value: values.slice(from, to).reduce((a, b) => a + b, 0) / (to - from) };
  });
  const top = Math.max(...bars.map((bar) => bar.value), 1);
  const say = ({ from, to, value }) => `${to - from > 1 ? `Pages ${from + 1} to ${to}: ${value.toFixed(value < 10 ? 1 : 0)} ${unit} per page` : `Page ${from + 1}: ${Math.round(value)} ${unit}`}`;
  const read = el("small", { className: "study-chart-read", textContent: label });
  const box = el("div", { className: "study-chart", role: "group", "aria-label": label, onpointerleave: () => { read.textContent = label; } }, ...bars.map((bar) => el("button", {
    title: say(bar), "aria-label": say(bar), tabIndex: bins > 40 ? -1 : 0, onclick: () => onpick(bar.from + 1), onpointerenter: () => { read.textContent = say(bar); },
  }, el("i", { style: { height: `${(bar.value / top) * 100}%` } }))));
  return el("figure", { className: "study-figure" }, el("div", { className: "study-axis" }, el("small", { textContent: Math.round(top).toLocaleString("en") }), el("small", { textContent: "0" })), box, el("div", { className: "study-ends" }, el("small", { textContent: "Page 1" }), el("small", { textContent: values.length.toLocaleString("en") })), read);
}
