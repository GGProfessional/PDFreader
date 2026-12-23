/* The page tools, selecting and changing annotations, and the bar with colours and sizes. Loaded when first used. */
import { $, activeTool, app, copyText, el, emit, formBox, hidePop, icon, on, openMenu, overlayOpen, setTool, showPop, toast, tool, uid } from "../../core/api.js";
import { add, around, at, bounds, byId, change, COLOR_NAMES, COLORS, edit, hideWhileMoving, lengthOf, live, lookOf, make, map, moved, rectOf, remove, safeColor, scaleOf, setLook, showLive, strokeHit, summary, TEXT_TYPES, toFront, turnOf, TYPES, UNDER, upright } from "./model.js";
import { HANDLE, handlesOf, LINE, wrapText } from "./paint.js";

const pageTurn = ({ pageView }) => pageView.pdfPage?.rotate ?? 0;
/** Makes an annotation that is upright for the reader, also when the view is turned. */
const makeHere = (type, { page, view }, parts) => { const turn = view.viewer.pagesRotation; return make(type, page, { ...parts, ...(turn ? { turn } : {}) }); };
const pixel = ({ pageView }) => 1 / (pageView.viewport.scale || 1);
const clearLive = () => { live.hidden = new Set(); showLive(live.doc, []); };

/* ---- Selection */
let auto = false; // the select tool was taken up by a click on an annotation, and is put down by a click beside it
const chosen = () => [...live.selected].map((id) => app.doc && byId(app.doc, id)).filter(Boolean);
export function select(ids, point = null) {
  live.selected = new Set(ids);
  showLive(app.doc, []);
  if (ids.length) showEdit(); else hidePop();
}
/** A click on an annotation while no tool is active. */
export function pick(item) {
  if (TEXT_TYPES.includes(item.type) || item.type === "redact") return select([item.id]);
  auto = true;
  setTool("markup-select");
  select([item.id]);
}
const movable = (a) => !a.rects;
/** Makes a text box as high as its text. */
export function fitText(a, turn) {
  const { w, m } = upright(a.rect, turnOf(a, turn)), size = a.size ?? 14;
  return { ...a, rect: rectOf(map(m, 0, 0), map(m, w, wrapText(a.text, size, w).length * size * LINE + size * 0.15)) };
}

