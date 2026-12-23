/*
 * Backup and restore. A backup is a file from outside, so nothing in it is trusted: every value is checked and copied.
 * Restoring only ever adds. What is already here is never replaced or removed.
 *
 * { app: "folio-max", version: 1, made, prefs: { key: value }, spaces: { space: [[key, value], ...] } }
 */
import { app, db, emit, flush, pickFiles, plural, prefs, repaint, saveFile, toast, dialog, el, uid } from "../../core/api.js";
import { changed, lists, loaded, newRecord, records } from "./records.js";
import { noteChanged, notes, notesLoaded, oneLineEnd } from "./notes-data.js";
import { dayKey, days, meta, newDay, trackerLoaded } from "./tracker.js";

const SKIP = new Set(["copies", "index", "files", "looks"]); // files, text that can be made again, and places on this computer
const SKIP_PREFS = new Set(["session", "restoring", "notes-late", "looks"]);

/** Every space in the database, with its entries. The database has one store, "kv", with keys [space, key]. */
async function everything() {
  const database = await new Promise((resolve, reject) => { const request = indexedDB.open("folio-max"); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  try {
    const keys = await new Promise((resolve, reject) => { const request = database.transaction("kv").objectStore("kv").getAllKeys(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    return [...new Set(keys.map((key) => key[0]))].filter((space) => typeof space === "string" && !SKIP.has(space));
  } finally { database.close(); }
}
/* Bytes are written as { "$bytes": base64 }, with a type for a Blob and list: true for a Uint8Array. */
async function toJson(value) {
  if (value instanceof Blob) return { $bytes: new Uint8Array(await value.arrayBuffer()).toBase64(), type: value.type || "application/octet-stream" };
  if (value instanceof ArrayBuffer) return { $bytes: new Uint8Array(value).toBase64() };
  if (ArrayBuffer.isView(value)) return { $bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength).toBase64(), list: true };
  if (value instanceof Date) return value.getTime();
  if (value instanceof Set) return Promise.all([...value].map(toJson));
  if (value instanceof Map) return toJson(Object.fromEntries(value));
  if (Array.isArray(value)) return typeof value[0] === "number" ? value : Promise.all(value.map(toJson));
  if (value && typeof value === "object") return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, v]) => [key, await toJson(v)])));
  return value;
}
export async function backup() {
  await flush();
  const settings = {};
  for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key.startsWith("max:") && !SKIP_PREFS.has(key.slice(4))) settings[key.slice(4)] = prefs.get(key.slice(4)); }
  const parts = [`{"app":"folio-max","version":1,"made":${Date.now()},"prefs":${JSON.stringify(settings)},"spaces":{`];
  for (const [i, space] of (await everything()).entries()) {
    const entries = await db.all(space);
    parts.push(`${i ? "," : ""}${JSON.stringify(space)}:[`);
    for (const [k, entry] of entries.entries()) parts.push((k ? "," : "") + JSON.stringify(await toJson(entry)));
    parts.push("]");
  }
  parts.push("}}");
  saveFile(new Blob(parts, { type: "application/json" }), `Folio Max backup ${dayKey()}.json`);
  toast("The backup has your notes, annotations, library and settings, but not the PDF files. It is not encrypted.", { ms: 7000 });
}

