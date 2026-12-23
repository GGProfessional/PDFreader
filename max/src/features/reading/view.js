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
export const tintName = () => { const name = prefs.get("reading-tint", "Original"); return name in TINTS ? name : "Original"; };
export const customTint = () => ({ paper: "#e8eef7", ink: "#14213a", contrast: 1, brightness: 1, ...prefs.get("reading-tint-custom", {}) });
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
const crops = new WeakMap(); // view -> { margins: [top, right, bottom, left] in points, before }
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
async function findMargins(view) {
  const { doc } = view, count = Math.min(doc.pages, 24);
  const pages = new Set([view.page, ...Array.from({ length: count }, (_, i) => 1 + Math.round((i * (doc.pages - 1)) / Math.max(1, count - 1)))]);
  const margins = [Infinity, Infinity, Infinity, Infinity];
  await Promise.all([...pages].map(async (n) => {
    const page = await doc.pdf.getPage(n), rotation = view.viewer.pagesRotation;
    const size = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    const found = emptyMargins(await renderPage(doc, n, { width: 200, rotation }));
    if (!found) return;
    [size.height, size.width, size.height, size.width].forEach((length, i) => { margins[i] = Math.min(margins[i], Math.max(0, found[i] * length - 9)); });
  }));
  return margins.map((m) => (Number.isFinite(m) ? Math.round(m) : 0));
}
function fit(view) {
  const crop = crops.get(view);
  if (!crop) return;
  const [, right, , left] = crop.margins;
  const { width, scale } = view.pageView(view.page).viewport;
  const wanted = (view.box.clientWidth - 24) / ((width / scale) - left - right); // CSS pixels per point
  view.viewer.currentScale = Math.min(8, Math.max(0.2, wanted / (96 / 72)));
}
export async function toggleCrop(view = app.view) {
  if (isCropped(view)) { const { before } = crops.get(view); uncrop(view); view.setZoom(before); return; }
  if (layoutOf(view) !== "single") setLayout("single", view);
  const margins = await findMargins(view);
  if (view.closed) return;
  if (margins.reduce((a, b) => a + b) < 24) return toast("These pages have no empty margins to crop.");
  const { viewer, page } = view, { style } = viewer.viewer;
  crops.set(view, { margins, before: viewer.currentScaleValue });
  ["top", "right", "bottom", "left"].forEach((side, i) => style.setProperty(`--rd-${side}`, margins[i]));
  view.box.classList.add("rd-crop");
  // After a jump PDF.js shows the top edge of the paper, which is now hidden below the page before.
  view.cropJump ??= viewer._setCurrentPageNumber;
  viewer._setCurrentPageNumber = function (n, reset) {
    const done = view.cropJump.call(this, n, reset);
    if (done && reset && crops.has(view)) view.box.scrollTop += crops.get(view).margins[0] * viewer.currentScale * (96 / 72);
    return done;
  };
  fit(view);
  viewer.currentPageNumber = page;
  emit("state-change");
}
function uncrop(view) {
  crops.delete(view);
  view.box.classList.remove("rd-crop");
  if (view.cropJump) { delete view.viewer._setCurrentPageNumber; view.cropJump = null; }
  emit("state-change");
}
export function watchCrop() {
  on("rotation-change", async ({ tab: { view } }) => { if (isCropped(view)) { const { before } = crops.get(view); uncrop(view); view.setZoom(before); await toggleCrop(view); } });
  const refit = debounce(() => { for (const view of [app.view, app.split?.view]) if (view && isCropped(view)) fit(view); }, 150);
  addEventListener("resize", refit);
  for (const name of ["panel-change", "tabs-change"]) on(name, refit);
}