let drag = null, lastTap = null;
function resize(a, handle, x, y, keep, turn) {
  if (a.points) return { ...a, points: a.points.map((p, i) => (i === handle ? [x, y] : p)) };
  const [x1, y1, x2, y2] = bounds(a);
  let [l, b, r, t] = [x1, y1, x2, y2];
  if (handle.includes("w")) l = Math.min(x, r - 4); if (handle.includes("e")) r = Math.max(x, l + 4);
  if (handle.includes("s")) b = Math.min(y, t - 4); if (handle.includes("n")) t = Math.max(y, b + 4);
  const w = x2 - x1 || 1, h = y2 - y1 || 1;
  if (keep && handle.length === 2) {
    const k = Math.max((r - l) / w, (t - b) / h);
    if (handle.includes("w")) l = r - w * k; else r = l + w * k;
    if (handle.includes("s")) b = t - h * k; else t = b + h * k;
  }
  const next = moved(a, (u, v) => [l + ((u - x1) / w) * (r - l), b + ((v - y1) / h) * (t - b)]);
  return a.type === "text" ? fitText(next, turn) : next;
}
tool({
  id: "markup-select", cursor: "default",
  down(point, e) {
    const { doc } = point.view, t = (HANDLE / 2 + 3) * pixel(point), one = chosen().length === 1 && chosen()[0];
    const handle = one?.page === point.page && handlesOf(one).find(([, x, y]) => Math.abs(x - point.x) <= t && Math.abs(y - point.y) <= t);
    if (handle) { drag = { kind: "resize", handle: handle[0], items: [one], point }; hideWhileMoving([one.id]); return; }
    const hit = at(doc, point);
    if (hit) {
      if (e.shiftKey) { const ids = new Set(live.selected); ids.delete(hit.id) || ids.add(hit.id); live.selected = ids; drag = { kind: "none" }; return showLive(doc, []); }
      if (!live.selected.has(hit.id)) live.selected = new Set([hit.id]);
      drag = { kind: "move", items: chosen().filter(movable), point, hit };
      return showLive(doc, []);
    }
    if (auto && !e.shiftKey) { setTool(null); return false; }
    if (!e.shiftKey) live.selected = new Set();
    drag = { kind: "frame", point, before: new Set(live.selected) };
    showLive(doc, []);
  },
  move(point, e) {
    if (!drag) return;
    const { doc } = point.view, dx = point.x - drag.point?.x, dy = point.y - drag.point?.y;
    if (drag.kind === "frame") {
      const frame = rectOf([drag.point.x, drag.point.y], [point.x, point.y]);
      live.selected = new Set([...drag.before, ...doc.saved.annotations.filter((a) => { const [x1, y1, x2, y2] = bounds(a); return a.page === point.page && x1 < frame[2] && x2 > frame[0] && y1 < frame[3] && y2 > frame[1]; }).map((a) => a.id)]);
      return showLive(doc, [], { page: point.page, rect: frame });
    }
    if (drag.kind === "resize") { const [a] = drag.items; drag.now = [resize(a, drag.handle, point.x, point.y, ["image", "signature", "stamp"].includes(a.type) !== e.shiftKey, pageTurn(point))]; return showLive(doc, drag.now); }
    if (drag.kind !== "move" || !drag.items.length) return;
    if (!drag.now && Math.hypot(dx, dy) < 3 * pixel(point)) return;
    if (!drag.now) hideWhileMoving(drag.items.map((a) => a.id));
    drag.now = drag.items.map((a) => moved(a, (x, y) => [x + dx, y + dy]));
    showLive(doc, drag.now);
  },
  up(point) {
    const { doc } = point.view, done = drag;
    drag = null;
    if (!done) return;
    const now = performance.now(), twice = done.hit && lastTap?.id === done.hit.id && now - lastTap.time < 420;
    lastTap = done.hit ? { id: done.hit.id, time: now } : null;
    live.hidden = new Set();
    if (done.now) change(doc, done.kind === "move" ? "move" : "resize", done.now.map((a) => [a.id, { ...a, modified: Date.now() }]));
    showLive(doc, []);
    if (twice && !done.now) return done.hit.type === "text" ? writeText(point.view, done.hit) : editComment([done.hit]);
    showEdit();
  },
  stop() { auto = false; drag = null; live.selected = new Set(); clearLive(); hidePop(); },
});