/* ---- Checks */
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const asText = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"]);
const asId = (value) => (typeof value === "string" && /^[\w-]{1,200}$/.test(value) && !FORBIDDEN.has(value) ? value : null);
const asPage = (value) => (Number.isInteger(value) && value > 0 && value < 1e6 ? value : null);
const asTime = (value) => (Number.isFinite(value) && value > 0 && value < 4e12 ? value : null);
const asList = (value, check) => (Array.isArray(value) ? value.map(check).filter((item) => item !== null && item !== undefined && item !== false) : []);
const asPicture = (value) => (typeof value === "string" && value.length < 2e7 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null);
/** Copies plain data and leaves out everything else. */
function plain(value, depth = 0) {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return value.slice(0, 2e7);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "object" || depth > 16) return null;
  if (Array.isArray(value)) return value.slice(0, 1e6).map((item) => plain(item, depth + 1));
  if (typeof value.$bytes === "string") {
    try { const bytes = Uint8Array.fromBase64(value.$bytes); return typeof value.type === "string" ? new Blob([bytes], { type: /^[\w.+/-]{1,80}$/.test(value.type) ? value.type : "" }) : value.list === true ? bytes : bytes.buffer; } catch { return null; }
  }
  const copy = {};
  for (const [key, item] of Object.entries(value)) if (!FORBIDDEN.has(key) && key.length <= 300) copy[key] = plain(item, depth + 1);
  return copy;
}
const asPlace = (n) => Number.isFinite(n) && Math.abs(n) < 1e6; // far more than the largest page a PDF can have
const numbers = (count) => (list) => (Array.isArray(list) && list.length === count && list.every(asPlace) ? [...list] : null);
const point = (p) => (Array.isArray(p) && p.length >= 2 && p.length <= 3 && p.every(asPlace) ? [...p] : null);
const TYPES = { highlight: "rects", underline: "rects", strike: "rects", squiggle: "rects", ink: "strokes", marker: "strokes", rect: "rect", ellipse: "rect", cover: "rect", line: "points", arrow: "points", poly: "points", measure: "points", area: "points", text: "rect", note: "rect", stamp: "rect", image: "rect", signature: "rect" };
const COLOR = /^#[0-9a-f]{6}$/i;
function checkAnnotation(item) {
  if (!isObject(item) || !asId(item.id) || !asPage(item.page) || !Object.hasOwn(TYPES, item.type)) return null;
  const shape = TYPES[item.type], made = plain(item);
  // Small extra values of the mark-up feature are kept; everything known is checked one by one.
  for (const [key, value] of Object.entries(made)) if (isObject(value) || (typeof value === "string" && value.length > 1e5 && key !== "image")) delete made[key];
  made.color = COLOR.test(item.color) ? item.color : "#ffe45c";
  made.opacity = Number.isFinite(item.opacity) ? Math.min(1, Math.max(0, item.opacity)) : 1;
  if (item.fill !== undefined) { if (COLOR.test(item.fill)) made.fill = item.fill; else delete made.fill; }
  if (item.width !== undefined) made.width = Number.isFinite(item.width) ? Math.min(200, Math.max(0, item.width)) : 1;
  if (item.size !== undefined) made.size = Number.isFinite(item.size) ? Math.min(500, Math.max(1, item.size)) : 12;
  for (const key of ["text", "comment"]) made[key] = asText(item[key], 1e5);
  if (item.group !== undefined && !asId(item.group)) delete made.group;
  made.tags = asList(item.tags, (tag) => asText(tag, 60) || null);
  made.created = asTime(item.created) ?? Date.now();
  made.modified = asTime(item.modified) ?? made.created;
  delete made.image;
  if (item.type === "image" || item.type === "signature") { made.image = asPicture(item.image); if (!made.image) return null; }
  if (shape === "rects") { made.rects = asList(item.rects, numbers(4)); if (!made.rects.length) return null; } else if (shape === "rect") { made.rect = numbers(4)(item.rect); if (!made.rect) return null; } else if (shape === "points") { made.points = asList(item.points, point); if (made.points.length < 2) return null; } else { made.strokes = asList(item.strokes, (stroke) => { const points = asList(stroke, point); return points.length ? points : null; }); if (!made.strokes.length) return null; }
  return made;
}
const checkMark = (mark) => (isObject(mark) && asPage(mark.page) ? { id: asId(mark.id) ?? uid(), page: mark.page, title: asText(mark.title, 200) || `Page ${mark.page}` } : null);
const checkNote = (note) => (isObject(note) && asId(note.id) ? { id: note.id, title: asText(note.title, 100), text: oneLineEnd(asText(note.text, 5e6)), doc: asId(note.doc), docName: asText(note.docName, 300), created: asTime(note.created) ?? Date.now(), modified: asTime(note.modified) ?? Date.now() } : null);

