/* Layouts, page colours and cropping. */
import { app, debounce, emit, on, prefs, renderPage, ScrollMode, SpreadMode, svg, toast } from "../../core/api.js";

/* ---- Layouts: [id, title, scroll mode, spread mode, shortcut] */
export const LAYOUTS = [
  ["single", "One column", ScrollMode.VERTICAL, SpreadMode.NONE, "1"], ["two", "Two pages side by side", ScrollMode.VERTICAL, SpreadMode.ODD, "2"], ["book", "Book, with the cover alone", ScrollMode.VERTICAL, SpreadMode.EVEN, "3"],
  ["page", "One page at a time", ScrollMode.PAGE, SpreadMode.NONE, "4"], ["sideways", "Scroll sideways", ScrollMode.HORIZONTAL, SpreadMode.NONE, "5"], ["grid", "Grid of pages", ScrollMode.WRAPPED, SpreadMode.NONE, "6"],
];
export const layoutOf = ({ viewer }) => LAYOUTS.find(([, , scroll, spread]) => viewer.scrollMode === scroll && viewer.spreadMode === spread)?.[0];
export function setLayout(id, view = app.view) {
  const [, , scroll, spread] = LAYOUTS.find(([name]) => name === id);
  const { viewer, page } = view;
  if (id !== "single" && isCropped(view)) uncrop(view);
  viewer.spreadMode = spread;
  viewer.scrollMode = scroll;
  const zoom = { two: "page-fit", book: "page-fit", page: "page-fit", sideways: "page-height", grid: "0.35" }[id];
  if (zoom) view.setZoom(zoom); else if (["page-fit", "page-height", "0.35"].includes(viewer.currentScaleValue)) view.setZoom("auto");
  viewer.currentPageNumber = page;
  view.rememberPosition();
  emit("state-change");
}

