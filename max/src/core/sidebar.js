/* The built-in panels: page thumbnails, contents, bookmarks. And printing. */
import { app, loadPdf, pageText, renderPage } from "./docs.js";
import { on } from "./bus.js";
import { command } from "./commands.js";
import { $, el, iconButton, icon, uid } from "./dom.js";
import { exportPdf, hasChanges, saveCopy } from "./export.js";
import { parsePages } from "./files.js";
import { isOpen, panel } from "./panels.js";
import { arrowKeys, emptyNote, formBox, toast, working } from "./ui.js";

/* ---- Thumbnails: a light placeholder per page; pictures are drawn only near view, several at a time */
const thumbs = {
  root: null, view: null, nodes: [], wanted: new Set(), drawn: new Map(), busy: 0, run: 0,
  async build() {
    const { view } = app;
    if (this.view && view && view !== this.view && view.doc === this.view.doc && view.viewer.pagesRotation === this.turn && this.nodes.length) { this.view = view; return this.mark(true); } // another view of the same file
    this.turn = view?.viewer.pagesRotation;
    this.run++;
    this.observer?.disconnect();
    this.wanted.clear();
    this.drawn.clear();
    this.nodes = [];
    this.view = view;
    if (!view || !this.root) return;
    const { doc } = view, first = (await doc.pdf.getPage(1)).getViewport({ scale: 1, rotation: view.viewer.pagesRotation });
    if (view !== app.view) return;
    this.observer = new IntersectionObserver((entries) => { for (const { target, isIntersecting } of entries) isIntersecting ? this.wanted.add(target.page) : this.wanted.delete(target.page); this.pump(); }, { root: this.root, rootMargin: "400px 0px" });
    for (let n = 1; n <= doc.pages; n++) {
      const node = el("button", { className: "thumb", tabIndex: -1, "aria-label": `Page ${n}` }, el("span", { className: "sheet", style: { aspectRatio: `${first.width} / ${first.height}` } }), el("b", { textContent: n }));
      node.page = n;
      this.nodes.push(node);
    }
    this.root.replaceChildren(...this.nodes);
    this.nodes.forEach((node) => this.observer.observe(node));
    this.mark(true);
    this.marks();
  },
  marks() { const pages = new Set(app.doc?.saved.marks.map((mark) => mark.page)); this.nodes.forEach((node) => node.classList.toggle("marked", pages.has(node.page))); },
  mark(jump) {
    const node = this.nodes[(app.view?.page ?? 1) - 1];
    if (!node) return;
    if (this.current) { this.current.removeAttribute("aria-current"); this.current.tabIndex = -1; }
    node.setAttribute("aria-current", "page");
    node.tabIndex = 0; // a thousand pages are one stop for the Tab key; the arrow keys go on from there
    this.current = node;
    if (!isOpen("pages")) return;
    const box = this.root.getBoundingClientRect(), at = node.getBoundingClientRect();
    if (jump || at.top < box.top || at.bottom > box.bottom) this.root.scrollTop += at.top - box.top - box.height / 3;
  },
  async pump() {
    while (this.busy < 3 && this.wanted.size && this.view) {
      const [n] = this.wanted;
      this.wanted.delete(n);
      if (this.drawn.has(n)) continue;
      const { run, view } = this;
      this.busy++;
      renderPage(view.doc, n, { width: Math.round(150 * Math.min(devicePixelRatio || 1, 2)), rotation: view.viewer.pagesRotation }).then((canvas) => {
        if (run !== this.run) return;
        const sheet = this.nodes[n - 1].firstChild;
        sheet.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
        sheet.replaceChildren(canvas);
        this.drawn.set(n, sheet);
        if (this.drawn.size > 300) { // forget the oldest pictures, so that memory stays flat
          const [old, oldSheet] = this.drawn.entries().next().value;
          oldSheet.replaceChildren();
          this.drawn.delete(old);
          this.observer.unobserve(this.nodes[old - 1]);
          this.observer.observe(this.nodes[old - 1]);
        }
      }).catch(() => {}).finally(() => { this.busy--; this.pump(); });
    }
  },
};
panel({ id: "pages", title: "Pages", icon: "pages", order: 1, keys: "S", mount(root) {
  thumbs.root = root;
  root.onclick = (e) => { const node = e.target.closest(".thumb"); if (node) app.view.goTo(node.page); };
  root.onkeydown = (e) => {
    const at = e.target.page, step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, PageDown: 5, PageUp: -5, Home: -1e9, End: 1e9 }[e.key];
    if (!at || !step || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    const next = thumbs.nodes[Math.min(thumbs.nodes.length, Math.max(1, at + step)) - 1];
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "nearest" });
  };
}, show() { if (thumbs.view !== app.view) thumbs.build(); else thumbs.mark(true); } });
on("page-change", ({ tab }) => { if (tab === app.tab) thumbs.mark(); });
on("rotation-change", ({ tab }) => { if (thumbs.root && tab === app.tab) thumbs.build(); });
on("saved-change", ({ doc, what }) => { if (doc === app.doc && what === "marks") { thumbs.marks(); drawMarks(); } });

