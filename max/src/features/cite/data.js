/*
 * Where the details of references are kept.
 *   doc.saved.data.cite = { item, checked }   for a PDF; checked is true once the person has saved the form
 *   db "cite", id = { item, added }           for entries that have no PDF (imported or typed)
 *   db "cite-guess", id = { version, item }   guesses for PDFs of the library that are not open
 */
import { app, db, emit, uid } from "../../core/api.js";
import { guess, guessFromText } from "./detect.js";
import { cleanItem, workKey } from "./item.js";

const VERSION = 1;
const asked = new WeakMap(), unsaved = new WeakMap(); // guesses about locked files stay in memory: they repeat what the file says
const kept = (saved) => { const from = saved?.data?.cite, item = cleanItem(from?.item); return item && { item, checked: from.checked === true }; };
/** The details of an open document: { item, checked }. The first time they are guessed. */
export async function detailsOf(doc) {
  const known = kept(doc.saved) ?? unsaved.get(doc);
  if (known) return known;
  if (!asked.has(doc)) asked.set(doc, guess(doc).catch((error) => { console.warn("The details could not be guessed:", error); return cleanItem({ title: doc.baseName }); }).then((item) => { if (kept(doc.saved)) return; if (doc.locked) unsaved.set(doc, { item: cleanItem(item), checked: false }); else { doc.saved.data.cite = { item, checked: false }; doc.changed("data"); } }).finally(() => asked.delete(doc)));
  await asked.get(doc);
  return kept(doc.saved) ?? unsaved.get(doc);
}
export function saveDetails(doc, item) {
  const before = doc.saved.data.cite, after = { item: cleanItem(item), checked: true };
  const put = (value) => () => { if (value) doc.saved.data.cite = value; else delete doc.saved.data.cite; doc.changed("data", "cite"); emit("cite-change"); };
  doc.history.do("Reference details", put(after), put(before));
}

/** Everything for the bibliography: [{ id, item, checked, kind: "pdf" | "entry", name, added }] */
export async function everything(progress) {
  const [records, docs, entries, guesses] = await Promise.all(["library", "docs", "cite", "cite-guess"].map((space) => db.all(space)));
  const saved = new Map(docs), guessed = new Map(guesses), library = new Map(records);
  for (const doc of app.docs.values()) { saved.set(doc.id, doc.saved); if (!library.has(doc.id)) library.set(doc.id, { name: doc.name, added: doc.opened }); }
  const out = [];
  let n = 0;
  for (const [id, record] of library) {
    progress?.(n++ / library.size);
    const name = typeof record?.name === "string" ? record.name : "Untitled.pdf";
    let found = kept(saved.get(id));
    if (!found && app.docs.has(id)) found = await detailsOf(app.docs.get(id));
    if (!found) {
      let item = guessed.get(id)?.version === VERSION ? cleanItem(guessed.get(id).item) : null;
      if (!item) {
        const index = await db.get("index", id).catch(() => null);
        const pages = Array.isArray(index?.pages) ? index.pages.slice(0, 1).filter((text) => typeof text === "string") : [];
        item = guessFromText({ name, title: record.title || record.info?.title || "", author: record.info?.author || "", pages, count: record.pages });
        db.set("cite-guess", id, { version: VERSION, item }).catch(() => {});
      }
      found = { item, checked: false };
    }
    out.push({ id, kind: "pdf", name, added: Number(record?.added) || 0, ...found });
  }
  for (const [id, entry] of entries) { const item = cleanItem(entry?.item); if (item) out.push({ id, kind: "entry", name: "", added: Number(entry.added) || 0, checked: true, item }); }
  return out;
}
/** Saves the corrected details of an entry of the bibliography. */
export async function saveEntry(entry, item) {
  const clean = cleanItem(item);
  if (entry.kind === "entry") await db.set("cite", entry.id, { item: clean, added: entry.added });
  else if (app.docs.has(entry.id)) saveDetails(app.docs.get(entry.id), clean);
  else {
    const saved = (await db.get("docs", entry.id)) ?? { page: 1, marks: [], annotations: [], data: {} };
    saved.data = { ...saved.data, cite: { item: clean, checked: true } };
    await db.set("docs", entry.id, saved);
  }
  Object.assign(entry, { item: clean, checked: true });
}
export async function addEntry(item) { const entry = { id: uid(), kind: "entry", name: "", added: Date.now(), checked: true, item: cleanItem(item) }; await db.set("cite", entry.id, { item: entry.item, added: entry.added }); return entry; }
export const removeEntry = (entry) => db.delete("cite", entry.id);
/** Adds imported items. The same work twice is left out; unchecked details of a PDF are replaced by the imported ones. */
export async function addItems(items, step) {
  const known = new Map((await everything()).map((entry) => [workKey(entry.item), entry]));
  const result = { added: 0, filled: 0, same: 0 };
  let n = 0;
  for (const item of items) {
    step?.(n++ / items.length);
    const there = known.get(workKey(item)) ?? (item.title && [...(item.doi ? [workKey({ ...item, doi: "" })] : [])].map((key) => known.get(key)).find(Boolean));
    if (!there) { const entry = await addEntry(item); known.set(workKey(entry.item), entry); result.added++; } else if (!there.checked) { await saveEntry(there, item); result.filled++; } else result.same++;
  }
  return result;
}
