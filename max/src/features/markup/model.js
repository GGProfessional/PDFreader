/* What annotations are, how they change, and where they are on the page. Loaded at start-up, so keep it small. */
import { clamp, prefs, repaint, uid } from "../../core/api.js";

export const COLORS = ["#ffe45c", "#8fe388", "#8ecbff", "#ff9ec4", "#ffb057", "#c9a4ff", "#e5383b", "#1d1d1b"];
export const COLOR_NAMES = ["Yellow", "Green", "Blue", "Pink", "Orange", "Purple", "Red", "Black"];
export const TYPES = {
  highlight: "Highlight", underline: "Underline", strike: "Strikethrough", squiggle: "Squiggle", ink: "Pen", marker: "Marker", rect: "Rectangle", ellipse: "Ellipse",
  line: "Line", arrow: "Arrow", poly: "Polygon", measure: "Distance", area: "Area", text: "Text box", note: "Sticky note", stamp: "Stamp", image: "Image", signature: "Signature",
  cover: "Cover", redact: "Marked for removal",
};
export const TEXT_TYPES = ["highlight", "underline", "strike", "squiggle"];
export const safeColor = (value, fallback = "#1d1d1b") => (/^#[\da-f]{6}$/i.test(value) ? value : fallback);
export const safeImage = (value) => (/^data:image\/(png|jpeg);base64,[\w+/=]+$/.test(value ?? "") ? value : null);

/* The last used look of every kind of annotation */
const LOOKS = {
  highlight: { color: COLORS[0], opacity: 1 }, underline: { color: "#e5383b", opacity: 1 }, strike: { color: "#e5383b", opacity: 1 }, squiggle: { color: "#e5383b", opacity: 1 },
  ink: { color: "#1f5fd6", width: 2, opacity: 1 }, marker: { color: COLORS[0], width: 14, opacity: 0.8 }, rect: { color: "#e5383b", width: 2, opacity: 1, fill: false }, ellipse: { color: "#e5383b", width: 2, opacity: 1, fill: false },
  line: { color: "#e5383b", width: 2, opacity: 1 }, arrow: { color: "#e5383b", width: 2, opacity: 1 }, poly: { color: "#e5383b", width: 2, opacity: 1, fill: false }, measure: { color: "#1f5fd6", width: 1.5, opacity: 1 }, area: { color: "#1f5fd6", width: 1.5, opacity: 1 },
  text: { color: "#1d1d1b", opacity: 1, size: 14 }, note: { color: COLORS[0], opacity: 1 }, stamp: { color: "#e5383b", opacity: 1 }, image: { opacity: 1 }, signature: { opacity: 1 }, cover: { color: "#ffffff", opacity: 1 }, redact: { color: "#000000", opacity: 1 },
};
export const lookOf = (type) => ({ ...LOOKS[type], ...prefs.get("markup-looks", {})[type] });
export const setLook = (type, change) => prefs.set("markup-looks", { ...prefs.get("markup-looks", {}), [type]: { ...prefs.get("markup-looks", {})[type], ...change } });

export const make = (type, page, parts) => {
  const { fill, ...look } = lookOf(type);
  const now = Date.now();
  return { id: uid(), page, type, ...look, ...(fill ? { fill: look.color } : {}), comment: "", tags: [], created: now, modified: now, ...parts };
};
export const byId = (doc, id) => doc.saved.annotations.find((item) => item.id === id);

/* ---- Changes, all of which can be undone. changes: [[id, new value or null], ...] */
export function change(doc, label, changes) {
  const list = doc.saved.annotations;
  const before = changes.map(([id]) => { const at = list.findIndex((item) => item.id === id); return [id, at < 0 ? null : list[at], at]; });
  const apply = (steps) => {
    const next = [...doc.saved.annotations], pages = new Set();
    for (const [id, value, place] of steps) {
      const at = next.findIndex((item) => item.id === id);
      for (const page of [next[at]?.page, value?.page]) if (page) pages.add(page);
      if (value && at >= 0) next[at] = value; else if (value) next.splice(place >= 0 && place !== undefined ? Math.min(place, next.length) : next.length, 0, value); else if (at >= 0) next.splice(at, 1);
    }
    doc.saved.annotations = next;
    doc.changed("annotations", { pages: [...pages] });
  };
  const old = [...before].sort((a, b) => a[2] - b[2]); // put things back from the bottom up, so that the order is the same again
  doc.history.do(label, () => apply(changes), () => apply(old));
}
export const add = (doc, items, label = TYPES[items[0].type].toLowerCase()) => change(doc, `add ${label}`, items.map((item) => [item.id, item]));
export const remove = (doc, items) => change(doc, items.length === 1 ? `delete ${TYPES[items[0].type].toLowerCase()}` : `delete ${items.length} annotations`, items.map((item) => [item.id, null]));
export const edit = (doc, items, patch, label = "change") => change(doc, label, items.map((item) => [item.id, { ...item, ...(typeof patch === "function" ? patch(item) : patch), modified: Date.now() }]));

/** Moves annotations on top of the others. */
export function toFront(doc, ids) {
  const order = doc.saved.annotations.map((a) => a.id), chosen = new Set(ids), pages = [...new Set(doc.saved.annotations.filter((a) => chosen.has(a.id)).map((a) => a.page))];
  const sort = (rank) => { doc.saved.annotations = [...doc.saved.annotations].sort((a, b) => rank(a) - rank(b)); doc.changed("annotations", { pages }); };
  doc.history.do("bring to the front", () => sort((a) => (chosen.has(a.id) ? 1 : 0)), () => sort((a) => { const i = order.indexOf(a.id); return i < 0 ? order.length : i; }));
}

/* ---- Geometry, in PDF units */
/** The box of a rectangle as it is read on an upright page: local (0,0)-(w,h), y down, and the matrix to PDF units. */
export function upright([x1, y1, x2, y2], turn = 0) {
  const w = x2 - x1, h = y2 - y1;
  switch (((turn % 360) + 360) % 360) {
    case 90: return { w: h, h: w, m: [0, 1, 1, 0, x1, y1] };
    case 180: return { w, h, m: [-1, 0, 0, 1, x2, y1] };
    case 270: return { w: h, h: w, m: [0, -1, -1, 0, x2, y2] };
    default: return { w, h, m: [1, 0, 0, -1, x1, y2] };
  }
}
/** Which way up an annotation is: as its page, or as the view was turned when it was made. base: the page's own rotation. */
export const turnOf = (a, base = 0) => (base + ([90, 180, 270].includes(a.turn) ? a.turn : 0)) % 360;
export const map = ([a, b, c, d, e, f], u, v) => [a * u + c * v + e, b * u + d * v + f];
export const rectOf = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
/** A rectangle of w by h as the reader sees it, around a point. */
export function around(x, y, w, h, turn = 0) { if (turn % 180) [w, h] = [h, w]; return [x - w / 2, y - h / 2, x + w / 2, y + h / 2]; }
const spread = (points) => points.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
export const pointsOf = (a) => (a.strokes ? a.strokes.flat() : a.points ?? (a.rects ?? [a.rect]).flatMap(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]]));
/** The box around an annotation, without the thickness of its lines. */
export const bounds = (a) => spread(pointsOf(a));
/** A copy with every point passed through fn(x, y) => [x, y]. */
export function moved(a, fn) {
  const next = { ...a };
  if (a.strokes) next.strokes = a.strokes.map((stroke) => stroke.map(([x, y, p]) => [...fn(x, y), p]));
  if (a.points) next.points = a.points.map(([x, y]) => fn(x, y));
  if (a.rect) next.rect = rectOf(fn(a.rect[0], a.rect[1]), fn(a.rect[2], a.rect[3]));
  if (a.rects) next.rects = a.rects.map((r) => rectOf(fn(r[0], r[1]), fn(r[2], r[3])));
  return next;
}
function lineDistance(x, y, [x1, y1], [x2, y2]) {
  const dx = x2 - x1, dy = y2 - y1, t = clamp(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
}
const inside = (x, y, points) => { let yes = false; for (let i = 0, j = points.length - 1; i < points.length; j = i++) { const [a, b] = points[i], [c, d] = points[j]; if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) yes = !yes; } return yes; };
const inRect = (x, y, [x1, y1, x2, y2], t) => x >= x1 - t && x <= x2 + t && y >= y1 - t && y <= y2 + t;
const near = (points, x, y, t, closed) => points.length === 1 ? Math.hypot(points[0][0] - x, points[0][1] - y) <= t : points.some((p, i) => (i || closed) && lineDistance(x, y, points.at(i - 1), p) <= t);
export const strokeHit = (stroke, x, y, tolerance) => near(stroke, x, y, tolerance);
/** Is the point on the annotation? */
export function hits(a, x, y, tolerance) {
  const t = tolerance + (a.width ?? 0) / 2;
  if (a.strokes) return a.strokes.some((stroke) => near(stroke, x, y, t));
  if (a.points) { const closed = a.type === "area" || (a.type === "poly" && a.closed); return near(a.points, x, y, t, closed) || (closed && (a.fill || a.type === "area") && inside(x, y, a.points)); }
  if (a.rects) return a.rects.some((rect) => inRect(x, y, rect, 0));
  if (!inRect(x, y, a.rect, t)) return false;
  if (a.type === "rect" && !a.fill) { const [x1, y1, x2, y2] = a.rect; return !inRect(x, y, [x1 + t, y1 + t, x2 - t, y2 - t], 0); }
  if (a.type === "ellipse") { const [x1, y1, x2, y2] = a.rect, rx = (x2 - x1) / 2 || 1, ry = (y2 - y1) / 2 || 1; const d = Math.hypot((x - x1 - rx) / rx, (y - y1 - ry) / ry); return d <= 1 + t / Math.min(rx, ry) && (!!a.fill || d >= 1 - t / Math.min(rx, ry)); }
  return true;
}
/** The top annotation at a point { page, x, y, pageView }, or null. */
export function at(doc, { page, x, y, pageView }) {
  const tolerance = 5 / (pageView.viewport.scale || 1);
  const list = doc.saved.annotations.filter((a) => a.page === page && hits(a, x, y, tolerance));
  return list.findLast((a) => !UNDER.has(a.type)) ?? list.at(-1) ?? null;
}
export const UNDER = new Set(["highlight", "marker"]);