/* ---- Contents. A feature can offer contents for files without any: outlineFallback(async (doc) => items) */
let fallback = null;
export const outlineFallback = (fn) => { fallback = fn; };
/** The outline of a document: [{ title, dest | url | page, items }]. */
export async function outlineOf(doc) { doc.outline ??= (async () => (await doc.pdf.getOutline().catch(() => null)) ?? [])(); return doc.outline; }
let outlineFor = null;
panel({ id: "outline", title: "Contents", icon: "list", order: 2, async show(root) {
  const { doc, view } = app;
  if (outlineFor === doc) return;
  outlineFor = doc;
  root.replaceChildren();
  let items = await outlineOf(doc), made = false;
  if (!items.length && fallback) { items = (await fallback(doc)) ?? []; made = items.length > 0; }
  if (app.doc !== doc) return;
  const MOST = 5000; // entries of one level; a file can claim millions
  const branch = (list, depth) => [...list.slice(0, MOST).map((item) => entry(item, depth)), ...(list.length > MOST ? [el("p", { className: "note", textContent: `${(list.length - MOST).toLocaleString("en")} more are not shown.` })] : [])];
  const entry = (item, depth) => {
    const go = el("button", { className: "go", onclick: () => (item.url ? window.open(item.url, "_blank", "noopener") : item.page ? app.view.goTo(item.page, item.point) : item.dest && app.view.links.goToDestination(item.dest)) }, el("span", { textContent: item.title || "Untitled" }), item.page && el("small", { textContent: item.page }));
    if (!item.items?.length) return el("div", { className: "item" }, el("i", { className: "twist" }), go);
    const kids = el("div", { className: "kids", hidden: depth > 0 });
    const fill = () => { if (!kids.firstChild) kids.append(...branch(item.items, depth + 1)); };
    if (depth === 0) fill();
    const twist = el("button", { className: "twist", "aria-label": `Sections of ${item.title || "Untitled"}`, "aria-expanded": depth === 0, onclick: () => { fill(); kids.hidden = !kids.hidden; twist.setAttribute("aria-expanded", !kids.hidden); } }, icon("down"));
    return el("div", {}, el("div", { className: "item" }, twist, go), kids);
  };
  root.replaceChildren(...(made ? [el("p", { className: "note", textContent: "This file has no contents list, so this one was made from its headings." })] : []), ...(items.length ? branch(items, 0) : [emptyNote("No contents", "This file has no contents list, and no headings were found.")]));
} });
on("index-ready", ({ doc }) => { if (doc === app.doc && isOpen("outline") && !$("dock-left").querySelector(".panel-outline .item")) { outlineFor = null; import("./panels.js").then((m) => m.openPanel("outline", { remember: false })); } });

/* ---- Bookmarks */
let marksRoot = null;
function drawMarks() {
  if (!marksRoot || !app.doc) return;
  const { doc } = app;
  const { marks } = doc.saved;
  marks.sort((a, b) => a.page - b.page);
  const at = [...marksRoot.querySelectorAll("button")].indexOf(document.activeElement);
  marksRoot.replaceChildren(...(marks.length ? marks.map((mark) => {
    const rename = async () => {
      const made = await formBox({ title: "Rename bookmark", fields: [{ name: "title", label: "Name", value: mark.title }], submit: "Rename" });
      const title = made?.title.trim(), old = mark.title;
      const set = (to) => () => { const now = doc.saved.marks.find((other) => other.id === mark.id); if (now) now.title = to; doc.changed("marks"); };
      if (title && title !== old) doc.history.do("rename bookmark", set(title), set(old));
    };
    const go = el("button", { className: "go", title: "Double-click or press F2 to rename", onclick: () => app.view.goTo(mark.page), ondblclick: rename, onkeydown: (e) => { if (e.key === "F2") { e.preventDefault(); e.stopPropagation(); rename(); } } }, el("span", { textContent: mark.title }), el("small", { textContent: mark.page }));
    return el("div", { className: "item" }, go, iconButton("pen", `Rename bookmark ${mark.title}`, rename), iconButton("close", `Remove bookmark ${mark.title}`, () => toggleMark(mark.page)));
  }) : [emptyNote("No bookmarks", "Press B to bookmark the page you are on.")]));
  if (at >= 0) { const buttons = marksRoot.querySelectorAll("button"); (buttons[Math.min(at, buttons.length - 1)] ?? app.view?.box)?.focus({ preventScroll: true }); }
}
panel({ id: "bookmarks", title: "Bookmarks", icon: "mark", order: 3, mount(root) { marksRoot = root; }, show: drawMarks });
async function toggleMark(n = app.view.page) {
  const { doc } = app, { saved } = doc;
  const old = saved.marks.find((mark) => mark.page === n);
  if (old) return doc.history.do("remove bookmark", () => { saved.marks = saved.marks.filter((mark) => mark.id !== old.id); doc.changed("marks"); }, () => { saved.marks.push(old); doc.changed("marks"); });
  const line = (await pageText(doc, n)).split("\n").map((s) => s.trim()).find((s) => s.length > 3) ?? `Page ${n}`;
  const mark = { id: uid(), page: n, title: line.length > 60 ? `${line.slice(0, 58)}…` : line };
  doc.history.do("bookmark", () => { saved.marks.push(mark); doc.changed("marks"); }, () => { saved.marks = saved.marks.filter((other) => other.id !== mark.id); doc.changed("marks"); });
}
on("doc-close", ({ doc }) => { // nothing of a closed file stays in memory
  if (outlineFor === doc) outlineFor = null;
  if (thumbs.view?.doc === doc) { thumbs.run++; thumbs.observer?.disconnect(); thumbs.wanted.clear(); thumbs.drawn.clear(); thumbs.nodes = []; thumbs.current = null; thumbs.view = null; thumbs.root?.replaceChildren(); }
});
on("tab-change", ({ tab }) => { if (!tab) return; if (isOpen("pages") && thumbs.view !== app.view) thumbs.build(); drawMarks(); });

