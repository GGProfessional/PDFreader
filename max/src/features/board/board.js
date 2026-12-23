/* The window of the board: looking around, choosing, changing. What is on it is in model.js, how it looks in draw.js. */
import { app, clamp, dialog, el, formBox, icon, iconButton, layer, on, openMenu, overlay, plural, prefs, reopen, repaint, toast, uid } from "../../core/api.js";
import * as M from "./model.js";
import { along, autoHeight, curveOf, footOf, fullHeight, outerRect, PAD, paintItem, pictureHeight, sourceName, themeNow, titleSize } from "./draw.js";
import { pictures } from "./pictures.js";

const TOOLS = [["select", "board-select", "Select", "V"], ["hand", "board-hand", "Move the view", "H"], ["card", "board-card", "Sticky card", "C"], ["text", "text", "Text", "T"], ["pen", "pen", "Draw", "P"], ["arrow", "board-arrow", "Arrow", "A"], ["frame", "board-frame", "Frame with a title", "F"]];
const LOOKS = { card: { color: "#ffe27a", size: 15 }, text: { color: null, size: 24 }, draw: { color: null, size: 3 }, arrow: { color: null, size: 2 }, frame: { color: null, size: 15 } };
const MADE_BY = { card: "card", text: "text", pen: "draw", arrow: "arrow", frame: "frame" };
const lookOf = (type) => { const { color, size } = prefs.get("board-looks", {})[type] ?? {}; return { color: color === undefined ? LOOKS[type].color : color, size: size ?? LOOKS[type].size }; };
const setLook = (type, change) => prefs.set("board-looks", { ...prefs.get("board-looks", {}), [type]: { ...lookOf(type), ...change } });
const KEYS = [["V, H", "Select, move the view (or hold Space)"], ["C, T, P, A, F", "Card, text, draw, arrow, frame"], ["J, K", "Next and previous thing"], ["Enter", "Edit, or finish with Ctrl+Enter"], ["O", "Go to the page it came from"], ["Arrow keys", "Move the selection (Shift: further). Without one, move the view"], ["Ctrl+A, Esc", "Select all, select nothing"], ["Ctrl+C, X, V, D", "Copy, cut, paste, duplicate"], ["Ctrl+Z, Ctrl+Y", "Undo, redo"], ["Ctrl+G, Ctrl+Shift+G", "Group, ungroup"], ["[ and ]", "To the back, to the front"], ["Delete", "Delete"], ["+, −, 0, 1, 2", "Zoom in, out, everything, real size, selection"], ["Ctrl+F", "Search the board"], ["F5", "Present"]];
const MIN_Z = 0.03, MAX_Z = 6;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const middle = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const holds = (r, p) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
/** Rows from top to bottom, each from left to right. */
function readingOrder(list) {
  const rows = [];
  for (const item of [...list].sort((a, b) => a.y - b.y)) { const row = rows.at(-1); if (row && item.y < row[0].y + row[0].h / 2) row.push(item); else rows.push([item]); }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

/* ---- Going to where something came from */
let flash = null;
layer({ id: "board-flash", order: 60, paint({ doc, page, viewport, root }) {
  if (flash?.doc !== doc || flash.page !== page) return;
  const [ax, ay] = viewport.convertToViewportPoint(flash.rect[0], flash.rect[1]), [bx, by] = viewport.convertToViewportPoint(flash.rect[2], flash.rect[3]);
  root.append(el("div", { className: "board-flash", style: { left: `${Math.min(ax, bx)}px`, top: `${Math.min(ay, by)}px`, width: `${Math.abs(ax - bx)}px`, height: `${Math.abs(ay - by)}px` } }));
} });
async function visit({ doc: id, name, page, rect }) {
  const tab = await reopen(id, { page });
  if (!tab) return toast(`“${name}” is not available. Open the file, then try again.`);
  shown?.close();
  const { view, doc } = tab, n = clamp(page, 1, doc.pages);
  await view.firstPage;
  view.goTo(n);
  M.added.quiet = toast(`Page ${n}`, { action: ["Back to the board", () => openBoard()] });
  if (!rect) return;
  for (let i = 0; i < 60 && !view.closed && !view.pageView(n)?.div.querySelector(".canvasWrapper"); i++) await new Promise((next) => setTimeout(next, 50));
  if (view.closed) return;
  view.goTo(n, { x: Math.min(rect[0], rect[2]), y: Math.max(rect[1], rect[3]) }, { remember: false });
  const mine = flash = { doc, page: n, rect };
  repaint("board-flash", doc, n);
  setTimeout(() => { if (flash === mine) { flash = null; if (!doc.closed) repaint("board-flash", doc, n); } }, 2200);
}

let shown = null, opening = null;
export function openBoard() { return shown ? Promise.resolve(shown) : (opening ??= start().finally(() => { opening = null; })); }

async function start() {
  await M.load();
  await document.fonts.load('450 15px "Hanken Grotesk"').catch(() => {});
  let theme = themeNow(), width = 0, height = 0, ratio = 1, cam = { x: 0, y: 0, z: 1 };
  let tool = "select", picked = new Set(), live = null, shift = null, tween = null, drag = null, over = null, guides = [], box = null;
  let zooming = null, flying = null, frame = 0, spaceDown = false, editing = null, showing = null, query = "", hits = [], hitAt = -1, pointer = null;
  const touches = new Map(), quiet = [];

  const canvas = el("canvas", { tabIndex: 0, role: "application", "aria-label": "Board. J and K go through the things on it, Enter edits, question mark lists the keys.", className: "board-canvas" });
  const g = canvas.getContext("2d", { alpha: false });
  const map = el("canvas", { className: "board-map", role: "img", "aria-label": "Overview of the board", title: "Click to go there" }), mg = map.getContext("2d");
  const say = el("p", { className: "board-say", role: "status" }), hint = el("div", { className: "board-hint" }, el("strong", { textContent: "An empty board" }), el("p", { textContent: "Double-click for a card, or paste text and pictures. In a PDF, use “Clip to board” or select text and choose “Add to board”." }));
  const bar = el("div", { className: "board-float board-pick", role: "toolbar", "aria-label": "Selection", hidden: true });
  const images = pictures(() => wake());

  /* ---- Where things are */
  const items = () => live ?? M.board().items;
  let mapped = null, byId = new Map(), ordered = [];
  const index = () => { const list = items(); if (mapped !== list) { mapped = list; byId = new Map(list.map((item) => [item.id, item])); ordered = [...list.filter((i) => i.type === "frame"), ...list.filter((i) => i.type === "arrow"), ...list.filter((i) => i.type !== "frame" && i.type !== "arrow")]; } return byId; };
  const env = {
    z: 1, image: (id, w) => images.get(id, w * cam.z * ratio),
    rect(id) {
      const item = byId.get(id);
      if (!item) return null;
      let { x, y, w, h } = item;
      if (shift?.ids.has(id)) { x += shift.x; y += shift.y; }
      const from = tween?.from.get(id);
      if (from) { x = from.x + (x - from.x) * tween.k; y = from.y + (y - from.y) * tween.k; }
      return { x, y, w, h };
    },
    point: (item, end) => (shift?.ids.has(item.id) ? { x: end.x + shift.x, y: end.y + shift.y } : end),
  };
  const pickedItems = () => { index(); return [...picked].map((id) => byId.get(id)).filter(Boolean); };
  const rectOf = (item) => (item.type === "arrow" ? outerRect(item, env) : env.rect(item.id));
  const pickedBox = () => M.boundsOf(pickedItems().map(rectOf).filter(Boolean));
  const toWorld = (x, y) => ({ x: cam.x + x / cam.z, y: cam.y + y / cam.z });
  const at = (e) => { const r = canvas.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top }; };
  const viewBox = () => ({ x: cam.x, y: cam.y, w: width / cam.z, h: height / cam.z });

  /* ---- Drawing: only when something changed, and only what can be seen */
  const wake = () => { frame ||= requestAnimationFrame(tick); };
  let pace = 0;
  function tick(now) {
    frame = 0;
    const began = performance.now();
    let more = false;
    if (flying) {
      const t = clamp((now - flying.start) / flying.ms, 0, 1), k = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2, { from, to } = flying;
      const z = Math.exp(Math.log(from.z) + (Math.log(to.z) - Math.log(from.z)) * k - flying.hump * Math.sin(Math.PI * k));
      cam = { x: from.cx + (to.cx - from.cx) * k - width / 2 / z, y: from.cy + (to.cy - from.cy) * k - height / 2 / z, z };
      if (t >= 1) { const { done } = flying; flying = null; saveView(); done?.(); } else more = true;
    } else if (zooming) {
      const { sx, sy } = zooming, p = toWorld(sx, sy), near = Math.abs(Math.log(zooming.z / cam.z)) < 0.004, z = near ? zooming.z : cam.z * (zooming.z / cam.z) ** 0.34;
      cam = { x: p.x - sx / z, y: p.y - sy / z, z };
      if (near) { zooming = null; saveView(); } else more = true;
    }
    if (tween) { const t = clamp((now - tween.start) / 320, 0, 1); tween.k = 1 - (1 - t) ** 3; if (t >= 1) tween = null; else more = true; }
    draw();
    pace = performance.now() - began;
    if (more) wake();
  }
  function draw() {
    index();
    images.frame();
    const { z } = cam, view = viewBox();
    env.z = z;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = theme.desk;
    g.fillRect(0, 0, width, height);
    if (!showing) dots(z);
    g.setTransform(ratio * z, 0, 0, ratio * z, -cam.x * z * ratio, -cam.y * z * ratio);
    const search = query ? new Set(hits) : null;
    let n = 0;
    const paint = (wanted) => { for (const item of ordered) {
      if (search && search.has(item.id) !== wanted) continue;
      const outer = outerRect(item, env, z);
      if (!outer || !M.crosses(outer, view)) continue;
      n++;
      paintItem(g, item, item.type === "arrow" ? null : env.rect(item.id), theme, env);
    } };
    paint(false);
    if (search) { g.globalAlpha = 0.78; g.fillStyle = theme.desk; g.fillRect(view.x, view.y, view.w, view.h); g.globalAlpha = 1; paint(true); } // what was not found fades
    canvas.dataset.drawn = n;
    if (drag?.kind === "pen") paintItem(g, drag.item, drag.item, theme, env);
    if (drag?.kind === "arrow" && drag.item) paintItem(g, drag.item, null, theme, env);
    if (showing) shade(view); else marks(z);
    if (!showing) { drawMap(); place(); }
  }
  function dots(z) {
    let step = 32;
    while (step * z < 18) step *= 4;
    const gap = step * z, r = gap > 40 ? 1.4 : 1;
    g.fillStyle = theme.line;
    g.beginPath();
    for (let x = -((cam.x * z) % gap) - gap; x < width + gap; x += gap) for (let y = -((cam.y * z) % gap) - gap; y < height + gap; y += gap) g.rect(x, y, r, r);
    g.fill();
  }
  function outline(r, thick, more = 3) { // two lines, so that it can be seen on every colour
    const m = more / cam.z;
    for (const [color, w] of [[theme.desk, thick + 2], [theme.ink, thick]]) { g.strokeStyle = color; g.lineWidth = w / cam.z; g.strokeRect(r.x - m, r.y - m, r.w + m * 2, r.h + m * 2); }
  }
  const knob = (x, y) => { const s = 9 / cam.z; g.fillStyle = theme.accent; g.strokeStyle = theme.ink; g.lineWidth = 1.5 / cam.z; g.beginPath(); g.rect(x - s / 2, y - s / 2, s, s); g.fill(); g.stroke(); };
  function marks(z) {
    const list = pickedItems();
    if (list.length < 80) for (const item of list) {
      if (item.type !== "arrow") { outline(env.rect(item.id), list.length === 1 ? 2 : 1.5); continue; }
      const c = curveOf(item, env);
      if (c && list.length > 1) { g.strokeStyle = theme.accent; g.lineWidth = 5 / z; g.globalAlpha = 0.6; g.beginPath(); g.moveTo(c[0], c[1]); g.bezierCurveTo(...c.slice(2)); g.stroke(); g.globalAlpha = 1; }
    }
    for (const [x, y] of handles()) knob(x, y);
    if (list.length > 1) { const b = pickedBox(); if (b) outline(b, 1, 8); }
    if (query && hitAt >= 0 && byId.has(hits[hitAt])) outline(rectOf(byId.get(hits[hitAt])), 3, 5);
    if (over && drag?.kind === "arrow") outline(env.rect(over), 2);
    g.strokeStyle = theme.ink;
    g.lineWidth = 1 / z;
    for (const [x1, y1, x2, y2] of guides) { g.setLineDash([5 / z, 4 / z]); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
    g.setLineDash([]);
    if (box) { g.fillStyle = theme.accent; g.globalAlpha = 0.16; g.fillRect(box.x, box.y, box.w, box.h); g.globalAlpha = 1; g.strokeStyle = theme.ink; g.strokeRect(box.x, box.y, box.w, box.h); }
  }
  /** The points that can be dragged: [x, y, name]. */
  function handles() {
    if (!picked.size || editing || shift || !["select"].includes(tool)) return [];
    const list = pickedItems(), solid = list.filter(M.isSolid);
    if (list.length === 1 && !solid.length) { const c = curveOf(list[0], env); return c ? [[c[0], c[1], "from"], [c[6], c[7], "to"]] : []; }
    if (!solid.length) return [];
    const b = M.boundsOf(solid.map(rectOf)), m = (list.length > 1 ? 8 : 3) / cam.z;
    return [[b.x - m, b.y - m, "nw"], [b.x + b.w + m, b.y - m, "ne"], [b.x + b.w + m, b.y + b.h + m, "se"], [b.x - m, b.y + b.h + m, "sw"]];
  }
  const everything = () => { index(); return M.boundsOf(ordered.map((item) => outerRect(item, env)).filter(Boolean)); };
  let mapView = null;
  function drawMap() {
    const all = everything(), small = !all || !prefs.get("board-map", true);
    map.hidden = small;
    if (small) return;
    const view = viewBox(), b = M.boundsOf([all, view]), mw = 190, mh = 126, k = Math.min((mw - 12) / b.w, (mh - 12) / b.h), ox = (mw - b.w * k) / 2 - b.x * k, oy = (mh - b.h * k) / 2 - b.y * k;
    mapView = { k, ox, oy };
    if (map.width !== mw * ratio) { map.width = mw * ratio; map.height = mh * ratio; }
    mg.setTransform(ratio, 0, 0, ratio, 0, 0);
    mg.fillStyle = theme.bar;
    mg.fillRect(0, 0, mw, mh);
    for (const item of ordered) {
      if (item.type === "arrow") continue;
      const r = env.rect(item.id), hollow = item.type === "frame";
      mg.globalAlpha = hollow ? 0.35 : item.type === "draw" ? 0.4 : 0.85;
      mg.fillStyle = item.color ?? theme.mute;
      if (hollow) { mg.strokeStyle = theme.ink; mg.lineWidth = 1; mg.strokeRect(r.x * k + ox, r.y * k + oy, r.w * k, r.h * k); } else mg.fillRect(r.x * k + ox, r.y * k + oy, Math.max(1.5, r.w * k), Math.max(1.5, r.h * k));
    }
    mg.globalAlpha = 1;
    for (const [color, w] of [[theme.bar, 4], [theme.ink, 2]]) { mg.strokeStyle = color; mg.lineWidth = w; mg.strokeRect(view.x * k + ox, view.y * k + oy, view.w * k, view.h * k); }
  }

  /* ---- The view */
  let viewTimer;
  function saveView() { zoomLabel.textContent = `${Math.round(cam.z * 100)}%`; clearTimeout(viewTimer); viewTimer = setTimeout(keepView, 400); }
  function keepView() { clearTimeout(viewTimer); if (showing || !M.boards.has(M.board().id)) return; const { x, y, z } = cam, v = M.board().view; if (v?.x === x && v.y === y && v.z === z) return; M.board().view = { x, y, z }; M.save(); }
  function fly(r, { ms = 420, most = 1.25, margin = 60, hump = 0, done } = {}) {
    if (!r) return;
    zooming = null;
    const z = clamp(Math.min((width - margin * 2) / Math.max(r.w, 1), (height - margin * 2) / Math.max(r.h, 1)), MIN_Z, most), { x, y } = middle(r);
    if (calm() || !ms) { cam = { x: x - width / 2 / z, y: y - height / 2 / z, z }; flying = null; saveView(); wake(); return done?.(); }
    flying = { start: performance.now(), ms, hump, done, from: { cx: cam.x + width / 2 / cam.z, cy: cam.y + height / 2 / cam.z, z: cam.z }, to: { cx: x, cy: y, z } };
    wake();
  }
  const fitAll = (options) => fly(everything() ?? { x: -width / 2, y: -height / 2, w: width, h: height }, options);
  function zoomBy(factor, sx = width / 2, sy = height / 2) { flying = null; zooming = { z: clamp((zooming?.z ?? cam.z) * factor, MIN_Z, MAX_Z), sx, sy }; wake(); }
  function pan(dx, dy) { flying = null; zooming = null; cam = { ...cam, x: cam.x + dx / cam.z, y: cam.y + dy / cam.z }; saveView(); wake(); }
  /** Moves the view only if something is outside it. */
  function reveal(item) { index(); const r = rectOf(item), v = viewBox(), edge = 30 / cam.z; if (r && !(r.x > v.x + edge && r.y > v.y + edge && r.x + r.w < v.x + v.w - edge && r.y + r.h < v.y + v.h - edge)) fly(r, { most: Math.max(cam.z, 0.5), margin: 120 }); }

  /* ---- Choosing */
  const grouped = (ids) => { const groups = new Set([...ids].map((id) => byId.get(id)?.group).filter(Boolean)); if (!groups.size) return new Set(ids); return new Set([...ids, ...items().filter((item) => groups.has(item.group)).map((item) => item.id)]); };
  const describe = (item) => ({ card: "Card", text: "Text", quote: "Quote", image: item.page ? "Page" : "Picture", frame: "Frame", draw: "Drawing", arrow: "Arrow" })[item.type] + (item.text ? `: ${item.text.slice(0, 160)}` : "") + (item.src ? `, from ${sourceName(item.src)}` : "");
  function pick(ids, { whole = true } = {}) {
    index();
    picked = whole ? grouped(ids) : new Set(ids);
    say.textContent = picked.size === 1 ? describe(pickedItems()[0]) : picked.size ? `${picked.size} selected` : "";
    drawBar();
    wake();
  }
  const near = (p, list, limit) => list.some((q, i) => { const a = list[Math.max(0, i - 1)], dx = q.x - a.x, dy = q.y - a.y, t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1); return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t) < limit; });
  function hit(p, only = () => true) {
    index();
    const slack = 6 / cam.z;
    for (let i = ordered.length - 1; i >= 0; i--) {
      const item = ordered[i];
      if (!only(item)) continue;
      if (item.type === "arrow") { const c = curveOf(item, env); if (c && near(p, Array.from({ length: 17 }, (_, k) => { const [x, y] = along(c, k / 16); return { x, y }; }), slack + 2)) return item; continue; }
      const r = env.rect(item.id);
      if (item.type === "frame") { // the inside of a frame belongs to what lies in it
        const top = titleSize(cam.z) * 1.5;
        if (holds({ x: r.x, y: r.y - top, w: r.w, h: top }, p) || (holds({ x: r.x - slack, y: r.y - slack, w: r.w + slack * 2, h: r.h + slack * 2 }, p) && !holds({ x: r.x + slack, y: r.y + slack, w: r.w - slack * 2, h: r.h - slack * 2 }, p))) return item;
      } else if (item.type === "draw") {
        if (holds({ x: r.x - slack, y: r.y - slack, w: r.w + slack * 2, h: r.h + slack * 2 }, p) && near(p, item.points.map(([x, y]) => ({ x: r.x + x * r.w, y: r.y + y * r.h })), slack + item.size / 2)) return item;
      } else if (holds(r, p)) return item;
    }
    return null;
  }
  const inFoot = (item, p) => { const r = footOf(item) && env.rect(item.id); return !!r && p.y > r.y + r.h - 26 && holds(r, p); };

  /* ---- Changing. Every change goes through change(), so that all of them can be undone. */
  function change(next, { join, select } = {}) {
    if (M.setItems(next, join) === false) return false;
    if (select) pick(select); else { index(); picked = new Set([...picked].filter((id) => byId.has(id))); drawBar(); }
    refresh();
    return true;
  }
  function refresh() { undoButton.disabled = !M.canUndo(); redoButton.disabled = !M.canRedo(); hint.hidden = items().length > 0; if (query) search(false); wake(); }
  function step(go) { finish(); live = shift = null; if (!go()) return; pick([...picked].filter((id) => index().has(id)), { whole: false }); refresh(); }
  /** Moves things to new places so that it can be seen where they went. */
  function moveTo(places) {
    index();
    if (!places.size) return;
    const from = new Map([...places.keys()].map((id) => [id, env.rect(id)]));
    change(M.patched(M.board().items, new Set(places.keys()), (item) => places.get(item.id)));
    if (!calm()) { tween = { from, start: performance.now(), k: 0 }; wake(); }
  }
  /** The things that move along: what lies in a chosen frame. */
  function withInside(ids) {
    const all = new Set(ids), frames = [...ids].map((id) => byId.get(id)).filter((item) => item?.type === "frame");
    if (frames.length) for (const item of ordered) {
      if (item.type === "arrow") { if ([item.from, item.to].some((end) => !end.id && frames.some((f) => holds(f, end)))) all.add(item.id); } else if (frames.some((f) => f !== item && holds(f, middle(item)) && f.w * f.h > item.w * item.h)) all.add(item.id);
    }
    return all;
  }
  const moved = (list, ids, dx, dy) => M.patched(list, ids, (item) => (item.type === "arrow" ? { from: item.from.id ? item.from : { x: item.from.x + dx, y: item.from.y + dy }, to: item.to.id ? item.to : { x: item.to.x + dx, y: item.to.y + dy } } : { x: item.x + dx, y: item.y + dy }));
  function arrange(how) {
    index();
    const chosen = pickedItems().filter((item) => M.isSolid(item) && item.type !== "frame");
    const frames = ordered.filter((item) => item.type === "frame"), loose = (item) => !frames.some((f) => holds(f, middle(item)));
    const list = chosen.length > 1 ? chosen : ordered.filter((item) => M.isSolid(item) && item.type !== "frame" && item.type !== "draw" && loose(item));
    if (list.length < 2) return toast("There is nothing to arrange yet.");
    const places = M.arranged(list, how);
    if (chosen.length < 2) { // keep clear of frames and drawings, which stay where they are
      const stay = ordered.filter((item) => M.isSolid(item) && !places.has(item.id)), next = list.map((item) => ({ ...item, ...places.get(item.id) }));
      if (stay.some((s) => next.some((r) => M.crosses(s, r)))) { const down = M.boundsOf(stay).y + M.boundsOf(stay).h + 80 - M.boundsOf(next).y; for (const [id, p] of places) places.set(id, { x: p.x, y: p.y + down }); }
    }
    moveTo(places);
    fly(M.boundsOf(chosen.length > 1 ? list.map((item) => ({ ...item, ...places.get(item.id) })) : M.board().items.filter(M.isSolid)));
  }
  function align(how) {
    const list = pickedItems().filter(M.isSolid);
    if (list.length < 2) return;
    const b = M.boundsOf(list), places = new Map();
    if (how === "across" || how === "down") {
      const [p, s] = how === "across" ? ["x", "w"] : ["y", "h"], sorted = [...list].sort((a, c) => a[p] - c[p]), gap = Math.max(12, (b[s] - list.reduce((n, item) => n + item[s], 0)) / (list.length - 1));
      let next = b[p];
      for (const item of sorted) { places.set(item.id, { x: item.x, y: item.y, [p]: next }); next += item[s] + gap; }
    } else for (const item of list) places.set(item.id, { x: { left: b.x, center: b.x + (b.w - item.w) / 2, right: b.x + b.w - item.w }[how] ?? item.x, y: { top: b.y, middle: b.y + (b.h - item.h) / 2, bottom: b.y + b.h - item.h }[how] ?? item.y });
    moveTo(places);
  }
  function erase() { if (!picked.size) return; const n = picked.size; change(M.without(items(), picked), { select: [] }); toast(n === 1 ? "Deleted" : `${n} things deleted`, { undo: () => { if (shown === self) step(M.undo); } }); }
  function duplicate() { const list = pickedItems(); if (!list.length) return; const made = M.copies(list, 24, 24); change([...items(), ...made], { select: made.map((item) => item.id) }); }
  function order(front) { const mine = items().filter((item) => picked.has(item.id)), rest = items().filter((item) => !picked.has(item.id)); if (mine.length) change(front ? [...rest, ...mine] : [...mine, ...rest]); }
  function group(together) { const list = pickedItems(); if (together && list.length < 2) return toast("Select two or more things first."); if (!list.length) return; const id = uid(); change(M.patched(items(), picked, { group: together ? id : undefined })); toast(together ? "Grouped" : "Ungrouped"); }
  function frameAround() { const b = pickedBox(); if (!b) return; const made = M.newItem("frame", { x: b.x - 30, y: b.y - 30, w: b.w + 60, h: b.h + 60, ...lookOf("frame") }); if (change([made, ...items()], { select: [made.id] })) edit(made); }
  function setStyle(patch) {
    if (picked.size) change(M.patched(items(), picked, (item) => (patch.size && !["card", "quote", "text", "draw", "arrow", "image"].includes(item.type) ? {} : typeof patch.size === "number" ? { size: sizeStep(item, patch.size) } : patch)), { join: patch.color === undefined ? null : `color-${[...picked].join()}` });
    for (const type of picked.size ? new Set(pickedItems().map((item) => item.type)) : [MADE_BY[tool]]) if (LOOKS[type]) setLook(type, typeof patch.size === "number" ? { size: sizeStep({ type, size: picked.size ? pickedItems().find((item) => item.type === type).size : lookOf(type).size }, picked.size ? 0 : patch.size) } : patch);
    drawBar();
  }
  const sizeStep = ({ type, size }, d) => { const steps = type === "draw" || type === "arrow" ? [1.5, 2, 3, 5, 8, 14] : [11, 13, 15, 18, 24, 32, 44, 64, 96]; const now = steps.reduce((best, s, i) => (Math.abs(s - size) < Math.abs(steps[best] - size) ? i : best), 0); return d ? steps[clamp(now + d, 0, steps.length - 1)] : size; };

  /* ---- Writing on a card */
  function placeOf(item) {
    const r = item.type === "arrow" ? null : env.rect(item.id) ?? item;
    if (item.type === "arrow") { const [x, y] = along(curveOf(item, env), 0.5); return { x: x - 110, y: y - 14, w: 220, h: 28, size: 14 }; }
    if (item.type === "frame") { const size = titleSize(cam.z); return { x: r.x, y: r.y - size * 1.5, w: Math.max(r.w, 200 / cam.z), h: size * 1.4, size }; }
    if (item.type === "image") return { x: r.x + PAD - 4, y: r.y + pictureHeight(item) + 4, w: r.w - PAD * 2 + 8, h: Math.max(item.size * 1.35 * 2, r.h - pictureHeight(item) - footOf(item)), size: item.size };
    if (item.type === "text") return { x: r.x + 1, y: r.y + 1, w: r.w + 12, h: r.h, size: item.size };
    const left = item.type === "quote" ? PAD + 6 : PAD;
    return { x: r.x + left - 3, y: r.y + PAD - 3, w: r.w - left - PAD + 6, h: Math.max(30, r.h - PAD * 2 - footOf(item) + 6), size: item.size };
  }
  function edit(item, fresh = false) {
    finish();
    index();
    if (!fresh && !byId.has(item.id)) return;
    const near = placeOf(item).size * cam.z;
    if (item.type !== "frame" && near < 10) fly(rectOf(item), { ms: 0, most: 1, margin: 80 });
    const single = item.type === "frame" || item.type === "arrow";
    const field = el(single ? "input" : "textarea", { className: `board-edit ${item.type}`, value: item.text, "aria-label": single ? (item.type === "frame" ? "Title of the frame" : "Words on the arrow") : "Text", spellcheck: true, maxLength: single ? 200 : 20000 });
    if (item.type === "card" && item.color) Object.assign(field.style, { background: item.color, color: "#1c1b18", caretColor: "#1c1b18" });
    if (item.color === "#1d1d1b" || item.color === "#e5383b") field.style.color = field.style.caretColor = item.type === "card" ? "#fff" : "";
    editing = { item, field, fresh, join: `edit-${uid()}` };
    field.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Escape" || (e.key === "Enter" && (single || e.ctrlKey || e.metaKey))) { e.preventDefault(); finish(); canvas.focus({ preventScroll: true }); } };
    field.oninput = () => { if (item.type === "card" || item.type === "quote" || item.type === "image" || !editing.fresh) store(); wake(); };
    field.onblur = () => finish();
    stage.append(field);
    place();
    field.focus({ preventScroll: true });
    if (single) field.select(); else field.setSelectionRange(field.value.length, field.value.length);
    wake();
  }
  /** Puts what has been typed on the board. */
  function store() {
    if (!editing) return;
    const { item, field, join } = editing, text = field.value;
    if (editing.fresh) { if (!text.trim()) return; editing.fresh = false; M.setItems([...items(), M.newItem("text", { ...item, text })], join); } else {
      const now = index().get(item.id);
      if (!now || now.text === text) return;
      M.setItems(M.patched(items(), new Set([item.id]), (old) => { const next = { ...old, text }; return old.type === "card" || old.type === "quote" ? { text, h: Math.max(old.h, Math.ceil(fullHeight(next))) } : { text }; }), join);
    }
    refresh();
  }
  function finish() {
    if (!editing) return;
    store();
    const { item, field, fresh, join } = editing;
    editing = null;
    field.onblur = null;
    field.remove();
    const now = index().get(item.id);
    if (now?.type === "text" && !now.text.trim()) change(M.without(items(), new Set([item.id])), { join });
    if (!fresh && index().has(item.id)) pick([item.id]);
    drawBar();
    wake();
  }
  M.beforeSave.run = () => { store(); keepView(); };
  /** Keeps the text field and the small toolbar beside what they belong to. */
  function place() {
    if (editing) {
      const item = index().get(editing.item.id) ?? editing.item, p = placeOf(item), { z } = cam, { field } = editing;
      const high = item.type === "text" ? Math.max(p.size * 1.4, field.scrollHeight / z) : p.h;
      Object.assign(field.style, { left: `${(p.x - cam.x) * z}px`, top: `${(p.y - cam.y) * z}px`, width: `${p.w * z}px`, height: `${high * z}px`, fontSize: `${p.size * z}px`, fontWeight: item.type === "text" || item.type === "frame" ? 600 : 450 });
    }
    const busy = drag || flying || editing;
    bar.classList.toggle("away", !!busy);
    if (bar.hidden || busy) return;
    const b = picked.size && pickedBox(), w = bar.offsetWidth, h = bar.offsetHeight;
    const x = b ? (b.x + b.w / 2 - cam.x) * cam.z - w / 2 : width / 2 - w / 2;
    let y = 12;
    if (b) { y = (b.y - cam.y) * cam.z - h - 18 - (pickedItems().some((i) => i.type === "frame") ? titleSize(cam.z) * cam.z * 1.4 : 0); if (y < 8) y = (b.y + b.h - cam.y) * cam.z + 18; }
    bar.style.transform = `translate(${Math.round(clamp(x, 66, Math.max(66, width - w - 8)))}px, ${Math.round(clamp(y, 8, height - h - 8))}px)`;
  }
  function drawBar() {
    const list = pickedItems(), making = MADE_BY[tool];
    bar.hidden = !!showing || (!list.length && !making);
    if (bar.hidden) return;
    const color = list.length ? (list.every((item) => item.color === list[0].color) ? list[0].color : undefined) : lookOf(making).color;
    const swatches = el("div", { className: "board-colors", role: "group", "aria-label": "Color" }, ...M.COLORS.map(([value, name]) => el("button", { title: name, "aria-label": name, "aria-pressed": value === color, className: value ? "" : "plain", style: value ? { background: value } : {}, onclick: () => setStyle({ color: value }) })));
    const parts = [swatches], one = list.length === 1 ? list[0] : null;
    if (list.length ? list.some((item) => item.type !== "frame") : making !== "frame") { const lines = list.length ? list.every((item) => ["draw", "arrow"].includes(item.type)) : ["draw", "arrow"].includes(making); parts.push(iconButton("minus", lines ? "Thinner" : "Smaller text", () => setStyle({ size: -1 })), iconButton("plus", lines ? "Thicker" : "Larger text", () => setStyle({ size: 1 }))); }
    if (list.length) {
      parts.push(el("i"));
      if (one && one.type !== "draw") parts.push(iconButton("pen", { frame: "Change the title (Enter)", arrow: "Words on the arrow (Enter)", image: "Write a caption (Enter)" }[one.type] ?? "Edit the text (Enter)", () => edit(one)));
      if (one?.src) parts.push(iconButton("forward", `Go to ${sourceName(one.src)} (O)`, () => visit(one.src)));
      if (list.length > 1) parts.push(iconButton("board-arrange", "Arrange and align", (e) => arrangeMenu(e.currentTarget), { "aria-haspopup": "menu" }), iconButton("board-group", "Group (Ctrl+G)", () => group(true)));
      parts.push(iconButton("copy", "Duplicate (Ctrl+D)", duplicate), iconButton("trash", "Delete", erase), iconButton("more", "More", (e) => openMenu(e.currentTarget, moreFor(list)), { "aria-haspopup": "menu" }));
    }
    bar.replaceChildren(...parts);
    bar.onpointerdown = (e) => { if (!e.target.closest("input")) e.preventDefault(); };
  }
  const moreFor = (list) => [
    list.length === 1 && list[0].src ? ["Go to the page", () => visit(list[0].src), "O"] : false, ["Copy", () => document.execCommand("copy"), "Ctrl+C"], ["Duplicate", duplicate, "Ctrl+D"], ["Put a frame around it", frameAround], null,
    ["To the front", () => order(true), "]"], ["To the back", () => order(false), "["], list.length > 1 && ["Group", () => group(true), "Ctrl+G"], list.some((item) => item.group) && ["Ungroup", () => group(false), "Ctrl+Shift+G"], ["Zoom to it", () => fly(pickedBox(), { most: 2 }), "2"], null, ["Delete", erase, "Delete"],
  ];
  const arrangeMenu = (from) => { const many = pickedItems().filter(M.isSolid).length > 1; openMenu(from, [["In a grid", () => arrange("grid")], ["By color", () => arrange("color")], ["By file and page", () => arrange("page")], ...(many ? [null, ["Align left", () => align("left")], ["Align centers", () => align("center")], ["Align right", () => align("right")], ["Align top", () => align("top")], ["Align middles", () => align("middle")], ["Align bottom", () => align("bottom")], null, ["Even gaps across", () => align("across")], ["Even gaps down", () => align("down")]] : [])]); };

  /* ---- The pointer */
  function setTool(id) { finish(); tool = id; for (const button of tools.querySelectorAll("[data-tool]")) button.setAttribute("aria-pressed", button.dataset.tool === id); if (MADE_BY[id]) picked = new Set(); drawBar(); cursor(); wake(); }
  function cursor(p) {
    let name = { hand: "grab", card: "copy", text: "text", pen: "crosshair", arrow: "crosshair", frame: "crosshair" }[tool] ?? "";
    if (spaceDown) name = "grab";
    if (drag?.kind === "pan") name = "grabbing";
    else if (tool === "select" && p && !spaceDown) { const h = grabbed(p); if (h) name = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize" }[h] ?? "move"; else { const item = hit(p); if (item) name = inFoot(item, p) ? "pointer" : "move"; } }
    canvas.style.cursor = name;
  }
  const grabbed = (p) => handles().find(([x, y]) => Math.hypot(p.x - x, p.y - y) < 10 / cam.z)?.[2];
  const cancelDrag = () => { drag = null; shift = live = box = over = null; guides = []; index(); picked = new Set([...picked].filter((id) => byId.has(id))); drawBar(); wake(); };
  canvas.onpointerdown = (e) => {
    const { sx, sy } = at(e), p = toWorld(sx, sy);
    finish();
    canvas.focus({ preventScroll: true });
    flying = zooming = null;
    if (e.pointerType === "touch") { touches.set(e.pointerId, { sx, sy }); if (touches.size === 2) { cancelDrag(); drag = { kind: "pinch" }; } if (touches.size > 1) return; }
    if (e.button === 2) return;
    canvas.setPointerCapture(e.pointerId);
    const begin = (kind, more) => { drag = { kind, sx, sy, start: p, ...more }; };
    if (e.button === 1 || spaceDown || tool === "hand") { e.preventDefault(); begin("pan", { cam }); return cursor(); }
    if (tool === "card") { const look = lookOf("card"), item = M.newItem("card", { x: p.x - 110, y: p.y - 70, w: 220, h: 140, ...look }); setTool("select"); if (change([...items(), item], { select: [item.id] })) requestAnimationFrame(() => edit(item)); return; }
    if (tool === "text") { const item = M.newItem("text", { x: p.x, y: p.y - 18, w: 320, ...lookOf("text") }); setTool("select"); requestAnimationFrame(() => edit(item, true)); return; }
    if (tool === "pen") { begin("pen", { raw: [p], item: null }); return trace(); }
    if (tool === "frame") return begin("frame");
    if (tool === "arrow") { const from = hit(p, M.isSolid); return begin("arrow", { from: from ? { id: from.id } : { x: p.x, y: p.y } }); }
    const handle = grabbed(p);
    if (handle === "from" || handle === "to") { const item = pickedItems()[0]; return begin("arrow", { end: handle, old: item, from: item.from }); }
    if (handle) return begin("size", { handle, box: M.boundsOf(pickedItems().filter(M.isSolid)), list: items() });
    const item = hit(p), many = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!item) { begin("box", { keep: many ? new Set(picked) : new Set() }); if (!many) pick([]); return; }
    if (many) { const ids = grouped([item.id]), off = picked.has(item.id); pick(off ? [...picked].filter((id) => !ids.has(id)) : [...picked, ...ids], { whole: false }); if (off) return; } else if (!picked.has(item.id)) pick([item.id]);
    begin("move", { item, copy: e.altKey, foot: inFoot(item, p) && !many });
  };
  canvas.onpointermove = (e) => {
    const { sx, sy } = at(e), p = toWorld(sx, sy);
    pointer = p;
    if (touches.has(e.pointerId)) {
      if (drag?.kind === "pinch" && touches.size === 2) {
        const [a, b] = [...touches.values()], before = { d: Math.hypot(a.sx - b.sx, a.sy - b.sy), x: (a.sx + b.sx) / 2, y: (a.sy + b.sy) / 2 };
        touches.set(e.pointerId, { sx, sy });
        const [c, d] = [...touches.values()], x = (c.sx + d.sx) / 2, y = (c.sy + d.sy) / 2, q = toWorld(before.x, before.y), z = clamp((cam.z * Math.hypot(c.sx - d.sx, c.sy - d.sy)) / (before.d || 1), MIN_Z, MAX_Z);
        cam = { x: q.x - x / z, y: q.y - y / z, z };
        saveView();
        return wake();
      }
      touches.set(e.pointerId, { sx, sy });
    }
    if (!drag || drag.kind === "pinch") return cursor(p);
    const far = Math.hypot(sx - drag.sx, sy - drag.sy) > 3;
    if (drag.kind === "pan") { cam = { ...cam, x: drag.cam.x - (sx - drag.sx) / cam.z, y: drag.cam.y - (sy - drag.sy) / cam.z }; saveView(); return wake(); }
    if (drag.kind === "pen") { for (const s of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const q = at(s); drag.raw.push(toWorld(q.sx, q.sy)); } trace(); return wake(); }
    if (!far && !drag.on) return;
    if (!drag.on) { drag.on = true; if (drag.kind === "move") beginMove(); }
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    if (drag.kind === "move") { shift = { ids: drag.ids, ...snap(dx, dy, e) }; }
    if (drag.kind === "box" || drag.kind === "frame") box = { x: Math.min(p.x, drag.start.x), y: Math.min(p.y, drag.start.y), w: Math.abs(dx), h: Math.abs(dy) };
    if (drag.kind === "box") pick([...drag.keep, ...ordered.filter((item) => { const r = rectOf(item); return r && (item.type === "frame" ? holds(box, r) && holds(box, { x: r.x + r.w, y: r.y + r.h }) : M.crosses(r, box)); }).map((item) => item.id)]);
    if (drag.kind === "arrow") aim(p);
    if (drag.kind === "size") resize(dx, dy, e.shiftKey);
    wake();
  };
  const end = (e) => {
    touches.delete(e.pointerId);
    if (!drag) return;
    if (drag.kind === "pinch") { if (!touches.size) drag = null; return; }
    if (e.type === "pointercancel") return cancelDrag();
    const d = drag, { sx, sy } = at(e), p = toWorld(sx, sy), s = shift, sized = live, b = box;
    cancelDrag();
    if (d.kind === "move") {
      if (!d.on) { if (d.foot) return visit(d.item.src); if (picked.size > 1 && !(e.shiftKey || e.ctrlKey || e.metaKey)) pick([d.item.id]); return; }
      if (s && (s.x || s.y)) change(moved(d.copied ?? items(), s.ids, s.x, s.y));
    }
    if (d.kind === "size" && sized) change(sized);
    if (d.kind === "pen") change([...items(), { ...d.item, id: uid() }]);
    if (d.kind === "frame") { const r = b && b.w * cam.z > 20 && b.h * cam.z > 20 ? b : { x: p.x - 300, y: p.y - 200, w: 600, h: 400 }, item = M.newItem("frame", { ...r, ...lookOf("frame") }); setTool("select"); if (change([item, ...items()], { select: [item.id] })) edit(item); }
    if (d.kind === "arrow" && d.item) {
      if (d.old) change(items().map((item) => (item.id === d.old.id ? d.item : item))); else { const item = { ...d.item, id: uid() }; setTool("select"); change([...items(), item], { select: [item.id] }); }
    }
    cursor(p);
  };
  canvas.onpointerup = canvas.onpointercancel = end;
  function beginMove() {
    if (drag.copy) { const made = M.copies(pickedItems(), 0, 0); if (made.length) { live = drag.copied = [...items(), ...made]; pick(made.map((item) => item.id)); } }
    index();
    drag.ids = withInside(picked);
    drag.box = M.boundsOf([...drag.ids].map((id) => byId.get(id)).filter(M.isSolid));
    drag.others = ordered.filter((item) => M.isSolid(item) && item.type !== "draw" && !drag.ids.has(item.id) && M.crosses(item, viewBox())).slice(0, 400);
  }
  /** Lines things up with their neighbours. Ctrl turns that off. */
  function snap(dx, dy, e) {
    guides = [];
    if (!drag.box || e.ctrlKey || e.metaKey) return { x: dx, y: dy };
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    const b = { ...drag.box, x: drag.box.x + dx, y: drag.box.y + dy }, limit = 6 / cam.z, best = { x: null, y: null };
    for (const o of drag.others) for (const [p, s] of [["x", "w"], ["y", "h"]]) for (const mine of [0, 0.5, 1]) for (const theirs of [0, 0.5, 1]) { const gap = o[p] + o[s] * theirs - b[p] - b[s] * mine; if (Math.abs(gap) < (best[p]?.size ?? limit)) best[p] = { size: Math.abs(gap), gap, o, line: o[p] + o[s] * theirs }; }
    if (best.x && !(e.shiftKey && !dx)) { b.x += best.x.gap; const { o, line } = best.x; guides.push([line, Math.min(o.y, b.y), line, Math.max(o.y + o.h, b.y + b.h)]); }
    if (best.y && !(e.shiftKey && !dy)) { b.y += best.y.gap; const { o, line } = best.y; guides.push([Math.min(o.x, b.x), line, Math.max(o.x + o.w, b.x + b.w), line]); }
    return { x: b.x - drag.box.x, y: b.y - drag.box.y };
  }
  function resize(dx, dy, even) {
    const { handle, box: b, list } = drag, solid = list.filter((item) => picked.has(item.id) && M.isSolid(item));
    const west = handle.includes("w"), north = handle.includes("n"), least = 24;
    let w = Math.max(least, b.w + (west ? -dx : dx)), h = Math.max(least, b.h + (north ? -dy : dy));
    const whole = solid.length > 1 || even || solid[0].type === "image";
    if (whole) { const k = Math.max(w / b.w, solid[0].type === "image" && solid.length === 1 ? 0 : h / b.h, 0.05); w = b.w * k; h = b.h * k; }
    const ox = west ? b.x + b.w - w : b.x, oy = north ? b.y + b.h - h : b.y, kx = w / b.w, ky = h / b.h;
    live = M.patched(list, new Set(solid.map((item) => item.id)), (item) => ({ x: ox + (item.x - b.x) * kx, y: oy + (item.y - b.y) * ky, w: Math.max(8, item.w * kx), h: Math.max(8, item.h * ky), ...(item.type === "text" && solid.length > 1 ? { size: clamp(item.size * kx, 6, 200) } : {}) }));
    if (north && solid.length === 1 && autoHeight(solid[0])) live = live.map((item) => (item.id === solid[0].id ? { ...item, y: b.y + b.h - item.h } : item));
  }
  function aim(p) {
    const { old, end: which } = drag, other = old ? (which === "from" ? old.to : old.from) : drag.from;
    const target = hit(p, (item) => M.isSolid(item) && item.id !== other.id);
    over = target?.id ?? null;
    const to = target ? { id: target.id } : { x: p.x, y: p.y };
    drag.item = old ? { ...old, [which]: to } : M.clean({ id: "making", type: "arrow", ...lookOf("arrow"), from: drag.from, to });
    if (old) { live = items().map((item) => (item.id === old.id ? drag.item : item)); }
  }
  function trace() {
    const raw = drag.raw.filter((q, i, all) => !i || i === all.length - 1 || Math.hypot(q.x - all[i - 1].x, q.y - all[i - 1].y) * cam.z > 1.5), xs = raw.map((q) => q.x), ys = raw.map((q) => q.y);
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(1, Math.max(...xs) - x), h = Math.max(1, Math.max(...ys) - y), part = (v) => Math.round(v * 1e4) / 1e4;
    drag.item = { id: "making", type: "draw", text: "", ...lookOf("draw"), x, y, w, h, points: raw.map((q) => [part((q.x - x) / w), part((q.y - y) / h)]) };
  }
  canvas.ondblclick = (e) => {
    if (tool !== "select") return;
    const { sx, sy } = at(e), p = toWorld(sx, sy), item = hit(p);
    if (!item) { const made = M.newItem("card", { x: p.x - 110, y: p.y - 70, w: 220, h: 140, ...lookOf("card") }); if (change([...items(), made], { select: [made.id] })) edit(made); return; }
    if (item.type === "image" && item.src) return visit(item.src);
    if (item.type !== "draw") edit(item);
  };
  canvas.oncontextmenu = (e) => {
    e.preventDefault();
    const { sx, sy } = at(e), p = toWorld(sx, sy), item = hit(p), here = { x: e.clientX, y: e.clientY };
    pointer = p;
    if (item && !picked.has(item.id)) pick([item.id]);
    openMenu(here, item ? moreFor(pickedItems()) : [["New card", () => canvas.ondblclick(e)], ["Paste", async () => { try { paste(await navigator.clipboard.readText()); } catch { toast("Press Ctrl+V to paste."); } }, "Ctrl+V"], ["Select all", () => pick(items().map((i) => i.id)), "Ctrl+A"], null, ["Show everything", () => fitAll(), "0"], ["Overview in the corner", () => { prefs.set("board-map", !prefs.get("board-map", true)); wake(); }, "", prefs.get("board-map", true)]]);
  };
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 32 : 1, { sx, sy } = at(e);
    if (e.ctrlKey || e.metaKey) return zoomBy(Math.exp(clamp(-e.deltaY * unit, -120, 120) * (Math.abs(e.deltaY) < 40 ? 0.012 : 0.0026)), sx, sy);
    if (e.shiftKey && !e.deltaX) pan(e.deltaY * unit, 0); else pan(e.deltaX * unit, e.deltaY * unit);
  }, { passive: false });
  const mapGo = (e) => { if (!mapView || !(e.buttons & 1)) return; const r = map.getBoundingClientRect(), x = (e.clientX - r.left - mapView.ox) / mapView.k, y = (e.clientY - r.top - mapView.oy) / mapView.k; flying = zooming = null; cam = { ...cam, x: x - width / 2 / cam.z, y: y - height / 2 / cam.z }; saveView(); wake(); };
  map.onpointerdown = (e) => { map.setPointerCapture(e.pointerId); mapGo(e); };
  map.onpointermove = mapGo;

  /* ---- Copy and paste */
  const KIND = "application/x-folio-board";
  const ours = (e) => shown === self && !showing && !document.querySelector("dialog[open]") && !e.target.closest?.("input, textarea");
  const listen = (target, name, fn, options) => { target.addEventListener(name, fn, options); quiet.push(() => target.removeEventListener(name, fn, options)); };
  const toClipboard = (e) => {
    if (!ours(e) || !picked.size) return;
    const list = pickedItems(), whole = list.filter((item) => item.type !== "arrow" || [item.from, item.to].every((x) => !x.id || picked.has(x.id)));
    e.preventDefault();
    e.clipboardData.setData(KIND, JSON.stringify(whole));
    e.clipboardData.setData("text/plain", readingOrder(list.filter(M.isSolid)).map((item) => [item.text, item.src && `(${sourceName(item.src)})`].filter(Boolean).join(" ")).filter(Boolean).join("\n\n"));
    if (e.type === "cut") erase(); else toast("Copied");
  };
  listen(document, "copy", toClipboard);
  listen(document, "cut", toClipboard);
  const spot = () => { const v = viewBox(); return pointer && holds(v, pointer) ? pointer : middle(v); };
  function addHere(list, p = spot()) {
    if (!list.length) return;
    const b = M.boundsOf(list.filter(M.isSolid)) ?? { x: 0, y: 0, w: 0, h: 0 };
    const made = M.copies(list, p.x - b.x - b.w / 2, p.y - b.y - b.h / 2);
    if (change([...items(), ...made], { select: made.map((item) => item.id) }) && made[0]) reveal(made[0]);
  }
  function paste(text) { const words = text.trim(); if (!words) return; const card = M.newItem("card", { text: words.slice(0, 20000), ...lookOf("card"), w: words.length > 400 ? 360 : 220, h: 80 }); addHere([{ ...card, h: Math.max(80, Math.ceil(fullHeight(card))) }]); }
  async function addFiles(files) {
    const { pictureItem } = await import("./collect.js"), made = [];
    for (const file of files) { try { made.push(await pictureItem(file)); } catch { toast(`“${file.name}” is not a picture that can be shown.`); } }
    if (made.length && shown === self) addHere(M.pack(made, 0, 0));
  }
  listen(document, "paste", (e) => {
    if (!ours(e)) return;
    e.preventDefault();
    const mine = e.clipboardData.getData(KIND), files = [...e.clipboardData.files].filter((file) => file.type.startsWith("image/"));
    if (mine) { try { addHere(M.cleanItems(JSON.parse(mine))); } catch { toast("That could not be pasted."); } } else if (files.length) addFiles(files); else paste(e.clipboardData.getData("text/plain"));
  });
  const pictureDrop = (e) => [...(e.dataTransfer?.items ?? [])].some((item) => item.kind === "file" && item.type.startsWith("image/"));

  /* ---- Search */
  const field = el("input", { type: "search", placeholder: "Search the board", "aria-label": "Search the board", className: "board-search", spellcheck: false }), count = el("output", { className: "note" });
  function search(jump = true) {
    query = field.value.trim().toLowerCase();
    const words = query.split(/\s+/);
    hits = query ? readingOrder(items().filter((item) => item.type !== "arrow" || item.text).map((item) => ({ ...item, ...(item.type === "arrow" ? outerRect(item, env) : {}) }))).filter((item) => { const text = `${item.text} ${item.src ? sourceName(item.src) : ""}`.toLowerCase(); return words.every((w) => text.includes(w)); }).map((item) => item.id) : [];
    hitAt = clamp(jump ? 0 : hitAt, hits.length ? 0 : -1, hits.length - 1);
    count.textContent = !query ? "" : hits.length ? `${hitAt + 1} of ${hits.length}` : "Nothing found";
    if (jump && hits.length) showHit(); else wake();
  }
  function showHit() { index(); count.textContent = `${hitAt + 1} of ${hits.length}`; const item = byId.get(hits[hitAt]); if (item) { say.textContent = describe(item); fly(rectOf(item), { most: 1, margin: 160 }); } }
  field.oninput = () => search();
  field.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && hits.length) { e.preventDefault(); hitAt = (hitAt + (e.shiftKey ? -1 : 1) + hits.length) % hits.length; showHit(); }
    if (e.key === "Escape") { e.preventDefault(); const found = hits[hitAt]; field.value = ""; search(false); if (found) pick([found]); canvas.focus(); }
  };

  /* ---- Presenting: from frame to frame */
  const shade = (view) => { const r = env.rect(showing.stops[showing.at]); if (!r) return; const k = flying ? 0.35 : 0.88; g.globalAlpha = k; g.fillStyle = theme.desk; g.beginPath(); g.rect(view.x - 10, view.y - 10, view.w + 20, view.h + 20); g.rect(r.x + r.w + 4, r.y - 4, -r.w - 8, r.h + 8); g.fill("evenodd"); g.globalAlpha = 1; };
  const showCount = el("output"), showBar = el("div", { className: "board-float board-show", role: "toolbar", "aria-label": "Presentation", hidden: true }, iconButton("left", "Previous (←)", () => goShow(-1)), showCount, iconButton("right", "Next (→)", () => goShow(1)), iconButton("close", "Stop presenting (Esc)", () => stopShow()));
  function present() {
    finish();
    index();
    const frames = readingOrder(items().filter((item) => item.type === "frame")), stops = frames.length ? frames : readingOrder(items().filter((item) => M.isSolid(item) && item.type !== "draw"));
    if (!stops.length) return toast("Put something on the board first.");
    pick([]);
    field.value = ""; search(false);
    keepView();
    showing = { stops: stops.map((item) => item.id), at: -1, back: cam };
    self.node.classList.add("showing");
    bar.hidden = true; map.hidden = true; showBar.hidden = false;
    self.node.requestFullscreen?.().then(() => { if (showing) showing.full = true; }, () => {});
    goShow(1);
    canvas.focus();
  }
  function goShow(d) {
    const next = showing.at + d;
    if (next >= showing.stops.length) return stopShow();
    if (next < 0) return;
    showing.at = next;
    showCount.textContent = `${next + 1} / ${showing.stops.length}`;
    flyTo();
  }
  function flyTo(ms) { index(); const item = byId.get(showing.stops[showing.at]), r = env.rect(item.id), c = toWorld(width / 2, height / 2), far = Math.hypot(middle(r).x - c.x, middle(r).y - c.y) * cam.z / Math.max(width, height); say.textContent = describe(item); fly(r, { ms: ms ?? clamp(650 + far * 260, 650, 1500), most: 3, margin: Math.min(width, height) * 0.05, hump: Math.min(0.9, far * 0.35) }); }
  function stopShow() {
    if (!showing) return;
    const { back } = showing;
    showing = null;
    self.node.classList.remove("showing");
    showBar.hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    flying = null;
    cam = back;
    drawBar(); refresh(); saveView();
    canvas.focus();
  }
  listen(document, "fullscreenchange", () => { if (!document.fullscreenElement && showing?.full) stopShow(); });

  /* ---- Boards */
  function changeBoard(id) { finish(); keepView(); if (id) M.choose(id); live = shift = tween = null; showBoard(); }
  function showBoard() {
    title.replaceChildren(el("span", { textContent: M.board().name }), icon("down"));
    canvas.setAttribute("aria-roledescription", `Board ${M.board().name}`);
    pick([]);
    field.value = ""; query = ""; count.textContent = "";
    const { view } = M.board();
    if (view) { cam = { ...view }; saveView(); } else fitAll({ ms: 0, most: 1 });
    refresh();
  }
  const askName = async (heading, value, submit) => (await formBox({ title: heading, submit, fields: [{ name: "name", label: "Name", value, placeholder: "Thesis, chapter 2" }], check: ({ name }) => (name.trim() ? null : "Enter a name.") }))?.name;
  const boardMenu = () => openMenu(title, [
    ...M.sorted().map((b) => [b.name, () => changeBoard(b.id), plural(b.items.length, "thing"), b === M.board()]), null,
    ["New board…", async () => { const name = await askName("New board", "", "Create"); if (name) { finish(); keepView(); M.newBoard(name); changeBoard(); } }],
    ["Rename…", async () => { const name = await askName("Rename the board", M.board().name, "Rename"); if (name) { M.rename(name); title.firstChild.textContent = M.board().name; } }],
    ["Duplicate", () => { finish(); keepView(); const { name, items: list, view } = M.board(); M.newBoard(`${name} copy`, M.copies(list, 0, 0)).view = view; changeBoard(); }],
    ["Delete this board", () => { finish(); clearTimeout(viewTimer); const { name } = M.board(), back = M.removeBoard(); live = shift = null; showBoard(); toast(`“${name}” deleted`, { undo: () => { if (shown === self) { finish(); keepView(); } back(); if (shown === self) showBoard(); } }); }],
  ]);
  const title = el("button", { className: "board-title", title: "Boards", "aria-haspopup": "menu", onclick: boardMenu });
  const undoButton = iconButton("undo", "Undo (Ctrl+Z)", () => step(M.undo)), redoButton = iconButton("redo", "Redo (Ctrl+Y)", () => step(M.redo));
  const labelled = (name, text, tip, run, props = {}) => el("button", { className: "tool", title: tip, onclick: (e) => run(e.currentTarget), ...props }, icon(name), el("span", { textContent: text }));
  const exportNow = async () => { finish(); index(); (await import("./export.js")).exportBoard(M.board(), picked, readingOrder(items().filter((item) => item.type === "frame"))); };
  const help = () => dialog({ title: "Keys on the board", body: el("dl", { className: "board-keys" }, ...KEYS.flatMap(([key, text]) => [el("dt", { textContent: key }), el("dd", { textContent: text })])) });
  const fromPdf = (button) => {
    if (!app.doc) return toast("Open a PDF first. Then its pages, clippings and highlights can go on the board.");
    const act = (fn) => async () => { const collect = await import("./collect.js"); await fn(collect); showNew(); };
    openMenu(button, [[`Page ${app.view.page} of “${app.doc.baseName.slice(0, 40)}”`, act((c) => c.addPages([app.view.page]))], ["Several pages…", act((c) => c.askPages())], ["All highlights of this file", act((c) => c.addHighlights())], ["Clip a part of a page", async () => { const { startClip } = await import("./collect.js"); self.close(); startClip(); }]]);
  };
  /** Shows what has come from outside since the board was last looked at. */
  function showNew() { const { ids } = M.added; M.added.quiet?.(); if (!ids.size) return; refresh(); index(); const fresh = [...ids].filter((id) => byId.has(id)); ids.clear(); if (!fresh.length) return; pick(fresh); fly(M.boundsOf(fresh.map((id) => env.rect(id))), { most: 1, margin: 110 }); }
  const zoomLabel = el("button", { title: "Zoom", "aria-haspopup": "menu", onclick: () => openMenu(zoomLabel, [["Show everything", () => fitAll(), "0"], ["Real size", () => zoomBy(1 / cam.z), "1"], picked.size > 0 && ["The selection", () => fly(pickedBox(), { most: 2 }), "2"]]) });

  const tools = el("div", { className: "board-float board-tools", role: "toolbar", "aria-label": "Board tools", "aria-orientation": "vertical" },
    ...TOOLS.map(([id, name, label, key]) => iconButton(name, `${label} (${key})`, () => { setTool(id); canvas.focus(); }, { "aria-pressed": id === "select", dataset: { tool: id } })), el("i"),
    iconButton("plus", "Add from the open PDF", (e) => fromPdf(e.currentTarget), { "aria-haspopup": "menu" }), iconButton("board-image", "Add pictures from files", async () => addFiles(await (await import("./collect.js")).choosePictures())));
  const stage = el("div", { className: "board-stage" }, canvas, hint, tools, bar, showBar, el("div", { className: "board-float board-zoom" }, iconButton("minus", "Zoom out (−)", () => zoomBy(0.8)), zoomLabel, iconButton("plus", "Zoom in (+)", () => zoomBy(1.25)), iconButton("fit", "Show everything (0)", () => fitAll())), map, say);
  const head = el("header", { className: "board-head" }, title, undoButton, redoButton, el("div", { className: "board-find", role: "search" }, icon("search"), field, count),
    labelled("board-arrange", "Arrange", "Arrange the board or the selection", arrangeMenu, { "aria-haspopup": "menu" }), labelled("board-play", "Present", "Present, from frame to frame (F5)", present), labelled("save", "Export", "Save as PNG, SVG or PDF", exportNow), iconButton("keyboard", "Keys (?)", help), iconButton("close", "Close (Esc)", () => self.close()));

  /* ---- Keys */
  function onKey(e) {
    if (document.getElementById("menu").contains(e.target)) return true;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, ctrl = e.ctrlKey || e.metaKey;
    if (showing) {
      const d = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, " ": 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 }[key];
      if ((key === " " || key === "Enter") && e.target.closest?.("button")) return;
      if (key === "Escape") { stopShow(); return true; }
      if (d) { e.preventDefault(); goShow(d); }
      if (key === "Home") { showing.at = -1; goShow(1); }
      return;
    }
    if (key === "Escape") {
      if (drag) cancelDrag(); else if (editing) finish(); else if (tool !== "select") setTool("select"); else if (query) { field.value = ""; search(false); } else if (picked.size) pick([]); else return false;
      return true;
    }
    if (e.target.closest?.("input, textarea, select")) return;
    if ((key === " " || key === "Enter") && e.target.closest?.("button")) return;
    const done = () => { e.preventDefault(); return true; };
    if (ctrl) {
      if (key === "z") { done(); return step(e.shiftKey ? M.redo : M.undo); }
      if (key === "y") { done(); return step(M.redo); }
      if (key === "a") { done(); return pick(items().map((item) => item.id)); }
      if (key === "d") { done(); return duplicate(); }
      if (key === "g") { done(); return group(!e.shiftKey); }
      if (key === "f") { done(); field.focus(); return field.select(); }
      if (key === "=" || key === "+") { done(); return zoomBy(1.25); }
      if (key === "-") { done(); return zoomBy(0.8); }
      if (key === "0") { done(); return fitAll(); }
      if (key === "s" || key === "p") return done();
      return;
    }
    if (e.altKey) return;
    if (key === " ") { done(); if (!spaceDown) { spaceDown = true; cursor(); } return; }
    if (key === "F5") { done(); return present(); }
    if (key === "?") { done(); return help(); }
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    if (arrow) {
      done();
      const far = e.shiftKey ? 5 : 1;
      if (!picked.size) return pan(arrow[0] * 60 * far, arrow[1] * 60 * far);
      const ids = withInside(picked);
      return change(moved(items(), ids, arrow[0] * 8 * far, arrow[1] * 8 * far), { join: `nudge-${[...picked].join()}` });
    }
    if (key === "Delete" || key === "Backspace") { done(); return erase(); }
    if (key === "Enter") { const [one] = pickedItems(); if (one && one.type !== "draw") { done(); edit(one); } return; }
    if (key === "j" || key === "k") {
      done();
      const list = readingOrder(items().filter(M.isSolid)); // arrows are read out with the pointer only
      if (!list.length) return;
      const now = list.findIndex((item) => picked.has(item.id)), next = list[(now < 0 ? (key === "j" ? 0 : list.length - 1) : now + (key === "j" ? 1 : -1) + list.length) % list.length];
      pick([next.id]);
      return reveal(next);
    }
    if (key === "o") { const [one, other] = pickedItems(); if (one?.src && !other) { done(); visit(one.src); } return; }
    if (key === "[" || key === "]") { done(); return order(key === "]"); }
    if (key === "+" || key === "=") { done(); return zoomBy(1.25); }
    if (key === "-") { done(); return zoomBy(0.8); }
    if (key === "0") { done(); return fitAll(); }
    if (key === "1") { done(); return zoomBy(1 / cam.z); }
    if (key === "2") { done(); return picked.size && fly(pickedBox(), { most: 2 }); }
    const chosen = TOOLS.find(([, , , letter]) => letter.toLowerCase() === key);
    if (chosen) { done(); if (picked.size === 1 && document.activeElement !== canvas) canvas.focus(); setTool(chosen[0]); }
  }
  listen(window, "keyup", (e) => { if (e.key === " " && spaceDown) { spaceDown = false; cursor(); } });
  listen(window, "blur", () => { spaceDown = false; });

  /* ---- Open and close */
  const self = overlay({ title: "Board", className: "board", bare: true, onKey, onClose() {
    finish();
    if (showing) { cam = showing.back; showing = null; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
    keepView();
    shown = null;
    M.beforeSave.run = null;
    cancelAnimationFrame(frame);
    frame = -1;
    clearTimeout(viewTimer);
    watch.disconnect();
    for (const stop of quiet) stop?.();
    images.close();
  } });
  shown = self;
  self.root.append(head, stage);
  self.stats = () => ({ pace, cam: { ...cam }, picked: [...picked], drawn: Number(canvas.dataset.drawn) });
  const size = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    if (width) { cam.x += (width - w) / 2 / cam.z; cam.y += (height - h) / 2 / cam.z; }
    width = w; height = h; ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
    if (showing) flyTo(0); else draw();
  };
  size();
  const watch = new ResizeObserver(size);
  watch.observe(stage);
  quiet.push(on("theme-change", () => { theme = themeNow(); wake(); }), on("tab-change", () => { if (shown === self) self.close(); }), on("board-change", () => refresh()));
  listen(self.node, "drop", (e) => { if (!pictureDrop(e)) return; e.preventDefault(); const { sx, sy } = at(e); pointer = toWorld(sx, sy); addFiles([...e.dataTransfer.files].filter((file) => file.type.startsWith("image/"))); });
  showBoard();
  canvas.focus({ preventScroll: true });
  showNew();
  return self;
}
