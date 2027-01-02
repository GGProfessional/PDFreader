/*
 * Puts the annotations into a copy of the PDF, so that every other PDF app shows them.
 * Marks, drawings, shapes, notes and text become real PDF annotations that carry their own picture (an appearance stream).
 * Stamps, pictures, signatures and covers become part of the page itself.
 */
import { toast } from "../../core/api.js";
import { bounds, map, safeColor, safeImage, turnOf, upright } from "./model.js";
import { arrowHead, curves, FONT, labelRect, LINE, pressed, squiggle, stampLayout, textLine, ticks, widthAt, wrapText } from "./paint.js";

const n = (value) => (Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : "0").replace(/e.*/, "");
const xy = (p) => `${n(p[0])} ${n(p[1])}`;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(safeColor(hex).slice(i, i + 2), 16) / 255);
const paint = (hex, stroke) => `${rgb(hex).map(n).join(" ")} ${stroke ? "RG" : "rg"}`;
const lines = (points, closed) => `${points.map((p, i) => `${xy(p)} ${i ? "l" : "m"}`).join(" ")}${closed ? " h" : ""}`;
const bend = ({ from, control, to }) => `${[0, 1].map((k) => k ? xy([to[0] + ((control[0] - to[0]) * 2) / 3, to[1] + ((control[1] - to[1]) * 2) / 3]) : xy([from[0] + ((control[0] - from[0]) * 2) / 3, from[1] + ((control[1] - from[1]) * 2) / 3])).join(" ")} ${xy(to)} c`;
const box = ([x1, y1, x2, y2]) => `${n(x1)} ${n(y1)} ${n(x2 - x1)} ${n(y2 - y1)} re`;
function oval([x1, y1, x2, y2]) {
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = (x2 - x1) / 2, ry = (y2 - y1) / 2, k = 0.5523;
  return `${xy([cx + rx, cy])} m ${[[[1, k], [k, 1], [0, 1]], [[-k, 1], [-1, k], [-1, 0]], [[-1, -k], [-k, -1], [0, -1]], [[k, -1], [1, -k], [1, 0]]].map((set) => `${set.map(([a, b]) => xy([cx + a * rx, cy + b * ry])).join(" ")} c`).join(" ")} h`;
}

