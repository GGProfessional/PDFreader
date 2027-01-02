/* Notes: { id, title, text, doc (id of a document, or null for the notebook), docName, created, modified }. An empty title means the first line of the text. */
import { db, debounce, emit, on, onFlush, uid } from "../../core/api.js";

export const notes = new Map();
const dirty = new Set(), unfinished = new Map(); // changed, and being written: id -> promise
export const notesLoaded = (async () => { for (const [id, note] of await db.all("notes")) if (!notes.has(id)) notes.set(id, note); takeLate(); })().catch((error) => console.error("Notes could not be read:", error));

let failed = false;
function writeAll() {
  for (const id of dirty) {
    const note = notes.get(id), job = note ? db.set("notes", id, note) : db.delete("notes", id);
    unfinished.set(id, job);
    job.then(() => { if (unfinished.get(id) === job) unfinished.delete(id); if (failed) { failed = false; emit("notes-saved", true); } }, () => { failed = true; emit("notes-saved", false); });
  }
  dirty.clear();
}
const writeSoon = debounce(writeAll, 300);
onFlush(writeAll);
/* The database may not finish when the page goes away in the middle of a word. What is not written yet then waits in localStorage, which is written at once. */
const LATE = "max:notes-late";
addEventListener("pagehide", () => {
  if (dirty.size) writeAll();
  if (unfinished.size) try { localStorage.setItem(LATE, JSON.stringify([...unfinished.keys()].map((id) => [id, notes.get(id) ?? null]))); } catch { /* too long for it */ }
});
function takeLate() {
  let late = null;
  try { late = JSON.parse(localStorage.getItem(LATE)); localStorage.removeItem(LATE); } catch { /* damaged */ }
  if (Array.isArray(late)) for (const [id, note] of late) if (!note) { if (notes.delete(id)) dirty.add(id); } else if (typeof note.text === "string" && !(notes.get(id)?.modified >= note.modified)) { notes.set(id, note); dirty.add(id); }
  if (dirty.size) writeSoon();
}
export function noteChanged(note, { touch = true } = {}) {
  if (touch) note.modified = Date.now();
  dirty.add(note.id);
  writeSoon();
  emit("notes-change", note);
}
export function addNote({ title = "", text = "", doc = null, docName = "" } = {}) {
  const note = { id: uid(), title, text, doc, docName, created: Date.now(), modified: Date.now() };
  notes.set(note.id, note);
  noteChanged(note);
  return note;
}
/** Text from elsewhere can have other line ends than a text box, and would seem to change by itself. */
export const oneLineEnd = (text) => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);
export function removeNote(note) { notes.delete(note.id); noteChanged(note, { touch: false }); }
export function bringBack(note) { notes.set(note.id, note); noteChanged(note, { touch: false }); }
const plainLine = (line) => line.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, "").replace(/^\[[ x]\]\s*/i, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`=~]{1,3}/g, "").trim();
const cut = (text, max) => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, ""); // not through the middle of an emoji
/** The title, or the first line with something in it. Looks only at the start, so that very long notes stay quick. */
export function noteName(note) {
  if (note.title) return note.title;
  for (let from = 0; from < note.text.length && from < 20_000;) {
    const end = note.text.indexOf("\n", from), to = end < 0 ? note.text.length : end, line = plainLine(note.text.slice(from, Math.min(to, from + 400)));
    if (line) return cut(line, 60);
    from = to + 1;
  }
  return "New note";
}
export const notesOf = (doc) => [...notes.values()].filter((note) => note.doc === doc).sort((a, b) => a.created - b.created);
export const linkTo = (doc, page) => `folio:${doc}#${page}`;
/** Notes that link to a document but do not belong to it. */
export const backlinks = (doc) => [...notes.values()].filter((note) => note.doc !== doc && note.text.includes(`folio:${doc}#`));
/* An earlier version of a note comes back (sent by the time machine): { note: { id, title, text, doc, docName, created }, done } */
on("note-restore", (job) => { const mine = notes.get(job.note.id); if (mine) { mine.title = job.note.title; mine.text = job.note.text; noteChanged(mine); } else { const note = { ...job.note, modified: Date.now() }; notes.set(note.id, note); noteChanged(note); } job.done = true; });