/* ---- Page colours: one colour matrix takes white to the paper colour and black to the ink colour. */
// name: [paper, ink]
export const TINTS = {
  Original: null, Dark: ["#1b1b1a", "#e9e7e0"], Sepia: ["#f3e4c6", "#3b2a14"], Night: ["#120d08", "#d9a066"], Solarized: ["#fdf6e3", "#3f5a63"], "Solarized dark": ["#002b36", "#a9bbbc"],
  Green: ["#cfe8cf", "#12301a"], Rose: ["#f8dde2", "#3a1620"], "White on black": ["#000000", "#ffffff"], Custom: "custom",
};
export const tintName = () => { const name = prefs.get("reading-tint", "Original"); return Object.hasOwn(TINTS, name) ? name : "Original"; };
export function customTint() { // the values can come from a backup file
  const kept = prefs.get("reading-tint-custom", {}) ?? {}, hex = (value, other) => (/^#[0-9a-f]{6}$/i.test(value) ? value : other), number = (value, low, high) => (value >= low && value <= high ? Number(value) : 1);
  return { paper: hex(kept.paper, "#e8eef7"), ink: hex(kept.ink, "#14213a"), contrast: number(kept.contrast, 0.5, 2), brightness: number(kept.brightness, 0.4, 1.4) };
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
export const lightness = (hex) => { const [r, g, b] = rgb(hex); return 0.213 * r + 0.715 * g + 0.072 * b; };
/** The paper and ink colours now, or null for pages as they are. */
export function tintColours() {
  const tint = TINTS[tintName()], custom = customTint();
  return tint === "custom" ? [custom.paper, custom.ink] : tint;
}
export function tintMatrix(colours, contrast = 1, brightness = 1) {
  const [paper, ink] = (colours ?? ["#ffffff", "#000000"]).map(rgb);
  const dark = colours && lightness(colours[0]) < lightness(colours[1]);
  // Turning the colours by 180° first keeps red red after the reversal.
  const turn = dark ? [[-0.574, 1.430, 0.144], [0.426, 0.430, 0.144], [0.426, 1.430, -0.856]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  return [0, 1, 2].map((c) => {
    const span = paper[c] - ink[c];
    const k = span * contrast * brightness;
    return [...turn[c].map((v) => +(v * k).toFixed(4)), 0, +((ink[c] + span * (0.5 - 0.5 * contrast)) * brightness).toFixed(4)].join(" ");
  }).concat("0 0 0 1 0").join(" ");
}
let matrix = null;
export function applyTint() {
  const { contrast, brightness } = customTint(), colours = tintColours();
  const plain = !colours && contrast === 1 && brightness === 1;
  document.body.classList.toggle("rd-tinted", !plain);
  document.body.classList.toggle("rd-dark-pages", !!colours && lightness(colours[0]) < 0.35);
  if (plain) return;
  if (!matrix) {
    matrix = svg("feColorMatrix", { type: "matrix" });
    document.body.append(svg("svg", { width: 0, height: 0, "aria-hidden": "true", class: "rd-filter" }, svg("filter", { id: "rd-tint", "color-interpolation-filters": "sRGB", x: 0, y: 0, width: "100%", height: "100%" }, matrix)));
  }
  matrix.setAttribute("values", tintMatrix(colours, contrast, brightness));
}
export function setTint(name) { prefs.set("reading-tint", name); applyTint(); emit("state-change"); }

/* ---- Cropping: the pages overlap by their empty margins, and the zoom is set so that the text fills the width. */
const SIDES = ["top", "right", "bottom", "left"];
// view -> { margins: [top, right, bottom, left] in points, own: Map of page -> its margins, before: zoom, scale }
const crops = new WeakMap(), busy = new WeakSet();
export const isCropped = (view) => crops.has(view);
/** The empty margins of a picture, as parts of its size: [top, right, bottom, left]. null for an empty page. */
function emptyMargins(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height);
  let top = height, left = width, right = -1, bottom = -1;
  const base = [data[0], data[1], data[2]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (Math.abs(data[i] - base[0]) + Math.abs(data[i + 1] - base[1]) + Math.abs(data[i + 2] - base[2]) < 36) continue;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return right < 0 ? null : [top / height, 1 - (right + 1) / width, 1 - (bottom + 1) / height, left / width];
}
/** The same in points, with a little air left around the text. */
function inPoints(found, view, page) {
  const { width, height } = page.getViewport({ scale: 1, rotation: (page.rotate + view.viewer.pagesRotation) % 360 });
  return found && [height, width, height, width].map((length, i) => Math.round(Math.max(0, found[i] * length - 9)));
}
async function findMargins(view) {
  const { doc } = view, size = Math.min(doc.pages, 24), own = new Map();
  const pages = new Set([view.page, ...Array.from({ length: size }, (_, i) => 1 + Math.round((i * (doc.pages - 1)) / Math.max(1, size - 1)))]);
  await Promise.all([...pages].map(async (n) => {
    const page = await doc.pdf.getPage(n);
    const found = inPoints(emptyMargins(await renderPage(doc, n, { width: 200, rotation: view.viewer.pagesRotation })), view, page);
    if (found) own.set(n, found);
  }));
  // Covers and the few pages that are wider than the rest do not decide for all: they get margins of their own.
  const margins = SIDES.map((_, i) => {
    const all = [...own.values()].map((found) => found[i]).sort((a, b) => a - b), full = all.filter((m) => m < 4).length;
    return all[Math.max(full <= all.length * 0.34 ? full : 0, Math.floor(all.length * 0.15))] ?? 0;
  });
  return { margins, own };
}
/** A page with something in the margins of the others keeps that part. */
function dress(view, n) {
  const crop = crops.get(view), { div, pdfPage } = view.pageView(n);
  if (!crop.own.has(n)) {
    const canvas = div.querySelector(".canvasWrapper canvas");
    if (!canvas?.width || !pdfPage) return;
    const small = new OffscreenCanvas(200, Math.max(1, Math.round((200 * canvas.height) / canvas.width)));
    small.getContext("2d", { willReadFrequently: true }).drawImage(canvas, 0, 0, small.width, small.height);
    crop.own.set(n, inPoints(emptyMargins(small), view, pdfPage) ?? crop.margins);
  }
  const own = crop.own.get(n), wide = own[1] < crop.margins[1] || own[3] < crop.margins[3];
  SIDES.forEach((side, i) => { if (own[i] < crop.margins[i]) div.style.setProperty(`--rd-${side}`, own[i]); else div.style.removeProperty(`--rd-${side}`); });
  if (wide) centre(view);
}
/** Pages can be wider than the window. The text of the current one stays in the middle. */
function centre(view) {
  const { box } = view, { div } = view.pageView(view.page);
  if (box.scrollWidth <= box.clientWidth) return;
  const [, right, , left] = crops.get(view).margins, pt = view.viewer.currentScale * (96 / 72), at = div.getBoundingClientRect(), stage = box.getBoundingClientRect();
  const from = at.left + left * pt - stage.left, to = at.right - right * pt - stage.left;
  box.scrollLeft += to - from > box.clientWidth ? from - 12 : (from + to - box.clientWidth) / 2;
}
function fit(view) {
  const crop = crops.get(view);
  if (!crop || !view.box.clientWidth) return;
  if (crop.scale && Math.abs(view.viewer.currentScale - crop.scale) > 0.01) return; // the person has chosen another zoom
  const [, right, , left] = crop.margins;
  const { width, scale } = view.pageView(view.page).viewport;
  const wanted = (view.box.clientWidth - 24) / ((width / scale) - left - right); // CSS pixels per point
  view.viewer.currentScale = Math.min(8, Math.max(0.2, wanted / (96 / 72)));
  crop.scale = view.viewer.currentScale;
  centre(view);
}
export async function toggleCrop(view = app.view) {
  if (isCropped(view)) { const { before } = crops.get(view); uncrop(view); view.setZoom(before); return; }
  if (busy.has(view)) return;
  busy.add(view);
  let margins, own;
  try {
    if (layoutOf(view) !== "single") setLayout("single", view);
    ({ margins, own } = await findMargins(view));
  } catch (error) { if (view.closed) return; throw error; } finally { busy.delete(view); }
  if (view.closed || layoutOf(view) !== "single") return;
  if (margins.reduce((a, b) => a + b) < 24) return toast("These pages have no empty margins to crop.");
  const { viewer, page } = view, { style } = viewer.viewer;
  crops.set(view, { margins, own, before: viewer.currentScaleValue });
  SIDES.forEach((side, i) => style.setProperty(`--rd-${side}`, margins[i]));
  view.box.classList.add("rd-crop");
  for (const n of own.keys()) dress(view, n);
  // After a jump PDF.js shows the top edge of the paper, which is now hidden below the page before.
  view.cropJump ??= viewer._setCurrentPageNumber;
  viewer._setCurrentPageNumber = function (n, reset) {
    const done = view.cropJump.call(this, n, reset);
    if (done && reset && crops.has(view)) {
      const { margins: all, own: some } = crops.get(view);
      view.box.scrollTop += Math.min(all[0], some.get(n)?.[0] ?? all[0]) * viewer.currentScale * (96 / 72);
      centre(view);
    }
    return done;
  };
  // Cropping is not kept for the next time, so its zoom is not kept either.
  view.rememberPosition = function () {
    Object.getPrototypeOf(this).rememberPosition.call(this);
    if (crops.has(this)) Object.assign(this.doc.saved, { scale: crops.get(this).before, hash: null });
  };
  fit(view);
  viewer.currentPageNumber = page;
  emit("state-change");
}
function uncrop(view) {
  crops.delete(view);
  delete view.rememberPosition;
  for (const div of view.box.querySelectorAll(".page")) for (const side of SIDES) div.style.removeProperty(`--rd-${side}`);
  view.box.classList.remove("rd-crop");
  if (view.cropJump) { delete view.viewer._setCurrentPageNumber; view.cropJump = null; }
  emit("state-change");
}
export function watchCrop() {
  on("rotation-change", async ({ tab: { view } }) => { if (isCropped(view)) { const { before } = crops.get(view); uncrop(view); view.setZoom(before); await toggleCrop(view); } });
  on("page-render", ({ tab: { view }, page }) => { if (isCropped(view)) dress(view, page); });
  const refit = debounce(() => { for (const view of [app.view, app.split?.view]) if (view && isCropped(view)) fit(view); }, 150);
  addEventListener("resize", refit);
  for (const name of ["panel-change", "tabs-change"]) on(name, refit);
}
