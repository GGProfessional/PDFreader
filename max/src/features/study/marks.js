/* Small lines beside the scrollbar that show where in the document the matches are. */
import { $, app, clamp, debounce, el, found, goToHit, on } from "../../core/api.js";

const strip = el("canvas", { className: "study-marks", title: "Matches in this document. Click to go there." });
$("float").append(strip);
let places = [];
export function draw() {
  const { view } = app;
  const hits = view && found.doc === app.doc ? found.hits : [];
  strip.hidden = !hits.length;
  if (!hits.length) return;
  const { box } = view, stage = $("float").getBoundingClientRect(), here = box.getBoundingClientRect();
  const height = Math.round(box.clientHeight), ratio = devicePixelRatio || 1;
  Object.assign(strip.style, { left: `${here.left - stage.left + box.clientWidth - 9}px`, height: `${height}px` });
  strip.width = 8 * ratio;
  strip.height = height * ratio;
  const context = strip.getContext("2d");
  const style = getComputedStyle(document.documentElement);
  const colour = "#ff8a1f";
  places = [];
  let page = 0, top = 0, tall = 0, length = 1, last = -1;
  const total = box.scrollHeight;
  context.fillStyle = colour;
  for (const [i, hit] of hits.entries()) {
    if (hit.page !== page) { page = hit.page; const { div } = view.pageView(page); top = div.offsetTop; tall = div.offsetHeight; length = view.doc.index.pages[page - 1]?.length || 1; }
    const y = Math.round(((top + (hit.start / length) * tall) / total) * height * ratio);
    if (y === last) continue;
    last = y;
    places.push([y / ratio, i]);
    context.fillRect(0, y, 8 * ratio, Math.max(1, 1.5 * ratio));
  }
  const now = hits[found.at];
  if (now) {
    const { div } = view.pageView(now.page);
    const y = ((div.offsetTop + (now.start / (view.doc.index.pages[now.page - 1]?.length || 1)) * div.offsetHeight) / total) * height * ratio;
    context.fillStyle = style.getPropertyValue("--ink");
    context.fillRect(0, y - 1.5 * ratio, 8 * ratio, 4 * ratio);
  }
}
strip.onclick = (e) => {
  const y = clamp(e.clientY - strip.getBoundingClientRect().top, 0, strip.clientHeight);
  const nearest = places.reduce((best, place) => (Math.abs(place[0] - y) < Math.abs(best[0] - y) ? place : best), places[0]);
  if (nearest) goToHit(nearest[1]);
};
const soon = debounce(draw, 30);
for (const name of ["find-change", "scale-change", "rotation-change", "tabs-change", "tab-change", "theme-change"]) on(name, soon);
new ResizeObserver(soon).observe($("float"));
