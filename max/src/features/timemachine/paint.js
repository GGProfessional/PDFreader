/* Draws earlier annotations on the pages in place of the real ones, whose layers are hidden meanwhile. Nothing here changes a document. */
import { $, layer, repaint, svg } from "../../core/api.js";

const UNDER = new Set(["highlight", "marker"]), FONT = "Helvetica, Arial, 'Liberation Sans', sans-serif", BLUE = "#1f6fff"; // paper is always light, so this frame is not a theme colour
/** What is on show: { doc, items, frames: Map(id -> "gone" | "changed"), ghosts: [], growing } */
let scene = null;
export const showing = () => scene;

const ruler = document.createElement("canvas").getContext("2d");
const widthOf = (text, size, bold) => { ruler.font = `${bold ? "bold " : ""}100px ${FONT}`; return (ruler.measureText(text).width * size) / 100; };
function wrap(text, size, width) {
  const lines = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(?<=\s)/)) { if (line && widthOf((line + word).trimEnd(), size) > width) { lines.push(line); line = ""; } line += word; }
    lines.push(line);
  }
  return lines;
}
/** A rectangle as it is read on a turned page: its size and the matrix to PDF units, y down. */
function upright([x1, y1, x2, y2], turn) {
  const w = x2 - x1, h = y2 - y1;
  return [{ w, h, m: [1, 0, 0, -1, x1, y2] }, { w: h, h: w, m: [0, 1, 1, 0, x1, y1] }, { w, h, m: [-1, 0, 0, 1, x2, y1] }, { w: h, h: w, m: [0, -1, -1, 0, x2, y2] }][(((turn / 90) % 4) + 4) % 4];
}
const at = ([a, b, c, d, e, f], u, v) => [a * u + c * v + e, b * u + d * v + f];
const half = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const line = (points, closed) => points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join("") + (closed ? "Z" : "");
function smooth(points) {
  if (points.length === 1) return `${line(points)}l0.01 0`;
  if (points.length === 2) return line(points);
  const middle = (a, b) => `${((a[0] + b[0]) / 2).toFixed(2)} ${((a[1] + b[1]) / 2).toFixed(2)}`;
  return `M${points[0][0]} ${points[0][1]}${points.slice(1, -1).map((p, i) => `Q${p[0].toFixed(2)} ${p[1].toFixed(2)} ${i === points.length - 3 ? `${points.at(-1)[0]} ${points.at(-1)[1]}` : middle(p, points[i + 2])}`).join("")}`;
}
function boxOf(a) {
  const all = a.strokes ? a.strokes.flat() : a.points ?? (a.rects ?? [a.rect]).flatMap(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]]);
  return all.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
}
export { boxOf };

