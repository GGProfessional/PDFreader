/* Mouse gestures: strokes to the left, right, up and down, with a trail. */
import { el, getCommand, svg } from "../../core/api.js";
import { ARROWS, canRun, gestureMap } from "./util.js";

const STEP = 22; // how far the pointer has to go before a direction counts
let now = null;
export const state = () => now && { path: now.path };
export function start(x, y) {
  cancel();
  const under = svg("polyline", { class: "control-trail-under" }), line = svg("polyline", { class: "control-trail" });
  const label = el("div", { className: "control-gesture-name", role: "status" });
  const node = el("div", { className: "control-gesture" }, svg("svg", { "aria-hidden": "true" }, under, line), label);
  document.body.append(node);
  now = { node, under, line, label, points: [[x, y]], path: "", x, y, map: gestureMap() };
}
export function move(x, y) {
  if (!now) return;
  now.points.push([x, y]);
  const points = now.points.map((p) => p.join(",")).join(" ");
  now.line.setAttribute("points", points);
  now.under.setAttribute("points", points);
  const dx = x - now.x, dy = y - now.y;
  if (Math.hypot(dx, dy) < STEP) return;
  Object.assign(now, { x, y });
  const flat = Math.abs(dx), steep = Math.abs(dy);
  if (Math.max(flat, steep) < 1.5 * Math.min(flat, steep)) return; // slanted: not clear yet
  const way = flat > steep ? (dx < 0 ? "L" : "R") : dy < 0 ? "U" : "D";
  if (now.path.at(-1) === way) return;
  now.path += way;
  const id = now.map[now.path], item = getCommand(id);
  now.label.replaceChildren(el("b", { textContent: [...now.path].slice(-6).map((c) => ARROWS[c]).join(" ") }), el("span", { textContent: !item ? "No command" : canRun(id) ? item.title : `${item.title} (not possible right now)` }));
  now.label.classList.toggle("control-off", !item || !canRun(id));
}
export function cancel() { now?.node.remove(); now = null; }
/** Ends the stroke and gives the command for it, or null. */
export function end() {
  if (!now) return null;
  const id = now.map[now.path];
  cancel();
  return id && getCommand(id) ? id : null;
}
addEventListener("keydown", (e) => { if (now && e.key === "Escape") { cancel(); e.stopImmediatePropagation(); e.preventDefault(); } }, true);
