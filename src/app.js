/*
 * Folio PDF reader
 *
 * 1. Boot       unpack PDF.js from this file and start its workers
 * 2. Storage    preferences, reading positions, bookmarks, recent files
 * 3. Viewer     PDF.js viewer components: continuous scroll, zoom, text layer
 * 4. Documents  open, unlock, close
 * 5. Sidebar    thumbnails, contents, bookmarks, search results
 * 6. Highlights colour selected text, and the small toolbar beside a selection
 * 7. Notes      one notebook with tabs, shared by all documents
 * 8. Search     find bar on top of PDFFindController
 * 9. Actions    extract text, print, save
 * 10. Backup    move notes, highlights and bookmarks between browsers and the desktop app
 * 11. Input     menus, shortcuts, drag and drop, wheel and pinch zoom
 */
const $ = (id) => document.getElementById(id);
const body = document.body;

/** Small DOM builder. Children are always added as text or nodes, never as markup. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node && !key.startsWith("aria")) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}
function debounce(fn, ms) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(fn, ms, ...args); };
}
let toastTimer;
function toast(message, undo, time = undo ? 7000 : 3800) {
  $("toast").replaceChildren(message, ...(undo ? [el("button", { textContent: "Undo", onclick: () => { $("toast").classList.remove("show"); undo(); } })] : []));
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), time);
}

/* ------------------------------------------------------------------ 1. Boot */

/** Unpacks one embedded bundle into a Map of file name to bytes. */
async function unpack(id) {
  const binary = atob($(id).textContent.trim());
  $(id).textContent = "";
  const packed = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  // Layout: 4-byte header length, JSON header [[name, size], ...], file contents.
  const headerSize = new DataView(bytes.buffer).getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerSize)));
  const files = new Map();
  let offset = 4 + headerSize;
  for (const [name, size] of header) {
    files.set(name, bytes.subarray(offset, offset + size));
    offset += size;
  }
  return files;
}
const scriptUrl = (bytes) => URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));

/** Fonts, character maps and image decoders are unpacked only if a PDF asks for them. */
let dataBundle;
const embeddedData = () => (dataBundle ??= unpack("bundle-data"));
class EmbeddedDataFactory {
  async fetch({ filename }) {
    const file = (await embeddedData()).get(filename);
    if (!file) throw new Error(`Not embedded: ${filename}`);
    return file.slice();
  }
}

/**
 * Every document gets two workers: one parses the PDF, one draws pages, so scrolling never waits.
 * PDF.js would start them as module workers, which Chrome refuses for a page opened from disk,
 * so they are started here as classic scripts, without the module-only syntax at the edges.
 */
let workerScripts;
function startWorkers() {
  const workers = [];
  const options = pdfjs.GlobalWorkerOptions;
  try {
    for (const script of [workerScripts.parser, workerScripts.renderer]) workers.push(new Worker(script));
    options.workerPort = workers[0];
    options.rendererPorts = [workers[1]];
  } catch (error) {
    console.warn("Workers are not available:", error);
    options.workerPort = null;
    options.rendererPorts = [];
  }
  return workers;
}

let pdfjs, web, eventBus, linkService, findController, viewer;

const ready = (async () => {
  const core = await unpack("bundle-core");
  pdfjs = await import(scriptUrl(core.get("pdf.min.mjs")));
  globalThis.pdfjsLib = pdfjs; // the viewer components look for this global
  // Used only if the browser refuses to start a worker: PDF.js then runs on the page itself.
  pdfjs.GlobalWorkerOptions.workerSrc = scriptUrl(core.get("pdf.worker.min.mjs"));
  const classic = (name) => scriptUrl(new TextDecoder().decode(core.get(name)).replace(/export\s*\{[^{}]*\};?\s*(?=(\/\/.*\s*)?$)/, "").replaceAll("import.meta.url", "self.location.href"));
  workerScripts = { parser: classic("pdf.worker.min.mjs"), renderer: classic("pdf.renderer.min.mjs") };
  web = await import(scriptUrl(core.get("pdf_viewer.mjs")));
  setUpViewer();
})();
ready.catch((error) => {
  console.error(error);
  toast("The reader could not start. Please update your browser and try again.");
});

/* --------------------------------------------------------------- 2. Storage */

const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(`folio:${key}`)) ?? fallback; } catch { return fallback; }
  },
  /** Returns false if the browser did not save it (private mode, or storage is full). */
  set(key, value) {
    try { localStorage.setItem(`folio:${key}`, JSON.stringify(value)); return true; } catch { return false; }
  },
};

const RECENT_LIMIT = 8;
const COPY_LIMIT = 60e6; // larger files are listed, but have to be chosen again
const COPY_TOTAL = 200e6;

const recents = {
  db: null,
  open() {
    return (this.db ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("folio", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("info", { keyPath: "id" });
        request.result.createObjectStore("files");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
  },
  async run(mode, action) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["info", "files"], mode);
      const request = action(tx.objectStore("info"), tx.objectStore("files"));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  },
  async list() {
    try { return (await this.run("readonly", (info) => info.getAll())).sort((a, b) => b.opened - a.opened); } catch { return []; }
  },
  file(id) { return this.run("readonly", (_, files) => files.get(id)); },
  remove(id) { return this.run("readwrite", (info, files) => { info.delete(id); files.delete(id); }); },
  clear() { return this.run("readwrite", (info, files) => { info.clear(); files.clear(); }); },
  async add(entry, file) {
    try {
      const keep = file.size <= COPY_LIMIT;
      const bytes = keep ? await file.arrayBuffer() : null;
      const info = { ...entry, copied: keep };
      await this.run("readwrite", (infos, files) => { infos.put(info); if (bytes) files.put(bytes, info.id); });
      let total = 0;
      for (const [index, item] of (await this.list()).entries()) {
        if (item.copied) total += item.size;
        if (index >= RECENT_LIMIT || (index > 0 && total > COPY_TOTAL)) await this.remove(item.id);
      }
    } catch (error) { console.warn("Recent files are not available:", error); }
  },
};

const formatSize = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

async function showRecents() {
  const items = await recents.list();
  $("recents").hidden = !items.length;
  $("recents-list").replaceChildren(...items.map((item) => {
    const saved = store.get(`doc:${item.id}`, {});
    const where = saved.page > 1 ? `Page ${saved.page} of ${item.pages}` : `${item.pages} ${item.pages === 1 ? "page" : "pages"}`;
    return el("li", {},
      el("button", { className: "recent", onclick: () => openRecent(item) },
        item.cover ? el("img", { src: item.cover, alt: "" }) : el("i", {}, item.name.replace(/\.pdf$/i, "").slice(0, 2)),
        el("span", {}, el("b", { textContent: item.name }), el("small", { textContent: `${where}, ${formatSize(item.size)}` }))),
      el("button", { className: "icon", title: "Remove from list", "aria-label": `Remove ${item.name} from recent files`,
        onclick: async () => { await recents.remove(item.id); showRecents(); } }, icon("close")));
  }));
}
async function openRecent(item) {
  const bytes = item.copied && (await recents.file(item.id).catch(() => null));
  if (bytes) return openFile(new File([bytes], item.name, { type: "application/pdf" }));
  toast("This file was too large to keep a copy of. Choose it again to carry on where you left off.");
  $("file").click();
}

/* ---------------------------------------------------------------- 3. Viewer */

const state = {
  doc: null, discard: null, file: null, id: "", name: "",
  saved: { marks: [], highlights: [] }, // reading position, bookmarks and highlights of the open document
  texts: new Map(), // page number -> promise of its text
};

function setUpViewer() {
  eventBus = new web.EventBus();
  linkService = new web.PDFLinkService({ eventBus, externalLinkTarget: web.LinkTarget.BLANK });
  findController = new web.PDFFindController({ eventBus, linkService });
  viewer = new web.PDFViewer({
    container: $("viewer-container"), viewer: $("viewer"),
    eventBus, linkService, findController,
    // Not a real path: icons for sticky notes are filled in below from the embedded data.
    imageResourcesPath: "data:,",
  });
  linkService.setViewer(viewer);

  eventBus.on("pagesinit", restorePosition);
  eventBus.on("pagechanging", ({ pageNumber }) => showPageNumber(pageNumber));
  eventBus.on("scalechanging", ({ scale }) => {
    $("btn-zoom").textContent = `${Math.round(scale * 100)}%`;
    hidePop();
    requestAnimationFrame(paintHighlights);
  });
  eventBus.on("rotationchanging", ({ pageNumber }) => {
    viewer.currentPageNumber = pageNumber; // stay on the same page
    thumbs.reset();
  });
  eventBus.on("updateviewarea", ({ location }) => {
    if (!state.doc || !location) return;
    state.location = location;
    savePosition();
  });
  for (const name of ["pagerendered", "textlayerrendered"]) eventBus.on(name, ({ pageNumber }) => paintPage(pageNumber));
  eventBus.on("annotationlayerrendered", fillAnnotationIcons);
  eventBus.on("updatefindmatchescount", ({ matchesCount }) => showMatchCount(matchesCount));
  eventBus.on("updatefindcontrolstate", ({ state: found, matchesCount }) => showMatchCount(matchesCount, found));

  // Keep "fit" zoom levels fitted when the window or sidebar changes size.
  new ResizeObserver(debounce(() => {
    if (state.doc && isNaN(viewer.currentScaleValue)) viewer.currentScaleValue = viewer.currentScaleValue;
  }, 60)).observe($("viewer-container"));
}