export const writing = { warn: true }; // off while the marks are being applied
export async function writeAnnotations({ pdf, lib, doc }) {
  const { PDFName, PDFHexString, PDFString, StandardFonts } = lib, { context } = pdf;
  const fonts = {}, letters = {}, images = new Map();
  const font = async (bold) => (fonts[bold ? "bold" : "plain"] ??= await pdf.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica));
  const image = async (data) => { if (!images.has(data)) images.set(data, data.startsWith("data:image/png") ? await pdf.embedPng(data) : await pdf.embedJpg(data)); return images.get(data); };
  let skipped = 0;

  /** The picture of one annotation: { content, resources, rect }, in page units. */
  async function picture(a, turn) {
    const out = ["q 1 J 1 j", paint(a.color, true), paint(a.color, false), `${n(a.width ?? 1)} w`], xobjects = {}, used = {}, states = {};
    let pad = (a.width ?? 0) / 2 + 1, area = bounds(a);
    const fill = a.fill ? (d) => { states.Tint = { ca: 0.25 }; out.push(`q /Tint gs ${paint(a.fill, false)} ${d} f Q`); } : () => {};
    const put = async (data, m, x, y, w, h) => {
      const made = await image(data), name = `I${Object.keys(xobjects).length}`;
      xobjects[name] = made.ref;
      out.push(`q ${n(m[0] * w)} ${n(m[1] * w)} ${n(-m[2] * h)} ${n(-m[3] * h)} ${xy(map(m, x, y + h))} cm /${name} Do Q`);
    };
    /** Lines of text in a box. Letters that the standard fonts of PDF do not have are written as a picture. */
    const words = async (list, size, m, w, h, { bold = false, color = a.color, x = () => 0, y }) => {
      const face = await font(bold);
      const known = (letters[bold ? "bold" : "plain"] ??= new Set(face.getCharacterSet()));
      const codes = list.every((text) => [...text].every((letter) => known.has(letter.codePointAt(0)))) ? list.map((text) => face.encodeText(text).toString()) : null;
      if (codes) {
        used[bold ? "FB" : "FN"] = face.ref;
        out.push(`BT /${bold ? "FB" : "FN"} ${n(size)} Tf ${paint(color, false)}`, ...codes.map((code, i) => `${m.slice(0, 2).map(n).join(" ")} ${n(-m[2])} ${n(-m[3])} ${xy(map(m, x(face.widthOfTextAtSize(list[i], size)), y(i)))} Tm ${code} Tj`), "ET");
        return;
      }
      const k = Math.min(4, 3000 / Math.max(w, h)), canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(w * k)); canvas.height = Math.max(1, Math.ceil(h * k));
      const g = canvas.getContext("2d");
      g.scale(k, k); g.fillStyle = safeColor(color); g.font = `${bold ? "bold " : ""}${size}px ${FONT}`;
      list.forEach((text, i) => g.fillText(text, x(g.measureText(text).width), y(i)));
      await put(canvas.toDataURL("image/png"), m, 0, 0, w, h);
    };
    switch (a.type) {
      case "highlight": out.push(...a.rects.map(box), "f"); break;
      case "underline": case "strike": for (const rect of a.rects) { const [p, q, h] = textLine(rect, turn, a.type === "strike" ? 0.56 : 0.97); out.push(`${n(Math.max(0.8, h * 0.07))} w ${lines([p, q])} S`); } break;
      case "squiggle": pad = 3; for (const rect of a.rects) out.push(`${n(Math.max(0.6, (rect[3] - rect[1]) * 0.045))} w ${lines(squiggle(textLine(rect, turn, 0.98)))} S`); break;
      case "ink": case "marker": for (const stroke of a.strokes) {
        if (stroke.length === 1) out.push(`${xy(stroke[0])} m ${xy([stroke[0][0] + 0.01, stroke[0][1]])} l S`);
        else if (pressed(a)) { pad = a.width + 1; for (const piece of curves(stroke)) out.push(`${n(widthAt(a, piece.pressure))} w ${xy(piece.from)} m ${bend(piece)} S`); }
        else out.push(`${xy(stroke[0])} m ${curves(stroke).map(bend).join(" ")} S`);
      } break;
      case "rect": fill(box(a.rect)); out.push(`${box(a.rect)} S`); break;
      case "cover": pad = 0; out.push(`${box(a.rect)} f`); break;
      case "ellipse": fill(oval(a.rect)); out.push(`${oval(a.rect)} S`); break;
      case "line": out.push(`${lines(a.points)} S`); break;
      case "arrow": { const [p, q] = arrowHead(a.points, a.width ?? 1); pad = Math.max(9, a.width * 4.5); out.push(`${lines(a.points)} ${lines([p, a.points[1], q])} S`); break; }
      case "poly": if (a.closed) fill(lines(a.points, true)); out.push(`${lines(a.points, a.closed)} S`); break;
      case "measure": case "area": {
        if (a.type === "area") { states.Tint = { ca: 0.14 }; out.push(`q /Tint gs ${lines(a.points, true)} f Q`); }
        out.push(`${lines(a.points, a.type === "area")} S`);
        if (a.type === "measure") for (const tick of ticks(a.points)) out.push(`${lines(tick)} S`);
        const { label, size, rect } = labelRect(a, doc, turn), { w, h, m } = upright(rect, turn);
        out.push(`1 1 1 rg ${box(rect)} f`);
        await words([label], size, m, w, h, { x: () => 3, y: () => h * 0.74 });
        pad = 7;
        area = [Math.min(area[0], rect[0]), Math.min(area[1], rect[1]), Math.max(area[2], rect[2]), Math.max(area[3], rect[3])];
        break;
      }
      case "text": { const { w, h, m } = upright(a.rect, turn), size = a.size ?? 14; pad = 1; await words(wrapText(a.text ?? "", size, w), size, m, w, h, { y: (i) => size * (0.95 + i * LINE) }); break; }
      case "note": { const { w, h, m } = upright(a.rect, turn), at = (...p) => map(m, ...p); out.push(`0.11 0.11 0.1 RG 1 w ${lines([at(1, 1), at(w - 1, 1), at(w - 1, h * 0.68), at(w * 0.65, h - 1), at(1, h - 1)], true)} B ${lines([at(w * 0.25, h * 0.32), at(w * 0.75, h * 0.32)])} ${lines([at(w * 0.25, h * 0.55), at(w * 0.57, h * 0.55)])} S`); break; }
      case "stamp": {
        const { w, h, m } = upright(a.rect, turn), { lines: list, size } = stampLayout(a.text, w, h), edge = h * 0.06, r = h * 0.14, c = r * 0.45, e = edge / 2, at = (...p) => xy(map(m, ...p));
        const frame = `${at(e + r, e)} m ${at(w - e - r, e)} l ${at(w - e - c, e)} ${at(w - e, e + c)} ${at(w - e, e + r)} c ${at(w - e, h - e - r)} l ${at(w - e, h - e - c)} ${at(w - e - c, h - e)} ${at(w - e - r, h - e)} c ${at(e + r, h - e)} l ${at(e + c, h - e)} ${at(e, h - e - c)} ${at(e, h - e - r)} c ${at(e, e + r)} l ${at(e, e + c)} ${at(e + c, e)} ${at(e + r, e)} c h`;
        states.Tint = { ca: 0.08 };
        out.push(`q /Tint gs ${frame} f Q ${n(edge)} w ${frame} S`);
        if (size > 0) await words(list, size, m, w, h, { bold: true, x: (width) => (w - width) / 2, y: (i) => h / 2 + size * (0.35 + (i - (list.length - 1) / 2) * 1.15) });
        break;
      }
      case "image": case "signature": { const data = safeImage(a.image); if (!data) return null; const { w, h, m } = upright(a.rect, turn); pad = 0; await put(data, m, 0, 0, w, h); break; }
      default: return null;
    }
    out.push("Q");
    const rect = [area[0] - pad, area[1] - pad, area[2] + pad, area[3] + pad].map((v) => Number(n(v)));
    const form = (content, resources, more = {}) => context.register(context.flateStream(content, { Type: "XObject", Subtype: "Form", BBox: rect, Resources: resources, ...more }));
    const resources = { Font: used, XObject: xobjects, ExtGState: Object.fromEntries(Object.entries(states).map(([name, state]) => [name, { Type: "ExtGState", ...state }])) };
    const multiply = a.type === "highlight" || a.type === "marker", opacity = Math.min(1, Math.max(0, a.opacity ?? 1));
    if (!multiply && opacity === 1) return { form: form(out.join("\n"), resources), rect };
    // Drawn as one piece first, so that overlapping lines do not get darker where they cross.
    const inner = form(out.join("\n"), resources, { Group: { Type: "Group", S: "Transparency" } });
    return { form: form("/Look gs /Whole Do", { XObject: { Whole: inner }, ExtGState: { Look: { Type: "ExtGState", ca: opacity, CA: opacity, ...(multiply ? { BM: "Multiply" } : {}) } } }), rect };
  }

  const point = (list) => list.flatMap((p) => [Number(n(p[0])), Number(n(p[1]))]);
  const quads = (rects) => rects.flatMap(([x1, y1, x2, y2]) => [x1, y2, x2, y2, x1, y1, x2, y1].map((v) => Number(n(v))));
  const KINDS = {
    highlight: (a) => ({ Subtype: "Highlight", QuadPoints: quads(a.rects) }), underline: (a) => ({ Subtype: "Underline", QuadPoints: quads(a.rects) }), strike: (a) => ({ Subtype: "StrikeOut", QuadPoints: quads(a.rects) }), squiggle: (a) => ({ Subtype: "Squiggly", QuadPoints: quads(a.rects) }),
    ink: (a) => ({ Subtype: "Ink", InkList: a.strokes.map(point) }), marker: (a) => ({ Subtype: "Ink", InkList: a.strokes.map(point) }), rect: () => ({ Subtype: "Square" }), ellipse: () => ({ Subtype: "Circle" }),
    line: (a) => ({ Subtype: "Line", L: point(a.points) }), arrow: (a) => ({ Subtype: "Line", L: point(a.points), LE: ["None", "OpenArrow"] }), measure: (a) => ({ Subtype: "Line", L: point(a.points), IT: "LineDimension" }),
    poly: (a) => ({ Subtype: a.closed ? "Polygon" : "PolyLine", Vertices: point(a.points) }), area: (a) => ({ Subtype: "Polygon", Vertices: point(a.points), IT: "PolygonDimension" }),
    text: (a) => ({ Subtype: "FreeText", DA: PDFString.of(`/Helv ${n(a.size ?? 14)} Tf ${paint(a.color, false)}`) }), note: () => ({ Subtype: "Text", Name: "Comment" }),
  };
  const pages = Map.groupBy(doc.saved.annotations, (a) => a.page);
  for (const [number, items] of pages) {
    if (!(number >= 1 && number <= pdf.getPageCount())) continue;
    const page = pdf.getPage(number - 1), turn = page.getRotation().angle;
    for (const a of items) {
      if (a.type === "redact") { skipped++; continue; }
      const made = await picture(a, turnOf(a, turn)).catch((error) => { console.warn("An annotation could not be written:", error); return null; });
      if (!made) continue;
      const comment = [a.comment, (a.tags ?? []).map((tag) => `#${tag}`).join(" ")].filter(Boolean).join("\n");
      if (!KINDS[a.type]) {
        const name = page.node.newXObject("Folio", made.form);
        page.pushOperators(lib.pushGraphicsState(), lib.drawObject(name), lib.popGraphicsState());
        if (!comment) continue;
      }
      const stuck = !KINDS[a.type]; // a comment on something that is part of the page becomes a note next to it
      const annotation = context.obj({
        Type: "Annot", ...(stuck ? { Subtype: "Text", Name: "Comment" } : KINDS[a.type](a)), Rect: stuck ? [made.rect[2] - 9, made.rect[3] - 9, made.rect[2] + 9, made.rect[3] + 9] : made.rect, F: 4, P: page.ref,
        C: stuck ? [1, 0.9, 0.36] : rgb(a.color).map((v) => Number(n(v))), CA: a.opacity ?? 1, ...(a.width ? { BS: { W: a.width } } : {}), ...(stuck ? {} : { AP: { N: made.form } }),
      });
      annotation.set(PDFName.of("NM"), PDFString.of(String(a.id).replace(/[^\w-]/g, "")));
      annotation.set(PDFName.of("M"), PDFString.fromDate(new Date(a.modified ?? Date.now())));
      const said = a.type === "text" ? [a.text, comment].filter(Boolean).join("\n") : comment;
      if (said) annotation.set(PDFName.of("Contents"), PDFHexString.fromText(said));
      page.node.addAnnot(context.register(annotation));
    }
  }
  newIdentity(pdf, lib);
  if (skipped && writing.warn) toast("Areas marked for removal are still readable in this copy. Use “Remove what is marked for good” first if they have to go.", { ms: 8000 });
}
/** The copy is a document of its own: otherwise the reader would draw the annotations a second time on top of it. */
export function newIdentity(pdf, lib) {
  const { context } = pdf, fresh = () => lib.PDFHexString.of([...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join(""));
  const old = context.lookup(context.trailerInfo.ID), first = old instanceof lib.PDFArray ? old.get(0) : fresh();
  context.trailerInfo.ID = context.obj([first, fresh()]);
}