/* ---- The small toolbar at the selected annotations */
function dots(current, choose) {
  const row = el("span", { className: "markup-dots", role: "group", "aria-label": "Color" }, ...COLORS.map((color, i) => el("button", { type: "button", className: "icon markup-dot", title: COLOR_NAMES[i], "aria-label": COLOR_NAMES[i], "aria-pressed": color === current, onclick: () => { mark(color); choose(color); } }, el("i", { style: { background: color } }))));
  const custom = el("input", { type: "color", value: safeColor(current), title: "Another color", "aria-label": "Another color" });
  custom.onchange = () => { mark(custom.value); choose(custom.value); };
  const mark = (color) => row.querySelectorAll("button").forEach((button, i) => button.setAttribute("aria-pressed", COLORS[i] === color));
  row.append(custom);
  return row;
}
/** A slider that shows its effect while it moves and counts as one change. */
function slider(label, { min, max, step, value }, oninput, onchange) {
  const input = el("input", { type: "range", min, max, step, "aria-label": label });
  input.value = value;
  input.oninput = () => oninput?.(Number(input.value));
  input.onchange = () => onchange(Number(input.value));
  return el("label", { className: "markup-slider" }, el("small", { textContent: label }), input);
}
const has = (items, key) => items.every((a) => ({ color: !["image", "signature", "redact"].includes(a.type), width: a.width !== undefined, size: a.type === "text", fill: ["rect", "ellipse"].includes(a.type) || (a.type === "poly" && a.closed), opacity: a.type !== "redact" })[key]);
export function showEdit() {
  const items = chosen(), { view, doc } = app;
  if (!items.length) return hidePop();
  const [first] = items, ids = items.map((a) => a.id);
  const again = () => ids.map((id) => byId(doc, id)).filter(Boolean);
  const preview = (patch) => { hideWhileMoving(ids); showLive(doc, again().map((a) => ({ ...a, ...patch }))); };
  const save = (patch, label) => {
    live.hidden = new Set();
    edit(doc, again(), (a) => { const next = { ...a, ...(patch.color && a.fill ? { fill: patch.color } : {}), ...patch }; return a.type === "text" ? fitText(next, view.pageView(a.page).pdfPage?.rotate) : next; }, label);
    if (items.length === 1 && !("fill" in patch)) setLook(first.type, patch);
    showLive(doc, []);
  };
  const button = (name, title, run) => el("button", { className: "icon", title, "aria-label": title, onclick: run }, icon(name));
  const text = summary(doc, first);
  const more = button("more", "More", () => openMenu(more, [
    first.type === "text" && ["Change the text", () => writeText(view, first)],
    (first.type === "measure" || first.type === "area") && ["Set the scale", () => setScale(doc, first)],
    text && ["Copy the text", () => copyText(items.map((a) => summary(doc, a)).filter(Boolean).join("\n\n"))],
    text && ["Add to notes", () => emit("note-add", { text: items.map((a) => summary(doc, a)).filter(Boolean).join("\n\n"), doc, page: first.page })],
    ["Bring to the front", () => toFront(doc, ids)],
    ["Show in the list", () => import("../../core/api.js").then((api) => api.openPanel("annotations"))],
  ].filter(Boolean)));
  const node = el("div", { className: "markup-edit" },
    items.length > 1 ? el("small", { textContent: `${items.length} selected` }) : first.comment && el("p", { className: "markup-comment", textContent: first.comment }),
    has(items, "color") && dots(first.color, (color) => save({ color }, "color")),
    (has(items, "width") || has(items, "size") || has(items, "opacity")) && el("div", { className: "markup-row" },
      has(items, "width") && slider("Width", { min: 0.5, max: UNDER.has(first.type) ? 40 : 20, step: 0.5, value: first.width }, (width) => preview({ width }), (width) => save({ width }, "width")),
      has(items, "size") && slider("Size", { min: 6, max: 72, step: 1, value: first.size ?? 14 }, (size) => preview({ size }), (size) => save({ size }, "text size")),
      has(items, "opacity") && slider("Strength", { min: 0.1, max: 1, step: 0.05, value: first.opacity ?? 1 }, (opacity) => preview({ opacity }), (opacity) => save({ opacity }, "strength"))),
    el("div", { className: "markup-row" },
      button("note", first.comment ? "Change the comment and tags" : "Add a comment or tags", () => editComment(again())),
      has(items, "fill") && button("markup-fill", first.fill ? "Remove the fill" : "Fill", () => { save({ fill: first.fill ? undefined : first.color }, "fill"); showEdit(); }),
      items.every(movable) && button("copy", "Duplicate (Ctrl+D)", () => duplicate()),
      button("trash", "Delete (Del)", () => erase()), more));
  const boxes = items.filter((a) => view.pageView(a.page)?.div.querySelector(".canvasWrapper")).map((a) => view.screenRect(a.page, bounds(a)));
  if (!boxes.length) return;
  const left = Math.min(...boxes.map((b) => b.left)), top = Math.min(...boxes.map((b) => b.top)) - 6;
  showPop(new DOMRect(left, top, Math.max(...boxes.map((b) => b.right)) - left, Math.max(...boxes.map((b) => b.bottom)) - top + 6), [node], "markup");
}
function erase() { const items = chosen(); if (!items.length) return; live.selected = new Set(); hidePop(); remove(app.doc, items); showLive(app.doc, []); }
const clones = (items, page, by) => items.map((a) => ({ ...moved(a, (x, y) => [x + by, y - by]), id: uid(), page: page ?? a.page, group: undefined, created: Date.now(), modified: Date.now() }));
function place(items) { add(app.doc, items); if (activeTool() !== "markup-select") { auto = true; setTool("markup-select"); } select(items.map((a) => a.id)); }
function duplicate() { const items = chosen().filter(movable); if (items.length) place(clones(items, null, 14)); }