async function fillAnnotationIcons({ source }) {
  for (const img of source.div.querySelectorAll('.annotationLayer img[src^="data:,annotation-"]')) {
    const file = (await embeddedData()).get(img.getAttribute("src").slice(6));
    if (file) img.src = `data:image/svg+xml;base64,${btoa(String.fromCharCode(...file))}`;
  }
}

function showPageNumber(n) {
  if (document.activeElement !== $("page-input")) $("page-input").value = n;
  $("btn-prev").disabled = n <= 1;
  $("btn-next").disabled = n >= state.doc.numPages;
  thumbs.setCurrent(n);
  showMarkButton();
}

/* update() first: right after a jump, PDF.js would otherwise zoom around the previous page. */
const setZoom = (value) => { viewer.update(); viewer.currentScaleValue = String(value); };
const zoomStep = (steps, origin) => {
  viewer.update();
  const scale = viewer.currentScale;
  if ((steps > 0 && scale < 10) || (steps < 0 && scale > 0.1)) viewer.updateScale({ steps, origin, drawingDelay: 200 });
};
const rotate = (degrees) => { viewer.pagesRotation = (viewer.pagesRotation + degrees + 360) % 360; };

function writePosition() {
  if (!state.doc || !state.location) return;
  const { pageNumber, rotation, pdfOpenParams } = state.location;
  Object.assign(state.saved, { page: pageNumber, rotation, hash: pdfOpenParams.slice(1), scale: viewer.currentScaleValue });
  saveDoc();
}
const saveDoc = () => store.set(`doc:${state.id}`, state.saved);
const savePosition = debounce(writePosition, 400);
addEventListener("pagehide", writePosition);

function restorePosition() {
  const { scale, rotation, hash } = state.saved;
  if (rotation) viewer.pagesRotation = rotation;
  viewer.currentScaleValue = scale || (innerWidth < 1000 ? "page-width" : "auto");
  if (hash) linkService.setHash(hash);
}

/* ------------------------------------------------------------- 4. Documents */

/** Reads only the parts of the file that PDF.js asks for, so huge files stay on disk. */
function rangeReader(file) {
  const reader = new pdfjs.PDFDataRangeTransport(file.size, null);
  reader.requestDataRange = async (begin, end) => {
    try {
      reader.onDataRange(begin, new Uint8Array(await file.slice(begin, end).arrayBuffer()));
    } catch (error) {
      console.error(error);
      toast("The file could not be read. It may have been moved or changed.");
    }
  };
  return reader;
}

let openCount = 0;
async function openFile(file) {
  if (!file) return;
  const ticket = ++openCount;
  setProgress(0);
  let task, workers = [];
  const discard = async () => {
    await task?.destroy().catch(() => {});
    workers.forEach((worker) => worker.terminate());
  };
  try {
    await ready;
    const large = file.size > 25e6;
    const source = large
      ? { range: rangeReader(file), disableAutoFetch: true, disableStream: true, rangeChunkSize: 2 ** 18 }
      : { data: new Uint8Array(await file.arrayBuffer()) };
    workers = startWorkers();
    task = pdfjs.getDocument({
      ...source,
      BinaryDataFactory: EmbeddedDataFactory,
      cMapUrl: "embedded/", wasmUrl: "embedded/",
      useWorkerFetch: false, // go through EmbeddedDataFactory
    });
    let cancelled = false, locked = false;
    task.onPassword = async (submit, reason) => {
      locked = true;
      const password = await askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
      if (password === null) { cancelled = true; discard(); } else submit(password);
    };
    let doc;
    try { doc = await task.promise; } catch (error) { if (cancelled) return; throw error; }
    if (ticket !== openCount) return void discard();
    await closeDocument();
    showDocument(doc, file, discard, locked);
  } catch (error) {
    console.error(error);
    discard();
    toast(error?.name === "InvalidPDFException"
      ? `“${file.name}” is not a PDF, or it is damaged.`
      : `“${file.name}” could not be opened.`);
  } finally {
    if (ticket === openCount) setProgress(null);
  }
}

function showDocument(doc, file, discard, locked) {
  // An edited copy keeps the first fingerprint and gets a new second one. It is its own document,
  // with its highlights already inside, so it takes over the bookmarks but not the highlights.
  const [original, edited] = doc.fingerprints;
  const id = edited && edited !== original ? `${original}-${edited}` : original;
  const inherited = { ...store.get(`doc:${original}`, {}), highlights: [] };
  Object.assign(state, { discard, doc, file, id, name: file.name, location: null, texts: new Map() });
  state.saved = { marks: [], highlights: [], ...(store.get(`doc:${id}`, null) ?? inherited) };

  body.dataset.state = "open";
  document.title = `${file.name} - Folio`;
  $("doc-name").textContent = $("doc-name").title = file.name;
  $("page-total").textContent = `/ ${doc.numPages}`;
  linkService.setDocument(doc);
  viewer.setDocument(doc);
  thumbs.build();
  buildOutline();
  showMarks();
  showPageNumber(1);
  showTab("pages");
  if (innerWidth > 1000 && store.get("sidebar", false)) toggleSidebar(true, false);
  $("viewer-container").focus({ preventScroll: true });

  viewer.onePageRendered.then(async () => {
    if (state.doc !== doc) return;
    // No preview picture for locked files: it would show their first page without the password.
    const cover = locked ? null : await renderSmall(1, 160).catch(() => null);
    recents.add({ id, name: file.name, size: file.size, pages: doc.numPages, opened: Date.now(), cover: cover?.toDataURL("image/jpeg", 0.8) }, file);
  });
}

async function closeDocument() {
  if (!state.doc) return;
  writePosition();
  closeFind();
  hidePop();
  $("find-input").value = $("find-count").textContent = "";
  const { discard } = state;
  Object.assign(state, { doc: null, discard: null, file: null, location: null });
  thumbs.clear();
  viewer.setDocument(null);
  linkService.setDocument(null);
  await discard();
}
async function goHome() {
  await closeDocument();
  toggleSidebar(false, false);
  body.dataset.state = "empty";
  document.title = "Folio PDF reader";
  showRecents();
}

function setProgress(value) {
  $("progress").hidden = value === null;
  $("progress").classList.toggle("busy", value === 0);
  $("progress").style.width = value ? `${value * 100}%` : "";
}

function askPassword(wasWrong) {
  const dialog = $("dlg-password");
  $("pw-msg").textContent = wasWrong ? "That password did not work. Try again." : "Enter the password to open it.";
  $("pw").value = "";
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok" ? $("pw").value : null), { once: true });
  });
}

/** The text of a page, one line per line in the PDF. */
function pageText(n) {
  if (!state.texts.has(n)) {
    const { doc } = state;
    state.texts.set(n, (async () => {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent({ disableNormalization: true });
      return items.map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join("");
    })());
  }
  return state.texts.get(n);
}

/* --------------------------------------------------------------- 5. Sidebar */

function toggleSidebar(open = $("side").hidden, remember = true) {
  $("side").hidden = !open;
  $("btn-sidebar").setAttribute("aria-expanded", open);
  if (remember) store.set("sidebar", open);
  if (open) thumbs.setCurrent(viewer?.currentPageNumber, true);
}
function showTab(name) {
  for (const tab of $("tabs").children) {
    const on = tab.dataset.tab === name;
    tab.setAttribute("aria-selected", on);
    $(`panel-${tab.dataset.tab}`).hidden = !on;
  }
  // Results are listed only while there is a search to show.
  document.querySelector("[data-tab=hits]").hidden = name !== "hits" && $("find").hidden;
  if (name === "pages") thumbs.setCurrent(viewer.currentPageNumber, true);
}
/* Highlights and bookmarks changed in another tab with the same document. */
addEventListener("storage", (e) => {
  if (!state.doc || e.key !== `folio:doc:${state.id}` || !e.newValue) return;
  const { marks = [], highlights = [] } = JSON.parse(e.newValue);
  Object.assign(state.saved, { marks, highlights });
  showMarks();
  paintHighlights();
});
$("tabs").onclick = (e) => e.target.dataset.tab && showTab(e.target.dataset.tab);

/** On small screens the sidebar covers the page, so it closes after a jump. */
function goTo(n) {
  viewer.currentPageNumber = n;
  if (innerWidth <= 820) toggleSidebar(false, false);
}

