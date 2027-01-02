/* The small card for a citation or for the mention of a figure below the pointer. */
import { $, activeTool, clamp, el, getSetting, on } from "../../core/api.js";
import { figuresOf, keyOf, MENTION, pictureOf } from "./figures.js";
import { citationAt } from "./intext.js";
import { goToEntry } from "./reflist.js";
import { insideList, listFor, referenceLists } from "./references.js";

const card = el("div", { className: "cite-card", hidden: true, role: "tooltip" });
document.body.append(card);
let shownFor = null, leaving, turn = 0;
const pictures = new WeakMap(); // figure -> canvas
const mark = (range) => { if (range) CSS.highlights.set("cite-over", new Highlight(range)); else CSS.highlights.delete("cite-over"); };
export function hide() { turn++; clearTimeout(leaving); if (!shownFor) return; shownFor.view.box.classList.remove("cite-over"); shownFor = null; card.hidden = true; mark(null); }

/** The text around a place in the window, with the way back from its letters to the page. */
function textAt(x, y) {
  const caret = document.caretPositionFromPoint(x, y), node = caret?.offsetNode;
  const layer = node?.nodeType === 3 && node.parentElement.closest(".textLayer");
  if (!layer) return null;
  const near = [caret.offset - 1, caret.offset].find((at) => { if (at < 0 || at >= node.length) return false; const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + 1); return [...range.getClientRects()].some((box) => x >= box.left - 1 && x <= box.right + 1 && y >= box.top - 1 && y <= box.bottom + 1); });
  if (near === undefined) return null;
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (item) => (item.nodeType === 3 || item.nodeName === "BR" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP));
  const run = (step) => { // up to 500 letters in one direction
    const out = [];
    walker.currentNode = node;
    for (let item, size = 0; size < 500 && (item = walker[step]()); ) { out.push(item); size += item.length ?? 1; }
    return out;
  };
  const items = [...run("previousNode").reverse(), node, ...run("nextNode")];
  let text = "", position = 0;
  const parts = [];
  for (const item of items) {
    if (item.nodeName === "BR") { if (!/\s$/.test(text)) text += " "; continue; }
    if (item === node) position = text.length + near;
    parts.push({ item, start: text.length });
    text += item.data;
  }
  const place = (at, end) => { const part = parts.findLast(({ start }) => (end ? start < at : start <= at)) ?? parts[0]; return [part.item, clamp(at - part.start, 0, part.item.length)]; };
  const range = (from, to) => { const made = document.createRange(); made.setStart(...place(from)); made.setEnd(...place(to, true)); return made; };
  const own = parts.findIndex(({ item }) => item === node), size = (part) => parseFloat(getComputedStyle(part.item.parentElement).fontSize);
  const before = parts.slice(0, own).findLast(({ item }) => /\p{L}/u.test(item.data));
  const raised = /^\s*\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\s*,?\s*$/.test(node.data) && before && size(parts[own]) < size(before) * 0.82 ? { start: parts[own].start, end: parts[own].start + node.length } : null;
  return { text, position, range, raised, layer };
}
/** What stands below a pointer event: { kind, view, range, entries | figure } or null */
async function lookUp(event) {
  const view = event.target.closest?.(".view-box")?.view, at = textAt(event.clientX, event.clientY);
  if (!view || !at || !view.doc.index.complete) return null;
  const point = view.pointAt(event);
  if (!point) return null;
  for (const match of at.text.matchAll(MENTION)) {
    if (at.position < match.index || at.position >= match.index + match[0].length) continue;
    const figure = (await figuresOf(view.doc)).find(({ key }) => key === keyOf(match[1], match[2]));
    if (!figure || (figure.page === point.page && Math.abs(point.y - figure.line.y) < figure.line.size * 1.3)) return null;
    return { kind: "figure", view, figure, range: at.range(match.index, match.index + match[0].length) };
  }
  if (!/[\d]/.test(at.text)) return null;
  const lists = await referenceLists(view.doc);
  if (!lists.length) return null;
  const { width } = point.pageView.pdfPage ? { width: point.pageView.pdfPage.view[2] - point.pageView.pdfPage.view[0] } : {};
  const list = listFor(lists, point.page);
  if (insideList([list], point.page, point.y, list.column ? (point.x > width / 2 ? 1 : 0) : 0)) return null;
  const found = citationAt(at.text, at.position, list.entries, { raised: at.raised });
  return found && { kind: "entries", view, ...found, range: at.range(found.start, found.end) };
}
function go(found) { hide(); if (found.kind === "figure") found.view.goTo(found.figure.page, { x: found.figure.line.x, y: found.figure.line.y + 200 }); else goToEntry(found.view, found.entries[0]); }

