/* Reading statistics and achievements. */
import { clamp, el, getSetting, icon, openMenu, overlay, plural, prefs, svg } from "../../core/api.js";
import { AWARDS, checkAwards, totals } from "./awards.js";
import { nameOf, openDocument, records } from "./records.js";
import { dayKey, days, formatTime, longestStreak, meta, pagesOf, secondsOf, streak, today, trackerLoaded } from "./tracker.js";

/** A ring that shows how much of today's goal is done. */
export function goalRing(size = 92) {
  const goal = Number(getSetting("reading-goal")) || 0, minutes = secondsOf(today()) / 60, part = goal ? Math.min(1, minutes / goal) : 0;
  const r = 40, around = 2 * Math.PI * r;
  return el("div", { className: "library-ring", role: "img", "aria-label": goal ? `${Math.floor(minutes)} of ${goal} minutes read today` : `${Math.floor(minutes)} minutes read today`, style: { width: `${size}px`, height: `${size}px` } },
    svg("svg", { viewBox: "0 0 100 100" }, svg("circle", { cx: 50, cy: 50, r, class: "track" }), part > 0 ? svg("circle", { cx: 50, cy: 50, r, class: "part", "stroke-dasharray": `${part * around} ${around}`, transform: "rotate(-90 50 50)" }) : ""),
    el("span", {}, el("b", { textContent: String(Math.floor(minutes)) }), el("small", { textContent: goal ? `of ${goal} min` : "min" })));
}
const months = Array.from({ length: 12 }, (_, i) => new Date(2024, i, 1).toLocaleDateString("en", { month: "short" }));
const spoken = (date) => date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
function heatMap() {
  const end = new Date(), start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 364, 12);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // weeks begin on Monday
  const CELL = 13, cells = [], labels = [];
  let month = -1, week = 0;
  for (const date = new Date(start); date <= end || date.toDateString() === end.toDateString(); date.setDate(date.getDate() + 1)) {
    const row = (date.getDay() + 6) % 7;
    if (row === 0 && date > start) week++;
    if (row === 0 && date.getMonth() !== month) { month = date.getMonth(); if (labels.length && week - labels.at(-1)[0] < 3) labels.pop(); labels.push([week, months[month]]); }
    const minutes = secondsOf(days.get(dayKey(date))) / 60, level = minutes < 1 ? 0 : minutes < 10 ? 1 : minutes < 30 ? 2 : minutes < 60 ? 3 : 4;
    cells.push(svg("rect", { x: 30 + week * CELL, y: 18 + row * CELL, width: CELL - 2, height: CELL - 2, rx: 2, class: `level-${level}` }, svg("title", {}, `${spoken(date)}: ${minutes < 1 ? "no reading" : formatTime(minutes * 60)}`)));
  }
  const text = (x, y, value) => svg("text", { x, y }, value);
  return svg("svg", { viewBox: `0 0 ${32 + (week + 1) * CELL} ${20 + 7 * CELL}`, class: "library-heat", role: "img", "aria-label": "Reading time on each day of the last year" }, ...labels.map(([w, name]) => text(30 + w * CELL, 11, name)), text(0, 28 + 0 * CELL, "Mon"), text(0, 28 + 2 * CELL, "Wed"), text(0, 28 + 4 * CELL, "Fri"), ...cells);
}
function lastWeeks() {
  const list = Array.from({ length: 14 }, (_, i) => { const now = new Date(), date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13 + i, 12); return [date, secondsOf(days.get(dayKey(date))) / 60]; });
  const most = Math.max(10, ...list.map(([, minutes]) => minutes));
  return el("div", { className: "library-bars", role: "img", "aria-label": `Minutes read on each of the last 14 days: ${list.map(([, m]) => Math.floor(m)).join(", ")}` }, ...list.map(([date, minutes]) => el("div", { title: `${spoken(date)}: ${formatTime(minutes * 60)}` }, el("small", { textContent: minutes >= 1 ? Math.floor(minutes) : "" }), el("i", { style: { height: `${minutes > 0 ? Math.max(2, (minutes / most) * 100) : 0}px` } }), el("small", { textContent: date.toLocaleDateString("en", { weekday: "narrow" }) }))));
}
export async function renderStats(root) {
  await trackerLoaded;
  await checkAwards(true);
  const t = totals(), perDoc = new Map();
  for (const day of days.values()) for (const [id, doc] of Object.entries(day.docs)) { const now = perDoc.get(id) ?? { seconds: 0, pages: 0 }; now.seconds += doc.seconds; now.pages += doc.pages.length; perDoc.set(id, now); }
  const top = [...perDoc].filter(([id, doc]) => records.has(id) && doc.seconds >= 60).sort((a, b) => b[1].seconds - a[1].seconds).slice(0, 10), most = top[0]?.[1].seconds ?? 1;
  const number = (value, label) => el("div", { className: "library-number" }, el("b", { textContent: value }), el("span", { textContent: label }));
  const now = streak();
  const goal = el("button", { type: "button", className: "button", textContent: "Change the goal" });
  goal.onclick = () => openMenu(goal, [[0, "No goal"], [10, "10 minutes"], [20, "20 minutes"], [30, "30 minutes"], [45, "45 minutes"], [60, "1 hour"], [120, "2 hours"]].map(([value, label]) => [label, () => { prefs.set("reading-goal", value); renderStats(root); }, "", Number(getSetting("reading-goal")) === value]));
  const won = AWARDS.filter(([id]) => meta.awards[id]).length;
  root.replaceChildren(el("div", { className: "library-stats" },
    el("section", { className: "library-today" }, goalRing(116), el("div", {}, el("h2", { textContent: "Today" }), el("p", { textContent: `${formatTime(secondsOf(today()))} and ${plural(pagesOf(today()), "page")}` }), el("p", { className: "note", textContent: now ? `${plural(now, "day")} in a row` : "Read for a minute to start a streak." }), goal), lastWeeks()),
    el("section", { className: "library-numbers" }, number(formatTime(t.seconds), "read in all"), number(t.pages.toLocaleString("en"), t.pages === 1 ? "page read" : "pages read"), number(String(longestStreak()), longestStreak() === 1 ? "day, longest streak" : "days, longest streak"), number(String(t.finished), t.finished === 1 ? "PDF finished" : "PDFs finished"), number(t.annotations.toLocaleString("en"), t.annotations === 1 ? "annotation" : "annotations"), number(t.words.toLocaleString("en"), "words of notes")),
    el("section", {}, el("h2", { textContent: "The last year" }), heatMap(), el("p", { className: "library-legend note" }, "Less", ...[0, 1, 2, 3, 4].map((level) => el("i", { className: `level-${level}` })), "More. Only time when you are really reading counts.")),
    el("section", {}, el("h2", { textContent: "Time per PDF" }), top.length ? el("div", { className: "library-top" }, ...top.map(([id, doc]) => el("button", { type: "button", onclick: () => { root.closest(".overlay")?.querySelector("header button")?.click(); openDocument(id); } }, el("span", { textContent: nameOf(records.get(id)) }), el("i", {}, el("i", { style: { width: `${(doc.seconds / most) * 100}%` } })), el("small", { textContent: formatTime(doc.seconds) })))) : el("p", { className: "note", textContent: "PDFs appear here after a minute of reading." })),
    el("section", {}, el("h2", { textContent: `Achievements: ${won} of ${AWARDS.length}` }), el("div", { className: "library-awards" }, ...AWARDS.map(([id, name, how, far]) => {
      const date = meta.awards[id], part = clamp(Number(far(t)) || 0, 0, 1);
      return el("div", { className: date ? "won" : "" }, icon(date ? "library-award" : "library-lock"), el("div", {}, el("b", { textContent: name }), el("small", { textContent: how }), date ? el("small", { textContent: `Reached on ${new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` }) : el("i", { className: "library-progress", role: "img", "aria-label": `${Math.floor(part * 100)}% done` }, el("i", { style: { width: `${part * 100}%` } }))));
    })))));
}
export async function openStats() {
  const { root } = overlay({ title: "Reading statistics", className: "library-overlay" });
  await renderStats(root);
}