/** The length or the area of a measurement, in the scale that is set for the document. */
function measured(a, doc) {
  const set = doc.saved.data?.markup?.scale, [factor, unit] = set?.factor > 0 && Number.isFinite(set.factor) ? [set.factor, String(set.unit).slice(0, 12)] : [2.54 / 72, "cm"];
  const p = a.points, size = a.type === "area" ? Math.abs(p.reduce((sum, [x, y], i) => sum + p.at(i - 1)[0] * y - x * p.at(i - 1)[1], 0) / 2) * factor * factor : p.reduce((sum, q, i) => (i ? sum + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0) * factor;
  return `${size.toLocaleString("en", { maximumFractionDigits: size < 10 ? 2 : size < 1000 ? 1 : 0 })} ${unit}${a.type === "area" ? "²" : ""}`;
}
/** One annotation as SVG in PDF units. */
function draw(a, turn, doc) {
  const color = a.color ?? "#1d1d1b", width = a.width || 1.5;
  const g = svg("g", { opacity: a.type === "redact" ? 1 : a.opacity ?? 1, fill: "none", stroke: color, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" });
  const path = (d, more) => g.append(svg("path", { d, ...more }));
  const inside = (rect, fill) => { const box = upright(rect, turn), inner = svg("g", { transform: `matrix(${box.m.join(" ")})`, stroke: "none", fill: fill ?? color }); g.append(inner); return { ...box, inner }; };
  const words = (inner, text, x, y, size, more) => inner.append(svg("text", { x, y, "font-size": size, "font-family": FONT, "xml:space": "preserve", ...more }, text));
  const fill = a.fill ? { fill: /^#[\da-f]{6}$/i.test(a.fill) ? a.fill : color, "fill-opacity": 0.25 } : {};
  const rects = a.rects ?? (a.rect ? [a.rect] : []);
  switch (a.type) {
    case "highlight": for (const [x1, y1, x2, y2] of rects) g.append(svg("rect", { x: x1, y: y1, width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), rx: 1, fill: color, stroke: "none" })); break;
    case "underline": case "strike": case "squiggle": for (const rect of rects) {
      const { w, h, m } = upright(rect, turn), y = h * (a.type === "strike" ? 0.56 : 0.97), step = Math.max(1.6, h * 0.13), count = Math.max(2, Math.round(w / step));
      path(line(a.type === "squiggle" ? Array.from({ length: count + 1 }, (_, i) => at(m, (w / count) * i, y + (i % 2 ? 1 : -1) * step * 0.45)) : [at(m, 0, y), at(m, w, y)]), { "stroke-width": Math.max(0.6, h * (a.type === "squiggle" ? 0.045 : 0.07)) });
    } break;
    case "ink": case "marker": for (const stroke of a.strokes ?? []) {
      const pressed = a.type === "ink" && stroke.length > 2 && stroke.some((p) => Math.abs((p[2] ?? 0.5) - 0.5) > 0.02);
      if (pressed) stroke.slice(1, -1).forEach((p, i) => { // each piece runs from middle to middle, as thick as the pen was pressed
        const next = stroke[i + 2], from = i ? half(stroke[i], p) : stroke[0], to = i === stroke.length - 3 ? next : half(p, next);
        path(`M${from[0]} ${from[1]}Q${p[0]} ${p[1]} ${to[0]} ${to[1]}`, { "stroke-width": width * (0.35 + 1.3 * (p[2] ?? 0.5)) });
      });
      else path(smooth(stroke));
    } break;
    case "rect": case "cover": case "redact": for (const [x1, y1, x2, y2] of rects) g.append(svg("rect", { x: x1, y: y1, width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), ...(a.type === "cover" ? { fill: color, stroke: "none" } : a.type === "redact" ? { fill: "#000", "fill-opacity": 0.45, stroke: "none" } : fill) })); break;
    case "ellipse": for (const [x1, y1, x2, y2] of rects) g.append(svg("ellipse", { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, rx: Math.abs(x2 - x1) / 2, ry: Math.abs(y2 - y1) / 2, ...fill })); break;
    case "line": case "arrow": case "poly": case "measure": case "area": {
      const points = a.points ?? [], closed = a.type === "area" || (a.type === "poly" && !!a.closed);
      path(line(points, closed), a.type === "area" ? { fill: color, "fill-opacity": 0.14 } : closed ? fill : {});
      if (a.type === "arrow" && points.length > 1) {
        const [[x1, y1], [x2, y2]] = [points.at(-2), points.at(-1)], angle = Math.atan2(y2 - y1, x2 - x1), size = Math.min(Math.max(9, width * 4.5), Math.hypot(x2 - x1, y2 - y1) || 1);
        const [p, q] = [0.45, -0.45].map((bend) => [x2 - size * Math.cos(angle + bend), y2 - size * Math.sin(angle + bend)]);
        path(line([p, [x2, y2], q]));
      }
      if ((a.type === "measure" || a.type === "area") && points.length > 1) {
        const [p, q] = points, long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, across = [(-(q[1] - p[1]) / long) * 5, ((q[0] - p[0]) / long) * 5];
        if (a.type === "measure") for (const [x, y] of [p, q]) path(line([[x - across[0], y - across[1]], [x + across[0], y + across[1]]]));
        const label = measured(a, doc), size = 9, w = widthOf(label, size) + 6, [cw, ch] = turn % 180 ? [13, w] : [w, 13];
        const [cx, cy] = a.type === "area" ? [0, 1].map((k) => points.reduce((sum, one) => sum + one[k], 0) / points.length) : half(p, q);
        const { inner } = inside([cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2]);
        inner.append(svg("rect", { width: w, height: 13, rx: 2, fill: "#fff" }));
        words(inner, label, 3, 13 * 0.74, size);
      }
      break;
    }
    case "text": { const { inner, w } = inside(a.rect), size = a.size ?? 14; wrap(a.text ?? "", size, w).forEach((text, i) => words(inner, text, 0, size * (0.95 + i * 1.25), size)); break; }
    case "note": { const { inner, w, h } = inside(a.rect); inner.append(svg("path", { d: `M2 1h${w - 4}q1 0 1 1v${h * 0.6}l-${w * 0.3} ${h * 0.3}H2q-1 0-1-1V2q0-1 1-1z`, stroke: "#1d1d1b", "stroke-width": 1, "stroke-opacity": 0.65 }), svg("path", { d: `M${w * 0.25} ${h * 0.32}h${w * 0.5}M${w * 0.25} ${h * 0.55}h${w * 0.32}`, stroke: "#1d1d1b", "stroke-width": 1.2 })); break; }
    case "stamp": {
      const { inner, w, h } = inside(a.rect), rows = String(a.text || " ").split("\n").slice(0, 4), edge = h * 0.06;
      const size = Math.min((h * 0.62) / (rows.length * 1.15), (w - h * 0.4) / Math.max(0.1, ...rows.map((text) => widthOf(text, 1, true))));
      inner.append(svg("rect", { x: edge / 2, y: edge / 2, width: Math.max(0, w - edge), height: Math.max(0, h - edge), rx: h * 0.14, fill: color, "fill-opacity": 0.08, stroke: color, "stroke-width": edge }));
      if (size > 0) rows.forEach((text, i) => words(inner, text, w / 2, h / 2 + size * (0.35 + (i - (rows.length - 1) / 2) * 1.15), size, { "text-anchor": "middle", "font-weight": 700 }));
      break;
    }
    default: if (a.image && a.rect) { const { inner, w, h } = inside(a.rect); inner.append(svg("image", { href: a.image, width: w, height: h, preserveAspectRatio: "none" })); } else if (a.points) path(line(a.points)); else { const [x1, y1, x2, y2] = boxOf(a); g.append(svg("rect", { x: x1, y: y1, width: x2 - x1, height: y2 - y1 })); }
  }
  return g;
}

function paper(root, viewport) {
  const g = svg("g", { transform: `matrix(${viewport.transform.join(" ")})` });
  root.append(svg("svg", { viewBox: `0 0 ${viewport.width} ${viewport.height}`, width: "100%", height: "100%", preserveAspectRatio: "none" }, g));
  return g;
}
const turnOf = (view, page) => view.pageView(page).pdfPage?.rotate ?? 0;
const some = (under) => ({ view, doc, page, viewport, root }) => {
  if (scene?.doc !== doc) return;
  const mine = (a) => a.page === page && UNDER.has(a.type) === under, items = scene.items.filter(mine), ghosts = (scene.ghosts ?? []).filter(mine);
  if (!items.length && !ghosts.length) return;
  const g = paper(root, viewport), turn = turnOf(view, page), px = 1 / (viewport.scale || 1);
  for (const a of ghosts) { const faint = svg("g", { opacity: 0.22 }, draw(a, turn, doc)); g.append(faint); }
  for (const a of items) {
    const drawn = draw(a, turn, doc), frame = scene.frames?.get(a.id);
    drawn.setAttribute("data-id", a.id);
    g.append(drawn);
    if (frame) { const [x1, y1, x2, y2] = boxOf(a), pad = (a.width ?? 0) / 2 + 3 * px; g.append(svg("rect", { class: "timemachine-frame", x: x1 - pad, y: y1 - pad, width: x2 - x1 + 2 * pad, height: y2 - y1 + 2 * pad, rx: 2 * px, fill: "none", stroke: BLUE, "stroke-width": 1.6 * px, ...(frame === "changed" ? { "stroke-dasharray": `${4 * px} ${3 * px}` } : {}) })); }
  }
};
const LAYERS = ["timemachine-under", "timemachine-over", "timemachine-now"];
layer({ id: LAYERS[0], order: -1, paint: some(true) });
layer({ id: LAYERS[1], order: 2, paint: some(false) });
layer({ id: LAYERS[2], order: 5, paint({ view, doc, page, viewport, root }) {
  const a = scene?.doc === doc ? scene.growing : null;
  if (a?.page !== page) return;
  if (UNDER.has(a.type)) root.style.mixBlendMode = "var(--page-blend, multiply)";
  paper(root, viewport).append(draw(a, turnOf(view, page), doc));
} });

/** Shows other annotations than the real ones. null shows the real ones again. page: only this page has to be painted. */
export function show(next, page = null) {
  const before = scene;
  scene = next;
  const doc = next?.doc ?? before?.doc;
  if (!doc) return;
  if (before && before.doc !== next?.doc) hideReal(before.doc, false);
  if (next) hideReal(next.doc, true);
  for (const id of LAYERS) { repaint(id, doc, page); if (before && before.doc !== doc) repaint(id, before.doc); }
}
/** Shows the annotation that is being drawn right now. */
export function grow(annotation) { if (!scene) return; const before = scene.growing; scene.growing = annotation; for (const page of new Set([before?.page, annotation?.page])) if (page) repaint(LAYERS[2], scene.doc, page); }
function hideReal(doc, hidden) { for (const tab of doc.tabs) tab.view.box.classList.toggle("timemachine-on", hidden); }
// A click must not pick a real annotation that cannot be seen now. Links still work.
$("views").addEventListener("click", (e) => { if (scene && e.target.closest?.(".timemachine-on") && !e.target.closest("a, input, button, select, textarea")) e.stopPropagation(); }, true);
