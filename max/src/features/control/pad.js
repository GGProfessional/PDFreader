/* A game controller. It is only asked for its buttons while one is connected. */
import { $, app, clamp, closeMenu, getCommand, getSetting, runCommand, setTool, activeTool, toast } from "../../core/api.js";
import { halt, nudge } from "./motion.js";
import { padMap, runAt } from "./util.js";
import * as wheel from "./wheel.js";

let running = false, last = 0, zoom = 1, greeted = false;
const before = new Map(); // controller -> what was pressed at the last look, and since when
const watchers = new Set();
/** For the help window: fn({ buttons: [0..1], axes, name }) at every look. */
export function watch(fn) { watchers.add(fn); return () => watchers.delete(fn); }
export const isRunning = () => running;
export const connected = () => (navigator.getGamepads?.() ?? []).filter((pad) => pad?.connected);

export function start() {
  if (running || !connected().length) return;
  running = true;
  last = performance.now();
  requestAnimationFrame(tick);
  if (!greeted) { greeted = true; toast("Game controller connected", { action: ["What the buttons do", () => runCommand("control-pad")] }); }
}
function tick(now) {
  const pads = connected();
  if (!pads.length) { running = false; before.clear(); for (const fn of watchers) fn(null); return; }
  const dt = Math.min(50, now - last);
  last = now;
  if (document.hasFocus()) for (const pad of pads) { try { read(pad, dt, now); } catch (error) { console.error(error); } } else before.clear();
  requestAnimationFrame(tick);
}
const REST = 0.16; // sticks never come back to exactly 0
const bend = (x, y) => { const size = Math.hypot(x, y); if (!(size > REST)) return [0, 0]; const k = (Math.min(1, (size - REST) / (1 - REST)) ** 1.8) / size; return [x * k, y * k]; };
const REPEAT = new Set(["page-next", "page-previous", "scroll-up", "scroll-down"]);
const press = (key) => { const target = document.activeElement ?? document.body; for (const type of ["keydown", "keyup"]) target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true })); };

function read(pad, dt, now) {
  const buttons = pad.buttons.map((button) => (button.pressed ? Math.max(button.value, 1) : button.value)), axes = [...pad.axes];
  const known = before.get(pad.index) ?? { down: buttons.map((value) => value > 0.5), since: [], opener: -1 };
  const down = buttons.map((value) => value > 0.5);
  const hit = down.map((is, i) => is && !known.down[i]), up = down.map((is, i) => !is && known.down[i]);
  hit.forEach((is, i) => { if (is) known.since[i] = now; });
  before.set(pad.index, Object.assign(known, { down }));
  for (const fn of watchers) fn({ buttons, axes, name: pad.id });
  const [lx, ly] = bend(axes[0] ?? 0, axes[1] ?? 0), [rx, ry] = bend(axes[2] ?? 0, axes[3] ?? 0);

  if (wheel.isOpen()) {
    if (Math.hypot(axes[0], axes[1]) > 0.5) wheel.aim(Math.atan2(axes[0], -axes[1]));
    if (hit[1]) wheel.close(); else if (hit[0] || (up[known.opener] && wheel.state().picked >= 0)) wheel.choose();
    if (!wheel.isOpen()) known.opener = -1;
    return;
  }
  const box = document.querySelector("dialog[open]");
  const arrows = () => { for (const [i, key] of [[12, "ArrowUp"], [13, "ArrowDown"], [14, "ArrowLeft"], [15, "ArrowRight"]]) if (hit[i]) press(key); };
  if (box) {
    if (hit[1] || (hit[8] && box.classList.contains("control-pad-box"))) return box.close();
    if (box.classList.contains("control-pad-box")) return; // there, buttons only light up
    const way = hit[12] || hit[14] ? -1 : hit[13] || hit[15] ? 1 : 0;
    if (way) { const all = [...box.querySelectorAll("button, input, select, textarea, a[href]")].filter((node) => !node.disabled && node.offsetParent); all.at((all.indexOf(document.activeElement) + way) % all.length)?.focus(); }
    if (hit[0]) document.activeElement?.click();
    return;
  }
  if (document.querySelector(".overlay")) { // presenting, the 3D book and so on listen to keys
    arrows();
    if (hit[5]) press("ArrowRight");
    if (hit[4]) press("ArrowLeft");
    if (hit[0]) press("Enter");
    if (hit[1]) press("Escape");
    return;
  }
  if (!$("menu").hidden) {
    arrows();
    if (hit[0]) document.activeElement?.click();
    if (hit[1]) closeMenu(true);
    return;
  }

  const map = padMap(), { view } = app;
  for (const [i, id] of Object.entries(map)) {
    const held = down[i] && REPEAT.has(id) && now - known.since[i] > 420;
    if (held) known.since[i] = now - 420 + 130;
    if (!hit[i] && !held) continue;
    if (i === "1" && activeTool()) { setTool(null); continue; }
    if (!getCommand(id)) continue;
    const at = (view?.box ?? document.body).getBoundingClientRect();
    if (id === "control-wheel") { if (view) { wheel.open({ x: at.left + at.width / 2, y: at.top + at.height / 2 }); known.opener = Number(i); } } else runAt(id, at.left + at.width / 2 - 100, at.top + 80);
  }
  if (!view) return;
  const speed = getSetting("control-pad-speed") * 0.42; // pixels a millisecond with the stick all the way
  const dx = (lx + rx * 0.3) * speed * dt, dy = (ly + ry * 0.3) * speed * dt;
  if (dx || dy) { halt(view.box); nudge(view.box, dx, dy); }
  const pull = (buttons[7] ?? 0) - (buttons[6] ?? 0);
  if (Math.abs(pull) > 0.08) {
    zoom *= Math.exp(pull * dt * 0.0016);
    const { viewer } = view, scale = viewer.currentScale, next = clamp(scale * zoom, 0.1, 10);
    if (Math.abs(next - scale) >= 0.01) { // scales have two decimals
      const at = view.box.getBoundingClientRect();
      viewer.updateScale({ scaleFactor: next / scale, origin: [at.left + at.width / 2, at.top + at.height / 2], drawingDelay: 250 });
      zoom = 1;
    }
  } else zoom = 1;
}