export async function editComment(items) {
  const { doc } = app, [first] = items;
  hidePop();
  const made = await formBox({ title: items.length > 1 ? `Comment on ${items.length} annotations` : TYPES[first.type], submit: "Save", fields: [
    { name: "comment", label: "Comment", type: "textarea", value: first.comment ?? "", rows: 5 },
    { name: "tags", label: "Tags", value: (first.tags ?? []).join(", "), placeholder: "important, chapter 2", hint: "Separate tags with commas." },
  ] });
  if (!made) return null;
  edit(doc, items.map((a) => byId(doc, a.id)).filter(Boolean), { comment: made.comment.trim(), tags: [...new Set(made.tags.split(",").map((tag) => tag.trim().slice(0, 40)).filter(Boolean))] }, "comment");
  return made;
}
export async function setScale(doc, line = null) {
  const known = line?.type === "measure" ? lengthOf(line.points) : 0, now = scaleOf(doc);
  const made = await formBox({ title: "Measuring scale", submit: "Set", intro: known ? "How long is the selected line in reality? All measurements in this file follow." : "Say what one centimeter on the paper is in reality. To use a known length instead, measure it first, then choose “Set the scale” for that line.",
    fields: [{ name: "length", label: known ? "Real length" : "1 cm on paper is", type: "number", min: 0, step: "any", value: known ? +(known * now.factor).toFixed(3) : +((now.factor * 72) / 2.54).toFixed(4) }, { name: "unit", label: "Unit", value: now.unit, placeholder: "cm, m, km, ft" }],
    check: (v) => (!(v.length > 0) ? "Enter a length above 0." : !v.unit.trim() ? "Enter a unit, such as m." : null) });
  if (!made) return;
  const before = doc.saved.data.markup?.scale, scale = { factor: known ? made.length / known : (made.length * 2.54) / 72, unit: made.unit.trim().slice(0, 12) };
  const set = (value) => { doc.saved.data.markup = { ...doc.saved.data.markup, scale: value }; doc.changed("data"); doc.changed("annotations"); };
  doc.history.do("measuring scale", () => set(scale), () => set(before));
}

/* ---- Text boxes are written right on the page */
export function writeText(view, a, isNew = false) {
  const { doc } = view;
  setTool(null);
  const { div, viewport, pdfPage } = view.pageView(a.page), turn = pdfPage.rotate, whole = turnOf(a, turn), { w, m } = upright(a.rect, whole);
  const corner = viewport.convertToViewportPoint(...map(m, 0, 0)), percent = (v, all) => `${(v / all) * 100}%`;
  const field = el("textarea", { className: "markup-write", value: a.text ?? "", "aria-label": "Text on the page", spellcheck: false, style: {
    left: percent(corner[0], viewport.width), top: percent(corner[1], viewport.height), width: percent(Math.max(w * viewport.scale, 40), viewport.width), transformOrigin: "0 0", transform: `rotate(${viewport.rotation - whole}deg)`, color: safeColor(a.color), fontSize: `${(a.size ?? 14) * viewport.scale}px`, lineHeight: LINE } });
  const grow = () => { field.style.height = "0"; field.style.height = `${field.scrollHeight + 2}px`; };
  let open = true;
  const stop = [];
  const finish = () => {
    if (!open) return;
    open = false;
    stop.forEach((off) => off());
    field.remove();
    clearLive();
    hideWhileMoving([]);
    const text = field.value.replace(/\s+$/, "");
    if (!text) { if (!isNew) remove(doc, [a]); return; }
    if (text === a.text) return;
    const next = fitText({ ...a, text, modified: Date.now() }, turn);
    change(doc, isNew ? "add text" : "change text", [[a.id, next]]);
  };
  stop.push(on("scale-change", finish), on("tab-change", finish), on("rotation-change", finish));
  field.onblur = finish;
  field.oninput = grow;
  field.onkeydown = (e) => { if (e.key === "Escape" || (e.key === "Enter" && e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); finish(); view.focus(); } };
  for (const name of ["pointerdown", "click", "dblclick"]) field.addEventListener(name, (e) => e.stopPropagation());
  if (!isNew) hideWhileMoving([a.id]);
  div.append(field);
  grow();
  field.focus();
}

