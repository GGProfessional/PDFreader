/* The library: one small record per document that was ever opened, kept in memory. Pictures of first pages are apart, in "covers". */
import { app, db, debounce, emit, idle, on, onFlush, renderPage, reopen, showTab } from "../../core/api.js";

/*
 * { id, name, title, size, pages, page, added, opened, locked, favorite, tags: [], collections: [], read: [pages read], finished, marks, annotations, info: { title, author } }
 * title is the name given in the library; it is empty until the person renames the document.
 */
export const records = new Map();
export const lists = { collections: [], workspaces: [] };
const dirty = new Set();
export const loaded = (async () => {
  const [all, collections, workspaces] = await Promise.all([db.all("library"), db.get("library-lists", "collections"), db.get("library-lists", "workspaces")]);
  for (const [id, record] of all) if (!records.has(id)) records.set(id, record);
  lists.collections = collections ?? [];
  lists.workspaces = workspaces ?? [];
})().catch((error) => console.error("The library could not be read:", error));

const writeAll = () => { for (const id of dirty) { const record = records.get(id); if (record) db.set("library", id, record).catch(() => {}); } dirty.clear(); };
const writeSoon = debounce(writeAll, 600);
onFlush(writeAll);
const tell = debounce(() => emit("library-change"), 30);
export function changed(record, show = true) { dirty.add(record.id); writeSoon(); if (show) tell(); }
export function saveList(name) { db.set("library-lists", name, lists[name]); tell(); }
export const nameOf = (record) => record.title || record.name.replace(/\.pdf$/i, "") || record.name;
export const progressOf = (record) => (record.finished ? 1 : record.pages > 1 ? Math.min(1, (record.page - 1) / (record.pages - 1)) : 0);
/** A document the person never went past the first page of counts as not started. */
export const statusOf = (record) => (record.finished ? "finished" : record.page > 1 || record.read.length > 1 ? "reading" : "unread");
export const tagsInUse = () => { const found = new Map(); for (const { tags } of records.values()) for (const tag of tags) found.set(tag, (found.get(tag) ?? 0) + 1); return [...found].sort((a, b) => a[0].localeCompare(b[0])); };

export const newRecord = (id, name) => ({ id, name, title: "", size: 0, pages: 1, page: 1, added: Date.now(), opened: Date.now(), locked: false, favorite: false, tags: [], collections: [], read: [], finished: null, marks: 0, annotations: 0, info: {} });

on("doc-open", async ({ doc, tab }) => {
  await loaded;
  let record = records.get(doc.id);
  if (!record) records.set(doc.id, (record = newRecord(doc.id, doc.name)));
  Object.assign(record, { name: doc.name, size: doc.size, pages: doc.pages, locked: doc.locked, page: Math.min(doc.pages, doc.saved.page || 1), marks: doc.saved.marks.length, annotations: doc.saved.annotations.length });
  if (tab === app.tab) record.opened = Date.now(); // tabs that come back in the background were not read
  changed(record);
});
on("tab-change", ({ tab }) => { const record = records.get(tab?.doc.id); if (record) { record.opened = Date.now(); changed(record, false); } });
on("doc-ready", async ({ doc }) => {
  await loaded;
  const record = records.get(doc.id);
  if (!record) return;
  const { info } = await doc.pdf.getMetadata().catch(() => ({}));
  if (doc.closed) return;
  const word = (value) => (typeof value === "string" ? value.trim().slice(0, 300) : "");
  record.info = doc.locked ? { title: "", author: "" } : { title: word(info?.Title), author: word(info?.Author) }; // what a locked file says is not kept
  changed(record);
  // No picture of locked files: it would show their first page without the password.
  if (doc.locked) { await db.delete("covers", doc.id); return tell(); }
  if (await db.get("covers", doc.id)) return;
  await idle();
  if (doc.closed) return;
  const canvas = await renderPage(doc, 1, { width: 340 }).catch(() => null);
  if (canvas && records.has(doc.id)) { await db.set("covers", doc.id, canvas.toDataURL("image/jpeg", 0.8)); tell(); }
});
on("page-change", ({ tab, page }) => {
  const record = records.get(tab.doc.id);
  if (!record || tab !== app.tab) return;
  record.page = page;
  changed(record, false);
});
on("doc-close", ({ doc }) => { const record = records.get(doc.id); if (record) changed(record); });
on("saved-change", ({ doc, what }) => {
  const record = records.get(doc.id);
  if (!record || (what !== "marks" && what !== "annotations")) return;
  record[what] = doc.saved[what].length;
  changed(record, false);
});

/** Goes to a place in a document, and opens it from the library if necessary. Says so if the file is gone. */
export async function openDocument(id, page) {
  const known = app.docs.get(id);
  if (known) {
    const tab = known.tabs.includes(app.tab) ? app.tab : known.tabs[0];
    showTab(tab);
    if (page) tab.view.goTo(page);
    return tab;
  }
  const tab = await reopen(id, page ? { page } : undefined);
  if (tab) return tab;
  const { missing } = await import("./actions.js");
  return missing(id, page);
}