/* ---- Measuring */
export const CM = 2.54 / 72;
export const scaleOf = (doc) => { const s = doc.saved.data.markup?.scale; return s && s.factor > 0 && Number.isFinite(s.factor) ? { factor: s.factor, unit: String(s.unit).slice(0, 12) } : { factor: CM, unit: "cm" }; };
export const lengthOf = (points, closed) => points.reduce((sum, p, i) => (i || closed ? sum + Math.hypot(p[0] - points.at(i - 1)[0], p[1] - points.at(i - 1)[1]) : 0), 0);
export const areaOf = (points) => Math.abs(points.reduce((sum, [x, y], i) => { const [a, b] = points.at(i - 1); return sum + a * y - x * b; }, 0) / 2);
const number = (n) => n.toLocaleString("en", { maximumFractionDigits: n < 10 ? 2 : n < 1000 ? 1 : 0 });
export function measureLabel(doc, a) {
  const { factor, unit } = scaleOf(doc);
  return a.type === "area" ? `${number(areaOf(a.points) * factor * factor)} ${unit}²` : `${number(lengthOf(a.points) * factor)} ${unit}`;
}
/** What to show for an annotation in a list. */
export const summary = (doc, a) => a.text?.trim() || (a.type === "measure" || a.type === "area" ? measureLabel(doc, a) : "");

/* ---- What is being drawn or moved right now. These are painted in a layer of their own, which is quick to repaint. */
export const live = { doc: null, items: [], hidden: new Set(), selected: new Set(), extra: null };
let frame = 0;
export function showLive(doc, items, extra = null) {
  live.doc = doc; live.items = items; live.extra = extra;
  frame ||= requestAnimationFrame(() => { frame = 0; repaint("markup-live"); });
}
export function hideWhileMoving(ids) { live.hidden = new Set(ids); repaint("markup-under"); repaint("markup"); }