async function renderSmall(n, width) {
  const page = await state.doc.getPage(n);
  const rotation = (page.rotate + viewer.pagesRotation) % 360;
  const base = page.getViewport({ scale: 1, rotation });
  const viewport = page.getViewport({ scale: width / base.width, rotation });
  const canvas = el("canvas", { width: Math.round(viewport.width), height: Math.round(viewport.height) });
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

/** Thumbnails: a light placeholder per page; pictures are drawn one at a time, only near view. */
const thumbs = {
  nodes: [], wanted: new Set(), drawn: new Map(), busy: false, run: 0,
  observer: new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) thumbs.wanted.add(target.page); else thumbs.wanted.delete(target.page);
    }
    thumbs.pump();
  }, { root: $("panel-pages"), rootMargin: "300px 0px" }),
  async build() {
    this.clear();
    const { doc } = state;
    const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 });
    if (doc !== state.doc) return;
    const turned = viewer.pagesRotation % 180 !== 0;
    const ratio = turned ? `${height} / ${width}` : `${width} / ${height}`;
    for (let n = 1; n <= doc.numPages; n++) {
      const sheet = el("span", { className: "sheet" });
      sheet.style.aspectRatio = ratio;
      const node = el("button", { className: "thumb", "aria-label": `Page ${n}`, onclick: () => goTo(n) }, sheet, el("b", { textContent: n }));
      node.page = n;
      this.nodes.push(node);
    }
    $("panel-pages").replaceChildren(...this.nodes);
    this.nodes.forEach((node) => this.observer.observe(node));
    this.setCurrent(viewer.currentPageNumber, true);
    showMarks();
  },
  clear() {
    this.run++;
    this.observer.disconnect();
    this.wanted.clear();
    this.drawn.clear();
    this.nodes = [];
    $("panel-pages").replaceChildren();
  },
  reset() { if (state.doc) this.build(); },
  setCurrent(n, jump) {
    const node = this.nodes[n - 1];
    if (!node) return;
    if (this.current !== node) {
      this.current?.removeAttribute("aria-current");
      node.setAttribute("aria-current", "page");
      this.current = node;
    } else if (!jump) return;
    if ($("side").hidden || $("panel-pages").hidden) return;
    const panel = $("panel-pages").getBoundingClientRect();
    const box = node.getBoundingClientRect();
    if (box.top < panel.top || box.bottom > panel.bottom) $("panel-pages").scrollTop += box.top - panel.top - panel.height / 3;
  },
  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.wanted.size && state.doc) {
      const [n] = this.wanted;
      this.wanted.delete(n);
      if (this.drawn.has(n)) continue;
      const { run } = this;
      try {
        const canvas = await renderSmall(n, Math.round(148 * Math.min(devicePixelRatio || 1, 2)));
        if (run !== this.run) continue;
        const sheet = this.nodes[n - 1].firstChild;
        sheet.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
        sheet.replaceChildren(canvas);
        this.drawn.set(n, sheet);
        // Forget the oldest pictures so memory stays flat in very long documents.
        if (this.drawn.size > 250) {
          const [old, oldSheet] = this.drawn.entries().next().value;
          oldSheet.replaceChildren();
          this.drawn.delete(old);
          this.observer.unobserve(this.nodes[old - 1]);
          this.observer.observe(this.nodes[old - 1]);
        }
      } catch (error) { if (run === this.run) console.warn(`Thumbnail ${n}:`, error); }
    }
    this.busy = false;
  },
};

async function buildOutline() {
  const panel = $("panel-outline");
  const { doc } = state;
  panel.replaceChildren();
  const outline = await doc.getOutline().catch(() => null);
  if (doc !== state.doc) return;
  document.querySelector("[data-tab=outline]").hidden = !outline?.length;
  if (!outline?.length) return;
  const branch = (items, depth) => items.map((item) => {
    const go = el("button", { className: "go", onclick: () => {
      if (item.url) return window.open(item.url, "_blank", "noopener");
      if (item.dest) linkService.goToDestination(item.dest);
      if (innerWidth <= 820) toggleSidebar(false, false);
    } }, el("span", { textContent: item.title || "Untitled" }));
    const row = el("div", { className: "item" });
    if (!item.items.length) return row.append(el("i", { className: "twist" }), go), row;
    const kids = el("div", { className: "kids", hidden: depth > 0 });
    const twist = el("button", { className: "twist", "aria-label": "Show sections", "aria-expanded": depth === 0, onclick: () => {
      if (!kids.firstChild) kids.append(...branch(item.items, depth + 1));
      kids.hidden = !kids.hidden;
      twist.setAttribute("aria-expanded", !kids.hidden);
    } }, icon("down"));
    if (depth === 0) kids.append(...branch(item.items, depth + 1));
    row.append(twist, go);
    const wrap = el("div", {}, row, kids);
    return wrap;
  });
  panel.append(...branch(outline, 0));
}

