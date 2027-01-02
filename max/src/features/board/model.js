/*
 * The boards and what lies on them. An item is never changed in place: a change makes a new object and a new list, so undo only keeps lists.
 *
 * db "board":        board id -> { id, name, created, modified, items, view: { x, y, z } }
 * db "board-images": image id -> { blob }
 *
 * item: { id, type, x, y, w, h, color: "#rrggbb" | null (the colours of the theme), text, size, group, src: { doc, name, page, rect, mark }, ... }
 *   card | text | quote    text
 *   image                  image (id), ratio (height / width), page: true for a whole page
 *   frame                  text is its title
 *   draw                   points [[x, y], ...] in parts of the item (0..1), size is the line width
 *   arrow                  from, to: { id } of an item or { x, y }; its x, y, w, h are not used
 */
import { clamp, db, debounce, emit, onFlush, prefs, toast, uid } from "../../core/api.js";
import { autoHeight, keepLayout } from "./draw.js";

export const COLORS = [[null, "Plain"], ["#ffe27a", "Yellow"], ["#ffc48a", "Orange"], ["#ffb3c7", "Pink"], ["#d9c2ff", "Purple"], ["#b0d6ff", "Blue"], ["#bfe8b0", "Green"], ["#e5383b", "Red"], ["#1d1d1b", "Black"]];
const TYPES = new Set(["card", "text", "quote", "image", "frame", "draw", "arrow"]);
const MAX_ITEMS = 5000;

/* ---- Checking. Boards can come from a backup or the clipboard, so every value is looked at. */
const number = (value, low, high, fallback) => (Number.isFinite(value) ? clamp(value, low, high) : fallback);
const words = (value, max) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]|[\ufffe\uffff]/gu, "").toWellFormed().slice(0, max) : "");
const name = (value) => (typeof value === "string" && /^[\w-]{1,200}$/.test(value) ? value : null);
const FAR = 1e7;
export function clean(item) {
  if (!item || typeof item !== "object" || !TYPES.has(item.type) || !name(item.id)) return null;
  const made = { id: item.id, type: item.type, x: number(item.x, -FAR, FAR, 0), y: number(item.y, -FAR, FAR, 0), w: number(item.w, 1, 1e5, 200), h: number(item.h, 1, 1e5, 120), color: /^#[\da-f]{6}$/i.test(item.color) ? item.color : null, text: words(item.text, 20000), size: number(item.size, 1, 200, item.type === "draw" ? 3 : item.type === "text" ? 24 : 15) };
  if (name(item.group)) made.group = item.group;
  if (item.src && typeof item.src === "object" && name(item.src.doc)) {
    const { doc, page, rect, mark } = item.src;
    made.src = { doc, name: words(item.src.name, 300), page: Math.round(number(page, 1, 1e6, 1)) };
    if (Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite)) made.src.rect = [...rect];
    if (name(mark)) made.src.mark = mark;
  }
  if (made.type === "image") { made.image = name(item.image); made.ratio = number(item.ratio, 0.01, 100, 1); if (item.page === true) made.page = true; if (!made.image) return null; }
  if (made.type === "draw") {
    if (!Array.isArray(item.points)) return null;
    made.points = item.points.slice(0, 20000).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map(([x, y]) => [clamp(x, 0, 1), clamp(y, 0, 1)]);
    if (!made.points.length) return null;
  }
  if (made.type === "arrow") {
    const end = (value) => (name(value?.id) ? { id: value.id } : value && Number.isFinite(value.x) && Number.isFinite(value.y) ? { x: clamp(value.x, -FAR, FAR), y: clamp(value.y, -FAR, FAR) } : null);
    made.from = end(item.from); made.to = end(item.to);
    if (!made.from || !made.to) return null;
  }
  return made;
}
export function cleanItems(list) {
  const items = [], ids = new Set();
  for (const item of Array.isArray(list) ? list.slice(0, MAX_ITEMS) : []) { const good = clean(item); if (good && !ids.has(good.id)) { ids.add(good.id); items.push(good); } }
  return items.filter((item) => item.type !== "arrow" || [item.from, item.to].every((end) => !end.id || ids.has(end.id)));
}
function cleanBoard(value, id) {
  if (!value || typeof value !== "object" || !name(id)) return null;
  const { view } = value;
  return { id, name: words(value.name, 100).trim() || "Board", created: number(value.created, 0, 4e12, 0), modified: number(value.modified, 0, 4e12, 0), items: cleanItems(value.items), view: view && [view.x, view.y, view.z].every(Number.isFinite) ? { x: clamp(view.x, -FAR, FAR), y: clamp(view.y, -FAR, FAR), z: clamp(view.z, 0.02, 8) } : null };
}

/* ---- Boards */
export const boards = new Map();
const histories = new Map(); // board id -> { past, future }
let current = null, first = true;
export const board = () => current;
const historyOf = (b) => { if (!histories.has(b.id)) histories.set(b.id, { past: [], future: [] }); return histories.get(b.id); };

