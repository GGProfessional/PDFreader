/* A small picture of the document at the right edge, with highlights, bookmarks and search matches. */
import { $, app, clamp, debounce, el, found, on, renderPage } from "../../core/api.js";

const WIDTH = 74, GAP = 5;
let map = null, frame = 0;
const pictures = new Map(); // "doc page" -> canvas, null while it is being drawn
let busy = 0;
function picture(doc, n) {
  const key = `${doc.id} ${n}`;
  if (pictures.has(key)) return pictures.get(key);
  if (busy >= 2) return null;
  busy++;
  pictures.set(key, null);
  renderPage(doc, n, { width: WIDTH * Math.min(2, devicePixelRatio || 1), rotation: app.view?.viewer.pagesRotation ?? 0 }).then((canvas) => {
    pictures.set(key, canvas);
    if (pictures.size > 150) pictures.delete(pictures.keys().next().value);
  }, () => {}).finally(() => { busy--; draw(); });
  return null;
}
/** Sizes: every page has the height that it has in the view, scaled to the width of the map. */
function measure() {
  const { view } = app;
  const heights = [];
  let y = GAP;
  const tops = [];
  for (let n = 1; n <= view.doc.pages; n++) { const { width, height } = view.pageView(n).viewport; const h = (WIDTH * height) / width; tops.push(y); heights.push(h); y += h + GAP; }
  return { tops, heights, total: y };
}
/** Where the window is in the document: page and part of the page at its top and bottom edge. */
function position(view, sizes) {
  const { box } = view;
  if (view.viewer.scrollMode === 3) { // one page at a time: the others are not on screen
    const node = view.pageView(view.page).div, top = sizes.tops[view.page - 1], height = sizes.heights[view.page - 1];
    const part = (y) => top + clamp((y - node.offsetTop) / (node.offsetHeight || 1), 0, 1) * height;
    return [part(box.scrollTop), part(box.scrollTop + box.clientHeight)];
  }
  const at = (offset) => {
    const div = view.pageView(view.page).div;
    let n = view.page, node = div;
    const y = box.scrollTop + offset;
    while (n > 1 && node.offsetTop > y) node = view.pageView(--n).div;
    while (n < view.doc.pages && node.offsetParent && node.offsetTop + node.offsetHeight < y) node = view.pageView(++n).div;
    return sizes.tops[n - 1] + clamp((y - node.offsetTop) / (node.offsetHeight || 1), 0, 1) * sizes.heights[n - 1];
  };
  return [at(0), at(box.clientHeight)];
}
function draw() { if (map && !frame) frame = requestAnimationFrame(paint); }
function paint() {
  frame = 0;
  const { view } = app;
  if (!map || !view || !view.pageView(view.doc.pages)) return; // the pages are not there yet
  const { canvas } = map, ratio = Math.min(2, devicePixelRatio || 1), height = map.node.clientHeight, width = map.node.clientWidth;
  if (!height) return;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const c = canvas.getContext("2d"), css = getComputedStyle(document.documentElement), colour = (name) => css.getPropertyValue(`--${name}`).trim();
  c.scale(ratio, ratio);
  const sizes = (map.sizes = measure());
  const [top, bottom] = position(view, sizes);
  // A long document slides past, as fast as the reader moves through it.
  const offset = (map.offset = sizes.total <= height ? 0 : clamp(top / Math.max(1, sizes.total - (bottom - top)), 0, 1) * (sizes.total - height));
  const { doc } = view, left = 5;
  const notes = Map.groupBy(doc.saved.annotations.filter((a) => a.rects || a.rect), (a) => a.page);
  const hits = Map.groupBy(found.doc === doc ? found.hits.slice(0, 20000) : [], (hit) => hit.page);
  c.filter = "none";
  for (let i = 0; i < sizes.tops.length; i++) {
    const y = sizes.tops[i] - offset, h = sizes.heights[i];
    if (y + h < 0) continue;
    if (y > height) break;
    c.fillStyle = "#fff";
    c.fillRect(left, y, WIDTH, h);
    const image = picture(doc, i + 1);
    if (image) c.drawImage(image, left, y, WIDTH, h);
    const { viewport } = view.pageView(i + 1), k = WIDTH / viewport.width;
    for (const note of notes.get(i + 1) ?? []) for (const [x1, y1, x2, y2] of note.rects ?? [note.rect]) {
      const a = viewport.convertToViewportPoint(x1, y1), b = viewport.convertToViewportPoint(x2, y2);
      c.globalAlpha = 0.6;
      c.fillStyle = note.color || "#ffe45c";
      c.fillRect(left + Math.min(a[0], b[0]) * k, y + Math.min(a[1], b[1]) * k, Math.max(2, Math.abs(a[0] - b[0]) * k), Math.max(2, Math.abs(a[1] - b[1]) * k));
      c.globalAlpha = 1;
    }
  }
  c.fillStyle = colour("accent");
  c.globalAlpha = 0.28;
  c.fillRect(0, top - offset, width, Math.max(6, bottom - top));
  c.globalAlpha = 1;
  // The strip at the edge always shows the whole document.
  const strip = (n, part, fill) => { c.fillStyle = fill; c.fillRect(width - 7, ((sizes.tops[n - 1] + part * sizes.heights[n - 1]) / sizes.total) * height, 6, 2); };
  for (const [n, list] of hits) { const size = doc.index.pages[n - 1]?.length || 1; for (const hit of list.length > 60 ? list.slice(0, 60) : list) strip(n, hit.start / size, "#ff8a1f"); }
  for (const [n, list] of notes) for (const note of list) { const { viewport } = view.pageView(n), r = note.rects?.[0] ?? note.rect; strip(n, clamp(viewport.convertToViewportPoint(r[0], r[3])[1] / viewport.height, 0, 1), note.color || "#ffe45c"); }
  for (const mark of doc.saved.marks) if (mark.page <= doc.pages) strip(mark.page, 0, "#d6402b");
}
function jump(e) {
  const { view } = app, { sizes, offset, node } = map, box = node.getBoundingClientRect();
  const inStrip = e.clientX > box.right - 9;
  const y = inStrip ? ((e.clientY - box.top) / box.height) * sizes.total : e.clientY - box.top + offset;
  let i = sizes.tops.findLastIndex((top) => top <= y);
  i = Math.max(0, i);
  const part = clamp((y - sizes.tops[i]) / sizes.heights[i], 0, 1);
  if (view.viewer.scrollMode === 3) return view.goTo(i + 1);
  if (e.type === "pointerdown") view.remember();
  if (view.viewer.scrollMode === 1) return view.goTo(i + 1, null, { remember: false });
  const { div } = view.pageView(i + 1);
  view.box.scrollTop = div.offsetTop + part * div.offsetHeight - view.box.clientHeight / 2;
}
export function setMap(show) {
  document.body.classList.toggle("rd-has-map", show);
  map?.node.remove();
  map = null;
  if (!show) return;
  const canvas = el("canvas"), node = el("div", { className: "rd-map", title: "Click to go to a place", role: "img", "aria-label": "Minimap of the file" }, canvas);
  node.onpointerdown = (e) => { if (!map.sizes) return; e.preventDefault(); node.setPointerCapture(e.pointerId); jump(e); node.onpointermove = jump; };
  node.onpointerup = node.onpointercancel = () => { node.onpointermove = null; };
  node.onwheel = (e) => { if (!e.ctrlKey && app.view) app.view.box.scrollTop += e.deltaY; };
  $("float").append(node);
  map = { node, canvas };
  draw();
}
for (const name of ["view-move", "find-change", "tab-change", "saved-change", "scale-change", "theme-change", "page-render"]) on(name, draw);
on("rotation-change", () => { pictures.clear(); draw(); });
addEventListener("resize", debounce(draw, 60));
