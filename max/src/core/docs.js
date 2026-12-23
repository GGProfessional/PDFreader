/*
 * Documents and tabs.
 *
 * A Doc is an open PDF: { id, name, size, pdf (PDF.js), index (TextIndex), saved, history, locked }.
 * A Tab is one view of a Doc: { id, doc, view } (see viewer.js). A Doc can be shown in several tabs.
 */
import { on, emit } from "./bus.js";
import { clamp, debounce, el, idle, uid } from "./dom.js";
import { History } from "./history.js";
import { pdfjs } from "./pdfjs-global.js";
import { db, onFlush, prefs } from "./store.js";
import { rawText, TextIndex } from "./text-index.js";
import { dialog, toast } from "./ui.js";
import { View } from "./viewer.js";

const BASE = new URL("/pdfjs/", location.href).href;
const files = new Map();
/** Fonts, character maps and image decoders come from the app itself and are read only if a PDF asks for them. */
class LocalData {
  async fetch({ kind, filename }) {
    const folder = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm", iccUrl: "iccs" }[kind]
      ?? (/\.bcmap$/.test(filename) ? "cmaps" : /\.(pfb|ttf)$/.test(filename) ? "standard_fonts" : /\.icc$/.test(filename) ? "iccs" : "wasm");
    const url = `${BASE}${folder}/${encodeURIComponent(filename)}`;
    if (!files.has(url)) files.set(url, fetch(url).then(async (r) => { if (!r.ok) throw new Error(`Not found: ${filename}`); return new Uint8Array(await r.arrayBuffer()); }));
    return (await files.get(url)).slice();
  }
}
export const PDF_OPTIONS = { BinaryDataFactory: LocalData, cMapUrl: `${BASE}cmaps/`, standardFontDataUrl: `${BASE}standard_fonts/`, wasmUrl: `${BASE}wasm/`, iccUrl: `${BASE}iccs/`, useWorkerFetch: false, enableXfa: true, verbosity: 0 };

/* Workers are started before they are needed, so opening a file does not wait for them. */
const startParser = () => new Worker("/pdfjs/pdf.worker.min.mjs", { type: "module", name: "pdf" });
const startRenderer = () => new Worker("/pdfjs/pdf.renderer.min.mjs", { type: "module", name: "draw" });
let warm = null;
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

let opening = 0;
/**
 * Opens a file in a new tab, or goes to its tab if it is already open.
 * file: a File, or a source { name, size, slice, bytes, origin }. options: { background, page, quiet, password }
 * Resolves with the tab, or null.
 */
export async function openFile(file, options = {}) {
  const source = file instanceof Blob ? fromFile(file) : file;
  const started = performance.now();
  opening++;
  emit("opening", opening);
  let destroy = async () => {};
  try {
    const { parser, renderer } = takeWorkers();
    pdfjs.GlobalWorkerOptions.rendererPorts = [renderer];
    const worker = pdfjs.PDFWorker.create({ port: parser });
    let task;
    destroy = async () => { await task?.destroy().catch(() => {}); worker.destroy(); parser.terminate(); renderer.terminate(); };
    const large = source.size > LARGE;
    const data = large ? { range: rangeReader(source), disableAutoFetch: true, disableStream: true, rangeChunkSize: 2 ** 18 } : { data: await source.bytes() };
    task = pdfjs.getDocument({ ...PDF_OPTIONS, ...data, worker });
    let cancelled = false, password;
    task.onPassword = async (submit, reason) => {
      const wrong = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
      password = options.password !== undefined && !wrong ? options.password : await askPassword(source.name, wrong);
      if (password === null) { cancelled = true; destroy(); } else submit(password);
    };
    let pdf;
    try { pdf = await task.promise; } catch (error) { if (cancelled) return null; throw error; }

    const [original, edited] = pdf.fingerprints;
    const id = edited && edited !== original ? `${original}-${edited}` : original;
    const already = app.docs.get(id);
    if (already) {
      destroy();
      const tab = already.tabs[0];
      showTab(tab);
      if (options.page) tab.view.goTo(options.page);
      return tab;
    }
    const doc = new Doc({ id, name: source.name, size: source.size, pdf, source, password, locked: password !== undefined, destroy, tabs: [], opened: Date.now(), index: new TextIndex(pdf.numPages) });
    app.docs.set(id, doc); // before anything waits, so that opening a file twice quickly gives one document
    doc.saved = { ...emptySaved(), ...(await db.get("docs", id).catch(() => null)) };
    const tab = createTab(doc, options);
    emit("doc-open", { doc, tab });
    tab.view.firstPage.then(() => {
      doc.openTime = performance.now() - started;
      emit("doc-ready", { doc, tab });
      idle().then(() => buildIndex(doc));
    });
    return tab;
  } catch (error) {
    console.error(error);
    destroy();
    if (!options.quiet) toast(error?.name === "InvalidPDFException" ? `“${source.name}” is not a PDF, or it is damaged.` : `“${source.name}” could not be opened.`);
    return null;
  } finally { opening--; emit("opening", opening); }
}
/** Opens a PDF made by the app in a new tab. */
export const openBytes = (bytes, name, options) => openFile(new File([bytes], name, { type: "application/pdf" }), options);

