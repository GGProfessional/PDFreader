/* One view of a document: a PDF.js viewer with our layers and instant search on top. */
import { emit } from "./bus.js";
import { $, clamp, debounce, el } from "./dom.js";
import { pdfjs } from "./pdfjs-global.js";
import * as web from "pdfjs-dist/web/pdf_viewer.mjs";
import { prefs } from "./store.js";
import { withoutBreaks } from "./text-index.js";

export const { ScrollMode, SpreadMode } = web;

/* ---- Layers: features draw on top of (or below the text of) each page.
 * layer({ id, order, paint({ view, tab, doc, page, viewport, root }) })
 *   root is an empty element that covers the page exactly. Place things in percent, or draw an SVG with
 *   viewBox `0 0 viewport.width viewport.height`. paint is called again whenever the page is redrawn or repaint() is called.
 *   order < 0: below the text layer, so text can still be selected. order >= 0: above it.
 *   A root takes no pointer events unless you set root.style.pointerEvents.
 */
const layers = new Map();
export function layer(item) { layers.set(item.id, { order: -1, ...item }); repaint(item.id); }
/** Paints layers again, on every visible page or only on one page of one document. */
export function repaint(id = null, doc = null, page = null) {
  for (const view of views) if (!doc || view.doc === doc) view.paint(id, page);
}
const views = new Set();

/** Takes the place of PDF.js's own search: the matches come from our index. */
class InstantFind {
  constructor(view) { this.view = view; this.clear(); }
  clear() { this.pageMatches = []; this.pageMatchesLength = []; this.selected = { pageIdx: -1, matchIdx: -1 }; this.highlightMatches = false; this.state = { highlightAll: true }; this.scroll = false; }
  setDocument() { this.clear(); }
  scrollMatchIntoView({ element, pageIndex, matchIndex }) {
    if (!this.scroll || !element || pageIndex !== this.selected.pageIdx || matchIndex !== this.selected.matchIdx) return;
    this.scroll = false;
    element.scrollIntoView({ block: "center", inline: "nearest" });
  }
}

export class View {
  constructor(tab, start) {
    this.tab = tab;
    this.doc = tab.doc;
    this.box = el("div", { className: "view-box", tabIndex: 0, "aria-label": `Pages of ${tab.doc.name}` }, el("div", { className: "pdfViewer" }));
    this.box.view = this;
    $("views").append(this.box);
    this.stop = new AbortController();
    const eventBus = (this.eventBus = new web.EventBus());
    this.links = new web.PDFLinkService({ eventBus, externalLinkTarget: web.LinkTarget.BLANK });
    this.find = new InstantFind(this);
    this.viewer = new web.PDFViewer({
      container: this.box, viewer: this.box.firstChild, eventBus, linkService: this.links, findController: this.find,
      imageResourcesPath: "/pdfjs/images/", supportsPinchToZoom: false, abortSignal: this.stop.signal, minDurationToUpdateCanvas: 200,
      annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE, enableSelectionRendering: false,
    });
    this.links.setViewer(this.viewer);
    this.back = [];
    this.ahead = [];
    const go = this.links.goToDestination.bind(this.links);
    this.links.goToDestination = (dest) => { this.remember(); return go(dest); };

    this.firstPage = new Promise((resolve) => { this.resolveFirst = resolve; });
    this.pagesReady = new Promise((resolve) => eventBus.on("pagesinit", () => { this.restore(start); resolve(); }, { once: true }));
    eventBus.on("pagechanging", ({ pageNumber }) => emit("page-change", { tab, page: pageNumber }));
    eventBus.on("scalechanging", ({ scale }) => { emit("scale-change", { tab, scale }); requestAnimationFrame(() => this.paint()); });
    eventBus.on("rotationchanging", () => emit("rotation-change", { tab }));
    eventBus.on("updateviewarea", ({ location }) => { this.location = location; this.savePosition(); emit("view-move", { tab }); });
    for (const name of ["pagerendered", "textlayerrendered"]) eventBus.on(name, ({ pageNumber }) => {
      this.paint(null, pageNumber);
      if (name === "pagerendered") { this.resolveFirst(); emit("page-render", { tab, page: pageNumber, div: this.pageView(pageNumber).div }); } else emit("text-render", { tab, page: pageNumber, div: this.pageView(pageNumber).div });
    });
    this.savePosition = debounce(() => this.rememberPosition(), 500);
    this.resizer = new ResizeObserver(debounce(() => { if (this.placed && isNaN(this.viewer.currentScaleValue)) this.viewer.currentScaleValue = this.viewer.currentScaleValue; }, 40));
    this.resizer.observe(this.box);
    views.add(this);
    this.links.setDocument(this.doc.pdf);
    this.viewer.setDocument(this.doc.pdf);
    addZoom(this);
  }
  restore({ page = 1, rotation, scale, hash, scrollMode, spreadMode }) {
    if (rotation) this.viewer.pagesRotation = rotation;
    if (scrollMode) this.viewer.scrollMode = scrollMode;
    if (spreadMode) this.viewer.spreadMode = spreadMode;
    this.viewer.currentScaleValue = scale || prefs.get("default-zoom", "auto");
    if (hash) this.links.setHash(hash); else if (page > 1) this.viewer.currentPageNumber = Math.min(page, this.doc.pages);
  }
  rememberPosition() {
    this.savePosition.cancel();
    if (!this.location || this.closed) return;
    const { pageNumber, rotation, pdfOpenParams } = this.location;
    Object.assign(this.doc.saved, { page: pageNumber, rotation, hash: pdfOpenParams.slice(1), scale: this.viewer.currentScaleValue, scrollMode: this.viewer.scrollMode, spreadMode: this.viewer.spreadMode, seen: Date.now() });
    this.doc.changed("position");
  }
  /** Where the view sits on screen: "full", "first", "second", or null when it is hidden. */
  place(slot) {
    if (this.placed === slot) return;
    this.placed = slot;
    this.box.dataset.slot = slot ?? "none";
    this.box.inert = !slot;
    if (slot) requestAnimationFrame(() => { if (!this.closed) this.viewer.update(); });
  }
  focus() { this.box.focus({ preventScroll: true }); }
  destroy() {
    this.closed = true;
    views.delete(this);
    this.savePosition.cancel();
    this.resizer.disconnect();
    this.viewer.setDocument(null);
    this.links.setDocument(null);
    this.stop.abort();
    this.box.remove();
  }

