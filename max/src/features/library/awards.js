/* Achievements. Every one has a condition on what really happened. */
import { db, emit, toast } from "../../core/api.js";
import { records } from "./records.js";
import { days, longestStreak, meta, pagesOf, secondsOf, trackerLoaded } from "./tracker.js";
import { notes, notesLoaded } from "./notes-data.js";

/** Everything the conditions need, counted once. */
export function totals() {
  const all = [...days.values()], docs = [...records.values()];
  const sum = (list, of) => list.reduce((n, item) => n + of(item), 0);
  return {
    docs: docs.length, finished: docs.filter((doc) => doc.finished).length, longFinished: docs.some((doc) => doc.finished && doc.pages >= 300),
    seconds: sum(all, secondsOf), pages: sum(all, pagesOf), best: Math.max(0, ...all.map(secondsOf)), streak: longestStreak(), goals: all.filter((day) => day.goal).length,
    night: Math.max(0, ...all.map((day) => sum(day.hours.slice(0, 4), Number))), morning: Math.max(0, ...all.map((day) => sum(day.hours.slice(5, 7), Number))),
    annotations: sum(docs, (doc) => doc.annotations), marks: sum(docs, (doc) => doc.marks), sorted: docs.filter((doc) => doc.tags.length || doc.collections.length).length,
    notes: [...notes.values()].filter((note) => note.text.trim()).length, words: sum([...notes.values()], (note) => note.text.match(/\S+/g)?.length ?? 0), links: [...notes.values()].some((note) => /\(folio:[\w-]+#\d+\)/.test(note.text)),
    commands: Object.keys(meta.commands).length, used: (id) => meta.commands[id] ?? 0, themes: meta.themes.length, variety: Math.max(0, ...all.map((day) => Object.keys(day.docs).length)),
  };
}
// [id, name, what to do, how far (0 to 1)]
export const AWARDS = [
  ["first-file", "Opening night", "Open your first PDF", (t) => t.docs],
  ["shelf", "Bookshelf", "Have 10 PDFs in the library", (t) => t.docs / 10],
  ["big-shelf", "Private library", "Have 50 PDFs in the library", (t) => t.docs / 50],
  ["pages-10", "Warming up", "Read 10 pages", (t) => t.pages / 10],
  ["pages-100", "Page turner", "Read 100 pages", (t) => t.pages / 100],
  ["pages-1000", "Thousand-page club", "Read 1,000 pages", (t) => t.pages / 1000],
  ["hour", "First hour", "Read for one hour in all", (t) => t.seconds / 3600],
  ["ten-hours", "Settled in", "Read for 10 hours in all", (t) => t.seconds / 36000],
  ["fifty-hours", "Part of the furniture", "Read for 50 hours in all", (t) => t.seconds / 180000],
  ["marathon", "Marathon", "Read for two hours in one day", (t) => t.best / 7200],
  ["streak-3", "Three in a row", "Read on 3 days in a row", (t) => t.streak / 3],
  ["streak-7", "Full week", "Read on 7 days in a row", (t) => t.streak / 7],
  ["streak-30", "Habit", "Read on 30 days in a row", (t) => t.streak / 30],
  ["goal", "On target", "Reach your daily goal", (t) => t.goals],
  ["goal-10", "Reliable", "Reach your daily goal 10 times", (t) => t.goals / 10],
  ["finished", "The end", "Finish a PDF", (t) => t.finished],
  ["finished-10", "Completionist", "Finish 10 PDFs", (t) => t.finished / 10],
  ["long-haul", "Long haul", "Finish a PDF of 300 pages or more", (t) => Number(t.longFinished)],
  ["night", "Night owl", "Read for 5 minutes between midnight and 4 in the morning", (t) => t.night / 300],
  ["morning", "Early bird", "Read for 5 minutes between 5 and 7 in the morning", (t) => t.morning / 300],
  ["juggler", "Juggler", "Read 5 different PDFs in one day", (t) => t.variety / 5],
  ["marked", "Ink on paper", "Make your first annotation", (t) => t.annotations],
  ["marked-100", "Highlighter needs a refill", "Make 100 annotations", (t) => t.annotations / 100],
  ["bookmarks", "Dog-eared", "Set 10 bookmarks", (t) => t.marks / 10],
  ["note", "Dear diary", "Write your first note", (t) => t.notes],
  ["words", "Author", "Write 5,000 words of notes", (t) => t.words / 5000],
  ["linked", "Connected", "Link a note to a page", (t) => Number(t.links)],
  ["tidy", "Librarian", "Put 5 PDFs in collections or give them tags", (t) => t.sorted / 5],
  ["split", "Two at once", "Use split view", (t) => t.used("toggle-split")],
  ["searcher", "Needle, haystack", "Search 25 times", (t) => t.used("find") / 25],
  ["explorer", "Explorer", "Try 30 different commands", (t) => t.commands / 30],
  ["themes", "Interior designer", "Try 6 themes", (t) => t.themes / 6],
];
export async function checkAwards(quiet = false) {
  await Promise.all([trackerLoaded, notesLoaded]);
  const now = totals(), won = AWARDS.filter(([id, , , far]) => !meta.awards[id] && far(now) >= 1);
  if (!won.length) return;
  for (const [id] of won) meta.awards[id] = Date.now();
  db.set("reading-meta", "awards", meta.awards);
  if (quiet) return;
  const { openStats } = await import("./stats.js");
  toast(won.length === 1 ? `Achievement: ${won[0][1]}` : `${won.length} new achievements`, { action: ["Show", () => openStats()] });
  if (won.some(([id]) => !/^(first-file|note|marked)$/.test(id))) emit("celebrate", { text: won[0][1] });
}
