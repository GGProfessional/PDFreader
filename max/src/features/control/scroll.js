/* Gliding mouse wheel, and pages that snap into place. Loaded only when one of them is on. */
import { $ } from "../../core/api.js";
import { glide, moving } from "./motion.js";

const views = $("views"), now = { smooth: 0, magnet: "off" };
let last = -1e9, held = false;
function wheel(e) {
  last = performance.now();
  const box = e.target.closest?.(".view-box");
  if (!box || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
  // Touchpads send many small steps and glide by themselves.
  if (e.deltaMode === 0 && Math.max(Math.abs(e.deltaX), Math.abs(e.deltaY)) < 40) return;
  const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? box.clientHeight : 1, turned = e.shiftKey && !e.deltaX;
  e.preventDefault();
  glide(box, (turned ? e.deltaY : e.deltaX) * unit, (turned ? 0 : e.deltaY) * unit, 40 + now.smooth * 32);
}
export function setScroll({ smooth, magnet }) {
  now.magnet = magnet;
  if (smooth > 0 !== now.smooth > 0) { if (smooth > 0) views.addEventListener("wheel", wheel, { passive: false }); else views.removeEventListener("wheel", wheel); }
  now.smooth = Number(smooth) || 0;
}
views.addEventListener("wheel", () => { last = performance.now(); }, { passive: true, capture: true });
addEventListener("keydown", (e) => { if (/^(Arrow|Page| $)/.test(e.key)) last = performance.now(); }, true);
addEventListener("pointerdown", () => { held = true; }, true);
for (const name of ["pointerup", "pointercancel"]) addEventListener(name, () => { held = false; last = performance.now(); }, true);

/* Only after the person scrolled: not after a search or a link, and not while the page scrolls by itself. */
views.addEventListener("scrollend", (e) => {
  const box = e.target, view = box.view;
  if (now.magnet === "off" || !view || held || moving(box) || performance.now() - last > 1600) return;
  if (view.viewer.scrollMode === 1 || view.viewer.scrollMode === 3) return;
  const top = box.getBoundingClientRect().top, height = box.clientHeight;
  let best = Infinity;
  for (const { div } of view.viewer.getCachedPageViews()) {
    const off = div.getBoundingClientRect().top + div.clientTop - top;
    if (Math.abs(off) < Math.abs(best)) best = off;
  }
  if (Math.abs(best) > 2 && Math.abs(best) < height * (now.magnet === "strong" ? 0.4 : 0.14)) { last = -1e9; glide(box, 0, best, 85); }
}, { capture: true });