/* ---- Tools that draw */
const round = (v) => Math.round(v * 100) / 100;
const xy = (point) => [round(point.x), round(point.y)];
let shape = null; // what is being drawn
const draw = (view) => showLive(view.doc, shape ? [shape] : []);
const finishShape = (view) => { const made = shape; shape = null; showLive(view.doc, []); if (made) add(view.doc, [made]); return made; };
const drop = () => { shape = null; clearLive(); };

for (const type of ["ink", "marker"]) tool({
  id: `markup-${type}`, cursor: "crosshair", stop: drop,
  down(point, e) { shape = make(type, point.page, { strokes: [[[...xy(point), e.pointerType === "pen" ? round(e.pressure) : 0.5]]] }); draw(point.view); },
  move(point, e) {
    if (!shape) return;
    const [stroke] = shape.strokes, last = stroke.at(-1);
    if (e.shiftKey) shape.strokes = [[stroke[0], [...straight(stroke[0], xy(point)), 0.5]]]; // Shift draws a straight line
    else if (Math.hypot(point.x - last[0], point.y - last[1]) >= 1.2 * pixel(point)) stroke.push([...xy(point), e.pointerType === "pen" ? round(e.pressure) : 0.5]);
    draw(point.view);
  },
  up({ view }) { if (!shape) return; shape.strokes = shape.strokes.map((stroke) => thin(smooth(stroke), 0.25)); finishShape(view); },
});
/** Takes the shake out of a hand-drawn line. */
function smooth(stroke) { return stroke.map((p, i) => (i && i < stroke.length - 1 ? [round((stroke[i - 1][0] + 2 * p[0] + stroke[i + 1][0]) / 4), round((stroke[i - 1][1] + 2 * p[1] + stroke[i + 1][1]) / 4), p[2]] : p)); }
/** Leaves out points that do not change the line. */
function thin(stroke, tolerance) {
  if (stroke.length < 3) return stroke;
  const keep = new Set([0, stroke.length - 1]), todo = [[0, stroke.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop(), [x1, y1] = stroke[a], [x2, y2] = stroke[b], length = Math.hypot(x2 - x1, y2 - y1);
    let far = 0, index = -1;
    for (let i = a + 1; i < b; i++) { const [x, y, p] = stroke[i]; const d = (length ? Math.abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / length : Math.hypot(x - x1, y - y1)) + Math.abs(p - stroke[a][2]) * 2; if (d > far) { far = d; index = i; } }
    if (far > tolerance) { keep.add(index); todo.push([a, index], [index, b]); }
  }
  return stroke.filter((_, i) => keep.has(i));
}
function straight([x0, y0], [x, y]) { const angle = Math.round(Math.atan2(y - y0, x - x0) / (Math.PI / 4)) * (Math.PI / 4), length = Math.hypot(x - x0, y - y0); return [round(x0 + length * Math.cos(angle)), round(y0 + length * Math.sin(angle))]; }

for (const type of ["rect", "ellipse", "cover", "redact"]) {
  let from = null;
  tool({ id: `markup-${type}`, cursor: "crosshair", stop: drop,
    down(point) { from = xy(point); shape = make(type, point.page, { rect: rectOf(from, from) }); draw(point.view); },
    move(point, e) {
      if (!shape) return;
      let to = xy(point);
      if (e.shiftKey) { const side = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])); to = [from[0] + side * Math.sign(to[0] - from[0] || 1), from[1] + side * Math.sign(to[1] - from[1] || 1)]; }
      shape.rect = rectOf(from, to);
      draw(point.view);
    },
    up({ view }) { if (shape && (shape.rect[2] - shape.rect[0] < 3 || shape.rect[3] - shape.rect[1] < 3)) return drop(); finishShape(view); } });
}
for (const type of ["line", "arrow", "measure"]) tool({
  id: `markup-${type}`, cursor: "crosshair", stop: drop,
  down(point) { shape = makeHere(type, point, { points: [xy(point), xy(point)] }); draw(point.view); },
  move(point, e) { if (!shape) return; shape.points = [shape.points[0], e.shiftKey ? straight(shape.points[0], xy(point)) : xy(point)]; draw(point.view); },
  up({ view }) { if (shape && lengthOf(shape.points) < 3) return drop(); finishShape(view); },
});

