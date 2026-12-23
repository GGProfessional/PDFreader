/*
 * The Windows app around the page (window.folioDesktop, from desktop/preload.cjs). In a normal browser there is none, and everything still works.
 * Files get a token from the app: with it, this page can read that one file again, also after a restart. It never sees a path.
 */
import { app, openFile, saveSession } from "./docs.js";
import { on } from "./bus.js";
import { db, flush, prefs } from "./store.js";

export const desktop = window.folioDesktop ?? null;

/** Makes a source for openFile from what the app says about a file: { token, name, size }. */
function sourceOf({ token, name, size }) {
  const url = `/opened/${token}`;
  const read = async (headers) => { const r = await fetch(url, { headers }); if (!r.ok) throw new Error(`The file is not available (${r.status})`); return r.arrayBuffer(); };
  return { name, size, token, slice: (begin, end) => read({ Range: `bytes=${begin}-${end - 1}` }), bytes: async () => new Uint8Array(await read({})) };
}
/** Remembers where a file is, so that the library can open it again. Resolves with a token, or null (then a copy is kept, see `keepCopy`). */
async function tokenOf(source) {
  if (source.token) return source.token;
  return desktop && source.file ? desktop.adopt(source.file).catch(() => null) : null;
}
const COPY_LIMIT = 60e6;
/** Remembers how to open a document again. Called for every opened document. */
async function rememberFile(doc) {
  const token = await tokenOf(doc.source);
  if (!token && doc.size <= COPY_LIMIT) await db.set("copies", doc.id, await doc.bytes());
  await db.set("files", doc.id, { token, name: doc.name, size: doc.size });
}
on("doc-ready", ({ doc }) => rememberFile(doc).catch((error) => console.warn("The file is not remembered:", error)));
/** Opens a document from the library by its id. Resolves with the tab, or null if the file is gone. */
export async function reopen(id, options) {
  const known = app.docs.get(id);
  if (known) return openFile(known.source, options);
  const file = await db.get("files", id);
  if (!file) return null;
  if (file.token && desktop) {
    const info = await desktop.info(file.token).catch(() => null);
    return info ? openFile(sourceOf({ ...info, token: file.token }), options) : null;
  }
  const copy = await db.get("copies", id);
  return copy ? openFile(new File([copy], file.name, { type: "application/pdf" }), options) : null;
}
/** Forgets a file: its place, its copy and its text. Annotations and notes stay. */
export async function forgetFile(id) {
  const file = await db.get("files", id);
  if (file?.token) desktop?.forget(file.token);
  await Promise.all(["files", "copies", "index"].map((space) => db.delete(space, id)));
}

on("session", (tabs) => { if (started) prefs.set("session", tabs); }); // not while the last session is still coming back
for (const name of ["tabs-change", "page-change"]) on(name, () => { if (started) saveSession(); });
let started = false;
/** Opens the tabs of the last time. */
async function restoreSession() {
  const tabs = prefs.get("session", []);
  if (prefs.get("restore-tabs", true)) for (const [i, { id }] of tabs.slice(0, 12).entries()) await reopen(id, { background: i > 0, quiet: true }).catch(() => null);
}
export async function start() {
  if (desktop) {
    desktop.onFlush(async () => { saveSession(); await flush(); });
    const waiting = [];
    let ready = false;
    desktop.onOpenFile((info) => { if (ready) openFile(sourceOf(info)); else waiting.push(info); });
    if (!(await desktop.hasFiles())) await restoreSession();
    ready = true;
    for (const info of waiting) await openFile(sourceOf(info));
  } else await restoreSession();
  started = true;
  saveSession();
}
