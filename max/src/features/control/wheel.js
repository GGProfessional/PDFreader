/* The tool wheel: eight commands around the pointer. */
import { app, clamp, el, getCommand, icon, iconButton, runCommand, svg } from "../../core/api.js";
import { canRun, nameOf, runAt, wheelSlots } from "./util.js";

const OUT = 150, IN = 47, SPACE = 8;
let now = null; // { node, slots, x, y (where it began), cx, cy (its middle), held (a button or key is down), picked, left (a slot was picked before), ... }
export const isOpen = () => !!now;
export const state = () => now && { picked: now.picked, held: now.held, slots: now.slots };

const point = (angle, r) => [Math.sin(angle) * r, -Math.cos(angle) * r];
function slice(i) {
  const a = ((i - 0.5) * Math.PI) / 4 + 0.012, b = ((i + 0.5) * Math.PI) / 4 - 0.012;
  const [p, q, r, s] = [point(a, OUT), point(b, OUT), point(b, IN + 4), point(a, IN + 4)].map((pair) => pair.map((n) => n.toFixed(2)).join(" "));
  return `M${p}A${OUT} ${OUT} 0 0 1 ${q}L${r}A${IN + 4} ${IN + 4} 0 0 0 ${s}Z`;
}
export function toggle(options) { if (now) close(); else open(options); }
export function open({ x, y, held = false, key = false }) {
  close();
  const slots = wheelSlots();
  const cx = clamp(x, OUT + SPACE, Math.max(OUT + SPACE, innerWidth - OUT - SPACE)), cy = clamp(y, OUT + SPACE, Math.max(OUT + SPACE, innerHeight - OUT - SPACE));
  const parts = slots.map((_, i) => svg("path", { d: slice(i) }));
  const buttons = slots.map((id, i) => {
    const item = getCommand(id), [dx, dy] = point((i * Math.PI) / 4, (OUT + IN) / 2 + 3);
    return el("button", { className: `control-slot${id && !canRun(id) ? " control-off" : ""}`, role: "menuitem", tabIndex: i ? -1 : 0, "aria-label": item ? `${item.title}${canRun(id) ? "" : " (not possible right now)"}` : "Empty. Choose a command", style: { left: `${OUT + dx}px`, top: `${OUT + dy}px` },
      onfocus: () => { if (now && !now.held) pick(i); }, onclick: (e) => { e.stopPropagation(); choose(i); } }, icon(item ? item.icon ?? "star" : "plus"), el("span", { textContent: item ? nameOf(id) : "Empty" }));
  });
  const edit = iconButton("settings", "Change the tool wheel", (e) => { e.stopPropagation(); close(); runCommand("control-wheel-edit"); });
  const hub = el("div", { className: "control-hub" }, el("span"), edit);
  const wheel = el("div", { className: "control-wheel", role: "menu", "aria-label": "Tool wheel", tabIndex: -1, style: { left: `${cx - OUT}px`, top: `${cy - OUT}px` } }, svg("svg", { viewBox: `${-OUT} ${-OUT} ${OUT * 2} ${OUT * 2}`, "aria-hidden": "true" }, ...parts), ...buttons, hub);
  const node = el("div", { className: "control-cover" }, wheel);
  now = { node, wheel, slots, x, y, cx, cy, held: held || key, key, picked: -1, left: false, buttons, parts, hub };
  if (!held) { // the right button already sends its moves here
    node.onpointermove = (e) => move(e.clientX, e.clientY);
  }
  node.onclick = (e) => { if (now?.picked >= 0) choose(now.picked); else if (!e.target.closest(".control-hub")) close(); };
  node.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); close(); };
  document.body.append(node);
  if (!held) wheel.focus({ preventScroll: true });
}
export function close() {
  if (!now) return;
  const { node } = now;
  now = null;
  const had = node.contains(document.activeElement);
  node.remove();
  if (had) app.view?.focus();
}
export function pick(i) {
  if (!now || now.picked === i) return;
  now.picked = i;
  if (i >= 0) now.left = true;
  now.parts.forEach((part, k) => part.classList.toggle("on", k === i));
  now.buttons.forEach((button, k) => button.classList.toggle("on", k === i));
  const id = i < 0 ? "" : now.slots[i];
  now.hub.firstChild.textContent = i < 0 ? "" : !getCommand(id) ? "Choose a command" : getCommand(id).label || getCommand(id).title;
  now.hub.classList.toggle("control-named", i >= 0);
}
/** While a button is held, the direction counts from where the drag began, also when the wheel had to move away from an edge. */
export function move(x, y) {
  if (!now) return;
  const dx = x - (now.held ? now.x : now.cx), dy = y - (now.held ? now.y : now.cy), far = Math.hypot(dx, dy);
  if (far < (now.held ? 26 : IN) || (!now.held && far > OUT + 40)) return pick(-1);
  aim(Math.atan2(dx, -dy));
}
export const aim = (angle) => pick((Math.round(angle / (Math.PI / 4)) + 8) % 8);
/** The button or key went up: over a slot it runs, back in the middle it closes, and without any move the wheel stays for a click. */
export function release() {
  if (!now) return;
  if (now.picked >= 0) return choose(now.picked);
  if (now.left) return close();
  now.held = false;
  now.node.onpointermove ??= (e) => move(e.clientX, e.clientY);
  now.wheel.focus({ preventScroll: true });
}
export function choose(i = now?.picked ?? -1) {
  if (!now || i < 0) return;
  const id = now.slots[i], { cx, cy } = now;
  close();
  if (getCommand(id)) runAt(id, cx, cy); else runCommand("control-wheel-edit");
}

addEventListener("keydown", (e) => {
  if (!now) return;
  if (["Control", "Shift", "Alt", "Meta", "Tab"].includes(e.key)) return;
  e.stopImmediatePropagation();
  const go = (i) => { now.held = false; now.buttons[i].focus(); pick(i); };
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (e.key === "Escape") close();
  else if (step) go(now.picked < 0 ? { ArrowUp: 0, ArrowRight: 2, ArrowDown: 4, ArrowLeft: 6 }[e.key] : (now.picked + step + 8) % 8); // the first arrow points, the next ones go round
  else if (/^[1-8]$/.test(e.key)) choose(Number(e.key) - 1);
  else if (e.key === "Enter" || e.key === " ") { if (e.target.closest?.(".control-hub")) return; choose(); }
  else if (!e.repeat) close();
  e.preventDefault();
}, true);
addEventListener("keyup", () => { if (now?.key && now.held) { now.key = false; release(); } }, true);
addEventListener("blur", close);