/** Adds missing things to an object: unknown keys, and items with an unknown id in lists. Returns true if something was added. */
const isPlain = (value) => isObject(value) && Object.getPrototypeOf(value) === Object.prototype; // not bytes or pictures: those are kept as they are
function addMissing(mine, theirs, depth = 0) {
  let added = false;
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    if (![...mine, ...theirs].every((item) => isObject(item) && item.id !== undefined)) return false;
    const known = new Set(mine.map((item) => item.id));
    for (const item of theirs) if (!known.has(item.id)) { mine.push(item); added = true; }
  } else if (isPlain(mine) && isPlain(theirs) && depth < 6) {
    for (const [key, value] of Object.entries(theirs)) {
      if (!Object.hasOwn(mine, key)) { mine[key] = value; added = true; } else if (addMissing(mine[key], value, depth + 1)) added = true;
    }
  }
  return added;
}
function hash(text) { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0; return h.toString(36); }

let others = false; // something was added that has no number of its own in the message

/* ---- Adding, one kind at a time. Each returns how many things were added. */
function addNotes(list) {
  let n = 0;
  for (const note of list) {
    if (!note.text.trim() && !note.title) continue;
    const mine = notes.get(note.id);
    if (mine) { // the same note, changed in one of the two places: keep both
      if (oneLineEnd(mine.text) === note.text || mine.imported === hash(note.text)) continue;
      note.id = `${note.id.slice(0, 180)}-${hash(note.text)}`;
      if (notes.has(note.id)) continue;
    }
    note.imported = hash(note.text); // so that restoring the same file again after an edit adds nothing
    notes.set(note.id, note);
    noteChanged(note, { touch: false });
    n++;
  }
  return n;
}
async function addSaved(id, theirs) {
  const open = app.docs.get(id);
  const mine = open ? open.saved : await db.get("docs", id);
  if (mine) for (const key of ["marks", "annotations"]) if (!Array.isArray(mine[key])) mine[key] = [];
  const saved = mine ?? { page: theirs.page ?? 1, marks: [], annotations: [], data: {}, ...(theirs.position ?? {}) };
  let marks = 0, annotations = 0;
  for (const mark of theirs.marks) if (!saved.marks.some((other) => other.page === mark.page)) { saved.marks.push(mark); marks++; }
  const known = new Set(saved.annotations.map((item) => item.id));
  for (const item of theirs.annotations) if (!known.has(item.id)) { known.add(item.id); saved.annotations.push(item); annotations++; }
  saved.data ??= {};
  const data = addMissing(saved.data, theirs.data);
  if (!mine || marks || annotations || data) {
    if (open) { if (marks) open.changed("marks"); if (annotations) { open.changed("annotations"); repaint(null, open); } if (data) open.changed("data"); } else await db.set("docs", id, saved);
    const record = records.get(id);
    if (record) { record.marks = saved.marks.length; record.annotations = saved.annotations.length; await db.set("library", id, record); }
  }
  return { marks, annotations, data };
}
function checkSaved(saved) {
  const position = {};
  if (typeof saved.hash === "string" && /^page=\d+(&zoom=[\w.,-]+)?$/.test(saved.hash)) position.hash = saved.hash;
  if ([0, 90, 180, 270].includes(saved.rotation)) position.rotation = saved.rotation;
  if (typeof saved.scale === "string" && /^(auto|page-width|page-fit|page-actual|\d+(\.\d+)?)$/.test(saved.scale)) position.scale = saved.scale;
  for (const key of ["scrollMode", "spreadMode"]) if ([0, 1, 2, 3].includes(saved[key])) position[key] = saved[key];
  return { page: asPage(saved.page), position, marks: asList(saved.marks, checkMark), annotations: asList(saved.annotations, checkAnnotation), data: isObject(saved.data) ? plain(saved.data) : {} };
}
async function addRecord(id, theirs) {
  const names = (list) => [...new Set(asList(list, (name) => asText(name, 60).trim() || null))];
  const mine = records.get(id);
  if (mine) { // fills in what is empty here
    const before = JSON.stringify(mine);
    mine.tags = [...new Set([...mine.tags, ...names(theirs.tags)])];
    mine.collections = [...new Set([...mine.collections, ...names(theirs.collections)])];
    mine.favorite ||= theirs.favorite === true;
    mine.title ||= asText(theirs.title, 200).trim();
    mine.finished ??= asTime(theirs.finished);
    mine.read = [...new Set([...mine.read, ...asList(theirs.read, asPage).filter((n) => n <= mine.pages)])].sort((a, b) => a - b);
    if (JSON.stringify(mine) === before) return 0;
    changed(mine, false);
    others = true;
    return 0;
  }
  const pages = asPage(theirs.pages) ?? 1;
  const record = { ...newRecord(id, asText(theirs.name, 300) || "Untitled.pdf"), title: asText(theirs.title, 200), size: Number.isFinite(theirs.size) && theirs.size >= 0 ? theirs.size : 0, pages, page: Math.min(pages, asPage(theirs.page) ?? 1), added: asTime(theirs.added) ?? Date.now(), opened: asTime(theirs.opened) ?? Date.now(), locked: theirs.locked === true, favorite: theirs.favorite === true,
    tags: names(theirs.tags), collections: names(theirs.collections), read: [...new Set(asList(theirs.read, asPage).filter((n) => n <= pages))].sort((a, b) => a - b), finished: asTime(theirs.finished), marks: Number(asPage(theirs.marks) ?? 0), annotations: Number(asPage(theirs.annotations) ?? 0), info: { title: asText(theirs.info?.title, 300), author: asText(theirs.info?.author, 300) } };
  records.set(id, record);
  await db.set("library", id, record);
  return 1;
}
async function addDay(key, theirs) {
  const [y, m, d] = key.split("-").map(Number);
  if (!/^\d{4}-\d\d-\d\d$/.test(key) || dayKey(new Date(y, m - 1, d, 12)) !== key || !isObject(theirs?.docs)) return;
  const mine = days.get(key), day = mine ?? newDay(), fresh = !Object.keys(day.docs).length;
  let added = false;
  for (const [id, doc] of Object.entries(theirs.docs)) {
    if (!asId(id) || !isObject(doc) || Object.hasOwn(day.docs, id) || !(doc.seconds >= 0 && doc.seconds <= 86400)) continue;
    day.docs[id] = { seconds: doc.seconds, pages: [...new Set(asList(doc.pages, asPage))] };
    added = true;
  }
  if (!added) return;
  day.goal ||= theirs.goal === true; // reached is reached
  if (fresh) { if (Array.isArray(theirs.hours) && theirs.hours.length === 24) day.hours = theirs.hours.map((n) => (n >= 0 && n <= 3600 ? n : 0)); }
  days.set(key, day);
  await db.set("reading", key, day);
  others = true;
}
async function addList(key, theirs) {
  if (key === "collections") { const next = [...new Set([...lists.collections, ...asList(theirs, (name) => asText(name, 60).trim() || null)])].sort((a, b) => a.localeCompare(b)); if (next.length > lists.collections.length) { lists.collections = next; others = true; await db.set("library-lists", key, next); } }
  if (key !== "workspaces") return;
  const known = new Set(lists.workspaces.map((item) => item.id)), isNew = (item) => isObject(item) && asId(item.id) && !known.has(item.id) && known.add(item.id);
  const more = asList(theirs, (item) => (isNew(item) ? { id: item.id, name: asText(item.name, 80) || "Workspace", created: asTime(item.created) ?? Date.now(), tabs: asList(item.tabs, (tab) => (isObject(tab) && asId(tab.id) ? { id: tab.id, name: asText(tab.name, 300), page: asPage(tab.page) ?? 1 } : null)) } : null)).filter((item) => item.tabs.length);
  if (more.length) { lists.workspaces.push(...more); others = true; await db.set("library-lists", key, lists.workspaces); }
}
async function addMeta(key, theirs) {
  if (key === "awards" && isObject(theirs)) { for (const [id, time] of Object.entries(theirs)) if (asId(id) && asTime(time) && !Object.hasOwn(meta.awards, id)) { meta.awards[id] = time; others = true; } await db.set("reading-meta", key, meta.awards); }
  if (key === "themes") { meta.themes = [...new Set([...meta.themes, ...asList(theirs, (name) => asText(name, 40) || null)])]; await db.set("reading-meta", key, meta.themes); }
  if (key === "commands" && isObject(theirs)) { for (const [id, n] of Object.entries(theirs)) if (asId(id) && asPage(n)) meta.commands[id] = Math.max(meta.commands[id] ?? 0, n); await db.set("reading-meta", key, meta.commands); }
}

