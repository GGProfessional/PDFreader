/* Keeps the versions: when they are made, how they are stored, how much room they may take. Loaded when there is something to keep. */
import { db, debounce, emit, getSetting, on } from "../../core/api.js";
import { checkBook, GAP, keepOnly, newBook, record, thin } from "./versions.js";

const SPACE = "timemachine", SIZES = "sizes", NOTES = "notes";
const keyOf = (doc) => `doc:${doc.id}`;
const pass = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const pack = (book) => pass(JSON.stringify(book), new CompressionStream("gzip"));
/** A few kilobytes from a backup can unpack to gigabytes, so this stops at a size that no real book has. */
async function unzip(bytes, most = 4e8) {
  let left = most;
  const count = new TransformStream({ transform(part, out) { left -= part.length; if (left < 0) throw new Error("Too large"); out.enqueue(part); } });
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).pipeThrough(count)).arrayBuffer());
}
async function unpack(bytes) {
  if (!bytes) return newBook();
  try { return checkBook(JSON.parse(new TextDecoder().decode(await unzip(bytes)))) ?? newBook(); } catch (error) { console.warn("Earlier versions could not be read:", error); return newBook(); }
}
const limit = () => Number(getSetting("timemachine-limit") || 50) * 1e6;

/* How much every book takes: { key: { size, t } }. The books that were used longest ago go first. */
let room = Promise.resolve();
const makeRoom = (key, size) => (room = room.then(async () => {
  const sizes = Object.assign({}, await db.get(SPACE, SIZES));
  if (size === null) delete sizes[key]; else sizes[key] = { size, t: Date.now() };
  let sum = Object.values(sizes).reduce((n, one) => n + (one?.size || 0), 0);
  for (const [other, one] of Object.entries(sizes).sort((a, b) => a[1].t - b[1].t)) {
    if (sum <= limit()) break;
    if (other === key || other === NOTES || keepers.has(other)) continue;
    await db.delete(SPACE, other);
    sum -= one.size;
    delete sizes[other];
  }
  await db.set(SPACE, SIZES, sizes);
}).catch((error) => console.error(error)));

const keepers = new Map();
class Keeper {
  constructor(key, take) {
    Object.assign(this, { key, take, book: newBook(), timer: 0, dirty: false });
    this.lane = db.get(SPACE, key).then(unpack).then((book) => { this.book = book; }).catch((error) => console.error(error));
  }
  /** Something changed: make a version soon, but not more often than every few minutes. */
  touch() {
    this.dirty = true;
    this.timer ||= setTimeout(() => this.now(), Math.max(8e3, (this.book.snaps.at(-1)?.t ?? 0) + GAP - Date.now()));
  }
  now(t) { return (this.lane = this.lane.then(() => this.write(t)).catch((error) => console.error("A version could not be kept:", error))); }
  async write(t = Date.now()) {
    clearTimeout(this.timer);
    this.timer = 0;
    this.dirty = false;
    if (!getSetting("timemachine-on")) return;
    const { items, rest } = await this.take(), { book } = this;
    if (!record(book, Math.min(t, Date.now()), items, rest)) return;
    if (book.snaps.length === 1 && !items.length && !rest?.marks.length && !Object.keys(rest?.data ?? {}).length) return; // nothing yet: worth storing only when something follows
    thin(book);
    let bytes = await pack(book);
    while (bytes.length > limit() / 2 && book.snaps.length > 1) { keepOnly(book, book.snaps.slice(Math.ceil(book.snaps.length / 2))); bytes = await pack(book); }
    await db.set(SPACE, this.key, bytes);
    await makeRoom(this.key, bytes.length);
    emit("timemachine-change", this.key);
  }
  forget() {
    return (this.lane = this.lane.then(async () => { this.book = newBook(); await db.delete(SPACE, this.key); await makeRoom(this.key, null); emit("timemachine-change", this.key); }));
  }
}
export function keeperOf(doc) {
  const key = keyOf(doc);
  let keeper = keepers.get(key);
  if (!keeper) keepers.set(key, (keeper = new Keeper(key, () => { const { annotations, marks, data = {} } = keeper.doc.saved; return { items: annotations, rest: { marks, data } }; })));
  keeper.doc = doc; // the same file can be closed and opened again
  return keeper;
}
/** The notes are read from the database: they belong to the library. */
export const notesNow = async () => (await db.all("notes")).map(([, note]) => note).filter((note) => note?.id && (note.text?.trim() || note.title)).sort((a, b) => (a.id < b.id ? -1 : 1));
export function noteKeeper() {
  if (!keepers.has(NOTES)) keepers.set(NOTES, new Keeper(NOTES, async () => ({ items: await notesNow() })));
  return keepers.get(NOTES);
}
/** A document was opened. If it is not as it was in the last version (the app may have been closed quickly), that is a version too. */
export const opened = (doc, seen) => keeperOf(doc).now(seen);
export const changed = (doc) => keeperOf(doc).touch();
export async function closed(doc) {
  const keeper = keeperOf(doc);
  await (keeper.dirty ? keeper.now() : keeper.lane);
  clearTimeout(keeper.timer);
  if (keeper.doc === doc) keepers.delete(keyOf(doc));
}
export async function checkNotes() { const notes = await notesNow(); if (notes.length || keepers.has(NOTES)) await noteKeeper().now(Math.max(0, ...notes.map((note) => note.modified || 0)) || undefined); }

/* When a document is removed from the library with everything about it, its versions go too. */
const tidy = debounce(async () => {
  for (const key of Object.keys((await db.get(SPACE, SIZES)) ?? {})) {
    if (key === NOTES || keepers.has(key) || (await db.get("docs", key.slice(4)))) continue;
    await db.delete(SPACE, key);
    await makeRoom(key, null);
  }
}, 2000);
on("library-change", tidy);
tidy();
