/*
 * Documents and tabs.
 *
 * A Doc is an open PDF: { id, name, size, pdf (PDF.js), index (TextIndex), saved, history, locked }.
 * A Tab is one view of a Doc: { id, doc, view } (see viewer.js). A Doc can be shown in several tabs.
 */
import { on, emit } from "./bus.js";
import { clamp, debounce, el, idle, uid } from "./dom.js";
import { History } from "./history.js";
import { showLook } from "./last-look.js";
import { PDF_OPTIONS } from "./pdf-options.js";
import { pdfjs } from "./pdfjs-global.js";
import { db, onFlush, prefs } from "./store.js";
import { rawText, TextIndex } from "./text-index.js";
import { dialog, toast } from "./ui.js";
import { View } from "./viewer.js";

export { PDF_OPTIONS };

/* Workers are started before they are needed, so opening a file does not wait for them. */
const startParser = () => new Worker("/pdfjs/pdf.worker.min.mjs", { type: "module", name: "pdf" });
const startRenderer = () => new Worker("/pdfjs/pdf.renderer.min.mjs", { type: "module", name: "draw" });
let warm = globalThis.folioWorkers ?? null; // from warm.js
globalThis.folioWorkers = null;
export const warmUp = () => (warm ??= { parser: startParser(), renderer: startRenderer() });
function takeWorkers() {
  const taken = warmUp();
  warm = null;
  idle().then(() => setTimeout(warmUp, 400));
  return taken;
}
pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
pdfjs.GlobalWorkerOptions.rendererSrc = "/pdfjs/pdf.renderer.min.mjs";

export const app = { tabs: [], tab: null, split: null, docs: new Map(), get doc() { return this.tab?.doc ?? null; }, get view() { return this.tab?.view ?? null; } };

/** Reads only the parts of a file that PDF.js asks for, so huge files stay on disk. source: { size, slice(begin, end) => Promise<ArrayBuffer> } */
function rangeReader(source) {
  const reader = new pdfjs.PDFDataRangeTransport(source.size, null);
  reader.requestDataRange = async (begin, end) => {
    try { reader.onDataRange(begin, new Uint8Array(await source.slice(begin, end))); } catch (error) {
      console.error(error);
      toast("The file could not be read. It may have been moved or changed.");
    }
  };
  return reader;
}
const LARGE = 12e6;
const fromFile = (file) => ({ name: file.name, size: file.size, file, slice: (a, b) => file.slice(a, b).arrayBuffer(), bytes: async () => new Uint8Array(await file.arrayBuffer()) });

const emptySaved = () => ({ page: 1, marks: [], annotations: [], data: {} });
class Doc {
  constructor(parts) {
    Object.assign(this, parts);
    this.history = new History(this);
    this.users = 0;
    this.save = debounce(() => this.saveNow(), 250);
  }
  get pages() { return this.pdf.numPages; }
  get baseName() { return this.name.replace(/\.pdf$/i, ""); }
  /** Call after changing `saved`. what: "annotations" | "marks" | "data" | "position" */
  changed(what = "data", detail) {
    this.save();
    if (what !== "position") emit("saved-change", { doc: this, what, detail });
  }
  saveNow() { this.save.cancel(); return db.set("docs", this.id, this.saved).catch((error) => { console.error(error); toast("Your changes could not be saved. The disk may be full."); }); }
  /** The original file, as new bytes that you may change. */
  bytes() { return this.source.bytes(); }
}
onFlush(() => { for (const doc of app.docs.values()) { doc.tabs?.forEach((tab) => tab.view.rememberPosition()); doc.saveNow(); } });

function askPassword(name, wasWrong) {
  const input = el("input", { type: "password", "aria-label": "Password", autocomplete: "off" });
  return dialog({ title: "This PDF is locked", body: [el("p", { textContent: wasWrong ? "That password did not work. Try again." : `Enter the password for “${name}”.` }), input], actions: [["Cancel"], ["Open", () => input.value, { primary: true }]] });
}