/* ---- Tabs */
function createTab(doc, { background = false, page } = {}) {
  const tab = { id: uid(), doc, view: null };
  doc.tabs.push(tab);
  tab.view = new View(tab, page ? { ...doc.saved, page, hash: null } : doc.saved);
  const at = app.tab ? app.tabs.indexOf(app.tab) + 1 : app.tabs.length;
  app.tabs.splice(at, 0, tab);
  if (!background || !app.tab) showTab(tab); else emit("tabs-change");
  return tab;
}
/** A second, independent view of the same document. */
export const duplicateTab = (tab = app.tab, options) => createTab(tab.doc, { page: tab.view.page, ...options });
function layout() {
  for (const tab of app.tabs) tab.view.place(tab === app.tab ? (app.split ? "first" : "full") : tab === app.split ? "second" : null);
  document.body.dataset.state = app.tab ? "open" : "home";
  document.body.classList.toggle("is-split", !!app.split);
}
/** Shows a tab. null shows the library. */
export function showTab(tab) {
  if (tab === app.tab && tab) return layout();
  const before = app.tab;
  before?.view.rememberPosition();
  if (tab && tab === app.split) { app.split = before; } // the two halves change places in the tab strip, not on screen
  if (!tab) app.split = null;
  app.tab = tab;
  layout();
  document.title = tab ? `${tab.doc.name} - Folio Max` : "Folio Max";
  emit("tab-change", { tab, before });
  emit("tabs-change");
  tab?.view.focus();
}
/** Puts a tab beside the current one. null ends the split. */
export function splitWith(tab) {
  app.split = tab === app.tab ? null : tab;
  layout();
  emit("tabs-change");
}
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
    await doc.saveNow();
    tab.view.destroy();
    doc.closed = true;
    await doc.destroy();
  } else tab.view.destroy();
}
export function reopenTab() { const last = closed.pop(); if (last) openFile(last.source, { page: last.page }); else toast("No closed tab to bring back."); }
export const canReopen = () => closed.length > 0;

/* ---- The search index is built in the background by several workers, and kept for the next time. */
const INDEX_VERSION = 1;
async function buildIndex(doc) {
  const { index, pdf } = doc;
  const kept = await db.get("index", doc.id).catch(() => null);
  if (kept?.version === INDEX_VERSION && kept.pages.length === doc.pages) {
    kept.pages.forEach((raw, i) => index.set(i + 1, raw));
    return emit("index-ready", { doc, cached: true });
  }
  const started = performance.now();
  const queue = Array.from({ length: doc.pages }, (_, i) => i + 1).filter((n) => !index.has(n));
  const readAll = async (from) => {
    while (queue.length && !doc.closed) {
      const n = queue.shift();
      const raw = await readPage(from, n);
      if (doc.closed) return;
      index.set(n, raw);
      if (n % 25 === 0) emit("index-progress", { doc, done: index.done, total: doc.pages });
    }
  };
  const readers = [readAll(pdf)];
  // Long documents are read by extra workers at the same time.
  const helpers = doc.pages > 60 && doc.size < 120e6 ? clamp((navigator.hardwareConcurrency || 2) - 1, 1, 4) - 1 : 0;
  for (let i = 0; i < helpers; i++) readers.push(helpIndex(doc, readAll, () => queue.length));
  await Promise.all(readers);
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
async function helpIndex(doc, readAll, left) {
  let task, worker;
  try {
    const data = await doc.source.bytes();
    if (left() < 20) return;
    const port = startParser();
    worker = { port, pdf: pdfjs.PDFWorker.create({ port }) };
    task = pdfjs.getDocument({ ...PDF_OPTIONS, data, password: doc.password, worker: worker.pdf, disableWorkerRendering: true });
    await readAll(await task.promise);
  } catch (error) { console.warn("An index helper stopped:", error); } finally { await task?.destroy().catch(() => {}); worker?.pdf.destroy(); worker?.port.terminate(); }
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
  const viewport = page.getViewport({ scale: width ? width / page.getViewport({ scale: 1, rotation: turn }).width : scale, rotation: turn });
  const canvas = el("canvas", { width: Math.max(1, Math.round(viewport.width)), height: Math.max(1, Math.round(viewport.height)) });
  await page.render({ canvas, viewport, background, intent, annotationMode: annotations ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.DISABLE }).promise;
  return canvas;
}

on("doc-ready", ({ doc }) => { if (prefs.get("restore-tabs", true)) saveSession(); });
/* The open tabs come back at the next start (see desktop.js). */
export function saveSession() { emit("session", app.tabs.map((tab) => ({ id: tab.doc.id, name: tab.doc.name, page: tab.view.page }))); }
