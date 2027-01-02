/* The mouse on the pages: menu for the page, right button drag (wheel or gestures), and dragging the page. */
import { $, activeTool, app, clamp, closeTab, copyText, getCommand, getSetting, openMenu, pageText, runCommand, toast } from "../../core/api.js";
import { isChecked } from "../../core/commands.js";
import * as gesture from "./gestures.js";
import { fling, halt } from "./motion.js";
import { canRun, firstKey, keysBelongElsewhere, runAt, typing } from "./util.js";
import * as wheel from "./wheel.js";

const views = $("views");
const last = { x: 0, y: 0 };
const viewOf = (e) => (e.target instanceof Element && views.contains(e.target) ? e.target.closest(".view-box")?.view : null) ?? null;
const picked = () => !!getSelection().toString().trim();

/* ---- Right button. On Windows the "contextmenu" event comes when the button goes up, elsewhere when it goes down. */
let right = null; // { id, x, y, view, target, mode, started, wanted, timer }
let swallow = -1e9; // the time of a drag whose "contextmenu" event must not open a menu
function dropRight() { clearTimeout(right?.timer); right = null; }
function startDrag(x, y) {
  right.started = right.mode;
  clearTimeout(right.timer);
  try { views.setPointerCapture(right.id); } catch { /* the button is already up */ }
  if (right.mode === "wheel") wheel.open({ x: right.x, y: right.y, held: true }); else gesture.start(right.x, right.y);
  (right.mode === "wheel" ? wheel : gesture).move(x, y);
}
addEventListener("pointerdown", (e) => {
  halt();
  last.x = e.clientX;
  last.y = e.clientY;
  if (e.button !== 2 || wheel.isOpen()) return;
  dropRight();
  const view = viewOf(e);
  if (!view || typing(e.target)) return;
  right = { id: e.pointerId, x: e.clientX, y: e.clientY, view, target: e.target, mode: getSetting("control-right") };
  if (right.mode === "wheel") right.timer = setTimeout(() => { if (right && !right.started) startDrag(right.x, right.y); }, 420);
}, true);
addEventListener("pointermove", (e) => {
  last.x = e.clientX;
  last.y = e.clientY;
  if (!right || e.pointerId !== right.id) return;
  if (!(e.buttons & 2)) { if (right.started === "wheel") wheel.close(); else if (right.started) gesture.cancel(); return dropRight(); }
  if (!right.started) {
    if (right.mode === "off" || Math.hypot(e.clientX - right.x, e.clientY - right.y) < 10) return;
    return startDrag(e.clientX, e.clientY);
  }
  for (const step of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) (right.started === "wheel" ? wheel : gesture).move(step.clientX, step.clientY);
}, { capture: true, passive: true });
addEventListener("pointerup", (e) => {
  if (!right || e.pointerId !== right.id) return;
  const { started, wanted, view, target } = right;
  dropRight();
  if (!started) { if (wanted) pageMenu(view, target, e.clientX, e.clientY); return; }
  swallow = performance.now();
  if (started === "wheel") return wheel.release();
  const id = gesture.end();
  if (id) runAt(id, e.clientX, e.clientY);
}, true);
addEventListener("pointercancel", () => { if (right?.started === "wheel") wheel.close(); else if (right?.started) gesture.cancel(); dropRight(); }, true);
addEventListener("blur", () => { if (right?.started === "gestures") gesture.cancel(); dropRight(); });

addEventListener("contextmenu", (e) => {
  const drag = performance.now() - swallow < 250 || right?.started;
  if (!drag && !wheel.isOpen()) return;
  e.preventDefault();
  e.stopPropagation();
  if (drag) swallow = -1e9; else wheel.close();
}, true);
addEventListener("contextmenu", (e) => {
  const view = viewOf(e);
  // Selected text and fields: the app (or the browser) shows its own small menu with Copy and Paste.
  if (e.defaultPrevented || !view) return;
  if (typing(e.target) || picked()) return dropRight();
  e.preventDefault();
  if (right) { right.wanted = true; return; } // the button is still down; it may become a drag
  if (e.buttons & 1) return;
  const byKey = e.pointerType === ""; // the menu key, or Shift+F10
  const box = view.box.getBoundingClientRect();
  pageMenu(view, e.target, byKey ? box.left + box.width / 2 - 110 : e.clientX, byKey ? box.top + 60 : e.clientY);
});