const markOf = (n) => state.saved.marks.find((mark) => mark.page === n);
function showMarkButton() { $("btn-mark").setAttribute("aria-pressed", !!markOf(viewer.currentPageNumber)); }
function showMarks() {
  const { marks } = state.saved;
  marks.sort((a, b) => a.page - b.page);
  thumbs.nodes.forEach((node) => node.classList.toggle("marked", !!markOf(node.page)));
  showMarkButton();
  const bookmarks = marks.map((mark) => {
    const go = el("button", { className: "go", title: "Double-click to rename", onclick: () => goTo(mark.page) },
      el("span", { textContent: mark.title }), el("small", { textContent: mark.page }));
    const row = el("div", { className: "item" }, go,
      el("button", { className: "icon", title: "Remove bookmark", "aria-label": `Remove bookmark ${mark.title}`, onclick: () => toggleMark(mark.page) }, icon("close")));
    go.ondblclick = () => {
      const input = el("input", { value: mark.title, "aria-label": "Bookmark name" });
      const done = (keep) => {
        input.onblur = null;
        if (keep && input.value.trim()) { mark.title = input.value.trim(); saveDoc(); }
        showMarks();
      };
      input.onblur = () => done(true);
      input.onkeydown = (e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") { e.stopPropagation(); done(false); } };
      go.replaceWith(input);
      input.select();
    };
    return row;
  });
  const highlights = [...state.saved.highlights].sort((a, b) => a.parts[0].page - b.parts[0].page || b.parts[0].rects[0][3] - a.parts[0].rects[0][3]).map((item) =>
    el("div", { className: "item" },
      el("button", { className: "go quote", onclick: () => goToHighlight(item) },
        el("i", { className: `dot ${item.color}` }), el("span", { textContent: item.text }), el("small", { textContent: item.parts[0].page })),
      el("button", { className: "icon", title: "Remove highlight", "aria-label": "Remove highlight", onclick: () => removeHighlight(item) }, icon("close"))));
  const empty = (textContent) => el("p", { className: "empty", textContent });
  $("panel-marks").replaceChildren(
    el("h3", { textContent: "Highlights" }), ...(highlights.length ? highlights : [empty("Select text on a page, then pick a color.")]),
    el("h3", { textContent: "Bookmarks" }), ...(bookmarks.length ? bookmarks : [empty("Use the bookmark button to keep your place.")]));
}
async function toggleMark(n = viewer.currentPageNumber) {
  const { saved, id } = state;
  if (markOf(n)) {
    saved.marks = saved.marks.filter((mark) => mark.page !== n);
  } else {
    const mark = { page: n, title: `Page ${n}` };
    saved.marks.push(mark);
    pageText(n).then((text) => {
      const line = text.split("\n").map((s) => s.trim()).find((s) => s.length > 3);
      if (!line || state.id !== id || mark.title !== `Page ${n}`) return;
      mark.title = line.length > 60 ? `${line.slice(0, 58)}…` : line;
      store.set(`doc:${id}`, saved);
      showMarks();
    }).catch(() => {});
  }
  store.set(`doc:${id}`, saved);
  showMarks();
}

/* ------------------------------------------------------------ 6. Highlights */

/*
 * A highlight is { id, color, text, parts: [{ page, rects: [[x1, y1, x2, y2], ...] }] }.
 * Rectangles are in PDF points, so they fit at every zoom level and rotation.
 */
const COLORS = { yellow: [255, 228, 92], green: [168, 236, 174], blue: [169, 216, 255], pink: [255, 184, 210] };

/** The selected range, if it holds text of the open document. */
function selectedRange() {
  const selection = getSelection();
  if (!state.doc || !selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  return $("viewer").contains(range.commonAncestorContainer) && selection.toString().trim() ? range : null;
}
const cleanText = (text) => pdfjs.normalizeUnicode(text).replace(/\s+/g, " ").trim();

/** The boxes of the selected letters in one text layer, in window coordinates. */
function letterBoxes(range, layer) {
  const boxes = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    if (!node.data.trim() || !range.intersectsNode(node)) continue;
    const piece = document.createRange();
    piece.setStart(node, node === range.startContainer ? range.startOffset : 0);
    piece.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
    if (!piece.toString().trim()) continue;
    boxes.push(...[...piece.getClientRects()].filter((box) => box.width >= 0.5 && box.height >= 0.5));
  }
  return boxes;
}
const selectedLayers = (range) => [...$("viewer").querySelectorAll(".textLayer")].filter((layer) => range.intersectsNode(layer));
/** The part of the selection that is on screen, to place the small toolbar next to it. */
function visibleBox(range) {
  const stage = $("stage").getBoundingClientRect();
  const boxes = selectedLayers(range).flatMap((layer) => letterBoxes(range, layer)).filter((box) => box.bottom > stage.top && box.top < stage.bottom);
  if (!boxes.length) return null;
  const left = Math.min(...boxes.map((b) => b.left)), top = Math.min(...boxes.map((b) => b.top));
  return new DOMRect(left, top, Math.max(...boxes.map((b) => b.right)) - left, Math.max(...boxes.map((b) => b.bottom)) - top);
}

/** Turns a selection into one list of line rectangles per page. */
function measure(range) {
  const parts = [];
  for (const layer of selectedLayers(range)) {
    const page = Number(layer.closest(".page").dataset.pageNumber);
    const { viewport, pdfPage } = viewer.getPageView(page - 1);
    const origin = layer.getBoundingClientRect();
    // Lines are joined with the page the right way up, whatever the current rotation is.
    const upright = pdfPage.getViewport({ scale: 1 });
    const turn = (from, to, [x1, y1, x2, y2]) => {
      const a = to(...from(x1, y1)), b = to(...from(x2, y2));
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    };
    const same = (x, y) => [x, y];
    const sx = viewport.width / origin.width, sy = viewport.height / origin.height;
    const boxes = letterBoxes(range, layer).map((box) =>
      turn((x, y) => viewport.convertToPdfPoint(x, y), (x, y) => upright.convertToViewportPoint(x, y),
        [(box.left - origin.left) * sx, (box.top - origin.top) * sy, (box.right - origin.left) * sx, (box.bottom - origin.top) * sy]));
    const lines = joinLines(boxes);
    if (lines.length) parts.push({ page, rects: lines.map((line) => turn((x, y) => upright.convertToPdfPoint(x, y), same, line).map((n) => Math.round(n * 100) / 100)) });
  }
  return parts;
}
function joinLines(boxes) {
  const lines = [];
  for (const box of boxes) {
    const last = lines.at(-1);
    if (last) {
      const height = Math.min(last[3] - last[1], box[3] - box[1]);
      const overlap = Math.min(last[3], box[3]) - Math.max(last[1], box[1]);
      const gap = Math.max(box[0] - last[2], last[0] - box[2]);
      const vertical = box[3] - box[1] > 2 * (box[2] - box[0]) && last[3] - last[1] > 2 * (last[2] - last[0]);
      if (!vertical && overlap > height * 0.5 && gap < height * 1.5) {
        lines[lines.length - 1] = [Math.min(last[0], box[0]), Math.min(last[1], box[1]), Math.max(last[2], box[2]), Math.max(last[3], box[3])];
        continue;
      }
    }
    lines.push([...box]);
  }
  // In tightly set text the boxes of two lines overlap a little: meet in the middle instead.
  for (let i = 1; i < lines.length; i++) {
    const above = lines[i - 1], below = lines[i];
    const across = Math.min(above[2], below[2]) - Math.max(above[0], below[0]);
    if (across > 0 && below[1] > above[1] && below[1] < above[3] && below[3] > above[3]) above[3] = below[1] = (above[3] + below[1]) / 2;
  }
  return lines;
}

/** Draws the highlights of a page between its picture and its text. PDF.js may redraw a page at any time. */
function paintPage(n) {
  const view = state.doc && viewer.getPageView(n - 1);
  if (!view?.pdfPage || !view.div.querySelector(".canvasWrapper")) return;
  view.div.querySelector(":scope > .marks")?.remove();
  const layer = el("div", { className: "marks" });
  const { viewport } = view;
  for (const item of state.saved.highlights) {
    for (const part of item.parts) {
      if (part.page !== n) continue;
      for (const [x1, y1, x2, y2] of part.rects) {
        const a = viewport.convertToViewportPoint(x1, y1), b = viewport.convertToViewportPoint(x2, y2);
        const mark = el("i", { className: item.color });
        mark.item = item;
        mark.style.cssText = `left:${(Math.min(a[0], b[0]) / viewport.width) * 100}%;top:${(Math.min(a[1], b[1]) / viewport.height) * 100}%;`
          + `width:${(Math.abs(a[0] - b[0]) / viewport.width) * 100}%;height:${(Math.abs(a[1] - b[1]) / viewport.height) * 100}%`;
        layer.append(mark);
      }
    }
  }
  if (layer.firstChild) view.div.querySelector(".canvasWrapper").after(layer);
}
function paintHighlights() {
  for (const view of viewer.getCachedPageViews()) paintPage(view.id);
}
function highlightsChanged() {
  if (!saveDoc()) toast("This browser did not save the highlight. Its storage may be full or turned off.");
  paintHighlights();
  showMarks();
}

/** Highlights the selected text, in the colour used last unless another one is given. */
function addHighlight(color = store.get("color", "yellow")) {
  const range = selectedRange();
  const parts = range ? measure(range) : [];
  if (!parts.length) return toast("Select some text on the page first.");
  const item = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, color, text: cleanText(getSelection().toString()), parts };
  store.set("color", color);
  state.saved.highlights.push(item);
  getSelection().removeAllRanges();
  hidePop();
  highlightsChanged();
  keepStorage();
}
function removeHighlight(item) {
  const { id } = state;
  state.saved.highlights = state.saved.highlights.filter((other) => other.id !== item.id);
  hidePop();
  highlightsChanged();
  toast("Highlight removed", () => {
    if (state.id !== id || !state.doc) return;
    state.saved.highlights.push(item);
    highlightsChanged();
  });
}
function goToHighlight(item) {
  const { page, rects } = item.parts[0];
  const upright = viewer.getPageView(page - 1).pdfPage;
  if (!upright) return goTo(page);
  const [x1, y1, x2, y2] = rects[0];
  // Leave some lines of context above, in whichever direction is up right now.
  const view = upright.getViewport({ scale: 1, rotation: (upright.rotate + viewer.pagesRotation) % 360 });
  const a = view.convertToViewportPoint(x1, y1), b = view.convertToViewportPoint(x2, y2);
  const [x, y] = view.convertToPdfPoint(0, Math.max(0, Math.min(a[1], b[1]) - 90));
  viewer.scrollPageIntoView({ pageNumber: page, destArray: [null, { name: "XYZ" }, x, y, null], allowNegativeOffset: true });
  if (innerWidth <= 820) toggleSidebar(false, false);
}
function highlightAt(event) {
  const layer = event.target.closest?.(".page")?.querySelector(":scope > .marks");
  if (!layer || event.target.closest("a, input, textarea, select, button")) return null;
  for (const mark of [...layer.children].reverse()) {
    const box = mark.getBoundingClientRect();
    if (event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom) return { item: mark.item, box };
  }
  return null;
}

/* The small toolbar beside a selection or a highlight */
let popFor = null; // "selection", or the highlight being edited
function hidePop() { popFor = null; $("pop").hidden = true; }
function placePop(box) {
  const pop = $("pop");
  pop.hidden = false;
  const stage = $("stage").getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = pop;
  const above = box.top - height - 10, below = box.bottom + 10;
  // Touch screens show their own menu above a selection, so ours goes below it.
  const wanted = matchMedia("(pointer: coarse)").matches ? (below + height < stage.bottom ? below : above) : (above > stage.top ? above : below);
  pop.style.top = `${Math.max(stage.top + 8, Math.min(wanted, stage.bottom - height - 8))}px`;
  pop.style.left = `${Math.max(stage.left + 8, Math.min(box.left + box.width / 2 - width / 2, stage.right - width - 8))}px`;
}
const popButton = (name, label, action) => el("button", { onclick: action }, icon(name), label);
const colorName = (color) => color[0].toUpperCase() + color.slice(1);
const colorButton = (color, label, action) => el("button", { className: "color", title: colorName(color), "aria-label": label, onclick: action }, el("i", { className: `dot ${color}` }));
function showSelectPop() {
  const range = selectedRange();
  const box = range && visibleBox(range);
  if (!box) { if (popFor === "selection") hidePop(); return; }
  popFor = "selection";
  $("pop").replaceChildren(
    ...Object.keys(COLORS).map((color) => colorButton(color, `Highlight in ${color}`, () => addHighlight(color))),
    popButton("note", "Add to notes", () => {
      const part = measure(range)[0];
      quoteInNotes(cleanText(getSelection().toString()), part?.page ?? viewer.currentPageNumber);
      getSelection().removeAllRanges();
      hidePop();
    }));
  placePop(box);
}
function showEditPop(item, box) {
  popFor = item;
  $("pop").replaceChildren(
    ...Object.keys(COLORS).map((color) => {
      const button = colorButton(color, `Make it ${color}`, () => { item.color = color; store.set("color", color); highlightsChanged(); showEditPop(item, box); });
      button.setAttribute("aria-pressed", item.color === color);
      return button;
    }),
    popButton("note", "Add to notes", () => { quoteInNotes(item.text, item.parts[0].page); hidePop(); }),
    el("button", { className: "icon", title: "Remove highlight", "aria-label": "Remove highlight", onclick: () => removeHighlight(item) }, icon("trash")));
  placePop(box);
}
$("pop").addEventListener("pointerdown", (e) => e.preventDefault()); // keep the text selected
$("pop").addEventListener("mousedown", (e) => e.preventDefault());

let pointerDown = false;
const selectionSettled = debounce(() => { if (!pointerDown) showSelectPop(); }, 220);
document.addEventListener("selectionchange", () => {
  if (popFor === "selection" && getSelection().isCollapsed) hidePop();
  selectionSettled();
});
addEventListener("pointerdown", (e) => {
  if ($("pop").contains(e.target)) return;
  pointerDown = true;
  hidePop();
}, true);
for (const name of ["pointerup", "pointercancel"]) addEventListener(name, (e) => { pointerDown = false; if (!$("pop").contains(e.target)) selectionSettled(); }, true);
$("viewer-container").addEventListener("click", (e) => {
  const hit = getSelection().isCollapsed && highlightAt(e);
  if (hit) showEditPop(hit.item, hit.box);
});
$("viewer-container").addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse" && !e.buttons) $("viewer").classList.toggle("on-mark", !!highlightAt(e));
});
$("viewer-container").addEventListener("scroll", () => {
  if (popFor === "selection") { $("pop").hidden = true; selectionSettled(); } else hidePop();
}, { passive: true });