const COLORS = { yellow: "#ffe45c", green: "#a8ecae", blue: "#a9d8ff", pink: "#ffb8d2" };
/** The minimalist Folio kept highlights over several pages as one; here every page has its own, joined by `group`. */
function fromFolio(documents) {
  return Object.entries(isObject(documents) ? documents : {}).filter(([id, saved]) => asId(id) && isObject(saved)).map(([id, saved]) => {
    const annotations = asList(saved.highlights, (item) => {
      if (!isObject(item) || !asId(item.id)) return null;
      const stamp = Number(/^\d{12,13}/.exec(item.id)?.[0]), created = asTime(stamp) ?? Date.now(), group = `folio-${item.id}`.slice(0, 180);
      return asList(item.parts, (part) => (isObject(part) && asPage(part.page) ? checkAnnotation({ id: `${group}-${part.page}`, group, page: part.page, type: "highlight", color: Object.hasOwn(COLORS, item.color) ? COLORS[item.color] : COLORS.yellow, opacity: 1, rects: part.rects, text: asText(item.text, 1e5), comment: "", tags: [], created, modified: created }) : null));
    }).flat();
    const { page, position, marks } = checkSaved({ ...saved, annotations: [], data: {} });
    return [id, { page, position, marks, annotations, data: {} }];
  });
}

