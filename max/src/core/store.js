/*
 * prefs: small settings, available immediately (localStorage).
 * db:    everything else (IndexedDB): db.get("space", "key"), db.set, db.delete, db.all("space"), db.clear("space").
 */
import { emit } from "./bus.js";

const PREFIX = "max:";
const kind = (value) => (Array.isArray(value) ? "list" : typeof value);
export const prefs = {
  /** A value of another kind than the fallback (from a damaged or hostile backup) counts as missing. */
  get(key, fallback) {
    try { const value = JSON.parse(localStorage.getItem(PREFIX + key)) ?? fallback; return fallback === undefined || fallback === null || kind(value) === kind(fallback) ? value : fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { return false; }
    emit("pref-change", { key, value });
    return true;
  },
};

let opened;
function open() {
  return (opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("folio-max", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
open().catch(() => {}); // right away: the first file that is opened needs it
const pending = new Set(); // writes that are not on disk yet
async function run(mode, action) {
  const database = await open();
  return new Promise((resolve, reject) => {
    const tx = database.transaction("kv", mode, { durability: "relaxed" });
    const request = action(tx.objectStore("kv"));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
    if (mode === "readwrite") tx.commit(); // at once: a page that is closing cannot answer any more
  });
}
function write(action) {
  const job = run("readwrite", action);
  pending.add(job);
  const done = () => pending.delete(job);
  job.then(done, done);
  return job;
}
const range = (space) => IDBKeyRange.bound([space], [space, []]);
export const db = {
  get: (space, key) => run("readonly", (kv) => kv.get([space, key])),
  set: (space, key, value) => write((kv) => kv.put(value, [space, key])),
  delete: (space, key) => write((kv) => kv.delete([space, key])),
  clear: (space) => write((kv) => kv.delete(range(space))),
  /** Every value in a space, as [[key, value], ...]. */
  async all(space) {
    let keys;
    const values = await run("readonly", (kv) => { keys = kv.getAllKeys(range(space)); return kv.getAll(range(space)); });
    return values.map((value, i) => [keys.result[i][1], value]);
  },
};

/* Things that save with a delay register here, so that nothing is lost when the app closes. */
const flushers = new Set();
export const onFlush = (fn) => flushers.add(fn);
export async function flush() {
  for (const fn of flushers) { try { fn(); } catch (error) { console.error(error); } }
  while (pending.size) await Promise.allSettled([...pending]);
}
addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

let asked = false;
/** Asks the browser to keep the data when disk space runs low. */
export function keepStorage() {
  if (asked) return;
  asked = true;
  navigator.storage?.persist?.().catch(() => {});
}