async function fill(found) {
  if (found.kind === "entries") return [...found.entries.map((entry) => el("button", { onclick: () => { hide(); goToEntry(found.view, entry); } }, entry.label && el("b", { textContent: entry.label }), el("span", { textContent: entry.text.length > 420 ? `${entry.text.slice(0, 420)}…` : entry.text }), el("small", { textContent: `p. ${entry.page}` }))), found.more > 0 && el("small", { textContent: `and ${found.more} more` })].filter(Boolean);
  const { figure, view } = found;
  if (!pictures.has(figure)) pictures.set(figure, await pictureOf(view.doc, figure, 420 * Math.min(devicePixelRatio, 2)));
  return [el("button", { className: "cite-picture", onclick: () => go(found) }, pictures.get(figure), el("span", {}, el("strong", { textContent: figure.name }), ` ${figure.text.length > 200 ? `${figure.text.slice(0, 200)}…` : figure.text}`), el("small", { textContent: `p. ${figure.page}` }))];
}
/** Called when the pointer has rested on the text of a page. */
export async function rest(event) {
  if (activeTool() || !getSetting("cite-hover") || !getSelection().isCollapsed || card.contains(event.target)) return;
  const mine = ++turn;
  const found = await lookUp(event).catch((error) => { console.warn("The citation could not be read:", error); return null; });
  if (mine !== turn || !found) return;
  if (shownFor && shownFor.range.compareBoundaryPoints(Range.START_TO_START, found.range) === 0) return;
  const content = await fill(found).catch((error) => { console.warn("No card for this place:", error); return null; });
  if (mine !== turn || !content || !found.range.startContainer.isConnected) return;
  hide();
  shownFor = found;
  found.view.box.classList.add("cite-over");
  mark(found.range);
  card.replaceChildren(...content);
  card.hidden = false;
  card.scrollTop = 0;
  const boxes = [...found.range.getClientRects()], at = boxes.find((box) => event.clientY >= box.top - 2 && event.clientY <= box.bottom + 2) ?? found.range.getBoundingClientRect(), stage = $("stage").getBoundingClientRect();
  card.style.left = `${clamp(at.left, stage.left + 6, Math.max(stage.left + 6, stage.right - card.offsetWidth - 6))}px`;
  card.style.top = `${at.bottom + 6 + card.offsetHeight < stage.bottom ? at.bottom + 6 : Math.max(stage.top + 4, at.top - card.offsetHeight - 6)}px`;
}
const over = (event) => shownFor && [...shownFor.range.getClientRects()].some((box) => event.clientX >= box.left - 3 && event.clientX <= box.right + 3 && event.clientY >= box.top - 3 && event.clientY <= box.bottom + 7);
addEventListener("pointermove", (event) => { // away from the citation and from the card: it closes after a moment
  if (!shownFor) return;
  if (over(event) || card.contains(event.target)) { clearTimeout(leaving); leaving = 0; } else if (!leaving) leaving = setTimeout(() => { leaving = 0; hide(); }, 220);
}, { passive: true });
$("views").addEventListener("click", (event) => { if (shownFor && over(event) && getSelection().isCollapsed && !activeTool() && !event.target.closest("a")) go(shownFor); });
$("views").addEventListener("scroll", hide, { capture: true, passive: true });
for (const name of ["escape", "tab-change", "scale-change", "doc-close"]) on(name, hide);