/** Runs an action while the highlights are part of the PDF's own annotations, for printing and saving. */
async function withHighlights(action) {
  const storage = state.doc.annotationStorage;
  const keys = [];
  for (const item of state.saved.highlights) {
    for (const { page, rects } of item.parts) {
      const key = `pdfjs_internal_editor_folio${keys.length}`;
      keys.push(key);
      storage.setValue(key, {
        annotationType: pdfjs.AnnotationEditorType.HIGHLIGHT, pageIndex: page - 1, color: COLORS[item.color], opacity: 1, rotation: 0,
        rect: [0, 1, 2, 3].map((i) => Math[i < 2 ? "min" : "max"](...rects.map((rect) => rect[i]))),
        quadPoints: rects.flatMap(([x1, y1, x2, y2]) => [x1, y2, x2, y2, x1, y1, x2, y1]),
        outlines: rects.map(([x1, y1, x2, y2]) => [x1, y1, x2, y1, x2, y2, x1, y2]),
      });
    }
  }
  try { return await action(storage); } finally { keys.forEach((key) => storage.remove(key)); }
}

/* ----------------------------------------------------------------- 7. Notes */

const notes = $("notes-text");
const newNote = (text = "") => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, title: "", text });
/** { active, tabs: [{ id, title, text }] }. An empty title means: use the first line of the text. */
const notebook = store.get("note-tabs", null) ?? { tabs: [newNote(store.get("notes", ""))] }; // "notes" held the single note of version 2
if (!notebook.tabs.length) notebook.tabs.push(newNote());
const currentNote = () => notebook.tabs.find((tab) => tab.id === notebook.active) ?? notebook.tabs[0];
notebook.active = currentNote().id;
const noteName = ({ title, text }) => title || text.split("\n").map((line) => line.trim()).find(Boolean)?.slice(0, 40) || "New note";
const noteViews = new Map(); // where the cursor and scroll position were in each tab

let notesSaved = true;
function saveNotes() {
  const ok = store.set("note-tabs", notebook);
  if (!ok && notesSaved) toast("This browser is not saving your notes. Copy them somewhere safe.");
  notesSaved = ok;
  $("notes-status").textContent = ok ? "Saved" : "Not saved";
  $("notes-status").classList.toggle("bad", !ok);
  keepStorage();
}
function noteEdited() {
  const note = currentNote();
  note.text = notes.value;
  const label = $("note-tabs").querySelector("[aria-selected=true] span");
  if (label && label.textContent !== noteName(note)) { label.textContent = noteName(note); revealNoteTab(); }
  saveNotes();
}
notes.oninput = noteEdited;

const revealNoteTab = () => $("note-tabs").querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
function showNoteTabs() {
  const { id } = currentNote();
  const { scrollLeft } = $("note-tabs");
  $("note-tabs").replaceChildren(...notebook.tabs.map((tab) => {
    const on = tab.id === id;
    const node = el("button", { title: on ? "Rename or delete" : noteName(tab), "aria-selected": on, tabIndex: on ? 0 : -1 }, el("span", { textContent: noteName(tab) }));
    node.setAttribute("role", "tab");
    if (on) node.append(icon("down"));
    node.onclick = () => {
      if (tab.id !== currentNote().id) return openNote(tab);
      openMenu(node, [["Rename", () => renameNote(tab)], ["Delete note", () => deleteNote(tab)]]);
    };
    return node;
  }));
  $("note-tabs").scrollLeft = scrollLeft;
  revealNoteTab();
}
function rememberView() {
  noteViews.set(currentNote().id, [notes.selectionStart, notes.selectionEnd, notes.scrollTop]);
}
function openNote(tab, focus = true) {
  notebook.active = tab.id;
  notes.value = tab.text;
  const [start, end, top] = noteViews.get(tab.id) ?? [tab.text.length, tab.text.length, 0];
  notes.setSelectionRange(start, end);
  showNoteTabs();
  if (focus) notes.focus({ preventScroll: true });
  notes.scrollTop = top;
  store.set("note-tabs", notebook);
}
notes.onblur = rememberView;
$("note-add").onclick = () => {
  const tab = newNote();
  notebook.tabs.push(tab);
  openNote(tab);
};
function renameNote(tab) {
  const input = el("input", { value: noteName(tab), maxLength: 60, "aria-label": "Note name" });
  const done = (keep) => {
    input.onblur = null;
    // Emptying the name goes back to using the first line. An unchanged name is left as it was.
    if (keep && input.value.trim() !== noteName(tab)) { tab.title = input.value.trim(); saveNotes(); }
    showNoteTabs();
    notes.focus({ preventScroll: true });
  };
  input.onblur = () => done(true);
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") done(true);
    if (e.key === "Escape") done(false);
  };
  $("note-tabs").querySelector("[aria-selected=true]").replaceWith(input);
  input.scrollIntoView({ block: "nearest", inline: "nearest" });
  input.focus();
  input.select();
}
function deleteNote(tab) {
  const index = notebook.tabs.findIndex((other) => other.id === tab.id);
  if (index < 0) return;
  const name = noteName(tab);
  notebook.tabs.splice(index, 1);
  const filler = notebook.tabs.length ? null : newNote();
  if (filler) notebook.tabs.push(filler);
  openNote(notebook.tabs[Math.min(index, notebook.tabs.length - 1)]);
  saveNotes();
  if (!tab.text.trim() && !tab.title) return;
  toast(`Deleted “${name.length > 24 ? `${name.slice(0, 23)}…` : name}”`, () => {
    if (filler && !filler.text && !filler.title) notebook.tabs = notebook.tabs.filter((other) => other.id !== filler.id);
    notebook.tabs.splice(index, 0, tab);
    openNote(tab);
    saveNotes();
  });
}
$("note-tabs").onkeydown = (e) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step || e.target.getAttribute("role") !== "tab") return;
  e.preventDefault();
  e.stopPropagation();
  const index = notebook.tabs.indexOf(currentNote());
  openNote(notebook.tabs.at((index + step) % notebook.tabs.length), false);
  $("note-tabs").querySelector("[aria-selected=true]").focus();
};
$("note-tabs").addEventListener("wheel", (e) => {
  if (!e.deltaX && !e.ctrlKey) { e.preventDefault(); $("note-tabs").scrollLeft += e.deltaY; }
}, { passive: false });

/* The same notes open in another window: follow what is written there, but stay on this tab. */
addEventListener("storage", (e) => {
  if (e.key !== "folio:note-tabs" || !e.newValue) return;
  const { tabs } = JSON.parse(e.newValue);
  const { id } = currentNote();
  notebook.tabs = tabs;
  if (!tabs.some((tab) => tab.id === id)) return openNote(tabs[0], false);
  const { selectionStart, selectionEnd, scrollTop } = notes;
  if (notes.value !== currentNote().text) {
    notes.value = currentNote().text;
    notes.setSelectionRange(selectionStart, selectionEnd);
    notes.scrollTop = scrollTop;
  }
  showNoteTabs();
});
notes.value = currentNote().text;
showNoteTabs();

/** Asks the browser not to clear highlights and notes when disk space runs low. */
let askedToKeep = false;
function keepStorage() {
  if (askedToKeep) return;
  askedToKeep = true;
  navigator.storage?.persist?.().catch(() => {});
}

function toggleNotes(open = $("notes").hidden, focus = true) {
  $("notes").hidden = !open;
  $("btn-notes").setAttribute("aria-expanded", open);
  store.set("notes-open", open);
  hidePop();
  if (open) revealNoteTab();
  if (open && focus) notes.focus();
  if (!open && state.doc) $("viewer-container").focus({ preventScroll: true });
}
function quoteInNotes(text, page) {
  toggleNotes(true);
  const old = notes.value;
  const gap = !old || old.endsWith("\n\n") ? "" : old.endsWith("\n") ? "\n" : "\n\n";
  const quote = `${gap}“${text}”\n(${baseName()}, page ${page})\n\n`;
  notes.setSelectionRange(old.length, old.length);
  // execCommand keeps the browser's own undo working in the notes.
  if (!document.execCommand("insertText", false, quote) || notes.value === old) notes.value = old + quote;
  notes.setSelectionRange(notes.value.length, notes.value.length);
  notes.scrollTop = notes.scrollHeight;
  noteEdited();
}
$("btn-notes").onclick = () => toggleNotes();
$("notes-close").onclick = () => toggleNotes(false);
$("notes-copy").onclick = () => copyText(notes);
$("notes-save").onclick = () => {
  const full = notebook.tabs.filter((tab) => tab.text.trim());
  if (!full.length) return toast("There are no notes yet.");
  const save = (text, name) => download(new Blob([text], { type: "text/plain" }), `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Note"}.txt`);
  const saveThis = () => (notes.value.trim() ? save(notes.value, noteName(currentNote())) : toast("This note is empty."));
  if (notebook.tabs.length === 1) return saveThis();
  openMenu($("notes-save"), [
    ["Save this note", saveThis],
    ["Save all notes", () => save(full.map((tab) => `${noteName(tab)}\n${"=".repeat(noteName(tab).length)}\n\n${tab.text.trim()}`).join("\n\n\n"), "All notes")],
  ]);
};
const setNotesWidth = (width) => $("notes").style.setProperty("--notes-width", `${Math.round(Math.max(260, Math.min(width, innerWidth * 0.6)))}px`);
setNotesWidth(store.get("notes-width", 340));
$("notes-grip").onpointerdown = (e) => {
  e.preventDefault();
  $("notes-grip").setPointerCapture(e.pointerId);
  const right = $("notes").getBoundingClientRect().right;
  $("notes-grip").onpointermove = (move) => setNotesWidth(right - move.clientX);
  $("notes-grip").onpointerup = $("notes-grip").onpointercancel = () => {
    $("notes-grip").onpointermove = null;
    store.set("notes-width", parseInt($("notes").style.getPropertyValue("--notes-width"), 10));
  };
};
if (store.get("notes-open", false) && innerWidth > 820) toggleNotes(true, false);