/* Shapes made corner by corner */
let corners = null; // { view, type, page, points, time }
function endCorners(closed) {
  const now = corners;
  corners = null;
  if (now && now.points.length >= (now.type === "area" ? 3 : 2)) { shape = makeHere(now.type, now, { points: now.points, ...(now.type === "poly" ? { closed: closed && now.points.length > 2 } : {}) }); if (!shape.closed) delete shape.fill; finishShape(now.view); } else drop();
}
const showCorners = (next) => { const { view, type, page, points } = corners; const all = next ? [...points, next] : points; shape = makeHere(type, { view, page }, { points: all, closed: false }); delete shape.fill; if (type === "area" && all.length < 3) shape = { ...shape, type: "poly" }; draw(view); };
for (const type of ["poly", "area"]) tool({
  id: `markup-${type}`, cursor: "crosshair",
  down(point) {
    const p = xy(point), t = 8 * pixel(point), close = ([x, y]) => Math.hypot(x - p[0], y - p[1]) < t;
    if (corners && corners.page !== point.page) endCorners(false);
    if (!corners) corners = { view: point.view, type, page: point.page, points: [p] };
    else if (corners.points.length > 2 && close(corners.points[0])) return endCorners(true);
    else if (close(corners.points.at(-1))) return endCorners(type === "area"); // a double click ends it
    else corners.points.push(p);
    showCorners();
  },
  hover(point) { if (corners?.page === point.page) showCorners(xy(point)); },
  stop() { endCorners(type === "area"); drop(); },
});

tool({ id: "markup-text", cursor: "text", stop: drop,
  down(point) { shape = makeHere("text", point, { rect: rectOf(xy(point), xy(point)), text: "" }); this.from = xy(point); },
  up(point) {
    const a = shape, turn = a && turnOf(a, pageTurn(point));
    shape = null;
    if (!a) return;
    a.rect = rectOf(this.from, xy(point));
    const { w } = upright(a.rect, turn), corner = upright(a.rect, turn).m;
    if (w < 30) a.rect = rectOf(map(corner, 0, 0), map(corner, 200, a.size * LINE));
    writeText(point.view, a, true);
  } });
tool({ id: "markup-note", cursor: "copy", stop: drop,
  async down(point) {
    const a = makeHere("note", point, { rect: around(...xy(point), 22, 22), text: "" }), { doc } = point.view;
    setTool(null);
    const made = await formBox({ title: "Sticky note", submit: "Add", fields: [{ name: "comment", label: "Note", type: "textarea" }, { name: "tags", label: "Tags", hint: "Separate tags with commas." }], check: (v) => (v.comment.trim() ? null : "Write something first.") });
    if (made) add(doc, [{ ...a, comment: made.comment.trim(), tags: made.tags.split(",").map((tag) => tag.trim().slice(0, 40)).filter(Boolean) }]);
  } });

