/* Draws annotations on the pages, as SVG. */
import { svg } from "../../core/api.js";
import { bounds, live, map, measureLabel, safeColor, safeImage, turnOf, UNDER, upright } from "./model.js";

const n = (value) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : 0);
export const FONT = "Helvetica, Arial, 'Liberation Sans', sans-serif";
const ruler = document.createElement("canvas").getContext("2d");
export const textWidth = (text, size, bold = false) => { ruler.font = `${bold ? "bold " : ""}100px ${FONT}`; return (ruler.measureText(text).width * size) / 100; };
export const LINE = 1.25;
/** Breaks text into lines that fit a width. */
export function wrapText(text, size, width) {
  const lines = [];
  for (const paragraph of String(text).split("\n")) {
    let line = "";
    for (let word of paragraph.split(/(?<=\s)/)) {
      if (line && textWidth((line + word).trimEnd(), size) > width) { lines.push(line.trimEnd()); line = ""; }
      while (word.length > 1 && textWidth(word.trimEnd(), size) > width) { let k = word.length - 1; while (k > 1 && textWidth(word.slice(0, k), size) > width) k--; lines.push(word.slice(0, k)); word = word.slice(k); }
      line += word;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}
/** Text size and lines of a stamp of w by h. */
export function stampLayout(text, w, h) {
  const lines = String(text || " ").split("\n").slice(0, 4), longest = Math.max(...lines.map((line) => textWidth(line, 1, true)), 0.1);
  return { lines, size: Math.min((h * 0.62) / (lines.length * 1.15), (w - h * 0.4) / longest) };
}
/** Smooth curves through a stroke: [from, control, to] pieces, with the mean pressure of each. */
export function curves(stroke) {
  if (stroke.length < 3) return stroke.slice(1).map((p, i) => ({ from: stroke[i], control: [(stroke[i][0] + p[0]) / 2, (stroke[i][1] + p[1]) / 2], to: p, pressure: p[2] ?? 0.5 }));
  const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return stroke.slice(1, -1).map((p, i) => ({ from: i ? middle(stroke[i], p) : stroke[0], control: p, to: i === stroke.length - 3 ? stroke.at(-1) : middle(p, stroke[i + 2]), pressure: p[2] ?? 0.5 }));
}
export const pressed = (a) => a.type === "ink" && a.strokes.some((stroke) => stroke.some((p) => Math.abs((p[2] ?? 0.5) - 0.5) > 0.02));
export const widthAt = (a, pressure) => a.width * (0.35 + 1.3 * pressure);
/** The two barbs of an arrow head at the end of a line. */
export function arrowHead([[x1, y1], [x2, y2]], width) {
  const angle = Math.atan2(y2 - y1, x2 - x1), size = Math.max(9, width * 4.5);
  return [0.45, -0.45].map((turn) => [x2 - size * Math.cos(angle + turn), y2 - size * Math.sin(angle + turn)]);
}
/** The line below (or through) one line of text: two points, whatever way the page is turned. */
export function textLine(rect, turn, where) { const { w, h, m } = upright(rect, turn); return [map(m, 0, h * where), map(m, w, h * where), h]; }
export function squiggle([a, b, h]) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]), step = Math.max(1.6, h * 0.13), count = Math.max(2, Math.round(length / step));
  const ux = (b[0] - a[0]) / count, uy = (b[1] - a[1]) / count, k = (step * 0.45) / (length / count || 1);
  return Array.from({ length: count + 1 }, (_, i) => [a[0] + ux * i - uy * k * (i % 2 ? 1 : -1), a[1] + uy * i + ux * k * (i % 2 ? 1 : -1)]);
}
const path = (points, closed) => points.map(([x, y], i) => `${i ? "L" : "M"}${n(x)} ${n(y)}`).join("") + (closed ? "Z" : "");
const curvePath = (list) => list.map(({ from, control, to }, i) => `${i ? "" : `M${n(from[0])} ${n(from[1])}`}Q${n(control[0])} ${n(control[1])} ${n(to[0])} ${n(to[1])}`).join("");