/* ---- Printing: pages become pictures first, so that every printer shows the same */
async function print() {
  const { doc, view } = app;
  const choice = await formBox({ title: "Print", submit: "Print", fields: [
    { name: "range", label: "Pages", type: "radio", options: [["all", `All (${doc.pages})`], ["current", `Current (${view.page})`], ["custom", "Some"]] },
    { name: "pages", label: "Which", placeholder: "1-5, 8, 12-", show: (v) => v.range === "custom" },
    { name: "marks", label: "With annotations", type: "checkbox", value: true, show: () => hasChanges(doc) },
    { name: "gray", label: "Black and white", type: "checkbox" },
    { name: "sharp", label: "Quality", type: "select", value: 150, options: [[100, "Draft"], [150, "Normal"], [300, "Best (slow)"]] },
  ], check: (v) => v.range === "custom" && !parsePages(v.pages || "x", doc.pages) && `Enter pages between 1 and ${doc.pages}, such as 1-5, 8.` });
  if (!choice) return;
  const pages = choice.range === "all" ? parsePages("all", doc.pages) : choice.range === "current" ? [view.page] : parsePages(choice.pages, doc.pages);
  const area = $("print-area"), urls = [], sizes = new Map();
  const clean = () => { if (area.job === urls) area.replaceChildren(); urls.forEach((url) => URL.revokeObjectURL(url)); };
  let copy = null;
  area.job = urls; // an earlier print may still be waiting to tidy up
  area.replaceChildren();
  try {
    const done = await working("Preparing to print…", async (step, signal) => {
      const changed = choice.marks && hasChanges(doc);
      if (changed) copy = await loadPdf(await exportPdf(doc), doc.password !== undefined ? { password: doc.password } : {});
      for (const [i, n] of pages.entries()) {
        signal.throwIfAborted();
        step(i / pages.length, `Page ${i + 1} of ${pages.length}`);
        const page = await (copy ?? doc.pdf).getPage(n);
        const { width, height } = page.getViewport({ scale: 1, rotation: (page.rotate + view.viewer.pagesRotation) % 360 });
        const canvas = await renderPage(copy ? { pdf: copy } : doc, n, { scale: Math.min(choice.sharp / 72, 7000 / Math.max(width, height)), rotation: view.viewer.pagesRotation, intent: "print" });
        const img = el("img", { alt: `Page ${n}`, src: URL.createObjectURL(await new Promise((ok) => canvas.toBlob(ok))) });
        urls.push(img.src);
        await img.decode();
        const size = `${width.toFixed(1)}pt ${height.toFixed(1)}pt`; // each paper size gets its own @page rule
        if (!sizes.has(size)) sizes.set(size, `s${sizes.size}`);
        area.append(el("div", { style: { page: sizes.get(size), width: `${width.toFixed(1)}pt`, height: `${(height - 0.5).toFixed(1)}pt`, filter: choice.gray ? "grayscale(1)" : "" } }, img));
      }
      return true;
    });
    if (!done) return clean();
    area.prepend(el("style", { textContent: "@page{margin:0}" + [...sizes].map(([size, name]) => `@page ${name}{size:${size};margin:0}`).join("") }));
    const { title } = document;
    document.title = doc.baseName;
    addEventListener("afterprint", () => { document.title = title; setTimeout(clean, 1000); }, { once: true });
    window.print();
  } catch (error) { console.error(error); clean(); toast("The pages could not be prepared for printing."); } finally { copy?.destroy(); }
}
command(
  { id: "bookmark", title: "Bookmark this page", label: "Bookmark", group: "Mark up", icon: "mark", keys: "B", ribbon: "read", order: 5, checked: () => app.doc?.saved.marks.some((mark) => mark.page === app.view.page), run: () => toggleMark() },
  { id: "print", title: "Print", group: "File", icon: "print", keys: "Ctrl+P", run: print },
  { id: "save-copy", title: "Save a copy", label: "Save", group: "File", icon: "save", keys: "Ctrl+S", run: () => working("Making the copy…", () => saveCopy()) },
);