const waiting = new Set();
const writeAll = () => { saveSoon.cancel(); for (const b of waiting) if (boards.has(b.id)) db.set("board", b.id, { ...b }).catch((error) => { console.error(error); toast("The board could not be saved. The disk may be full."); }); waiting.clear(); };
const saveSoon = debounce(() => writeAll(), 200);
export function save(b = current) { waiting.add(b); saveSoon(); }
/** Things that are still being typed go in here before the app closes. */
export const beforeSave = { run: null };
onFlush(() => { beforeSave.run?.(); writeAll(); });

let loading = null;
/** Reads the boards. Also finds boards that came in with a backup since the last time. */
export function load() { return (loading ??= read().finally(() => { loading = null; })); }
async function read() {
  for (const [id, value] of await db.all("board")) if (!boards.has(id)) { const b = cleanBoard(value, id); if (b) boards.set(id, b); }
  if (!boards.size) { const b = blank("My board"); boards.set(b.id, b); }
  if (!current || !boards.has(current.id)) current = boards.get(prefs.get("board-current")) ?? sorted()[0];
  if (first) { first = false; tidyImages().catch((error) => console.warn("Old board pictures stay:", error)); }
}
const blank = (title) => ({ id: uid(), name: title, created: Date.now(), modified: Date.now(), items: [], view: null });
export const sorted = () => [...boards.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
export function choose(id) { if (!boards.has(id)) return; current = boards.get(id); prefs.set("board-current", id); }
export function newBoard(title, items = []) { const b = { ...blank(words(title, 100).trim() || "Board"), items }; boards.set(b.id, b); choose(b.id); save(b); return b; }
export function rename(title) { current.name = words(title, 100).trim() || current.name; save(); }
/** Deletes the current board. Returns a function that brings it back. */
export function removeBoard() {
  const gone = current;
  boards.delete(gone.id);
  waiting.delete(gone);
  db.delete("board", gone.id);
  if (!boards.size) { const b = blank("My board"); boards.set(b.id, b); }
  choose(sorted()[0].id);
  return () => { boards.set(gone.id, gone); choose(gone.id); save(gone); };
}

/* ---- Changes */
/** Replaces the items of the board. Changes with the same `join` that follow each other are undone together. */
export function setItems(items, join = null) {
  if (items.length > MAX_ITEMS) { toast(`A board can hold ${MAX_ITEMS.toLocaleString("en")} things. Start another one.`); return false; }
  const history = historyOf(current);
  if (!join || history.join !== join || history.future.length) { history.past.push(current.items); if (history.past.length > 200) history.past.shift(); }
  history.join = join;
  history.future = [];
  current.items = items;
  current.modified = Date.now();
  save();
  return true;
}
export const canUndo = () => historyOf(current).past.length > 0;
export const canRedo = () => historyOf(current).future.length > 0;
function travel(from, to) {
  const history = historyOf(current);
  if (!history[from].length) return false;
  history[to].push(current.items);
  current.items = history[from].pop();
  history.join = null;
  save();
  return true;
}
export const undo = () => travel("past", "future");
export const redo = () => travel("future", "past");

export const newItem = (type, parts) => { const item = clean({ id: uid(), type, ...parts }); const h = autoHeight(item); return h ? { ...item, h } : item; };
/** Changes some items: patch is an object, or a function (item) => object. */
export const patched = (items, ids, patch) => items.map((item) => {
  if (!ids.has(item.id)) return item;
  const next = keepLayout(item, { ...item, ...(typeof patch === "function" ? patch(item) : patch) });
  const h = autoHeight(next);
  return h ? { ...next, h } : next;
});
/** Without some items, and without the arrows that led to them. */
export const without = (items, ids) => items.filter((item) => !ids.has(item.id) && !(item.type === "arrow" && (ids.has(item.from.id) || ids.has(item.to.id))));
/** Copies with new ids. Arrows and groups inside the copy stay together; an arrow to something outside is left out. */
export function copies(list, dx, dy) {
  const ids = new Map(list.map((item) => [item.id, uid()])), groups = new Map();
  const end = (value) => (value.id ? (ids.has(value.id) ? { id: ids.get(value.id) } : null) : { x: value.x + dx, y: value.y + dy });
  return list.map((item) => {
    const copy = { ...item, id: ids.get(item.id), x: item.x + dx, y: item.y + dy };
    if (item.group) { if (!groups.has(item.group)) groups.set(item.group, uid()); copy.group = groups.get(item.group); }
    if (item.type === "arrow") { copy.from = end(item.from); copy.to = end(item.to); if (!copy.from || !copy.to) return null; }
    return copy;
  }).filter(Boolean);
}

/* ---- Places */
export function boundsOf(rects) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const r of rects) { x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y); x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h); }
  return x1 === Infinity ? null : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}