/* ---------------------------------------------------------------- 8. Search */

const find = { matchCase: false, wholeWord: false };
function runFind(type = "", findPrevious = false) {
  eventBus.dispatch("find", {
    source: window, type, findPrevious, query: $("find-input").value,
    caseSensitive: find.matchCase, entireWord: find.wholeWord, highlightAll: true, matchDiacritics: false,
  });
}
function openFind() {
  const picked = getSelection().toString().trim();
  $("find").hidden = false;
  if (picked && picked.length < 80 && !picked.includes("\n")) $("find-input").value = picked;
  $("find-input").focus();
  $("find-input").select();
  if ($("find-input").value) runFind();
}
function closeFind() {
  if ($("find").hidden) return;
  $("find").hidden = true;
  if ($("panel-hits").hidden) document.querySelector("[data-tab=hits]").hidden = true;
  else { showTab("pages"); toggleSidebar(store.get("sidebar", false), false); }
  eventBus.dispatch("findbarclose", { source: window });
  $("viewer-container").focus({ preventScroll: true });
}
function showMatchCount({ current, total }, found) {
  const query = $("find-input").value;
  $("find-count").textContent = !query ? ""
    : total ? `${current || 1} of ${total.toLocaleString()}`
    : found === 1 ? "No matches" : found === 3 ? "Searching…" : "";
  $("find-prev").disabled = $("find-next").disabled = !total;
  showHits();
}

/** Match positions do not count line breaks; this turns them into positions in pageText. */
function withBreaks(text) {
  const breaks = [];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) breaks.push(i - breaks.length);
  return (position, isEnd) => position + breaks.filter((b) => (isEnd ? b < position : b <= position)).length;
}

const HIT_LIMIT = 300;
let hitRun = 0;
const showHits = debounce(async () => {
  const panel = $("panel-hits");
  const run = ++hitRun;
  if (!state.doc || !$("find-input").value) {
    return panel.replaceChildren(el("p", { className: "empty", textContent: "Search the document to list every match here." }));
  }
  const { pageMatches, pageMatchesLength, selected } = findController;
  const nodes = [];
  let shown = 0, total = 0;
  for (let p = 0; p < pageMatches.length; p++) {
    const matches = pageMatches[p];
    if (!matches?.length) continue;
    total += matches.length;
    if (shown >= HIT_LIMIT) continue;
    const text = await pageText(p + 1);
    if (run !== hitRun) return;
    const place = withBreaks(text);
    nodes.push(el("h3", { textContent: `Page ${p + 1}` }));
    for (let m = 0; m < matches.length && shown < HIT_LIMIT; m++, shown++) {
      const start = place(matches[m]), end = place(matches[m] + pageMatchesLength[p][m], true);
      const from = Math.max(0, start - 36), to = Math.min(text.length, end + 60);
      const node = el("button", { className: "hit", onclick: () => jumpToHit(p, m) },
        (from ? "…" : "") + text.slice(from, start), el("mark", { textContent: text.slice(start, end) }), text.slice(end, to) + (to < text.length ? "…" : ""));
      if (selected.pageIdx === p && selected.matchIdx === m) node.setAttribute("aria-current", "true");
      nodes.push(node);
    }
  }
  if (!total) nodes.push(el("p", { className: "empty", textContent: "No matches." }));
  if (total > shown) nodes.push(el("p", { className: "empty", textContent: `Showing the first ${shown} of ${total.toLocaleString()} matches.` }));
  const { scrollTop } = panel;
  panel.replaceChildren(...nodes);
  panel.scrollTop = scrollTop;
}, 120);

/** Moves the find controller to a chosen match, then lets it highlight and scroll as usual. */
function jumpToHit(pageIdx, matchIdx) {
  const c = findController;
  const oldPage = c._selected.pageIdx;
  c._selected = { pageIdx, matchIdx };
  c._offset = { pageIdx, matchIdx, wrapped: false };
  c._scrollMatches = true;
  viewer.currentPageNumber = pageIdx + 1;
  for (const pageIndex of new Set([oldPage, pageIdx])) {
    if (pageIndex >= 0) eventBus.dispatch("updatetextlayermatches", { source: c, pageIndex });
  }
  let current = matchIdx + 1, total = 0;
  c.pageMatches.forEach((matches, p) => { total += matches.length; if (p < pageIdx) current += matches.length; });
  showMatchCount({ current, total });
  if (innerWidth <= 820) toggleSidebar(false, false);
}

$("find-input").oninput = () => { runFind(); if (!$("find-input").value) showMatchCount({ total: 0 }); };
$("find").onsubmit = (e) => e.preventDefault();
$("find").onkeydown = (e) => {
  if (e.key === "Enter" && e.target === $("find-input")) { e.preventDefault(); runFind("again", e.shiftKey); }
};
$("find-prev").onclick = () => runFind("again", true);
$("find-next").onclick = () => runFind("again");
$("find-close").onclick = closeFind;
$("find-list").onclick = () => { toggleSidebar(true, false); showTab("hits"); showHits(); };
for (const [id, key] of [["find-case", "matchCase"], ["find-word", "wholeWord"]]) {
  $(id).onclick = () => {
    find[key] = !find[key];
    $(id).setAttribute("aria-pressed", find[key]);
    runFind();
  };
}

/* --------------------------------------------------------------- 9. Actions */

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function copyText(field) {
  try { await navigator.clipboard.writeText(field.value); } catch { field.select(); document.execCommand("copy"); }
  toast("Copied");
}
const baseName = () => state.name.replace(/\.pdf$/i, "");

let textRun = 0;
async function showText(scope) {
  const run = ++textRun;
  const all = scope === "all";
  for (const button of document.querySelectorAll("[data-scope]")) button.setAttribute("aria-pressed", button.dataset.scope === scope);
  const { doc } = state;
  const pages = all ? Array.from({ length: doc.numPages }, (_, i) => i + 1) : [viewer.currentPageNumber];
  const parts = [];
  $("text-out").value = "";
  $("text-copy").disabled = $("text-save").disabled = true;
  for (const n of pages) {
    if (all && n % 10 === 1) $("text-info").textContent = `Reading page ${n} of ${doc.numPages}…`;
    parts.push(pdfjs.normalizeUnicode(await pageText(n).catch(() => "")).trim());
    if (run !== textRun || doc !== state.doc) return;
  }
  const text = parts.join("\n\n");
  $("text-out").value = text;
  const words = text.match(/\S+/g)?.length ?? 0;
  $("text-info").textContent = words ? `${words.toLocaleString()} words` : "No text found. This may be a scan.";
  $("text-copy").disabled = $("text-save").disabled = !words;
  $("text-save").onclick = () => download(new Blob([text], { type: "text/plain" }), `${baseName()}${all ? "" : `-page-${pages[0]}`}.txt`);
}
$("text-copy").onclick = () => {
  copyText($("text-out"));
};
$("dlg-text").onclick = (e) => e.target.dataset.scope && showText(e.target.dataset.scope);
$("dlg-text").onclose = () => textRun++;
function openText() { $("dlg-text").showModal(); showText("page"); }

async function saveCopy() {
  try {
    const { doc, file, name } = state;
    // Highlights and anything typed into form fields become part of the copy.
    const changed = doc.annotationStorage.size > 0 || state.saved.highlights.length > 0;
    download(changed ? new Blob([await withHighlights(() => doc.saveDocument())], { type: "application/pdf" }) : file, name);
  } catch (error) { console.error(error); toast("The copy could not be saved."); }
}

/** "1-3, 8" -> [1, 2, 3, 8]; null if it does not make sense. */
function parseRange(text, last) {
  const pages = new Set();
  for (const part of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const match = /^(\d+)(?:\s*[-–]\s*(\d+)?)?$/.exec(part);
    if (!match) return null;
    const from = +match[1];
    const to = match[2] ? +match[2] : /[-–]/.test(part) ? last : from;
    if (from < 1 || from > to || from > last) return null;
    for (let n = from; n <= Math.min(to, last); n++) pages.add(n);
  }
  return pages.size ? [...pages].sort((a, b) => a - b) : null;
}