/* Stamps, pictures and signatures: chosen first, then put on the page with a click */
let item = null;
export function putDown(next) { item = next; if (activeTool() === "markup-place") setTool(null); setTool("markup-place"); }
const placed = (point) => {
  const [x1, y1, x2, y2] = point.pageView.pdfPage.view, turn = turnOf({ turn: point.view.viewer.pagesRotation }, pageTurn(point)), [pw, ph] = turn % 180 ? [y2 - y1, x2 - x1] : [x2 - x1, y2 - y1];
  const k = Math.min(1, (pw * 0.8) / item.w, (ph * 0.8) / item.h);
  return makeHere(item.type, point, { ...item.parts, rect: around(...xy(point), item.w * k, item.h * k, turn).map(round) });
};
tool({ id: "markup-place", cursor: "copy",
  hover(point) { if (item && point.pageView.pdfPage) showLive(point.view.doc, [placed(point)]); },
  down(point) { if (item) { shape = placed(point); draw(point.view); } },
  move(point) { if (shape) { shape = { ...placed(point), id: shape.id }; draw(point.view); } },
  up() { const made = shape; shape = null; item = null; clearLive(); if (made) place([made]); },
  stop: drop });

const erased = new Map(); // id -> what is left of it, or null
tool({ id: "markup-eraser", cursor: "cell",
  down(point) { erased.clear(); this.move(point); },
  move(point) {
    const { doc } = point.view, t = 6 * pixel(point), before = erased.size;
    let strokes = false;
    for (let hit, tries = 0; tries < 20; tries++) {
      hit = at({ saved: { annotations: doc.saved.annotations.map((a) => (erased.has(a.id) ? erased.get(a.id) : a)).filter(Boolean) } }, point);
      if (!hit) break;
      const left = hit.strokes?.filter((stroke) => !strokeHit(stroke, point.x, point.y, t + hit.width / 2)) ?? [];
      erased.set(hit.id, left.length ? { ...hit, strokes: left } : null);
      strokes = true;
    }
    if (strokes || erased.size !== before) { hideWhileMoving(erased.keys()); showLive(doc, [...erased.values()].filter(Boolean)); }
  },
  up({ view }) { live.hidden = new Set(); if (erased.size) change(view.doc, erased.size === 1 ? "erase" : `erase ${erased.size} annotations`, [...erased]); erased.clear(); showLive(view.doc, []); },
  stop() { erased.clear(); clearLive(); } });

/* ---- The bar below the pages: what the active tool draws with */
const HINTS = {
  "markup-select": "Click an annotation. Drag over an empty place to select several.", "markup-ink": "Draw. Hold Shift for a straight line.", "markup-marker": "Draw over the page. Hold Shift for a straight line.", "markup-eraser": "Drag over annotations to erase them.",
  "markup-poly": "Click every corner. Double-click to finish, or click the first corner to close it.", "markup-area": "Click every corner of the area. Double-click to finish.", "markup-measure": "Drag along what you want to measure.",
  "markup-text": "Click where the text should start.", "markup-note": "Click where the note belongs.", "markup-place": "Click where it should go.", "markup-cover": "Drag over what you want to cover. The text below stays in the file.",
  "markup-redact": "Drag over what has to go. Nothing is removed until you apply it.", "markup-line": "Drag. Hold Shift for a straight line.", "markup-arrow": "Drag to where the arrow points.", "markup-rect": "Drag. Hold Shift for a square.", "markup-ellipse": "Drag. Hold Shift for a circle.",
};
const bar = el("div", { id: "markup-bar", role: "toolbar", "aria-label": "Drawing options", hidden: true });
$("float").append(bar);
on("tool-change", (id) => {
  bar.hidden = !id?.startsWith("markup-");
  if (bar.hidden) return;
  const type = id.slice(7), look = lookOf(type), drawing = type in TYPES;
  const set = (key) => (value) => setLook(type, { [key]: value });
  bar.replaceChildren(...[
    drawing && look.color && type !== "redact" && dots(look.color, set("color")),
    look.width && slider("Width", { min: 0.5, max: type === "marker" ? 40 : 20, step: 0.5, value: look.width }, null, set("width")),
    look.size && slider("Size", { min: 6, max: 72, step: 1, value: look.size }, null, set("size")),
    drawing && type !== "redact" && slider("Strength", { min: 0.1, max: 1, step: 0.05, value: look.opacity }, null, set("opacity")),
    look.fill !== undefined && el("label", { className: "markup-check" }, el("input", { type: "checkbox", checked: look.fill, onchange: (e) => set("fill")(e.target.checked) }), "Fill"),
    type === "redact" && el("button", { className: "button primary", textContent: "Apply…", onclick: () => import("./redact.js").then((m) => m.applyRedactions(app.doc)) }),
    el("small", { textContent: HINTS[id] ?? "" }), el("button", { className: "button", textContent: "Done", title: "Put the tool down (Esc)", onclick: () => { setTool(null); app.view?.focus(); } })].filter(Boolean));
});

