/*
 * A book of versions, without anything from the window, so that it can be tested alone.
 *
 * { v: 1, pool: [text or [text, place of its picture]], snaps: [{ t, a: [places of the things], r: place of the rest, or -1 }] }
 * Everything is kept once in the pool, so a version that differs little from the one before takes a few bytes.
 */
export const GAP = 3 * 60e3; // the shortest time between two versions
const DAY = 864e5;
export const newBook = () => ({ v: 1, pool: [], snaps: [] });

const places = new WeakMap(); // book -> text -> place
function put(book, text, image = -1) {
  let known = places.get(book);
  const name = (entry) => (typeof entry === "string" ? entry : `${entry[1]}|${entry[0]}`);
  if (!known) places.set(book, (known = new Map(book.pool.map((entry, i) => [name(entry), i]))));
  const entry = image < 0 ? text : [text, image], key = name(entry);
  if (!known.has(key)) { known.set(key, book.pool.length); book.pool.push(entry); }
  return known.get(key);
}
/** Adds a version if something is different. Returns whether it did. */
export function record(book, t, items, rest) {
  const a = items.map((item) => {
    if (typeof item.image !== "string" || item.image.length < 200) return put(book, JSON.stringify(item));
    const { image, ...other } = item; // pictures are apart: moving one does not store it again
    return put(book, JSON.stringify(other), put(book, JSON.stringify(image)));
  });
  const r = rest === undefined ? -1 : put(book, JSON.stringify(rest)), last = book.snaps.at(-1);
  if (last && last.r === r && last.a.length === a.length && last.a.every((place, i) => place === a[i])) return false;
  book.snaps.push({ t: last ? Math.max(t, last.t + 1) : t, a, r });
  return true;
}
/** The things of a version: { items, rest }. They are shared between versions, so copy them before changing them. */
export function read(book, snap) {
  const made = (parsed.get(book) ?? parsed.set(book, new Map()).get(book));
  const at = (i) => {
    if (!made.has(i)) {
      const entry = book.pool[i];
      let value = null;
      try { value = JSON.parse(typeof entry === "string" ? entry : entry[0]); if (typeof entry !== "string") value.image = JSON.parse(book.pool[entry[1]]); } catch { /* a damaged entry is left out */ }
      made.set(i, value && Object.freeze(value));
    }
    return made.get(i);
  };
  return { items: snap.a.map(at).filter(Boolean), rest: snap.r < 0 ? null : at(snap.r) };
}
const parsed = new WeakMap();

/** Which versions stay: all of today, the last one of each day for a month, then the last one of each week. */
export function thin(book, now = Date.now()) {
  const midnight = new Date(now).setHours(0, 0, 0, 0), kept = new Map();
  for (const snap of book.snaps) {
    const day = new Date(snap.t).setHours(0, 0, 0, 0);
    kept.set(day >= midnight ? `now ${snap.t}` : now - snap.t < 30 * DAY ? `day ${day}` : `week ${Math.floor((day / DAY + 3) / 7)}`, snap);
  }
  return keepOnly(book, [...kept.values()]);
}
/** Drops all other versions, and what only they used. */
export function keepOnly(book, snaps) {
  if (snaps.length === book.snaps.length) return false;
  const used = new Set();
  const use = (i) => { if (i < 0) return; used.add(i); if (typeof book.pool[i] !== "string") used.add(book.pool[i][1]); };
  for (const { a, r } of snaps) { a.forEach(use); use(r); }
  const order = [...used].sort((x, y) => x - y), next = new Map(order.map((old, i) => [old, i]));
  book.pool = order.map((i) => { const entry = book.pool[i]; return typeof entry === "string" ? entry : [entry[0], next.get(entry[1])]; });
  book.snaps = snaps.map(({ t, a, r }) => ({ t, a: a.map((i) => next.get(i)), r: r < 0 ? -1 : next.get(r) }));
  places.delete(book);
  parsed.delete(book);
  return true;
}
/** Books can come from a backup file, so their shape is checked. */
export function checkBook(value) {
  if (value?.v !== 1 || !Array.isArray(value.pool) || !Array.isArray(value.snaps)) return null;
  const { pool } = value, place = (i) => Number.isInteger(i) && i >= 0 && i < pool.length;
  if (!pool.every((entry) => typeof entry === "string" || (Array.isArray(entry) && typeof entry[0] === "string" && place(entry[1]) && typeof pool[entry[1]] === "string"))) return null;
  const snaps = value.snaps.filter((snap) => Number.isFinite(snap?.t) && snap.t > 0 && snap.t < 4e12 && Array.isArray(snap.a) && snap.a.every(place) && (snap.r === -1 || place(snap.r))).map(({ t, a, r }) => ({ t, a, r })).sort((x, y) => x.t - y.t);
  return { v: 1, pool, snaps };
}
/** What is different now: gone (only then), added (only now), changed ([then, now]). */
export function compare(then, now) {
  const before = new Map(then.map((item) => [item.id, item])), after = new Map(now.map((item) => [item.id, item]));
  const same = (a, b) => a === b || text(a) === text(b);
  return {
    gone: then.filter((item) => !after.has(item.id)), added: now.filter((item) => !before.has(item.id)),
    changed: then.filter((item) => after.has(item.id) && !same(item, after.get(item.id))).map((item) => [item, after.get(item.id)]),
  };
}
const texts = new WeakMap();
const text = (item) => { if (!Object.isFrozen(item)) return sorted(item); if (!texts.has(item)) texts.set(item, sorted(item)); return texts.get(item); };
const sorted = (value) => JSON.stringify(value, (key, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
export const sameThing = (a, b) => sorted(a ?? null) === sorted(b ?? null);

const number = Number.isFinite;
const list = (value, check) => Array.isArray(value) && value.length > 0 && value.every(check);
const point = (p) => Array.isArray(p) && p.length >= 2 && p.length <= 3 && number(p[0]) && number(p[1]) && (p[2] === undefined || p[2] === null || number(p[2]));
const box = (r) => Array.isArray(r) && r.length === 4 && r.every(number);
/** Is this an annotation that can be drawn and put back? */
export const goodAnnotation = (a) => !!a && typeof a === "object" && typeof a.id === "string" && /^[\w-]{1,200}$/.test(a.id) && Number.isInteger(a.page) && a.page > 0 && typeof a.type === "string" && /^[a-z-]{1,30}$/.test(a.type) && (a.color === undefined || /^#[\da-f]{6}$/i.test(a.color)) && ["text", "comment"].every((key) => a[key] === undefined || a[key] === null || typeof a[key] === "string")
  && (a.image === undefined || /^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/.test(a.image)) && [["rects", box], ["points", point], ["strokes", (s) => list(s, point)]].every(([key, check]) => a[key] === undefined || list(a[key], check)) && (a.rect === undefined || box(a.rect)) && !!(a.rects || a.points || a.strokes || a.rect);
export const goodMark = (m) => !!m && typeof m === "object" && typeof m.id === "string" && Number.isInteger(m.page) && m.page > 0 && typeof m.title === "string";
export const goodNote = (n) => !!n && typeof n === "object" && typeof n.id === "string" && /^[\w-]{1,200}$/.test(n.id) && typeof n.text === "string";