let printRun = 0;
function openPrint() {
  $("print-all").textContent = `All pages (${state.doc.numPages})`;
  $("print-current").textContent = `Current page (${viewer.currentPageNumber})`;
  $("print-info").textContent = state.doc.numPages > 150 ? "This is a long document. A page range prepares faster." : "";
  $("print-go").disabled = false;
  $("dlg-print").showModal();
}
$("print-range").onfocus = () => { document.querySelector("[name=range][value=custom]").checked = true; };
$("dlg-print").onclose = () => printRun++;
$("dlg-print").querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  const { doc } = state;
  const choice = document.querySelector("[name=range]:checked").value;
  const pages = choice === "all" ? Array.from({ length: doc.numPages }, (_, i) => i + 1)
    : choice === "current" ? [viewer.currentPageNumber] : parseRange($("print-range").value, doc.numPages);
  if (!pages) { $("print-info").textContent = `Enter pages between 1 and ${doc.numPages}, such as 1-5, 8.`; return; }
  $("print-go").disabled = true;
  const run = ++printRun;
  const urls = [], sizes = new Map();
  const area = $("print-area");
  const cleanUp = () => { area.replaceChildren(); urls.forEach((url) => URL.revokeObjectURL(url)); };
  try {
    const canvas = el("canvas");
    const annotations = await withHighlights((storage) => storage.print); // a snapshot
    for (const [i, n] of pages.entries()) {
      $("print-info").textContent = `Preparing page ${i + 1} of ${pages.length}…`;
      const page = await doc.getPage(n);
      const rotation = (page.rotate + viewer.pagesRotation) % 360;
      const { width, height } = page.getViewport({ scale: 1, rotation });
      const scale = Math.min(150 / 72, 5000 / Math.max(width, height));
      const viewport = page.getViewport({ scale, rotation });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({
        canvas, viewport, intent: "print",
        annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE, printAnnotationStorage: annotations,
      }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve));
      if (run !== printRun) return cleanUp();
      const img = el("img", { src: URL.createObjectURL(blob) });
      urls.push(img.src);
      await img.decode();
      // Each paper size gets its own named @page rule, so mixed documents print correctly.
      const size = `${width.toFixed(1)}pt ${height.toFixed(1)}pt`;
      if (!sizes.has(size)) sizes.set(size, `s${sizes.size}`);
      const sheet = el("div", {}, img);
      sheet.style.cssText = `page:${sizes.get(size)};width:${width.toFixed(1)}pt;height:${(height - 0.5).toFixed(1)}pt`;
      area.append(sheet);
    }
    canvas.width = canvas.height = 0;
    area.prepend(el("style", { textContent: "@page{margin:0}" + [...sizes].map(([size, name]) => `@page ${name}{size:${size};margin:0}`).join("") }));
    $("dlg-print").close();
    const title = document.title;
    document.title = baseName();
    addEventListener("afterprint", () => { document.title = title; setTimeout(cleanUp, 1000); }, { once: true });
    window.print();
  } catch (error) {
    console.error(error);
    cleanUp();
    $("dlg-print").close();
    toast("The pages could not be prepared for printing.");
  }
};

/* --------------------------------------------------------------- 10. Backup */

function saveBackup() {
  const documents = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key.startsWith("folio:doc:")) documents[key.slice(10)] = store.get(key.slice(6), {});
  }
  const backup = { app: "folio", version: 1, notes: notebook.tabs, documents };
  const day = new Date();
  const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  download(new Blob([JSON.stringify(backup)], { type: "application/json" }), `Folio backup ${date}.json`);
}

/* A backup is a file from outside, so nothing in it is trusted: every value is checked and copied by hand. */
const asText = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
const asId = (value) => (typeof value === "string" && /^[\w-]{1,200}$/.test(value) ? value : null);
const asPage = (value) => (Number.isInteger(value) && value > 0 && value < 1e6 ? value : null);
const asList = (value, check) => (Array.isArray(value) ? value.map(check).filter(Boolean) : []);
const isObject = (value) => value !== null && typeof value === "object";
const checkNote = (note) => isObject(note) && asId(note.id) && { id: note.id, title: asText(note.title, 60), text: asText(note.text, 5e6) };
const checkMark = (mark) => isObject(mark) && asPage(mark.page) && { page: mark.page, title: asText(mark.title, 200) || `Page ${mark.page}` };
const checkRect = (rect) => Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite) && [...rect];
function checkHighlight(item) {
  if (!isObject(item) || !asId(item.id)) return null;
  const parts = asList(item.parts, (part) => {
    const rects = isObject(part) && asPage(part.page) ? asList(part.rects, checkRect) : [];
    return rects.length && { page: part.page, rects };
  });
  return parts.length && { id: item.id, color: Object.hasOwn(COLORS, item.color) ? item.color : "yellow", text: asText(item.text, 1e5), parts };
}

/** Adds what is in the backup to what is already here. Nothing here is replaced or removed. */
async function restoreBackup(file) {
  if (!file) return;
  let backup = null;
  try { if (file.size < 50e6) backup = JSON.parse(await file.text()); } catch { /* not JSON */ }
  if (!isObject(backup) || backup.app !== "folio" || backup.version !== 1) return toast("This is not a Folio backup.");
  if (state.doc) writePosition();

  const writes = new Map();
  const tabs = notebook.tabs.filter((tab) => tab.text.trim() || tab.title);
  let noteCount = 0, highlightCount = 0;
  for (const note of asList(backup.notes, checkNote)) {
    if (!note.text.trim() && !note.title) continue;
    const mine = tabs.find((tab) => tab.id === note.id);
    if (mine && mine.text === note.text) continue;
    if (mine) note.id = newNote().id; // changed in both places: keep both
    if (tabs.some((tab) => tab.text === note.text && tab.title === note.title)) continue;
    tabs.push(note);
    noteCount++;
  }
  if (noteCount) writes.set("note-tabs", { active: notebook.active, tabs });
  for (const [id, theirs] of Object.entries(isObject(backup.documents) ? backup.documents : {})) {
    if (!asId(id) || !isObject(theirs)) continue;
    const mine = store.get(`doc:${id}`, null);
    const merged = mine ?? { page: asPage(theirs.page) ?? 1 };
    if (!mine && typeof theirs.hash === "string" && /^page=\d+&zoom=[\w.,-]+$/.test(theirs.hash)) merged.hash = theirs.hash;
    if (!mine && [0, 90, 180, 270].includes(theirs.rotation)) merged.rotation = theirs.rotation;
    merged.marks ??= [];
    merged.highlights ??= [];
    for (const mark of asList(theirs.marks, checkMark)) if (!merged.marks.some((other) => other.page === mark.page)) merged.marks.push(mark);
    for (const item of asList(theirs.highlights, checkHighlight)) {
      if (merged.highlights.some((other) => other.id === item.id)) continue;
      merged.highlights.push(item);
      highlightCount++;
    }
    writes.set(`doc:${id}`, merged);
  }

  const before = [...writes.keys()].map((key) => [key, localStorage.getItem(`folio:${key}`)]);
  if (![...writes].every(([key, value]) => store.set(key, value))) {
    for (const [key, value] of before) value === null ? localStorage.removeItem(`folio:${key}`) : localStorage.setItem(`folio:${key}`, value);
    return toast("There is not enough space to restore this backup. Nothing was changed.");
  }
  if (noteCount) {
    notebook.tabs = tabs;
    openNote(currentNote(), false);
    toggleNotes(true, false);
  }
  if (state.doc && writes.has(`doc:${state.id}`)) {
    state.saved = writes.get(`doc:${state.id}`);
    showMarks();
    paintHighlights();
  }
  const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  toast(noteCount || highlightCount ? `Restored ${count(noteCount, "note")} and ${count(highlightCount, "highlight")}` : "Everything in this backup is already here.");
}
$("backup-file").onchange = () => { restoreBackup($("backup-file").files[0]); $("backup-file").value = ""; };

/* ---------------------------------------------------------------- 11. Input */

const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";

