/* Selected text on the pages, and the small toolbar beside it. */
import { app } from "./docs.js";
import { emit } from "./bus.js";
import { $, clamp, debounce, el, icon } from "./dom.js";
import { pdfjs } from "./pdfjs-global.js";

const cleanText = (text) => pdfjs.normalizeUnicode(text).replace(/\s+/g, " ").trim();
function viewOf(node) { return (node.nodeType === 1 ? node : node.parentElement)?.closest(".view-box")?.view ?? null; }

function letterBoxes(range, layer) {
  const boxes = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    if (!node.data.trim() || !range.intersectsNode(node)) continue;
    const piece = document.createRange();
    piece.setStart(node, node === range.startContainer ? range.startOffset : 0);
    piece.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
    if (!piece.toString().trim()) continue;
    boxes.push(...[...piece.getClientRects()].filter((box) => box.width >= 0.5 && box.height >= 0.5));
  }
  return boxes;
}
function joinLines(boxes) {
  const lines = [];
  for (const box of boxes) {
    const last = lines.at(-1);
    if (last) {
      const height = Math.min(last[3] - last[1], box[3] - box[1]);
      const overlap = Math.min(last[3], box[3]) - Math.max(last[1], box[1]);
      const gap = Math.max(box[0] - last[2], last[0] - box[2]);
      const vertical = box[3] - box[1] > 2 * (box[2] - box[0]) && last[3] - last[1] > 2 * (last[2] - last[0]);
      if (!vertical && overlap > height * 0.5 && gap < height * 1.5) {
        lines[lines.length - 1] = [Math.min(last[0], box[0]), Math.min(last[1], box[1]), Math.max(last[2], box[2]), Math.max(last[3], box[3])];
        continue;
      }
    }
    lines.push([...box]);
  }
  for (let i = 1; i < lines.length; i++) { // tightly set lines overlap a little: meet in the middle instead
    const above = lines[i - 1], below = lines[i];
    const across = Math.min(above[2], below[2]) - Math.max(above[0], below[0]);
    if (across > 0 && below[1] > above[1] && below[1] < above[3] && below[3] > above[3]) above[3] = below[1] = (above[3] + below[1]) / 2;
  }
  return lines;
}
/** The line rectangles of a DOM range, per page, in PDF units: [{ page, rects: [[x1, y1, x2, y2], ...] }]. */
export function rangeRects(range, view = viewOf(range.commonAncestorContainer)) {
  const parts = [];
  for (const layer of view.box.querySelectorAll(".textLayer")) {
    if (!range.intersectsNode(layer)) continue;
    const page = Number(layer.closest(".page").dataset.pageNumber);
    const { viewport, pdfPage } = view.pageView(page);
    const origin = layer.getBoundingClientRect();
    const upright = pdfPage.getViewport({ scale: 1 }); // lines are joined with the page the right way up
    const turn = (from, to, [x1, y1, x2, y2]) => {
      const a = to(...from(x1, y1)), b = to(...from(x2, y2));
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    };
    const sx = viewport.width / origin.width, sy = viewport.height / origin.height;
    const boxes = letterBoxes(range, layer).map((box) => turn((x, y) => viewport.convertToPdfPoint(x, y), (x, y) => upright.convertToViewportPoint(x, y),
      [(box.left - origin.left) * sx, (box.top - origin.top) * sy, (box.right - origin.left) * sx, (box.bottom - origin.top) * sy]));
    const lines = joinLines(boxes);
    if (lines.length) parts.push({ page, rects: lines.map((line) => turn((x, y) => upright.convertToPdfPoint(x, y), (x, y) => [x, y], line).map((n) => Math.round(n * 100) / 100)) });
  }
  return parts;
}
/** The selected text of an open document, or null: { text, parts, range, view, doc, page, box } (parts as in rangeRects). */
export function currentSelection() {
  const selection = getSelection();
  if (!app.tab || !selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const view = viewOf(range.commonAncestorContainer);
  if (!view || !selection.toString().trim()) return null;
  const parts = rangeRects(range, view);
  if (!parts.length) return null;
  return { text: cleanText(selection.toString()), parts, range, view, doc: view.doc, page: parts[0].page, box: visibleBox(range, view) };
}
export const clearSelection = () => getSelection().removeAllRanges();
function visibleBox(range, view) {
  const stage = view.box.getBoundingClientRect();
  const boxes = [...view.box.querySelectorAll(".textLayer")].filter((layer) => range.intersectsNode(layer)).flatMap((layer) => letterBoxes(range, layer)).filter((box) => box.bottom > stage.top && box.top < stage.bottom);
  if (!boxes.length) return null;
  const left = Math.min(...boxes.map((b) => b.left)), top = Math.min(...boxes.map((b) => b.top));
  return new DOMRect(left, top, Math.max(...boxes.map((b) => b.right)) - left, Math.max(...boxes.map((b) => b.bottom)) - top);
}

/* What can be done with selected text: selectionAction({ id, title, icon, order, main, run(selection), when }).
 * `main` ones are buttons in the small toolbar (an icon, and a label if `label` is set); the others are in its menu. */
const actions = [];
export function selectionAction(...items) { actions.push(...items); actions.sort((a, b) => (a.order ?? 50) - (b.order ?? 50)); }

/* The small toolbar. Anything can use it: showPop(DOMRect, [nodes]) */
let popFor = null;
export function hidePop() { popFor = null; $("pop").hidden = true; }
export const popOpen = () => !$("pop").hidden;
export function showPop(box, nodes, owner = "other") {
  const pop = $("pop");
  popFor = owner;
  pop.replaceChildren(...nodes);
  pop.hidden = false;
  const stage = $("stage").getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = pop;
  const above = box.top - height - 10, below = box.bottom + 10;
  const wanted = above > stage.top ? above : below;
  pop.style.top = `${clamp(wanted, stage.top + 8, stage.bottom - height - 8)}px`;
  pop.style.left = `${clamp(box.left + box.width / 2 - width / 2, stage.left + 8, Math.max(stage.left + 8, stage.right - width - 8))}px`;
}
export const popButton = (name, title, action, label = "") => el("button", { className: label ? "" : "icon", title, "aria-label": title, onclick: action }, icon(name), label);
function showForSelection() {
  const selection = currentSelection();
  if (!selection?.box) { if (popFor === "selection") hidePop(); return; }
  emit("selection", selection);
  const run = (item) => () => { const now = currentSelection() ?? selection; hidePop(); item.run(now); };
  const usable = actions.filter((item) => !item.when || item.when(selection));
  const rest = usable.filter((item) => !item.main);
  const more = rest.length && popButton("more", "More for this text", async () => {
    const { openMenu } = await import("./ui.js");
    openMenu(more, rest.map((item) => [item.title, run(item)]));
  });
  const nodes = usable.filter((item) => item.main).map((item) => (item.render ? item.render(selection, hidePop) : popButton(item.icon, item.title, run(item), item.label)));
  if (more) nodes.push(more);
  if (nodes.length) showPop(selection.box, nodes, "selection");
}
for (const name of ["pointerdown", "mousedown"]) $("pop").addEventListener(name, (e) => { if (!e.target.closest("input, textarea")) e.preventDefault(); }); // keep the text selected
let down = false;
const settled = debounce(() => { if (!down) showForSelection(); }, 180);
document.addEventListener("selectionchange", () => { if (popFor === "selection" && getSelection().isCollapsed) hidePop(); if (popFor === null || popFor === "selection") settled(); });
addEventListener("pointerdown", (e) => { if ($("pop").contains(e.target) || $("menu").contains(e.target)) return; down = true; hidePop(); }, true);
for (const name of ["pointerup", "pointercancel"]) addEventListener(name, () => { down = false; settled(); }, true);
$("views").addEventListener("scroll", () => { if (popFor === "selection") { $("pop").hidden = true; settled(); } else if (popFor) hidePop(); }, { passive: true, capture: true });
