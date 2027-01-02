/*
 * Reading time. A moment counts when a document is on screen, the window is visible and there was some sign of life in the last two minutes.
 * db "reading": "2026-12-23" -> { docs: { id: { seconds, pages: [n, ...] } }, hours: [24 numbers], goal: true }
 */
import { app, db, emit, getSetting, on, onFlush, toast } from "../../core/api.js";
import { changed, records } from "./records.js";

const TICK = 2000, IDLE = 120_000, PAGE_SECONDS = 6;
export const dayKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const newDay = () => ({ docs: {}, hours: new Array(24).fill(0), goal: false });
export const days = new Map();
export const meta = { commands: {}, awards: {}, themes: [] };
export const trackerLoaded = (async () => {
  const [all, commands, awards, themes] = await Promise.all([db.all("reading"), ...["commands", "awards", "themes"].map((key) => db.get("reading-meta", key))]);
  for (const [key, day] of all) if (!days.has(key)) days.set(key, day);
  Object.assign(meta, { commands: { ...commands, ...meta.commands }, awards: awards ?? {}, themes: themes ?? [] });
})().catch((error) => console.error("Reading statistics could not be read:", error));

export const secondsOf = (day) => (day ? Object.values(day.docs).reduce((n, doc) => n + doc.seconds, 0) : 0);
export const pagesOf = (day) => (day ? Object.values(day.docs).reduce((n, doc) => n + doc.pages.length, 0) : 0);
export const today = () => { const key = dayKey(); if (!days.has(key)) days.set(key, newDay()); return days.get(key); };
const dayBefore = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1, 12);
const counts = (key) => secondsOf(days.get(key)) >= 60;
/** Days in a row with at least a minute of reading, up to today (or yesterday, while today is still open). */
export function streak(from = new Date()) {
  let date = from, n = 0;
  if (!counts(dayKey(date))) date = dayBefore(date);
  for (; counts(dayKey(date)); date = dayBefore(date)) n++;
  return n;
}
export function longestStreak() {
  let best = 0, run = 0, last = null;
  for (const key of [...days.keys()].sort()) {
    if (!counts(key)) continue;
    const [y, m, d] = key.split("-").map(Number);
    run = last === dayKey(new Date(y, m - 1, d - 1, 12)) ? run + 1 : 1;
    last = key;
    best = Math.max(best, run);
  }
  return best;
}

let active = Date.now(), before = Date.now(), dwell = 0, where = "", ticks = 0, metaDirty = false;
const unsaved = new Set(); // days that changed; around midnight there can be two
for (const name of ["pointermove", "pointerdown", "keydown", "wheel", "scroll", "touchstart"]) addEventListener(name, () => { active = Date.now(); }, { passive: true, capture: true });
for (const name of ["page-change", "view-move"]) on(name, () => { active = Date.now(); }); // also auto-scroll and read aloud

export function save() {
  for (const key of unsaved) if (days.has(key)) db.set("reading", key, days.get(key)).catch(() => {});
  unsaved.clear();
  ticks = 0;
  if (metaDirty) { metaDirty = false; for (const key of ["commands", "themes"]) db.set("reading-meta", key, meta[key]).catch(() => {}); }
}
onFlush(save);
function tick() {
  const now = Date.now(), seconds = Math.min(now - before, TICK * 3) / 1000;
  before = now;
  if (!app.tab || document.hidden || now - active > IDLE || seconds <= 0 || document.querySelector('.overlay[class*="play"]')) return;
  const { id } = app.doc, { page } = app.view, day = today(), hour = new Date().getHours();
  const doc = (day.docs[id] ??= { seconds: 0, pages: [] });
  doc.seconds += seconds;
  day.hours[hour] += seconds;
  const place = `${id}#${page}`;
  dwell = place === where ? dwell + seconds : seconds;
  where = place;
  if (dwell >= PAGE_SECONDS) {
    if (!doc.pages.includes(page)) doc.pages.push(page);
    const record = records.get(id);
    if (record && !record.read.includes(page)) {
      record.read = [...record.read, page].sort((a, b) => a - b);
      // Finished: the last page was read, and most of the others.
      if (!record.finished && record.read.at(-1) === record.pages && record.read.length >= record.pages * 0.8) record.finished = now;
      changed(record, false);
    }
  }
  const goal = Number(getSetting("reading-goal")) || 0;
  if (goal && !day.goal && secondsOf(day) >= goal * 60) {
    day.goal = true;
    emit("goal-reached", { minutes: goal });
    emit("celebrate", { text: "Daily goal reached" });
    toast(`You reached your goal of ${goal} minutes today.`);
  }
  unsaved.add(dayKey());
  if (++ticks >= 8) save();
  emit("reading-tick");
}
export const beginTracking = () => setInterval(tick, TICK);

on("command", ({ id }) => {
  meta.commands[id] = (meta.commands[id] ?? 0) + 1;
  metaDirty = true;
});
on("theme-change", (name) => { if (!meta.themes.includes(name)) { meta.themes.push(name); metaDirty = true; } });

export function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
}