/* ---- Keys for the selected annotations. Before the reader's own shortcuts, which use the same keys for pages. */
let clipboard = [], pasted = 0;
addEventListener("copy", () => { clipboard = []; }); // something else was copied since
/** Puts what was copied on the current page, a little further each time, and never beside the paper. */
async function paste() {
  const { doc, view } = app, page = view.page, [x1, y1, x2, y2] = (await doc.pdf.getPage(page)).view;
  if (app.view !== view) return;
  const by = clipboard[0].page === page || pasted ? 10 * ++pasted : 0, items = clones(clipboard, page, by), all = items.map(bounds);
  const [l, b, r, t] = [Math.min(...all.map((q) => q[0])), Math.min(...all.map((q) => q[1])), Math.max(...all.map((q) => q[2])), Math.max(...all.map((q) => q[3]))];
  const dx = r > x2 ? Math.max(x2 - r, x1 - l) : Math.max(0, x1 - l), dy = b < y1 ? Math.min(y1 - b, y2 - t) : Math.min(0, y2 - t);
  place(items.map((a) => moved(a, (x, y) => [x + dx, y + dy])));
}
addEventListener("keydown", (e) => {
  if (!app.doc || overlayOpen() || document.querySelector("dialog[open]") || e.target.closest?.("input, textarea, select, [contenteditable=true]")) return;
  const items = chosen(), ctrl = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), take = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (corners && (e.key === "Enter" || e.key === "Backspace")) { take(); if (e.key === "Enter") endCorners(corners.type === "area"); else if (corners.points.length > 1) { corners.points.pop(); showCorners(); } else { corners = null; drop(); } return; }
  if (ctrl && key === "v" && !e.shiftKey && clipboard.length && (!activeTool() || activeTool() === "markup-select")) { take(); return paste(); }
  if (!items.length || $("menu").contains(e.target)) return;
  if (e.key === "Delete" || e.key === "Backspace") { take(); return erase(); }
  if (e.key === "Escape") { if (activeTool()) return; take(); return select([]); }
  if (ctrl && key === "d") { take(); return duplicate(); }
  if (ctrl && key === "c" && getSelection().isCollapsed) { take(); clipboard = items.filter(movable); pasted = 0; return toast(clipboard.length ? "Copied. Ctrl+V puts it on the current page." : "This kind of annotation belongs to its text.", { ms: 2200 }); }
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (step && !ctrl && !e.altKey && items.every(movable) && !$("pop").contains(e.target)) { take(); const k = e.shiftKey ? 10 : 1; edit(app.doc, items, (a) => moved(a, (x, y) => [x + step[0] * k, y + step[1] * k]), "move"); showLive(app.doc, []); hidePop(); }
}, true);
on("tab-change", ({ half }) => { if (half && activeTool()) { live.selected = new Set(); return; } /* the pen stays in the hand from one half of a split view to the other */ if (live.selected.size || activeTool()?.startsWith("markup-")) { live.selected = new Set(); if (activeTool()?.startsWith("markup-")) setTool(null); hidePop(); } });
addEventListener("pointerdown", (e) => { // a click beside a selected highlight lets it go
  if (activeTool() || !live.selected.size || $("pop").contains(e.target) || $("menu").contains(e.target) || e.target.closest("dialog, .dock")) return;
  live.selected = new Set();
  showLive(app.doc, []);
}, true);
export const use = (id) => setTool(`markup-${id}`);
