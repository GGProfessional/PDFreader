/* Notes: { id, title, text, doc (id of a document, or null for the notebook), docName, created, modified }. An empty title means the first line of the text. */
import { db, debounce, emit, onFlush, uid } from "../../core/api.js";

export const notes = new Map();
const dirty = new Set();
export const notesLoaded = (async () => { for (const [id, note] of await db.all("notes")) if (!notes.has(id)) notes.set(id, note); })().catch((error) => console.error("Notes could not be read:", error));

let failed = false;
function writeAll() {
  for (const id of dirty) {
    const note = notes.get(id);
    (note ? db.set("notes", id, note) : db.delete("notes", id)).then(() => { if (failed) { failed = false; emit("notes-saved", true); } }, () => { failed = true; emit("notes-saved", false); });
  }
  dirty.clear();
}
const writeSoon = debounce(writeAll, 300);
onFlush(writeAll);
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
export function removeNote(note) { notes.delete(note.id); noteChanged(note, { touch: false }); }
export function bringBack(note) { notes.set(note.id, note); noteChanged(note, { touch: false }); }
const plainLine = (line) => line.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, "").replace(/^\[[ x]\]\s*/i, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`=~]{1,3}/g, "").trim();
export const noteName = (note) => note.title || note.text.split("\n").map(plainLine).find(Boolean)?.slice(0, 60) || "New note";
export const notesOf = (doc) => [...notes.values()].filter((note) => note.doc === doc).sort((a, b) => a.created - b.created);
export const linkTo = (doc, page) => `folio:${doc}#${page}`;
/** Notes that link to a document but do not belong to it. */
export const backlinks = (doc) => [...notes.values()].filter((note) => note.doc !== doc && note.text.includes(`folio:${doc}#`));
