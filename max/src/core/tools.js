/*
 * Page tools take over the pointer on the pages: a pen, a shape, a snip. One is active at a time; Esc puts it down.
 * tool({ id, cursor, down(point, event), move(point, event), up(point, event), hover, start(), stop() })
 *   point: { page, x, y, view, pageView } in PDF units, on the page where the drag started. down may return false to let the click through.
 */
import { emit } from "./bus.js";
import { $ } from "./dom.js";

const all = new Map();
export const tool = (item) => all.set(item.id, item);
let active = null, drag = null;
export const activeTool = () => active?.id ?? null;
export function setTool(id) {
  const next = id && active?.id !== id ? all.get(id) : null; // choosing the active tool again puts it down
  active?.stop?.();
  active = next;
  drag = null;
  document.body.classList.toggle("has-tool", !!active);
  $("views").style.cursor = active?.cursor ?? "";
  $("views").dataset.tool = active?.id ?? "";
  if (active) getSelection().removeAllRanges();
  active?.start?.();
  emit("tool-change", active?.id ?? null);
  emit("state-change");
}
const views = $("views");
views.addEventListener("pointerdown", (e) => {
  if (!active || e.button !== 0 || !e.isPrimary) return;
  const view = e.target.closest(".view-box")?.view;
  const point = view?.pointAt(e);
  if (!point || active.down?.(point, e) === false) return;
  e.preventDefault();
  e.stopPropagation();
  drag = { view, page: point.page };
  views.setPointerCapture(e.pointerId);
}, true);
views.addEventListener("pointermove", (e) => {
  if (!active) return;
  if (!drag) { if (active.hover) { const point = e.target.closest?.(".view-box")?.view.pointAt(e); if (point) active.hover(point, e); } return; }
  e.stopPropagation();
  for (const step of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) active.move?.(drag.view.pointOn(drag.page, step.clientX, step.clientY), step);
}, true);
for (const name of ["pointerup", "pointercancel"]) views.addEventListener(name, (e) => {
  if (!drag) return;
  const { view, page } = drag;
  drag = null;
  e.stopPropagation();
  active?.up?.(view.pointOn(page, e.clientX, e.clientY), e);
}, true);
views.addEventListener("mousedown", (e) => { if (drag) e.preventDefault(); }, true); // otherwise dragging a tool also selects text
views.addEventListener("click", (e) => { if (active && !active.passClicks) { e.preventDefault(); e.stopPropagation(); } }, true);