/** One annotation as an SVG group in PDF units. turn: the page's own rotation. */
export function draw(a, doc, turn) {
  turn = turnOf(a, turn);
  const color = safeColor(a.color), width = n(a.width) || 1;
  const g = svg("g", { opacity: a.type === "redact" ? undefined : a.opacity ?? 1, fill: "none", stroke: color, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" });
  const line = (d, more = {}) => g.append(svg("path", { d, ...more }));
  const fill = a.fill ? { fill: safeColor(a.fill), "fill-opacity": 0.25 } : {};
  const local = (rect) => { const box = upright(rect, turn); const inner = svg("g", { transform: `matrix(${box.m.map(n).join(" ")})`, stroke: "none", fill: color }); g.append(inner); return { ...box, inner }; };
  const words = (inner, text, x, y, size, more = {}) => inner.append(svg("text", { x: n(x), y: n(y), "font-size": n(size), "font-family": FONT, "xml:space": "preserve", ...more }, text));
  switch (a.type) {
    case "highlight": for (const [x1, y1, x2, y2] of a.rects) g.append(svg("rect", { x: x1, y: y1, width: x2 - x1, height: y2 - y1, rx: 1, fill: color, stroke: "none" })); break;
    case "underline": case "strike": for (const rect of a.rects) { const [p, q, h] = textLine(rect, turn, a.type === "strike" ? 0.56 : 0.97); line(path([p, q]), { "stroke-width": n(Math.max(0.8, h * 0.07)) }); } break;
    case "squiggle": for (const rect of a.rects) line(path(squiggle(textLine(rect, turn, 0.98))), { "stroke-width": n(Math.max(0.6, (rect[3] - rect[1]) * 0.045)) }); break;
    case "ink": case "marker": for (const stroke of a.strokes) {
      if (stroke.length === 1) line(`${path(stroke)}l0.01 0`);
      else if (pressed(a)) for (const piece of curves(stroke)) line(curvePath([piece]), { "stroke-width": n(widthAt(a, piece.pressure)) });
      else line(curvePath(curves(stroke)));
    } break;
    case "rect": case "cover": case "redact": for (const [x1, y1, x2, y2] of a.rects ?? [a.rect]) g.append(svg("rect", { x: x1, y: y1, width: x2 - x1, height: y2 - y1, ...(a.type === "cover" ? { fill: color, stroke: "none" } : a.type === "redact" ? { fill: "#000", "fill-opacity": 0.45, stroke: "#e5383b", "stroke-width": 1.2, "stroke-dasharray": "4 2.5" } : fill) })); break;
    case "ellipse": { const [x1, y1, x2, y2] = a.rect; g.append(svg("ellipse", { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, rx: (x2 - x1) / 2, ry: (y2 - y1) / 2, ...fill })); break; }
    case "line": line(path(a.points)); break;
    case "arrow": { const [p, q] = arrowHead(a.points, width); line(path(a.points) + path([p, a.points[1], q])); break; }
    case "poly": line(path(a.points, a.closed), a.closed ? fill : {}); break;
    case "measure": case "area": {
      line(path(a.points, a.type === "area"), a.type === "area" ? { fill: color, "fill-opacity": 0.14 } : {});
      if (a.type === "measure") for (const tick of ticks(a.points)) line(path(tick));
      if (a.points.length > 1) { const { inner, w, h, label, size } = { ...labelBox(a, doc, turn, local) }; inner.append(svg("rect", { width: n(w), height: n(h), rx: 2, fill: "#fff" })); words(inner, label, 3, h * 0.74, size); }
      break;
    }
    case "text": { const { inner, w } = local(a.rect), size = a.size ?? 14; wrapText(a.text ?? "", size, w).forEach((text, i) => words(inner, text, 0, size * (0.95 + i * LINE), size)); break; }
    case "note": { const { inner, w, h } = local(a.rect); inner.append(svg("path", { d: `M2 1h${w - 4}q1 0 1 1v${h * 0.6}l-${w * 0.3} ${h * 0.3}H2q-1 0-1-1V2q0-1 1-1z`, stroke: "#1d1d1b", "stroke-width": 1, "stroke-opacity": 0.65 }), svg("path", { d: `M${w * 0.25} ${h * 0.32}h${w * 0.5}M${w * 0.25} ${h * 0.55}h${w * 0.32}`, stroke: "#1d1d1b", "stroke-width": 1.2 })); break; }
    case "stamp": {
      const { inner, w, h } = local(a.rect), { lines, size } = stampLayout(a.text, w, h), edge = h * 0.06;
      inner.append(svg("rect", { x: edge / 2, y: edge / 2, width: Math.max(0, w - edge), height: Math.max(0, h - edge), rx: h * 0.14, fill: color, "fill-opacity": 0.08, stroke: color, "stroke-width": n(edge) }));
      if (size > 0) lines.forEach((text, i) => words(inner, text, w / 2, h / 2 + size * (0.35 + (i - (lines.length - 1) / 2) * 1.15), size, { "text-anchor": "middle", "font-weight": 700 }));
      break;
    }
    case "image": case "signature": { const { inner, w, h } = local(a.rect), href = safeImage(a.image); if (href) inner.append(svg("image", { href, width: n(w), height: n(h), preserveAspectRatio: "none" })); break; }
  }
  return g;
}
export function ticks([a, b]) { const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, x = (-(b[1] - a[1]) / length) * 5, y = ((b[0] - a[0]) / length) * 5; return [a, b].map(([u, v]) => [[u - x, v - y], [u + x, v + y]]); }
/** Where the label of a measurement goes. */
export function labelRect(a, doc, turn) {
  const label = measureLabel(doc, a), size = 9, w = textWidth(label, size) + 6, h = 13, [x1, y1, x2, y2] = bounds(a);
  const center = a.type === "area" ? [a.points.reduce((s, p) => s + p[0], 0) / a.points.length, a.points.reduce((s, p) => s + p[1], 0) / a.points.length] : [(x1 + x2) / 2, (y1 + y2) / 2];
  const [cw, ch] = turn % 180 ? [h, w] : [w, h];
  return { label, size, rect: [center[0] - cw / 2, center[1] - ch / 2, center[0] + cw / 2, center[1] + ch / 2] };
}
function labelBox(a, doc, turn, local) { const { label, size, rect } = labelRect(a, doc, turn); return { ...local(rect), label, size }; }

const canvasFor = (root, viewport) => {
  const g = svg("g", { transform: `matrix(${viewport.transform.join(" ")})` });
  root.append(svg("svg", { viewBox: `0 0 ${viewport.width} ${viewport.height}`, width: "100%", height: "100%", preserveAspectRatio: "none" }, g));
  return g;
};
export const HANDLE = 9; // window pixels
/** The points by which an annotation can be changed: [[name, x, y], ...] */
export function handlesOf(a) {
  if (a.rects || a.type === "note") return [];
  if (a.points) return a.points.map(([x, y], i) => [i, x, y]);
  const [x1, y1, x2, y2] = bounds(a), mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const corners = [["sw", x1, y1], ["se", x2, y1], ["ne", x2, y2], ["nw", x1, y2]];
  return ["image", "signature", "stamp"].includes(a.type) ? corners : [...corners, ["s", mx, y1], ["e", x2, my], ["n", mx, y2], ["w", x1, my]];
}
const each = (doc, page) => doc.saved.annotations.filter((a) => a.page === page && !live.hidden.has(a.id));
const pageTurn = (view, page) => view.pageView(page).pdfPage?.rotate ?? 0;
function paintSome(under) {
  return ({ view, doc, page, viewport, root }) => {
    const list = each(doc, page).filter((a) => UNDER.has(a.type) === under);
    if (!list.length) return;
    const g = canvasFor(root, viewport), turn = pageTurn(view, page);
    for (const a of list) { try { g.append(draw(a, doc, turn)); } catch (error) { console.warn("An annotation could not be drawn:", error); } }
  };
}
export const layers = [
  { id: "markup-under", order: -1, paint: paintSome(true) },
  { id: "markup", order: 2, paint: paintSome(false) },
  { id: "markup-live", order: 5, paint({ view, doc, page, viewport, root }) {
    if (live.doc !== doc) return;
    const items = live.items.filter((a) => a.page === page), chosen = [...live.selected].map((id) => live.items.find((a) => a.id === id) ?? doc.saved.annotations.find((a) => a.id === id)).filter((a) => a?.page === page);
    const frame = live.extra?.page === page ? live.extra.rect : null;
    if (!items.length && !chosen.length && !frame) return;
    const g = canvasFor(root, viewport), turn = pageTurn(view, page), px = 1 / (viewport.scale || 1);
    for (const a of items) g.append(draw(a, doc, turn));
    const box = ([x1, y1, x2, y2], pad, className) => g.append(svg("rect", { class: className, x: x1 - pad, y: y1 - pad, width: x2 - x1 + 2 * pad, height: y2 - y1 + 2 * pad, "stroke-width": 1.5 * px, "stroke-dasharray": `${4 * px} ${3 * px}` }));
    if (frame) box(frame, 0, "markup-frame");
    for (const a of chosen) {
      box(bounds(a), (a.width ?? 0) / 2 + 3 * px, "markup-frame");
      if (chosen.length === 1) for (const [name, x, y] of handlesOf(a)) g.append(svg("rect", { class: "markup-handle", "data-handle": name, x: x - (HANDLE / 2) * px, y: y - (HANDLE / 2) * px, width: HANDLE * px, height: HANDLE * px, rx: 2 * px, "stroke-width": 1.5 * px }));
    }
  } },
];
