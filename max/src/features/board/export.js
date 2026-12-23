/* A board as a PNG, an SVG or a PDF. */
import { el, formBox, pdfLib, saveFile, toast, working } from "../../core/api.js";
import { boundsOf, imageBlob } from "./model.js";
import { outerRect, paintItem, PRINT, SvgPen, themeNow } from "./draw.js";

const MARGIN = 30;
export const layered = (items) => [...items.filter((i) => i.type === "frame"), ...items.filter((i) => i.type === "arrow"), ...items.filter((i) => i.type !== "frame" && i.type !== "arrow")];
const envOf = (items) => { const map = new Map(items.map((item) => [item.id, item])); return { z: 1, rect: (id) => map.get(id), image: () => null }; };
const areaOf = (items, env) => { const b = boundsOf(items.map((item) => outerRect(item, env)).filter(Boolean)); return { x: b.x - MARGIN, y: b.y - MARGIN, w: b.w + MARGIN * 2, h: b.h + MARGIN * 2 }; };
const touches = (r, area) => r && r.x < area.x + area.w && r.x + r.w > area.x && r.y < area.y + area.h && r.y + r.h > area.y;
const within = (items, env, area) => layered(items).filter((item) => touches(outerRect(item, env), area));

async function drawn(items, area, theme, most, step, signal) {
  const env = envOf(items), scale = Math.min(2, Math.sqrt(most / (area.w * area.h)), 16000 / Math.max(area.w, area.h));
  const canvas = el("canvas", { width: Math.max(1, Math.round(area.w * scale)), height: Math.max(1, Math.round(area.h * scale)) }), g = canvas.getContext("2d");
  g.fillStyle = theme.desk;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.setTransform(scale, 0, 0, scale, -area.x * scale, -area.y * scale);
  g.imageSmoothingQuality = "high";
  const list = within(items, env, area);
  for (const [i, item] of list.entries()) { // one picture at a time, so that a large board does not fill the memory
    signal.throwIfAborted();
    if (i % 20 === 0) { step(i / list.length); await new Promise((next) => setTimeout(next)); }
    const blob = item.type === "image" ? await imageBlob(item.image) : null, picture = blob ? await createImageBitmap(blob) : null;
    g.globalAlpha = 1;
    paintItem(g, item, item, theme, { ...env, image: () => picture });
    picture?.close();
  }
  return canvas;
}
const blobOf = (canvas, type, quality) => new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("The picture is too large"))), type, quality));

async function asSvg(items, area, theme, title, step, signal) {
  const NS = "http://www.w3.org/2000/svg", root = document.createElementNS(NS, "svg"), env = envOf(items);
  for (const [key, value] of Object.entries({ viewBox: `${area.x} ${area.y} ${area.w} ${area.h}`, width: Math.round(area.w), height: Math.round(area.h) })) root.setAttribute(key, value);
  const name = document.createElementNS(NS, "title");
  name.textContent = title;
  root.append(name);
  const pen = new SvgPen(root);
  pen.fillStyle = theme.desk;
  pen.fillRect(area.x, area.y, area.w, area.h);
  const list = within(items, env, area);
  for (const [i, item] of list.entries()) {
    signal.throwIfAborted();
    step(i / list.length);
    const blob = item.type === "image" ? await imageBlob(item.image) : null;
    const href = blob && `data:${blob.type};base64,${new Uint8Array(await blob.arrayBuffer()).toBase64()}`;
    pen.globalAlpha = 1;
    paintItem(pen, item, item, theme, { ...env, image: () => (href ? { href } : null) });
  }
  return new XMLSerializer().serializeToString(root);
}
/** Notes only the lines of text and where they are. */
class TextPen extends SvgPen {
  constructor() { super(null); this.lines = []; }
  add(tag, a, text) { if (tag === "text" && text) this.lines.push({ text, x: Number(a.x), y: Number(a.y), size: Number(a["font-size"]) }); }
}
async function asPdf(items, areas, theme, title, step, signal) {
  const { PDFDocument, StandardFonts } = await pdfLib(), pdf = await PDFDocument.create(), env = envOf(items);
  pdf.setTitle(title);
  pdf.setProducer("Folio Max");
  const font = await pdf.embedFont(StandardFonts.Helvetica), known = new Set(font.getCharacterSet());
  for (const [i, area] of areas.entries()) {
    const canvas = await drawn(items, area, theme, areas.length > 1 ? 9e6 : 36e6, (part) => step((i + part) / areas.length, areas.length > 1 ? `Page ${i + 1} of ${areas.length}` : undefined), signal);
    const k = Math.min(0.75, 5000 / Math.max(area.w, area.h)), page = pdf.addPage([area.w * k, area.h * k]);
    page.drawImage(await pdf.embedJpg(await (await blobOf(canvas, "image/jpeg", 0.92)).arrayBuffer()), { x: 0, y: 0, width: area.w * k, height: area.h * k });
    const pen = new TextPen();
    for (const item of within(items, env, area)) paintItem(pen, item, item, theme, env);
    for (const { text, x, y, size } of pen.lines) { // unseen text, so that the PDF can be searched
      const plain = [...text].filter((c) => known.has(c.codePointAt(0))).join("");
      if (plain.trim() && x >= area.x && y >= area.y && x < area.x + area.w && y < area.y + area.h) page.drawText(plain, { x: (x - area.x) * k, y: (area.y + area.h - y) * k, size: size * k, font, opacity: 0 });
    }
  }
  return pdf.save();
}

export async function exportBoard(board, picked, frames) {
  if (!board.items.length) return toast("The board is empty.");
  const some = board.items.filter((item) => picked.has(item.id));
  const what = [["all", "The whole board"], ...(some.length ? [["picked", "Only what is selected"]] : []), ...(frames.length ? [["frames", "One page for each frame (PDF)"]] : [])];
  const values = await formBox({ title: "Export the board", submit: "Export", fields: [
    { name: "format", label: "Format", type: "radio", options: [["png", "PNG"], ["svg", "SVG"], ["pdf", "PDF"]] },
    { name: "what", label: "What", type: "select", options: what, value: some.length ? "picked" : "all" },
    { name: "look", label: "Colors", type: "select", options: [["light", "Light, for printing"], ["now", "As on screen"]], value: "light" },
  ], check: ({ format, what: part }) => (part === "frames" && format !== "pdf" ? "Choose PDF to get one page for each frame." : null) });
  if (!values) return;
  const { format, look } = values, theme = look === "now" ? themeNow() : PRINT;
  let items = board.items;
  if (values.what === "picked") { items = some; const ids = new Set(some.map((item) => item.id)); items = items.filter((item) => item.type !== "arrow" || [item.from, item.to].every((end) => !end.id || ids.has(end.id))); }
  if (!items.length) return toast("Select the cards at both ends of the arrow too.");
  const areas = values.what === "frames" ? frames.map((f) => ({ x: f.x - 6, y: f.y - 40, w: f.w + 12, h: f.h + 46 })) : [areaOf(items, envOf(items))];
  const data = await working("Exporting the board…", async (step, signal) => (format === "png" ? blobOf(await drawn(items, areas[0], theme, 60e6, step, signal), "image/png")
    : format === "svg" ? new Blob([await asSvg(items, areas[0], theme, board.name, step, signal)], { type: "image/svg+xml" }) : asPdf(items, areas, theme, board.name, step, signal)));
  if (data) saveFile(data, `${board.name}.${format}`, format === "pdf" ? "application/pdf" : undefined);
}