export const crosses = (a, b, gap = 0) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
export const isSolid = (item) => item.type !== "arrow";
const GAP = 28, WIDE = 1500;
/** Puts new things in a free place: one goes to the first gap, many go below everything else. */
export function placed(items, added) {
  const solid = items.filter(isSolid), all = boundsOf(solid);
  if (!all) return pack(added, 0, 0);
  if (added.length > 1) return pack(added, all.x, all.y + all.h + 80);
  const [item] = added, right = Math.max(all.x + all.w, all.x + WIDE);
  for (let y = all.y; y < all.y + all.h; y += 40) for (let x = all.x; x + item.w <= right; x += 40) {
    const spot = { x, y, w: item.w, h: item.h }, hit = solid.find((other) => crosses(spot, other, GAP));
    if (!hit) return [{ ...item, x, y }];
    x = Math.max(x, Math.floor((hit.x + hit.w + GAP - all.x) / 40) * 40 + all.x);
  }
  return [{ ...item, x: all.x, y: all.y + all.h + GAP + 10 }];
}
/** Columns of even width, each new thing in the shortest one. */
export function pack(list, x, y, columns = clamp(Math.ceil(Math.sqrt(list.length * 1.3)), 1, 24)) {
  const width = Math.max(...list.map((item) => item.w)), n = Math.min(columns, list.length), ends = Array(n).fill(y);
  return list.map((item) => { const at = ends.indexOf(Math.min(...ends)); const made = { ...item, x: x + at * (width + GAP), y: ends[at] }; ends[at] += item.h + GAP; return made; });
}
const hue = (color) => {
  if (!color) return -1;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)), most = Math.max(r, g, b), d = most - Math.min(r, g, b);
  return !d ? 400 : ((most === r ? ((g - b) / d + 6) % 6 : most === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60);
};
/** Arranges some items ("grid" | "color" | "page"), keeping their top left corner. Returns a Map id -> { x, y }. */
export function arranged(list, how) {
  const { x, y } = boundsOf(list), made = [];
  const byPlace = [...list].sort((a, b) => Math.round((a.y - b.y) / 60) || a.x - b.x);
  if (how === "grid") made.push(...pack(byPlace, x, y));
  else if (how === "color") {
    let left = x;
    for (const [, group] of [...Map.groupBy(byPlace, (item) => item.color ?? "")].sort((a, b) => hue(a[0]) - hue(b[0]))) { const packed = pack(group, left, y, Math.ceil(group.length / 12)); made.push(...packed); left = boundsOf(packed).x + boundsOf(packed).w + GAP * 2; }
  } else {
    let top = y;
    const wide = Math.max(WIDE, Math.sqrt(1.8 * list.reduce((n, item) => n + (item.w + GAP) * (item.h + GAP), 0)));
    const files = [...Map.groupBy(byPlace, (item) => item.src?.doc ?? "")].sort((a, b) => !a[0] - !b[0] || a[1][0].src.name.localeCompare(b[1][0].src.name));
    for (const [doc, group] of files) {
      if (doc) group.sort((a, b) => a.src.page - b.src.page || (b.src.rect?.[3] ?? 1e9) - (a.src.rect?.[3] ?? 1e9));
      let left = x, high = 0;
      for (const item of group) { if (left > x && left + item.w > x + wide) { left = x; top += high + GAP; high = 0; } made.push({ ...item, x: left, y: top }); left += item.w + GAP; high = Math.max(high, item.h); }
      top += high + GAP * 3;
    }
  }
  return new Map(made.map((item) => [item.id, { x: item.x, y: item.y }]));
}

/* ---- Pictures */
const PICTURE = /^image\/(png|jpeg|webp)$/;
export async function addImage(blob) { const id = uid(); await db.set("board-images", id, { blob }); return id; }
export async function imageBlob(id) { const blob = (await db.get("board-images", id))?.blob; return blob instanceof Blob && PICTURE.test(blob.type) ? blob : null; }
/** Pictures that no board uses any more are removed once per start, so that undo can bring them back until then. */
async function tidyImages() {
  const used = new Set([...boards.values()].flatMap((b) => b.items.map((item) => item.image)));
  const kept = await new Promise((resolve, reject) => { const request = indexedDB.open("folio-max"); request.onerror = () => reject(request.error); request.onsuccess = () => { const keys = request.result.transaction("kv").objectStore("kv").getAllKeys(IDBKeyRange.bound(["board-images"], ["board-images", []])); keys.onsuccess = () => { request.result.close(); resolve(keys.result.map((key) => key[1])); }; keys.onerror = () => { request.result.close(); reject(keys.error); }; }; });
  const now = Date.now();
  for (const id of kept) if (!used.has(id) && now - parseInt(String(id).split("-")[0], 36) > 60000) db.delete("board-images", id); // a fresh one may belong to something that is being added right now
}
/** What has come from outside since the board was last looked at, and how to take the last message about it away. */
export const added = { ids: new Set(), quiet: null };
/** Adds things from outside to the current board. Resolves with them as they were placed. */
export async function addToBoard(list) {
  await load();
  const items = placed(current.items, list);
  if (!setItems([...current.items, ...items])) return null;
  for (const { id } of items) added.ids.add(id);
  emit("board-change", current.id);
  return items;
}