  /* Pages and places */
  get page() { return this.viewer.currentPageNumber; }
  /** The PDF.js page view: { div, viewport, pdfPage, textLayer, ... } */
  pageView(n) { return this.viewer.getPageView(n - 1); }
  /** Notes the current place, so that "Back" returns to it. */
  remember() {
    const place = this.location?.pdfOpenParams?.slice(1);
    if (!place || this.back.at(-1) === place) return;
    this.back.push(place);
    if (this.back.length > 100) this.back.shift();
    this.ahead = [];
    emit("state-change");
  }
  /** Goes to a page. With a point { x, y } in PDF units, that point comes near the top. */
  goTo(page, point = null, { remember = true } = {}) {
    if (remember && page !== this.page) this.remember();
    this.viewer.update();
    if (!point) this.viewer.currentPageNumber = clamp(page, 1, this.doc.pages);
    else {
      const pdfPage = this.pageView(page).pdfPage;
      let { x, y } = point;
      if (pdfPage) { // leave some lines of context above, in whichever direction is up now
        const viewport = pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + this.viewer.pagesRotation) % 360 });
        const at = viewport.convertToViewportPoint(x, y);
        [x, y] = viewport.convertToPdfPoint(Math.max(0, at[0] - 60), Math.max(0, at[1] - 110));
      } else y += 110;
      this.viewer.scrollPageIntoView({ pageNumber: page, destArray: [null, { name: "XYZ" }, x, y, null], allowNegativeOffset: true });
    }
  }
  travel(step) {
    const from = step < 0 ? this.back : this.ahead, to = step < 0 ? this.ahead : this.back;
    const place = from.pop();
    if (!place) return;
    if (this.location) to.push(this.location.pdfOpenParams.slice(1));
    this.links.setHash(place);
    emit("state-change");
  }
  zoom(steps, origin) {
    this.viewer.update();
    const scale = this.viewer.currentScale;
    if ((steps > 0 && scale < 10) || (steps < 0 && scale > 0.1)) this.viewer.updateScale({ steps, origin, drawingDelay: 200 });
  }
  setZoom(value) { this.viewer.update(); this.viewer.currentScaleValue = String(value); }
  rotate(degrees) { const { page } = this; this.viewer.pagesRotation = (this.viewer.pagesRotation + degrees + 360) % 360; this.viewer.currentPageNumber = page; }

  /** Finds the page and the PDF point below a pointer event: { page, x, y, view, pageView } or null. */
  pointAt(event) {
    const div = event.target.closest?.(".page") ?? document.elementsFromPoint(event.clientX, event.clientY).find((node) => node.classList.contains("page"));
    if (!div || !this.box.contains(div)) return null;
    return this.pointOn(Number(div.dataset.pageNumber), event.clientX, event.clientY);
  }
  /** The PDF point of a window position on a given page, also outside its edges. */
  pointOn(page, clientX, clientY) {
    const pageView = this.pageView(page);
    const box = pageBox(pageView.div);
    const [x, y] = pageView.viewport.convertToPdfPoint(((clientX - box.left) / box.width) * pageView.viewport.width, ((clientY - box.top) / box.height) * pageView.viewport.height);
    return { page, x, y, view: this, pageView };
  }
  /** The window rectangle (DOMRect) of a PDF rectangle [x1, y1, x2, y2] on a page. */
  screenRect(page, [x1, y1, x2, y2]) {
    const { div, viewport } = this.pageView(page);
    const box = pageBox(div);
    const a = viewport.convertToViewportPoint(x1, y1), b = viewport.convertToViewportPoint(x2, y2);
    const k = box.width / viewport.width;
    return new DOMRect(box.left + Math.min(a[0], b[0]) * k, box.top + Math.min(a[1], b[1]) * k, Math.abs(a[0] - b[0]) * k, Math.abs(a[1] - b[1]) * k);
  }

  paint(id = null, page = null) {
    if (this.closed) return;
    const list = page ? [this.pageView(page)] : [...this.viewer.getCachedPageViews()];
    for (const pageView of list) {
      const canvas = pageView?.pdfPage && pageView.div.querySelector(":scope > .canvasWrapper");
      if (!canvas) continue;
      for (const item of id ? [layers.get(id)] : layers.values()) {
        pageView.div.querySelector(`:scope > [data-layer="${item.id}"]`)?.remove();
        const root = el("div", { className: `layer layer-${item.id}`, dataset: { layer: item.id }, style: { zIndex: item.order >= 0 ? 10 + item.order : "" } });
        item.paint({ view: this, tab: this.tab, doc: this.doc, page: pageView.id, viewport: pageView.viewport, root });
        if (!root.firstChild) continue;
        if (item.order < 0) canvas.after(root); else pageView.div.append(root);
      }
    }
  }

  /** Shows search matches [{ page, start, end }] on the pages. */
  showMatches(hits, current = -1) {
    const { find } = this;
    const { index } = this.doc;
    find.pageMatches = [];
    find.pageMatchesLength = [];
    const firstOf = new Map();
    for (let i = 0; i < hits.length;) {
      const { page } = hits[i];
      firstOf.set(page, i);
      const starts = [], ends = [];
      for (; i < hits.length && hits[i].page === page; i++) { starts.push(hits[i].start); ends.push(hits[i].end); }
      // Worked out only when the page is drawn: most pages with matches are never looked at.
      let made = null;
      const make = () => (made ??= (() => { const raw = index.pages[page - 1]; const a = withoutBreaks(raw, starts), b = withoutBreaks(raw, ends); return [a, b.map((end, k) => end - a[k])]; })());
      Object.defineProperty(find.pageMatches, page - 1, { get: () => make()[0], configurable: true, enumerable: true });
      Object.defineProperty(find.pageMatchesLength, page - 1, { get: () => make()[1], configurable: true, enumerable: true });
    }
    this.firstHit = firstOf;
    this.hits = hits;
    find.highlightMatches = hits.length > 0;
    find.selected = { pageIdx: -1, matchIdx: -1 };
    if (current >= 0) this.selectMatch(current); else this.eventBus.dispatch("updatetextlayermatches", { source: find, pageIndex: -1 });
  }
  selectMatch(i, scroll = true) {
    const hit = this.hits?.[i];
    if (!hit) return;
    const { find } = this;
    find.selected = { pageIdx: hit.page - 1, matchIdx: i - this.firstHit.get(hit.page) };
    find.scroll = scroll;
    const rendered = !!this.pageView(hit.page).div.querySelector(".textLayer");
    if (scroll && (!rendered || this.page !== hit.page)) this.goTo(hit.page, null, { remember: false });
    this.eventBus.dispatch("updatetextlayermatches", { source: find, pageIndex: -1 });
  }
  clearMatches() { this.hits = null; this.find.clear(); this.eventBus.dispatch("updatetextlayermatches", { source: this.find, pageIndex: -1 }); }
}

/** The box of the paper itself, without the transparent border PDF.js puts around a page. */
function pageBox(div) {
  const box = div.getBoundingClientRect();
  return new DOMRect(box.left + div.clientLeft, box.top + div.clientTop, div.clientWidth || box.width, div.clientHeight || box.height);
}

/* Ctrl+wheel, trackpad and touch pinch, zooming around the pointer */
function addZoom(view) {
  let pending = 1;
  const { viewer } = view;
  const apply = (origin) => { // scales are stored with two decimals, so tiny steps are collected until they matter
    const scale = viewer.currentScale, next = clamp(scale * pending, 0.1, 10);
    if (Math.abs(next - scale) < 0.01) return;
    pending = 1;
    viewer.updateScale({ scaleFactor: next / scale, origin, drawingDelay: 250 });
  };
  view.box.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    pending *= Math.exp(-clamp(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, -60, 60) / 220);
    apply([e.clientX, e.clientY]);
  }, { passive: false });
  new pdfjs.TouchManager({
    container: view.box, isPinchingDisabled: () => false,
    onPinching: (origin, before, now) => { pending *= now / before; apply(origin); }, onPinchEnd: () => { pending = 1; }, signal: view.stop.signal,
  });
}

