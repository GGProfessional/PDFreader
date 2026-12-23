/*
 * The last look of a document: a picture of what was on screen, kept when nothing has moved for a moment. When the file is opened again,
 * the picture is there at once, and it goes away when the real pages are drawn. Never kept for locked files.
 */
import { on } from "./bus.js";
import { $, debounce, el, idle } from "./dom.js";
import { db, prefs } from "./store.js";

const SPACE = "looks", LIMIT = 60, DONE = 3; // DONE: PDF.js has finished drawing a page
/** Which files have a picture: [[key, document id], ...], the oldest first. */
const listed = () => prefs.get(SPACE, []).filter(Array.isArray);
const keyOf = ({ name, size }) => `${size} ${name}`;
const place = ({ page, hash, scale, rotation, scrollMode, spreadMode }) => JSON.stringify([page, hash, scale, rotation, scrollMode, spreadMode]);
/** What has to be the same for the picture to fit. */
const room = () => JSON.stringify([innerWidth, innerHeight, prefs.get("open-left", null), prefs.get("open-right", null), document.body.classList.contains("zen")]);
const pagesOf = (view) => view.viewer._getVisiblePages().views.map(({ view: page }) => page);

const kept = new Map(); // document id -> what its picture shows
async function keep(view) {
  await idle();
  const { doc, box } = view, { saved } = doc;
  if (view.closed || doc.locked || doc.closed || view.placed !== "full" || document.hidden || document.body.dataset.state !== "open") return;
  const shows = place(saved) + room();
  if (!saved.hash || kept.get(doc.id) === shows) return;
  const pages = pagesOf(view);
  if (!pages.length || pages.some((page) => page.renderingState !== DONE)) return;
  const frame = box.getBoundingClientRect(), width = box.clientWidth, height = box.clientHeight, k = Math.min(devicePixelRatio || 1, 2);
  const canvas = el("canvas", { width: Math.round(width * k), height: Math.round(height * k) }), pen = canvas.getContext("2d");
  for (const { div } of pages) for (const drawn of div.querySelectorAll(":scope > .canvasWrapper canvas:not([hidden])")) {
    const at = drawn.getBoundingClientRect();
    if (at.width && drawn.width) pen.drawImage(drawn, Math.round((at.left - frame.left) * k), Math.round((at.top - frame.top) * k), at.width * k, at.height * k);
  }
  kept.set(doc.id, shows);
  const picture = await new Promise((done) => canvas.toBlob(done, "image/webp", 0.8));
  if (!picture) return;
  const key = keyOf(doc);
  await db.set(SPACE, key, { id: doc.id, picture, place: place(saved), room: room(), left: frame.left, top: frame.top, width, height });
  const list = [...listed().filter(([other]) => other !== key), [key, doc.id]];
  while (list.length > LIMIT) db.delete(SPACE, list.shift()[0]);
  prefs.set(SPACE, list);
}
const later = new WeakMap();
on("view-move", ({ tab: { view } }) => { if (!later.has(view)) later.set(view, debounce(() => keep(view).catch(() => {}), 1200)); later.get(view)(); });
on("page-render", ({ tab: { view } }) => later.get(view)?.());

/** Shows the picture of a file that is being opened. Returns { until(view), remove() }. */
export function showLook(source) {
  const id = listed().find(([key]) => key === keyOf(source))?.[1];
  let node = null, url = null, over = !id;
  const before = document.body.dataset.state;
  const remove = () => { over = true; node?.remove(); node = null; if (url) URL.revokeObjectURL(url); url = null; };
  if (!over) (async () => {
    const [look, saved] = await Promise.all([db.get(SPACE, keyOf(source)), db.get("docs", id)]);
    if (over || look?.id !== id || look.room !== room() || !saved || place(saved) !== look.place) return;
    const img = el("img", { alt: "", src: (url = URL.createObjectURL(look.picture)) });
    await img.decode();
    if (over) return;
    node = el("div", { className: "last-look", "aria-hidden": "true", style: { left: `${look.left}px`, top: `${look.top}px`, width: `${look.width}px`, height: `${look.height}px` } }, img);
    if (before === "home") document.body.dataset.state = "open";
    $("views").append(node);
    performance.mark("look");
  })().catch(remove);
  return {
    /** Takes the picture away as soon as the view shows the same pages, or when the person moves. */
    until(view) {
      const check = () => { if (over || view.closed || pagesOf(view).every((page) => page.renderingState === DONE)) { remove(); off(); } };
      const off = on("page-render", ({ tab }) => { if (tab.view === view) check(); });
      for (const name of ["wheel", "pointerdown", "keydown"]) view.box.addEventListener(name, remove, { once: true, passive: true });
      view.firstPage.then(() => setTimeout(() => { remove(); off(); }, 700));
    },
    remove() { const shown = !!node; remove(); if (shown && before === "home" && !document.querySelector(".tab")) document.body.dataset.state = before; },
  };
}
/** Forgets the picture of a file: { name, size }. */
export function forgetLook(file) {
  const key = keyOf(file);
  prefs.set(SPACE, listed().filter(([other]) => other !== key));
  return db.delete(SPACE, key);
}