let busy = false;
/** Reads a backup of this app or of the minimalist Folio, and adds what is in it. */
export async function restore(file) {
  if (busy) return false;
  let data = null;
  try { if (file.size < 600e6) data = JSON.parse(await file.text()); } catch { /* not JSON */ }
  const known = isObject(data) && data.version === 1 && (data.app === "folio-max" ? isObject(data.spaces) : data.app === "folio" && (Array.isArray(data.notes) || isObject(data.documents)));
  if (!known) { toast(`“${file.name}” is not a backup of Folio or Folio Max. Nothing was changed.`, { ms: 7000 }); return false; }
  busy = true;
  try { return await add(data); } catch (error) {
    console.error("The backup could not be added completely:", error);
    toast("The backup could not be added completely. The disk may be full. What you had before is unchanged, and you can try again.", { ms: 9000 });
    return false;
  } finally { busy = false; }
}
async function add(data) {
  await Promise.all([notesLoaded, loaded, trackerLoaded]);
  await flush();
  const sum = { notes: 0, annotations: 0, marks: 0, records: 0 };
  let rules = 0, restart = false; // settings and the data of other features are read when the app starts
  others = false;
  const addAllSaved = async (list) => { for (const [id, saved] of list) { const n = await addSaved(id, saved); sum.annotations += n.annotations; sum.marks += n.marks; others ||= n.data; } };
  if (data.app === "folio") {
    sum.notes = addNotes(asList(data.notes, (note) => checkNote(isObject(note) && asId(note.id) ? { ...note, id: `folio-${note.id}`.slice(0, 190), doc: null, docName: "", created: Number(/^\d{12,13}/.exec(note.id)?.[0]) || undefined, modified: undefined } : null)));
    await addAllSaved(fromFolio(data.documents));
  } else {
    const { spaces } = data, entries = (name) => (Array.isArray(spaces[name]) ? spaces[name].filter((entry) => Array.isArray(entry) && entry.length === 2) : []);
    for (const [key, value] of entries("library")) if (asId(key) && isObject(value)) sum.records += await addRecord(key, value);
    await addAllSaved(entries("docs").filter(([key, value]) => asId(key) && isObject(value)).map(([key, value]) => [key, checkSaved(value)]));
    sum.notes = addNotes(asList(entries("notes"), ([, note]) => checkNote(note)));
    for (const [key, value] of entries("library-lists")) await addList(key, value);
    for (const [key, value] of entries("reading")) await addDay(String(key), value);
    for (const [key, value] of entries("reading-meta")) await addMeta(key, value);
    for (const [key, value] of entries("covers")) if (asId(key) && asPicture(value) && !(await db.get("covers", key))) await db.set("covers", key, value);
    const own = new Set(["library", "docs", "notes", "library-lists", "reading", "reading-meta", "covers", ...SKIP]);
    for (const space of Object.keys(spaces)) {
      if (own.has(space) || !/^[\w-]{1,60}$/.test(space)) continue;
      for (const [key, value] of entries(space)) {
        if (!(typeof key === "string" && key.length <= 300) && !Number.isFinite(key)) continue;
        const theirs = plain(value), mine = await db.get(space, key);
        if (mine === undefined ? theirs !== null : addMissing(mine, theirs)) { await db.set(space, key, mine === undefined ? theirs : mine); restart = true; }
      }
    }
    for (const [key, value] of Object.entries(isObject(data.prefs) ? data.prefs : {})) {
      if (!/^[\w-]{1,80}$/.test(key) || SKIP_PREFS.has(key) || FORBIDDEN.has(key) || localStorage.getItem(`max:${key}`) !== null) continue;
      const copy = plain(value);
      if (key === "automate-rules" && Array.isArray(copy)) for (const rule of copy) if (isObject(rule) && rule.on !== false) { rule.on = false; rules++; } // these run by themselves, so the person switches them on
      if (copy !== null && prefs.set(key, copy)) restart = true;
    }
  }
  if (rules) toast("Your opening rules came along, but they are switched off. Look at them under “Do this when a PDF opens” and switch on what you want.", { ms: 9000 });
  await flush();
  emit("restored", { from: data.app }); // features that keep their data in memory read it again
  emit("library-change");
  emit("notes-change");
  const said = [sum.notes && plural(sum.notes, "note"), sum.annotations && plural(sum.annotations, data.app === "folio" ? "highlight" : "annotation"), sum.marks && plural(sum.marks, "bookmark"), sum.records && plural(sum.records, "library entry", "library entries")].filter(Boolean);
  toast(said.length ? `Added ${said.join(", ")}.${sum.annotations && data.app === "folio" ? " Highlights appear when you open their PDFs." : ""}` : others || restart ? "Added what was missing." : "Everything in this backup is already here.", restart ? { action: ["Start again to see all of it", async () => { await flush(); location.reload(); }], ms: 20_000 } : { ms: 7000 });
  return true;
}
export async function chooseBackup() { const [file] = await pickFiles("application/json,.json"); if (file) await restore(file); }
export async function importFolio() {
  const answer = await dialog({ title: "Bring your things from Folio", body: [
    el("p", { textContent: "Your notes, highlights and bookmarks from Folio, the simple version, move over in one small file:" }),
    el("ol", { className: "library-steps" }, el("li", { textContent: "Open Folio, click ⋯ at the top right, and choose “Back up notes and highlights”." }), el("li", { textContent: "Come back here and choose the file it saved." })),
    el("p", { className: "note", textContent: "Folio keeps everything too. Highlights appear here when you open the same PDFs." })],
  actions: [["Cancel"], ["Choose the file", true, { primary: true }]] });
  if (answer) await chooseBackup();
}
