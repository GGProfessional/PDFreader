/*
 * Panels beside the pages.
 * panel({ id, title, icon, side, order, when, mount(root), show(root), hide() })
 *   side  "left" or "right"; when "doc" (default) or "always"
 *   mount is called once, the first time the panel opens; it may be async (load your code there). show is called after every opening.
 */
import { app } from "./docs.js";
import { on, emit } from "./bus.js";
import { $, clamp, el, icon, iconButton } from "./dom.js";
import { command, getCommand, keysOf } from "./commands.js";
import { prefs } from "./store.js";
import { arrowKeys } from "./ui.js";

const all = new Map();
const open = { left: null, right: null };
const dock = { left: $("dock-left"), right: $("dock-right") };

for (const side of ["left", "right"]) {
  const grip = el("div", { className: "grip", role: "separator", tabIndex: 0, title: "Drag, or use the arrow keys, to change the width", "aria-orientation": "vertical", "aria-label": "Change width", "aria-valuemin": 200 });
  let now = 0;
  const setWidth = (width) => {
    const most = Math.max(200, Math.round(innerWidth * 0.55));
    now = Math.round(clamp(width, 200, most));
    dock[side].style.setProperty("--width", `${now}px`);
    grip.setAttribute("aria-valuenow", now);
    grip.setAttribute("aria-valuemax", most);
  };
  setWidth(prefs.get(`dock-${side}`, side === "left" ? 250 : 350));
  addEventListener("resize", () => setWidth(prefs.get(`dock-${side}`, side === "left" ? 250 : 350)));
  grip.onkeydown = (e) => {
    const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    setWidth(now + (side === "left" ? step : -step));
    prefs.set(`dock-${side}`, now);
  };
  grip.onpointerdown = (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const box = dock[side].getBoundingClientRect();
    let width;
    grip.onpointermove = (move) => { width = side === "left" ? move.clientX - box.left : box.right - move.clientX; setWidth(width); };
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null; if (width) prefs.set(`dock-${side}`, width); };
  };
  dock[side].append(el("header", {}, el("h2"), iconButton("close", "Close panel", () => closePanel(side))), el("div", { className: "panels" }), grip);
}

export function panel(...items) {
  for (const item of items) {
    all.set(item.id, { side: "left", when: "doc", order: 50, ...item });
    command({ id: `panel-${item.id}`, title: `Show ${item.title.toLowerCase()}`, label: item.title, group: "Panels", icon: item.icon, keys: item.keys, when: item.when ?? "doc", keywords: item.keywords, checked: () => isOpen(item.id), quiet: true, run: () => togglePanel(item.id), ribbon: item.ribbon, order: item.ribbonOrder });
  }
  drawRail();
}
export const isOpen = (id) => { const item = all.get(id); return !!item && open[item.side] === item && !dock[item.side].hidden; };
export async function openPanel(id, { remember = true } = {}) {
  const item = all.get(id);
  if (!item || (item.when === "doc" && !app.tab)) return null;
  const { side } = item;
  if (open[side] && open[side] !== item) open[side].hide?.();
  open[side] = item;
  const box = dock[side];
  box.hidden = false;
  box.querySelector("h2").textContent = item.title;
  if (!item.root) { item.root = el("div", { className: `panel panel-${id}` }); box.querySelector(".panels").append(item.root); item.mounted = Promise.resolve(item.mount?.(item.root)); }
  for (const other of all.values()) if (other.root && other.side === side) other.root.hidden = other !== item;
  if (remember) prefs.set(`open-${side}`, id);
  drawRail();
  emit("panel-change", { id, open: true });
  try { await item.mounted; } catch (error) { console.error(error); item.root.replaceChildren(el("p", { className: "empty", textContent: "This panel could not be opened." })); }
  if (isOpen(id)) item.show?.(item.root);
  return item.root;
}
export function closePanel(side, { remember = true } = {}) {
  const item = open[side];
  if (!item) return;
  open[side] = null;
  dock[side].hidden = true;
  item.hide?.();
  if (remember) prefs.set(`open-${side}`, null);
  drawRail();
  emit("panel-change", { id: item.id, open: false });
  if (!$("rail").contains(document.activeElement)) app.view?.focus();
}
export const togglePanel = (id) => (isOpen(id) ? closePanel(all.get(id).side) : openPanel(id));

function drawRail() {
  const list = [...all.values()].sort((a, b) => a.order - b.order);
  const held = $("rail").contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
  const key = (item) => keysOf(getCommand(`panel-${item.id}`))[0];
  const button = (item) => el("button", { className: "icon", dataset: { panel: item.id }, title: item.title + (key(item) ? ` (${key(item)})` : ""), "aria-label": item.title, "aria-pressed": isOpen(item.id), disabled: item.when === "doc" && !app.tab, onclick: () => togglePanel(item.id) }, icon(item.icon));
  $("rail").replaceChildren(...list.filter((i) => i.side === "left").map(button), el("i"), ...list.filter((i) => i.side === "right").map(button));
  if (held) [...$("rail").querySelectorAll("button")].find((node) => node.getAttribute("aria-label") === held)?.focus();
}
on("tab-change", ({ tab, before }) => {
  if (!tab) for (const side of ["left", "right"]) if (open[side]?.when === "doc") closePanel(side, { remember: false });
  if (tab && !before) for (const side of ["left", "right"]) { const id = prefs.get(`open-${side}`, null); if (id && !open[side] && innerWidth > 900) openPanel(id, { remember: false }); }
  drawRail();
  if (tab) for (const side of ["left", "right"]) if (open[side]) openPanel(open[side].id, { remember: false });
});

arrowKeys($("rail"), "button", { before: "ArrowUp", after: "ArrowDown" });
on("commands-change", () => queueMicrotask(drawRail)); // the shortcuts in the hints