/* ---- The menu of a page */
function pageMenu(view, target, x, y) {
  const link = target.closest?.(".annotationLayer a[href]")?.href;
  const page = Number(target.closest?.(".page")?.dataset.pageNumber) || view.pointAt({ target: view.box, clientX: x, clientY: y })?.page || view.page;
  const front = view === app.view, here = page === view.page;
  const run = (id, label) => {
    const item = getCommand(id);
    return front && item && canRun(id) && [label ?? item.title, () => runAt(id, x, y), firstKey(id), isChecked(item)];
  };
  /** For commands that work on the current page, when another one was clicked. */
  const onPage = (id, label, checked) => front && canRun(id) && [label, () => { if (!here) view.goTo(page); runCommand(id); }, here ? firstKey(id) : "", checked];
  const marked = view.doc.saved.marks.some((mark) => mark.page === page);
  const groups = [
    link && /^(https?|mailto):/i.test(link) ? [["Copy the address of the link", () => copyText(link)]] : [],
    [run("markup-highlight", "Highlight text"), run("markup-ink", "Draw with the pen"), run("markup-note", "Put a sticky note"), run("scan-snip", "Snip a part of the page")],
    [["Select the text of this page", () => selectPage(view, page)], ["Copy the text of this page", () => copyPage(view, page)], onPage("scan-page-image", "Copy this page as a picture")],
    [onPage("bookmark", marked ? "Remove the bookmark" : "Bookmark this page"), onPage("notes-link", "Link to this page in the notes")],
    [run("zoom-in"), run("zoom-out"), run("fit-width"), run("rotate", "Rotate")],
    [run("go-back", "Back"), run("control-wheel", "Tool wheel")],
    front ? [] : [["Zoom in", () => view.zoom(1)], ["Zoom out", () => view.zoom(-1)], ["Rotate", () => view.rotate(90)], ["Close this side", () => closeTab(view.tab)]],
  ].map((items) => items.filter(Boolean)).filter((items) => items.length);
  openMenu({ x, y, focus: () => view.focus() }, groups.flatMap((items, i) => (i ? [null, ...items] : items)));
  const menu = $("menu"); // beside the pointer, moved up only as far as it has to
  menu.style.top = `${clamp(y, 8, Math.max(8, innerHeight - menu.offsetHeight - 8))}px`;
  menu.style.left = `${x + 2 + menu.offsetWidth > innerWidth - 8 ? Math.max(8, x - menu.offsetWidth - 2) : x + 2}px`;
}
async function copyPage(view, page) {
  const text = (await pageText(view.doc, page)).trim();
  if (text) copyText(text, `Text of page ${page} copied`); else toast("This page has no text. “Recognize text in a scan” can find it.");
}
function selectPage(view, page) {
  const layer = view.pageView(page).div.querySelector(".textLayer");
  if (!layer?.textContent.trim()) return toast("This page has no text to select.");
  const range = document.createRange(), words = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  let first = null, end = null;
  for (let node; (node = words.nextNode());) if (node.data.trim()) { first ??= node; end = node; }
  range.setStart(first, 0);
  range.setEnd(end, end.length);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

let keyDown = false;
addEventListener("keydown", () => { keyDown = true; }, true);
addEventListener("keyup", () => { keyDown = false; }, true);
/** Q: the wheel around the pointer. Let the key go over a slot to run it, or let it go at once and click. */
export function wheelFromKey() {
  const box = app.view.box.getBoundingClientRect();
  const inside = last.x > box.left && last.x < box.right && last.y > box.top && last.y < box.bottom;
  wheel.toggle({ ...(inside ? { x: last.x, y: last.y } : { x: box.left + box.width / 2, y: box.top + box.height / 2 }), key: keyDown });
}

/* ---- Dragging the page: hand tool, middle button, Space */
let pan = null, space = null, justPanned = false;
const cursor = () => document.body.classList.toggle("control-can-pan", !!space);
addEventListener("pointerdown", (e) => {
  justPanned = false;
  if (pan) return endPan(false); // a second finger: leave it to zooming
  const view = viewOf(e);
  if (!view || !e.isPrimary || right) return;
  const hand = e.button === 0 && (space || (activeTool() === "control-hand" && !typing(e.target)));
  if (!hand && !(e.button === 1 && getSetting("control-middle") === "drag")) return;
  e.stopPropagation();
  pan = { id: e.pointerId, button: e.button, box: view.box, view, x: e.clientX, y: e.clientY, left: view.box.scrollLeft, top: view.box.scrollTop, trail: [[e.timeStamp, e.clientX, e.clientY]], moved: false };
  if (space) space.used = true;
}, true);
addEventListener("mousedown", (e) => { if (pan) { e.preventDefault(); e.stopPropagation(); pan.view.focus(); } }, true); // no selecting, and no scrolling by itself
addEventListener("pointermove", (e) => {
  if (!pan || e.pointerId !== pan.id) return;
  if (!(e.buttons & (pan.button === 1 ? 4 : 1))) return endPan(false);
  if (!pan.moved) {
    if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) < 4) return;
    pan.moved = true;
    pan.box.setPointerCapture(pan.id);
    document.body.classList.add("control-panning");
  }
  e.stopPropagation();
  pan.box.scrollTo(pan.left - (e.clientX - pan.x), pan.top - (e.clientY - pan.y));
  pan.trail.push([e.timeStamp, e.clientX, e.clientY]);
  while (pan.trail.length > 2 && e.timeStamp - pan.trail[0][0] > 90) pan.trail.shift();
}, true);
function endPan(glide, now = 0) {
  const { box, moved, trail } = pan;
  pan = null;
  justPanned = moved;
  document.body.classList.remove("control-panning");
  if (!moved || !glide || !getSetting("control-momentum")) return;
  const [t0, x0, y0] = trail[0], [t1, x1, y1] = trail.at(-1);
  if (t1 - t0 > 8 && now - t1 < 60) fling(box, -(x1 - x0) / (t1 - t0), -(y1 - y0) / (t1 - t0));
}
addEventListener("pointerup", (e) => { if (pan && e.pointerId === pan.id) endPan(true, e.timeStamp); }, true);
addEventListener("pointercancel", () => { if (pan) endPan(false); }, true);
for (const name of ["click", "auxclick"]) addEventListener(name, (e) => { if (justPanned) { justPanned = false; e.preventDefault(); e.stopPropagation(); } }, true);
addEventListener("wheel", () => halt(), { capture: true, passive: true });

/* Space is held back until it goes up again: only then is it clear that it was not for dragging. */
let replay = false;
addEventListener("keydown", (e) => {
  if (e.key !== " " || replay || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !getSetting("control-space")) return;
  if (!space && (keysBelongElsewhere(e) || e.target.closest?.("button, a, [role=button], [role=tab]"))) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (space) return;
  space = { used: false, target: e.target };
  cursor();
}, true);
addEventListener("keyup", (e) => {
  if (e.key !== " " || !space) return;
  const { used, target } = space;
  space = null;
  cursor();
  if (used) return;
  replay = true;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
  replay = false;
}, true);
addEventListener("blur", () => { space = null; cursor(); if (pan) endPan(false); });