/** Opens a PDF.js document without showing it. Call .destroy() when done. options: { password } */
export async function loadPdf(bytes, options = {}) {
  const workers = takeWorkers();
  pdfjs.GlobalWorkerOptions.rendererPorts = [workers.renderer];
  const worker = pdfjs.PDFWorker.create({ port: workers.parser });
  const task = pdfjs.getDocument({ ...PDF_OPTIONS, data: bytes, worker, ...options });
  const destroy = async () => { await task.destroy().catch(() => {}); worker.destroy(); workers.parser.terminate(); workers.renderer.terminate(); };
  try { return Object.assign(await task.promise, { destroy }); } catch (error) { destroy(); throw error; }
}

const MAX_PAGES = 100_000;
/**
 * A number for the contents of a file. The ID in a PDF is not enough: files made from one template can share it, and if there is none
 * PDF.js makes one from the first 1024 bytes only. Large files are sampled.
 */
async function fingerprint({ size, slice }, bytes) {
  const step = Math.floor(size / 16);
  const data = bytes ?? await new Blob(await Promise.all(Array.from({ length: 17 }, (_, i) => { const from = Math.min(i * step, size - 32768); return slice(from, from + 32768); }))).arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data)).subarray(0, 8);
  return `${size.toString(36)}-${[...hash].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}
/** Says why a file cannot be opened, and what to do about it. */
async function whyNot({ name, size, slice }, error) {
  if (!size) return `“${name}” is empty. Try copying or downloading it again.`;
  if (error?.message === "No pages") return `“${name}” has no pages.`;
  if (/encrypt|crypt filter|security handler/i.test(error?.message)) return `“${name}” is locked in a way that Folio Max cannot open.`;
  if (error?.name !== "InvalidPDFException") return `“${name}” could not be opened.`;
  const start = await slice(0, Math.min(size, 1024)).then((data) => new TextDecoder("latin1").decode(data), () => "");
  return start.includes("%PDF-") ? `“${name}” is damaged or incomplete, and could not be repaired. Try copying or downloading it again.` : `“${name}” is not a PDF, or it is damaged.`;
}

let opening = 0;
/**
 * Opens a file in a new tab, or goes to its tab if it is already open.
 * file: a File, or a source { name, size, slice, bytes, origin }. options: { background, page, quiet, password, secret }
 * secret: it was made from a locked file but has no password itself. Like a locked file, its contents are not kept on this computer.
 * Resolves with the tab, or null.
 */
export async function openFile(file, options = {}) {
  const source = file instanceof Blob ? fromFile(file) : file;
  const started = performance.now();
  opening++;
  emit("opening", opening);
  let destroy = async () => {};
  const look = options.background || options.page || app.split ? null : showLook(source);
  try {
    const { parser, renderer } = takeWorkers();
    const worker = pdfjs.PDFWorker.create({ port: parser });
    let task;
    destroy = async () => { await task?.destroy().catch(() => {}); worker.destroy(); parser.terminate(); renderer.terminate(); };
    if (!source.size) throw new Error("Empty");
    const large = source.size > LARGE;
    const bytes = large ? null : await source.bytes();
    const contents = fingerprint(source, bytes).catch(() => null); // starts before PDF.js takes the bytes away
    const data = large ? { range: rangeReader(source), disableAutoFetch: true, disableStream: true, rangeChunkSize: 2 ** 18 } : { data: bytes, disableAutoFetch: true }; // the view asks for the pages itself, see measurePages
    pdfjs.GlobalWorkerOptions.rendererPorts = [renderer]; // right before it is used: another file that opens at the same time must not take it
    task = pdfjs.getDocument({ ...PDF_OPTIONS, ...data, worker });
    let cancelled = false, password, tries = 0;
    task.onPassword = async (submit, reason) => {
      const wrong = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD || tries > 0; // PDF.js does not count an empty one as wrong
      tries++;
      look?.remove();
      password = options.password !== undefined && !wrong ? options.password : await askPassword(source.name, wrong);
      if (password === null) { cancelled = true; destroy(); } else submit(password);
    };
    let pdf;
    try { pdf = await task.promise; } catch (error) { look?.remove(); if (cancelled) return null; throw error; }
    // A tiny file can claim any number of pages, and every page takes memory.
    if (pdf.numPages > MAX_PAGES) { destroy(); toast(`“${source.name}” says it has ${pdf.numPages.toLocaleString("en")} pages. That is more than can be opened.`); return null; }

    if (!pdf.numPages) throw new Error("No pages");

    const [original, edited] = pdf.fingerprints, check = await contents;
    let id = edited && edited !== original ? `${original}-${edited}` : original; // as in Folio, so that what comes from there finds its files
    // Another file with the same ID but other contents gets an id of its own, now and the next time.
    const differs = (known) => check && known?.check && known.check !== check;
    let kept = await db.get("docs", id).catch(() => null);
    if (differs(app.docs.get(id)) || differs(kept)) { id = `${id}-${check}`; kept = await db.get("docs", id).catch(() => null); }
    const already = app.docs.get(id);
    if (already) {
      look?.remove();
      destroy();
      const tab = already.tabs[0];
      showTab(tab);
      if (options.page) tab.view.goTo(options.page);
      return tab;
    }
    const doc = new Doc({ id, name: source.name, size: source.size, pdf, source, password, locked: password !== undefined || !!options.secret, large, check, destroy, tabs: [], opened: Date.now(), index: new TextIndex(pdf.numPages) });
    watchReaders(pdf);
    app.docs.set(id, doc); // before anything waits, so that opening a file twice quickly gives one document
    doc.saved = { ...emptySaved(), ...kept, ...(check ? { check } : {}) };
    const tab = createTab(doc, options);
    look?.until(tab.view);
    emit("doc-open", { doc, tab });
    tab.view.firstPage.then(() => {
      doc.openTime = performance.now() - started;
      emit("doc-ready", { doc, tab });
      // The text of the first page comes first; other work would only be in its way.
      tab.view.readable.then(() => { if (!doc.closed) buildIndex(doc); });
    });
    return tab;
  } catch (error) {
    console.error(error);
    look?.remove();
    destroy();
    if (!options.quiet) toast(await whyNot(source, error), { ms: 7000 });
    return null;
  } finally { opening--; emit("opening", opening); }
}
/** Opens a PDF made by the app in a new tab. */
export const openBytes = (bytes, name, options) => openFile(new File([bytes], name, { type: "application/pdf" }), options);

/* ---- Tabs */
const beside = new Set(); // tabs opened in the background since the person last changed tabs
function createTab(doc, { background = false, page } = {}) {
  const tab = { id: uid(), doc, view: null };
  doc.tabs.push(tab);
  tab.view = new View(tab, page ? { ...doc.saved, page, hash: null } : doc.saved);
  let at = app.tab ? app.tabs.indexOf(app.tab) + 1 : app.tabs.length;
  while (app.tabs[at] && beside.has(app.tabs[at])) at++; // several files opened together keep their order
  if (background) beside.add(tab);
  app.tabs.splice(at, 0, tab);
  if (!background || !app.tab) showTab(tab); else emit("tabs-change");
  return tab;
}
/** A second, independent view of the same document. */
export const duplicateTab = (tab = app.tab, options) => createTab(tab.doc, { page: tab.view.page, ...options });
let second = null; // the tab in the right half. The halves stay where they are when the other one becomes active.
function layout() {
  if (!app.split) second = null; else if (second !== app.tab && second !== app.split) second = app.split;
  for (const tab of app.tabs) {
    const seen = tab === app.tab || tab === app.split;
    tab.view.place(!seen ? null : !app.split ? "full" : tab === second ? "second" : "first");
    tab.view.box.classList.toggle("active-half", !!app.split && tab === app.tab);
  }
  document.body.dataset.state = app.tab ? "open" : "home";
  document.body.classList.toggle("is-split", !!app.split);
}
/** Shows a tab. null shows the library. */
export function showTab(tab) {
  if (tab === app.tab && tab) return layout();
  const before = app.tab;
  before?.view.rememberPosition();
  const half = !!tab && tab === app.split; // the other half of the split view becomes the active one
  if (half) app.split = before; else if (before && before === second) second = tab;
  if (!tab) app.split = null;
  app.tab = tab;
  beside.clear();
  layout();
  document.title = tab ? `${tab.doc.name} - Folio Max` : "Folio Max";
  emit("tab-change", { tab, before, half });
  emit("tabs-change");
  tab?.view.focus();
}
/** Puts a tab beside the current one. null ends the split. */
export function splitWith(tab) {
  app.split = tab === app.tab ? null : tab;
  layout();
  emit("tabs-change");
}
const reading = new WeakMap(); // PDF -> what to call when it closes
const ASKS = /^(get|has|save)[A-Z]/, OF_PAGE = ["getTextContent", "getOperatorList"]; // the viewer asks for the rest, and looks after itself
/** PDF.js never answers someone who is reading a file when it closes. This makes sure that they hear of it. */
function watchReaders(pdf) {
  const stops = new Set(), known = new WeakSet();
  reading.set(pdf, stops);
  const watch = (owner, name) => {
    const ask = owner[name].bind(owner);
    owner[name] = (...options) => {
      const answer = ask(...options);
      return typeof answer?.then !== "function" ? answer : new Promise((done, stop) => { stops.add(stop); answer.then(done, stop).finally(() => stops.delete(stop)); });
    };
  };
  for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(pdf))) if (ASKS.test(name) && typeof pdf[name] === "function") watch(pdf, name);
  const get = pdf.getPage;
  pdf.getPage = async (n) => {
    const page = await get(n);
    if (!known.has(page)) { known.add(page); for (const name of OF_PAGE) if (typeof page[name] === "function") watch(page, name); }
    return page;
  };
}
/** Something may still be reading a document that was closed. It gets an AbortError instead of a failure deep inside PDF.js. */
function retire({ pdf, index }) {
  const error = Object.assign(new DOMException("The PDF was closed.", "AbortError"), { closed: true }), gone = async () => { throw error; };
  index.fail(error);
  for (const stop of reading.get(pdf) ?? []) stop(error);
  for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(pdf))) if (ASKS.test(name)) pdf[name] = gone;
}
addEventListener("unhandledrejection", (e) => { if (e.reason?.closed) e.preventDefault(); });
const closed = [];
export async function closeTab(tab = app.tab) {
  if (!tab) return;
  const { doc } = tab;
  tab.view.rememberPosition();
  const at = app.tabs.indexOf(tab);
  if (at < 0) return;
  app.tabs.splice(at, 1);
  doc.tabs.splice(doc.tabs.indexOf(tab), 1);
  if (app.split === tab) app.split = null;
  if (app.tab === tab) {
    const next = app.split ?? app.tabs[Math.min(at, app.tabs.length - 1)] ?? null;
    app.split = null;
    app.tab = null;
    showTab(next);
  } else { layout(); emit("tabs-change"); }
  closed.push({ source: doc.source, page: tab.view.page });
  if (closed.length > 15) closed.shift();
  if (!doc.tabs.length) {
    emit("doc-close", { doc });
    app.docs.delete(doc.id);
    doc.closed = true;
    await doc.saveNow();
    tab.view.destroy();
    retire(doc);
    await doc.destroy();
  } else tab.view.destroy();
}
export function reopenTab() { const last = closed.pop(); return last ? openFile(last.source, { page: last.page }) : void toast("No closed tab to bring back."); }
export const canReopen = () => closed.length > 0;

/* ---- The search index is built in the background by several workers, and kept for the next time. */
const INDEX_VERSION = 1;
/** Makes the pages ready for searching in small steps, so that the window stays quick. */
async function prepareIndex(doc) {
  for (let n = 1; n <= doc.pages && !doc.closed;) {
    const until = performance.now() + 6;
    while (n <= doc.pages && performance.now() < until) doc.index.prepare(n++);
    await new Promise((next) => setTimeout(next));
  }
}
async function buildIndex(doc) {
  const { index, pdf } = doc;
  const kept = await db.get("index", doc.id).catch(() => null);
  if (kept?.version === INDEX_VERSION && kept.pages.length === doc.pages) {
    kept.pages.forEach((raw, i) => index.set(i + 1, raw));
    emit("index-ready", { doc, cached: true });
    return prepareIndex(doc);
  }
  const started = performance.now();
  const queue = Array.from({ length: doc.pages }, (_, i) => i + 1).filter((n) => !index.has(n));
  let told = started;
  const add = (n, raw) => {
    index.set(n, raw);
    index.prepare(n);
    if (performance.now() - told > 120) { told = performance.now(); emit("index-progress", { doc, done: index.done, total: doc.pages }); }
  };
  // Long documents are read by workers of their own. Short and very large ones are read through the open document.
  const spare = clamp(Math.floor((navigator.hardwareConcurrency || 2) / 2), 1, 4);
  const workers = doc.pages > 40 && doc.size < 150e6 ? Math.min(spare, Math.ceil(doc.pages / 60), Math.max(1, Math.floor(300e6 / doc.size))) : 0;
  await Promise.all(Array.from({ length: workers }, () => indexWorker(doc, queue, add)));
  while (queue.length && !doc.closed) { // also what a worker had to leave
    const n = queue.shift(), raw = await readPage(pdf, n);
    if (!doc.closed) add(n, raw);
  }
  if (doc.closed) return;
  doc.indexTime = performance.now() - started;
  emit("index-ready", { doc, cached: false });
  // A locked document's text is not kept: it could be read without the password.
  if (!doc.locked) db.set("index", doc.id, { version: INDEX_VERSION, pages: index.pages }).catch(() => {});
}
async function readPage(pdf, n) {
  try {
    const page = await pdf.getPage(n);
    return rawText((await page.getTextContent({ disableNormalization: true })).items);
  } catch { return ""; }
}
/** Starts one worker that takes pages from the queue until it is empty. If it fails, its pages go back to the queue. */
async function indexWorker(doc, queue, add) {
  const worker = new Worker("/index-worker.js", { type: "module", name: "index" });
  let taken = [];
  try {
    const data = await doc.source.bytes();
    await new Promise((done, fail) => {
      worker.onerror = (event) => { event.preventDefault(); fail(new Error(event.message)); };
      worker.onmessage = ({ data: { texts, failed } }) => {
        if (failed) return fail(new Error(failed));
        for (const [n, raw] of texts ?? []) if (!doc.closed) add(n, raw);
        taken = queue.splice(0, 12);
        if (!taken.length || doc.closed) return done();
        worker.postMessage({ pages: taken });
      };
      worker.postMessage({ open: data, password: doc.password }, [data.buffer]);
    });
  } catch (error) { console.warn("An index worker stopped:", error); queue.push(...taken); } finally { worker.terminate(); }
}
/** The raw text of one page, read right away if the index has not come to it yet. */
export async function pageText(doc, n) {
  if (!doc.index.has(n)) { const raw = await readPage(doc.pdf, n); if (!doc.index.has(n)) doc.index.set(n, raw); }
  return doc.index.pages[n - 1];
}
/** Replaces the text of pages, for example after text recognition: { 3: "text", ... }. It is kept for the next time. */
export function setPageTexts(doc, texts) {
  for (const [n, raw] of Object.entries(texts)) doc.index.set(Number(n), raw);
  if (!doc.locked) db.set("index", doc.id, { version: INDEX_VERSION, pages: doc.index.pages.map((page) => page ?? "") }).catch(() => {});
  emit("index-ready", { doc, cached: false });
}

/** Draws a page to a new canvas. options: { width } in pixels or { scale }, { rotation, background, annotations } */
export async function renderPage(doc, n, { width, scale = 1, rotation = 0, background, annotations = true, intent = "display" } = {}) {
  const page = await doc.pdf.getPage(n);
  const turn = (page.rotate + rotation) % 360;
  let viewport = page.getViewport({ scale: width ? width / page.getViewport({ scale: 1, rotation: turn }).width : scale, rotation: turn });
  // A page can say that it is kilometres long. Such a picture would take all the memory.
  const less = Math.min(1, 16384 / viewport.width, 16384 / viewport.height, Math.sqrt(2e8 / (viewport.width * viewport.height)));
  if (less < 1) viewport = page.getViewport({ scale: viewport.scale * less, rotation: turn });
  const canvas = el("canvas", { width: Math.max(1, Math.round(viewport.width)), height: Math.max(1, Math.round(viewport.height)) });
  if (page.isPureXfa) await (await import("./xfa.js")).drawXfa(doc.pdf, page, viewport, canvas);
  else await page.render({ canvas, viewport, background, intent, annotationMode: annotations ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.DISABLE }).promise;
  return canvas;
}

on("doc-ready", ({ doc }) => { if (prefs.get("restore-tabs", true)) saveSession(); });
/* The open tabs come back at the next start (see desktop.js). */
export function saveSession() { emit("session", app.tabs.map((tab) => ({ id: tab.doc.id, name: tab.doc.name, page: tab.view.page }))); }
