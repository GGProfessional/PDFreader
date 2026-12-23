/* The controller window: a drawing that lights up, and what each button does. */
import { dialog, el, prefs, svg } from "../../core/api.js";
import { commandSelect } from "./edit.js";
import { connected, isRunning, start, watch } from "./pad.js";
import { PAD, padMap } from "./util.js";

const NAMES = { 0: "A (cross)", 1: "B (circle)", 2: "X (square)", 3: "Y (triangle)", 4: "Left shoulder", 5: "Right shoulder", 8: "View (share)", 9: "Menu (options)", 10: "Press the left stick", 11: "Press the right stick", 12: "Pad up", 13: "Pad down", 14: "Pad left", 15: "Pad right" };
const ORDER = [0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 8, 9, 10, 11];

function drawing() {
  const parts = {}, part = (i, node) => { node.classList.add("control-pad-part"); (parts[i] ??= []).push(node); return node; };
  const word = (x, y, text, more = {}) => { const node = svg("text", { x, y, "text-anchor": "middle", ...more }); node.textContent = text; return node; };
  const round = (i, x, y, r, text) => [part(i, svg("circle", { cx: x, cy: y, r })), ...(text ? [word(x, y + 4.5, text)] : [])];
  const sticks = [[10, 118, 128], [11, 242, 178]].map(([i, x, y]) => { const top = part(i, svg("circle", { cx: x, cy: y, r: 17 })); return { x, y, top, ring: svg("circle", { cx: x, cy: y, r: 26, class: "control-pad-line" }) }; });
  const node = svg("svg", { viewBox: "0 0 380 270", role: "img", "aria-label": "Drawing of a game controller", class: "control-pad-svg" },
    part(6, svg("path", { d: "M88 44c2-20 12-30 26-30s20 8 21 28z" })), word(112, 37, "Zoom out", { class: "control-small" }), part(7, svg("path", { d: "M292 44c-2-20-12-30-26-30s-20 8-21 28z" })), word(268, 37, "Zoom in", { class: "control-small" }),
    part(4, svg("path", { d: "M74 66c8-14 22-18 40-18h32v14H112c-14 0-26 2-34 10z" })), part(5, svg("path", { d: "M306 66c-8-14-22-18-40-18h-32v14h34c14 0 26 2 34 10z" })),
    svg("path", { class: "control-pad-line", d: "M112 68h156c40 0 58 22 70 66l16 66c8 36-28 54-52 26l-26-30H104l-26 30c-24 28-60 10-52-26l16-66c12-44 30-66 70-66z" }),
    ...sticks.flatMap(({ ring, top }) => [ring, top]),
    part(12, svg("path", { d: "M130 152h16v16h-16z" })), part(13, svg("path", { d: "M130 188h16v16h-16z" })), part(14, svg("path", { d: "M112 170h16v16h-16z" })), part(15, svg("path", { d: "M148 170h16v16h-16z" })),
    ...round(3, 272, 102, 11, "Y"), ...round(2, 250, 124, 11, "X"), ...round(1, 294, 124, 11, "B"), ...round(0, 272, 146, 11, "A"),
    ...round(8, 170, 112, 7), ...round(9, 210, 112, 7));
  return { node, parts, sticks };
}
export async function open() {
  const { node, parts, sticks } = drawing();
  const status = el("p", { className: "note", role: "status" });
  const tell = (name) => { const text = name ? `Connected: ${name.replace(/\s*\(.*$/, "").slice(0, 60)}. Press a button to see it light up.` : "No controller yet. Plug it in or pair it with Windows, then press any button on it."; if (status.textContent !== text) status.textContent = text; };
  tell(connected()[0]?.id);
  start();
  const list = el("div", { className: "control-list" });
  const map = padMap(), rows = {};
  const draw = () => list.replaceChildren(...ORDER.map((i) => (rows[i] = el("label", { className: "control-row" }, el("span", { textContent: NAMES[i] }), commandSelect(map[i], (id) => { map[i] = id; prefs.set("control-pad-buttons", map); })))));
  draw();
  const stop = watch((now) => {
    tell(now?.name);
    for (const [i, nodes] of Object.entries(parts)) { const value = now?.buttons[i] ?? 0; for (const part of nodes) part.classList.toggle("on", value > 0.1); rows[i]?.classList.toggle("on", value > 0.5); }
    sticks.forEach(({ top, x, y }, i) => { top.setAttribute("cx", x + (now?.axes[i * 2] ?? 0) * 9); top.setAttribute("cy", y + (now?.axes[i * 2 + 1] ?? 0) * 9); });
  });
  await dialog({ title: "Game controller", wide: true, className: "control-pad-box", body: [status,
    el("div", { className: "control-pad-top" }, node, el("ul", { className: "control-tips" }, ...["Left stick: scroll. Right stick: scroll slowly.", "Triggers: zoom out and in.", "In the tool wheel: point with the left stick, then let go or press A.", "While presenting: the shoulder buttons turn the pages, B stops.", "In menus and windows: move with the pad, A chooses, B closes."].map((text) => el("li", { textContent: text })))), list],
  actions: [["Reset", () => { Object.assign(map, PAD); prefs.set("control-pad-buttons", null); draw(); }], ["Done", true, { primary: true }]] });
  stop();
  if (!isRunning()) tell();
}
