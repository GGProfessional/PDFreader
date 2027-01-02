/* A text cursor on the page, moved with the keyboard. Shift selects. */
import { $, app, el, emit, on, statusItem, toast } from "../../core/api.js";
import { keysBelongElsewhere } from "./util.js";

let state = null; // set while it is on
let view = null, page = 0, at = 0, anchor = null, goal = null, waiting = false;
const mark = el("div", { className: "control-caret", hidden: true, "aria-hidden": "true" });
$("float").append(mark);
const sign = statusItem({ id: "control-caret", side: "left", title: "Arrow keys move the text cursor, Shift selects. Click or press F7 to stop.", run: () => stop() });

/** The text of a drawn page as one line of positions: every end of line counts as one. */
function read(n) {
  const layer = view.pageView(n)?.div.querySelector(".textLayer");
  if (!layer) return null;
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), nodes = [];
  let text = "";
  for (let node; (node = walker.nextNode());) {
    if (node.nodeType === 3) { if (node.length) { nodes.push({ node, start: text.length }); text += node.data; } } else if (node.tagName === "BR" && text && !text.endsWith("\n")) text += "\n";
  }
  return nodes.length && text.trim() ? { nodes, text: text.replace(/\n$/, "") } : null;
}
/** Waits until a page is drawn. */
async function ready(n) {
  for (const end = performance.now() + 2500; performance.now() < end && view && !view.closed;) {
    if (view.pageView(n)?.div.querySelector(".textLayer .endOfContent, .textLayer span")) return read(n);
    await new Promise((next) => setTimeout(next, 30));
  }
  return null;
}
function resolve(map, position) {
  let low = 0, high = map.nodes.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (map.nodes[middle].start <= position) low = middle; else high = middle - 1; }
  const { node, start } = map.nodes[low];
  return { node, offset: Math.min(Math.max(0, position - start), node.length) };
}
function charBox(node, i) {
  const range = document.createRange();
  range.setStart(node, i);
  range.setEnd(node, i + 1);
  return range.getBoundingClientRect();
}
function boxAt(map, position) {
  const { node, offset } = resolve(map, position);
  const after = offset >= node.length, box = charBox(node, after ? node.length - 1 : offset);
  return { x: after ? box.right : box.left, top: box.top, bottom: box.bottom };
}
function draw() {
  const map = state && view === app.view && read(page);
  mark.hidden = !map;
  if (!map) return;
  const box = boxAt(map, at), stage = $("stage").getBoundingClientRect();
  Object.assign(mark.style, { left: `${box.x - stage.left - 1}px`, top: `${box.top - stage.top}px`, height: `${Math.max(8, box.bottom - box.top)}px` });
}
/** The position nearest to x in the line above (-1) or below (1), or null at the end of the page. */
function lineStep(map, way) {
  const here = boxAt(map, at), middle = (here.top + here.bottom) / 2, high = Math.max(4, here.bottom - here.top);
  goal ??= here.x;
  let best = null, least = Infinity;
  for (const item of map.nodes) {
    if (!item.node.data.trim()) continue;
    const box = item.node.parentElement.getBoundingClientRect(), down = ((box.top + box.bottom) / 2 - middle) * way;
    if (down < Math.min(high, box.height) * 0.5) continue;
    const cost = down + 3 * Math.max(0, box.left - goal, goal - box.right);
    if (cost < least) { least = cost; best = item; }
  }
  return best && nearest(best, goal);
}
function nearest({ node, start }, x) {
  let low = 0, high = node.length;
  while (low < high) { const middle = (low + high) >> 1, box = charBox(node, middle); if ((box.left + box.right) / 2 < x) low = middle + 1; else high = middle; }
  return start + low;
}
const LETTER = /[\p{L}\p{N}_]/u;
function wordStep(text, from, way) {
  let i = from;
  if (way > 0) { while (i < text.length && LETTER.test(text[i])) i++; while (i < text.length && !LETTER.test(text[i])) i++; } else { while (i > 0 && !LETTER.test(text[i - 1])) i--; while (i > 0 && LETTER.test(text[i - 1])) i--; }
  return i;
}
async function turn(way, where) {
  for (let n = page + way; n >= 1 && n <= app.doc.pages; n += way) { // pages without text are passed over
    view.goTo(n, null, { remember: false });
    const map = await ready(n);
    if (!state) return null;
    if (map) { page = n; return where(map); }
  }
  return null;
}
async function step(key, ctrl) {
  const map = read(page) ?? (view.goTo(page, null, { remember: false }), await ready(page));
  if (!map) return null;
  const { text } = map;
  const first = () => 0, last = (m) => m.text.length;
  if (key !== "ArrowUp" && key !== "ArrowDown") goal = null;
  const edge = (m, way) => { const x = goal; const ends = [...m.nodes].filter((item) => item.node.data.trim()); return x === null ? 0 : nearest(way > 0 ? ends[0] : ends.at(-1), x); };
  switch (key) {
    case "ArrowRight": return at >= text.length ? turn(1, first) : ctrl ? wordStep(text, at, 1) : at + 1;
    case "ArrowLeft": return at <= 0 ? turn(-1, last) : ctrl ? wordStep(text, at, -1) : at - 1;
    case "ArrowDown": return lineStep(map, 1) ?? turn(1, (m) => edge(m, 1));
    case "ArrowUp": return lineStep(map, -1) ?? turn(-1, (m) => edge(m, -1));
    case "Home": return ctrl ? 0 : text.lastIndexOf("\n", at - 1) + 1;
    case "End": { const end = text.indexOf("\n", at); return ctrl || end < 0 ? text.length : end; }
    case "PageDown": return turn(1, first);
    default: return turn(-1, first);
  }
}
function select() {
  const from = anchor && read(anchor.page), to = read(page), selection = getSelection();
  if (!to) return;
  const b = resolve(to, at);
  if (!from) { selection.removeAllRanges(); return; }
  const a = resolve(from, anchor.at);
  selection.setBaseAndExtent(a.node, a.offset, b.node, b.offset);
}
function show() {
  const map = read(page);
  if (!map) return;
  const box = boxAt(map, at), frame = view.box.getBoundingClientRect(), edge = 40;
  const dy = box.top < frame.top + edge ? box.top - frame.top - edge : box.bottom > frame.bottom - edge ? box.bottom - frame.bottom + edge : 0;
  const dx = box.x < frame.left + 20 ? box.x - frame.left - 60 : box.x > frame.right - 30 ? box.x - frame.right + 70 : 0;
  if (dx || dy) view.box.scrollBy(dx, dy);
  draw();
  mark.getAnimations().forEach((blink) => { blink.currentTime = 0; }); // stays visible while it moves
}
addEventListener("keydown", async (e) => {
  if (!state || e.altKey || !/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(e.key) || keysBelongElsewhere(e) || $("dock-left").contains(e.target) || $("dock-right").contains(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (waiting) return;
  waiting = true;
  try {
    const before = { page, at }, next = await step(e.key, e.ctrlKey || e.metaKey);
    if (next === null || !state) return;
    at = next;
    if (e.shiftKey) anchor ??= before; else anchor = null;
    select();
    show();
  } finally { waiting = false; }
}, true);

/** Takes over a place in the page that was clicked or selected with the mouse. */
function adopt() {
  const { focusNode: node, focusOffset, anchorNode, anchorOffset, isCollapsed } = getSelection();
  const find = (target, offset) => {
    const box = target?.nodeType === 3 && target.parentElement.closest(".page"), n = box && view.box.contains(box) && Number(box.dataset.pageNumber);
    const item = n && read(n)?.nodes.find((other) => other.node === target);
    return item ? { page: n, at: item.start + offset } : null;
  };
  const place = find(node, focusOffset);
  if (!place) return false;
  ({ page, at } = place);
  anchor = isCollapsed ? null : find(anchorNode, anchorOffset);
  goal = null;
  draw();
  return true;
}
$("views").addEventListener("click", () => { if (state && !waiting) { view = app.view; adopt(); } });
$("views").addEventListener("scroll", () => { if (state) draw(); }, { capture: true, passive: true });
for (const name of ["scale-change", "text-render", "rotation-change", "panel-change"]) on(name, () => { if (state) requestAnimationFrame(draw); });
new ResizeObserver(() => { if (state) draw(); }).observe($("stage"));
on("tab-change", () => { if (state) stop(); });
on("tool-change", (id) => { if (id && state) stop(); });
on("escape", () => { if (state) stop(); });

async function start(next) {
  view = app.view;
  if (!adopt()) {
    page = view.page;
    const map = await ready(page);
    if (!map) return toast("This page has no text for the text cursor.");
    const top = view.box.getBoundingClientRect().top;
    at = (map.nodes.find(({ node }) => node.data.trim() && node.parentElement.getBoundingClientRect().top >= top) ?? map.nodes[0]).start;
    anchor = goal = null;
  }
  state = next;
  state.caret = true;
  sign.textContent = "Text cursor";
  view.focus();
  show();
  toast("Arrow keys move the text cursor, Shift selects. Press F7 to stop.");
  emit("state-change");
}
function stop() {
  if (!state) return;
  state.caret = false;
  state = null;
  sign.textContent = "";
  mark.hidden = true;
  emit("state-change");
}
export const toggle = (next) => (state ? stop() : start(next));