/* Theme. "dim" also darkens the pages themselves. */
function applyTheme() {
  const theme = store.get("theme", matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.documentElement.dataset.theme = theme;
  body.classList.toggle("dim", theme === "dark" && store.get("dim", false));
}
function toggleTheme() {
  store.set("theme", document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  applyTheme();
}
function toggleDim() {
  const on = !body.classList.contains("dim");
  store.set("dim", on);
  if (on) store.set("theme", "dark");
  applyTheme();
}
applyTheme();

/* Menus */
let menuOwner = null;
function closeMenu(refocus) {
  if (!menuOwner) return;
  $("menu").hidden = true;
  menuOwner.setAttribute("aria-expanded", "false");
  if (refocus) menuOwner.focus();
  menuOwner = null;
}
function openMenu(owner, items) {
  if (menuOwner === owner) return closeMenu(true);
  closeMenu();
  menuOwner = owner;
  owner.setAttribute("aria-expanded", "true");
  $("menu").replaceChildren(...items.map((item) => {
    if (!item) return el("hr");
    const [label, action, hint = "", checked] = item;
    const node = el("button", { onclick: () => { closeMenu(true); action(); } }, label, el("kbd", { textContent: hint }));
    node.setAttribute("role", checked === undefined ? "menuitem" : "menuitemcheckbox");
    if (checked !== undefined) node.setAttribute("aria-checked", checked);
    return node;
  }));
  $("menu").hidden = false;
  const box = owner.getBoundingClientRect();
  const below = box.bottom + 8, { offsetHeight } = $("menu");
  $("menu").style.top = `${below + offsetHeight > innerHeight - 8 ? Math.max(8, box.top - offsetHeight - 8) : below}px`;
  $("menu").style.left = `${Math.max(8, Math.min(box.left, innerWidth - $("menu").offsetWidth - 8))}px`;
  $("menu").querySelector("button").focus();
}
$("menu").onkeydown = (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  e.stopPropagation();
  const buttons = [...$("menu").querySelectorAll("button")];
  buttons.at((buttons.indexOf(document.activeElement) + step) % buttons.length).focus();
};
addEventListener("pointerdown", (e) => {
  if (menuOwner && !$("menu").contains(e.target) && !menuOwner.contains(e.target)) closeMenu();
}, true);

$("btn-zoom").onclick = () => {
  const now = viewer.currentScaleValue;
  const preset = (label, value, hint) => [label, () => setZoom(value), hint, now === value];
  openMenu($("btn-zoom"), [
    preset("Automatic", "auto"), preset("Fit to width", "page-width", "W"), preset("Fit to page", "page-fit", `${mod}0`), null,
    ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((s) => [`${s * 100}%`, () => setZoom(s), "", Math.abs(now - s) < 0.001]),
  ]);
};
const isDark = () => document.documentElement.dataset.theme === "dark";
$("btn-more").onclick = () => openMenu($("btn-more"), state.doc ? [
  ["Open another file", pickFile, `${mod}O`],
  ["Save a copy", saveCopy, `${mod}S`],
  ["Print", openPrint, `${mod}P`],
  ["Extract text", openText, "T"], null,
  [markOf(viewer.currentPageNumber) ? "Remove bookmark" : "Bookmark this page", () => toggleMark(), "B"],
  ["Rotate", () => rotate(90), "R"], null,
  ["Dark mode", toggleTheme, "D", isDark()],
  ["Dark pages", toggleDim, "I", body.classList.contains("dim")], null,
  ["Back up notes and highlights", saveBackup],
  ["Restore a backup", () => $("backup-file").click()],
  ["Keyboard shortcuts", showKeys, "?"],
] : [
  ["Open a file", pickFile, `${mod}O`], null,
  ["Back up notes and highlights", saveBackup],
  ["Restore a backup", () => $("backup-file").click()], null,
  ["Dark mode", toggleTheme, "D", isDark()],
  ["Keyboard shortcuts", showKeys, "?"],
]);

/* Buttons */
const pickFile = () => $("file").click();
$("file").onchange = () => { openFile($("file").files[0]); $("file").value = ""; };
$("welcome-open").onclick = pickFile;
$("btn-home").onclick = goHome;
$("recents-clear").onclick = async () => { await recents.clear(); showRecents(); };
$("btn-sidebar").onclick = () => toggleSidebar();
$("stage").addEventListener("pointerdown", () => { if (innerWidth <= 820 && !$("side").hidden) toggleSidebar(false, false); });
$("btn-prev").onclick = () => viewer.previousPage();
$("btn-next").onclick = () => viewer.nextPage();
$("btn-out").onclick = () => zoomStep(-1);
$("btn-in").onclick = () => zoomStep(1);
$("btn-search").onclick = () => ($("find").hidden ? openFind() : closeFind());
$("btn-mark").onclick = () => toggleMark();
for (const button of document.querySelectorAll("[data-close]")) button.onclick = () => button.closest("dialog").close();

const pageInput = $("page-input");
pageInput.onfocus = () => pageInput.select();
pageInput.onblur = () => { pageInput.value = viewer.currentPageNumber; };
pageInput.onkeydown = (e) => {
  if (e.key === "Escape") { e.stopPropagation(); $("viewer-container").focus({ preventScroll: true }); }
  if (e.key !== "Enter") return;
  const n = Number(pageInput.value);
  if (Number.isInteger(n) && n >= 1 && n <= viewer.pagesCount) {
    viewer.currentPageNumber = n;
    $("viewer-container").focus({ preventScroll: true });
  } else {
    toast(`Enter a page between 1 and ${viewer.pagesCount}`);
    pageInput.select();
  }
};

/* Keyboard */
const KEYS = [
  ["← / →", "Previous or next page"], ["↑ / ↓", "Scroll"], ["Space", "Scroll one screen"],
  ["Home / End", "First or last page"], ["G", "Go to a page"], [`${mod}+  ${mod}−`, "Zoom in or out"],
  [`${mod}0`, "Fit to page"], ["W", "Fit to width"], [`${mod}F`, "Search"], ["Enter / Shift+Enter", "Next or previous match"],
  ["H", "Highlight selected text"], ["N", "Show or hide notes"], ["S", "Show or hide the sidebar"], ["B", "Bookmark this page"], ["R / Shift+R", "Rotate"], ["T", "Extract text"],
  ["D", "Light or dark mode"], ["I", "Dark pages"], [`${mod}O`, "Open a file"], [`${mod}P`, "Print"], ["Esc", "Close search or menu"],
];
function showKeys() {
  $("keys").replaceChildren(...KEYS.flatMap(([key, label]) => [el("dt", { textContent: label }), el("dd", { textContent: key })]));
  $("dlg-keys").showModal();
}
const box = $("viewer-container");
const withMod = {
  o: pickFile, f: openFind, p: openPrint, s: saveCopy, g: (e) => runFind("again", e.shiftKey),
  "+": () => zoomStep(1), "=": () => zoomStep(1), "-": () => zoomStep(-1), 0: () => setZoom("page-fit"),
};
const plain = {
  ArrowLeft: () => viewer.previousPage(), ArrowRight: () => viewer.nextPage(),
  ArrowUp: () => box.scrollBy({ top: -60 }), ArrowDown: () => box.scrollBy({ top: 60 }),
  PageUp: () => box.scrollBy({ top: -box.clientHeight * 0.9 }), PageDown: () => box.scrollBy({ top: box.clientHeight * 0.9 }),
  " ": (e) => box.scrollBy({ top: box.clientHeight * (e.shiftKey ? -0.9 : 0.9), behavior: "smooth" }),
  Home: () => { viewer.currentPageNumber = 1; }, End: () => { viewer.currentPageNumber = viewer.pagesCount; },
  g: () => pageInput.focus(), w: () => setZoom("page-width"), s: () => toggleSidebar(), b: () => toggleMark(),
  r: (e) => rotate(e.shiftKey ? -90 : 90), t: openText, h: () => addHighlight(), i: toggleDim, "/": openFind,
};
addEventListener("keydown", (e) => {
  if (e.altKey || document.querySelector("dialog[open]")) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.ctrlKey || e.metaKey) {
    if (key === "s" && e.target === notes) { e.preventDefault(); return noteEdited(); }
    const action = withMod[key];
    if (!action || (!state.doc && key !== "o") || (e.shiftKey && !"g+=".includes(key))) return;
    e.preventDefault();
    return action(e);
  }
  if (key === "Escape") {
    if (menuOwner) return closeMenu(true);
    if (popFor) return hidePop();
    if (e.target === notes && state.doc) return $("viewer-container").focus({ preventScroll: true });
    return closeFind();
  }
  if (key === "F3" && state.doc) { e.preventDefault(); return $("find").hidden ? openFind() : runFind("again", e.shiftKey); }
  if (e.target.closest?.("input, textarea, select, [contenteditable=true]")) return;
  if (key === "d") return toggleTheme();
  if (key === "n") { e.preventDefault(); return toggleNotes(); }
  if (key === "?") return showKeys();
  if (!state.doc || !plain[key]) return;
  // Let focused buttons use Space, let the page scroll natively, and let zoomed-in pages pan sideways.
  if (key === " " && e.target.closest?.("button, a")) return;
  if (box.contains(e.target) && /^(Arrow(Up|Down)|Page|\s)/.test(key)) return;
  if (/^Arrow(Left|Right)$/.test(key) && box.scrollWidth > box.clientWidth + 1) return;
  if ($("side").contains(e.target) && /^(Arrow(Up|Down)|Page|Home|End)/.test(key)) return;
  e.preventDefault();
  plain[key](e);
});

/* Ctrl+wheel and trackpad pinch, zooming around the pointer */
let wheelZoom = 1;
box.addEventListener("wheel", (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  if (!state.doc) return;
  const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  wheelZoom *= Math.exp(-Math.max(-60, Math.min(60, delta)) / 220);
  scaleBy([e.clientX, e.clientY]);
}, { passive: false });
/** Scales are stored with two decimals, so tiny steps are collected until they matter. */
function scaleBy(origin) {
  const scale = viewer.currentScale;
  const next = Math.min(10, Math.max(0.1, scale * wheelZoom));
  if (Math.abs(next - scale) < 0.01) return;
  wheelZoom = 1;
  viewer.updateScale({ scaleFactor: next / scale, origin, drawingDelay: 300 });
}
ready.then(() => new pdfjs.TouchManager({
  container: box,
  isPinchingDisabled: () => !state.doc,
  onPinching: (origin, before, now) => { wheelZoom *= now / before; scaleBy(origin); },
  onPinchEnd: () => { wheelZoom = 1; },
  signal: new AbortController().signal,
}), () => {});

/* Drag and drop, anywhere in the window */
let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes("Files");
addEventListener("dragenter", (e) => { if (hasFiles(e)) { dragDepth++; $("drop").hidden = false; } });
addEventListener("dragleave", (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $("drop").hidden = true; } });
addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $("drop").hidden = true;
  openFile(e.dataTransfer.files[0]);
});

showRecents();

/* The desktop app: PDFs opened from the file manager, and news of an update, arrive through its preload script. */
if (window.folioDesktop) {
  $("privacy").textContent = "Your files, highlights and notes stay on this computer. Nothing is uploaded.";
  window.folioDesktop.onOpenFile(async ({ url, name }) => {
    try {
      openFile(new File([await (await fetch(url)).blob()], name, { type: "application/pdf" }));
    } catch (error) { console.error(error); toast(`“${name}” could not be opened.`); }
  });
  window.folioDesktop.onUpdateReady((version) => toast(`Folio ${version} is ready. It installs when you close the app.`, null, 8000));
}
