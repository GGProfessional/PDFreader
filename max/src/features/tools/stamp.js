/* Watermarks, page numbers, headers and footers. */
import { app, el, renderPage } from "../../core/api.js";
import { blobBytes, breathe, pageForm, pagesField, problem, seen, toBlob, transform } from "./engine.js";
import { fontFor, hexColor, lineOf } from "./words.js";

/** A picture file as a PDF image. Formats that PDF does not know are turned into PNG first. */
export async function embedPicture(pdf, blob) {
  const bytes = await blobBytes(blob);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) { const image = await pdf.embedJpg(bytes).catch(() => null); if (image) return image; }
  if (bytes[0] === 0x89 && bytes[1] === 0x50) { const image = await pdf.embedPng(bytes).catch(() => null); if (image) return image; }
  const picture = await decodePicture(blob).catch(() => { throw problem("This picture cannot be read."); });
  const canvas = el("canvas", { width: picture.width, height: picture.height });
  canvas.getContext("2d").drawImage(picture, 0, 0);
  return pdf.embedPng(await blobBytes(await toBlob(canvas)));
}
export async function decodePicture(blob) {
  try { return await createImageBitmap(blob); } catch { // SVG, for example
    const url = URL.createObjectURL(blob);
    try { const img = el("img", { src: url }); await img.decode(); return await createImageBitmap(img, { resizeWidth: Math.min(4000, img.naturalWidth || 1000) }); } finally { URL.revokeObjectURL(url); }
  }
}

export async function watermark() {
  const base = await renderPage(app.doc, app.view.page, { width: 300 });
  const screen = el("canvas", { className: "tools-preview", width: base.width, height: base.height, "aria-label": "Preview" });
  let picture = null, pictureOf = null;
  const values = await pageForm({ title: "Watermark", submit: "Add watermark", wide: true, intro: screen, fields: [
    { name: "kind", label: "Watermark", type: "radio", options: [["text", "Text"], ["image", "Picture"]] },
    { name: "text", label: "Text", value: "DRAFT", show: (v) => v.kind === "text" },
    { name: "image", label: "Picture", type: "file", accept: "image/*", show: (v) => v.kind === "image" },
    { name: "color", label: "Color", type: "color", value: "#c0392b", show: (v) => v.kind === "text" },
    { name: "size", label: "Size (%)", type: "range", min: 10, max: 100, value: 60, hint: "How much of the page width it takes." },
    { name: "opacity", label: "Strength (%)", type: "range", min: 5, max: 100, value: 20 },
    { name: "angle", label: "Angle", type: "range", min: -90, max: 90, value: 45 },
    { name: "tile", label: "Repeat over the page", type: "checkbox" }, pagesField(),
  ], check: (v) => (v.kind === "text" ? !v.text.trim() && "Enter a text." : !v.image.length && "Choose a picture."), preview: async (v) => {
    const pen = screen.getContext("2d"), { width: W, height: H } = screen;
    if (v.kind === "image" && v.image[0] !== pictureOf) { pictureOf = v.image[0]; picture = pictureOf ? await decodePicture(pictureOf).catch(() => null) : null; }
    pen.globalAlpha = 1;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.drawImage(base, 0, 0);
    pen.globalAlpha = v.opacity / 100;
    pen.font = "bold 20px Helvetica, Arial, sans-serif";
    const ratio = v.kind === "text" ? 0.72 / (pen.measureText(v.text || " ").width / 20) : picture ? picture.height / picture.width : 0;
    const w = (W * v.size) / 100 / (v.tile ? 3 : 1), h = w * ratio;
    for (const [x, y] of spots(W, H, w, h, v.tile)) {
      pen.setTransform(1, 0, 0, 1, x, H - y);
      pen.rotate((-v.angle * Math.PI) / 180);
      if (v.kind === "text") { pen.fillStyle = v.color; pen.font = `bold ${h / 0.72}px Helvetica, Arial, sans-serif`; pen.fillText(v.text, -w / 2, h / 2); } else if (picture) pen.drawImage(picture, -w / 2, -h / 2, w, h);
    }
  } });
  if (!values) return;
  return transform("Adding the watermark…", "watermark", async ({ pdf, lib }, step, signal) => {
    const image = values.kind === "image" ? await embedPicture(pdf, values.image[0]) : null;
    const kind = image ? null : await fontFor(pdf, lib, "HelveticaBold");
    const lines = new Map();
    for (const [i, n] of values.list.entries()) {
      if (i % 50 === 0) { step(i / values.list.length, `Page ${n}`); await breathe(); signal.throwIfAborted(); }
      const page = pdf.getPage(n - 1), { width: W, height: H, at, turn } = seen(page), angle = values.angle + turn;
      const w = (W * values.size) / 100 / (values.tile ? 3 : 1);
      let h, line;
      if (image) h = (w * image.height) / image.width;
      else {
        const one = lines.get("1") ?? (await lineOf(pdf, lib, kind, values.text, 100, hexColor(values.color)));
        lines.set("1", one);
        const size = (100 * w) / one.width, name = size.toFixed(2);
        line = lines.get(name) ?? (await lineOf(pdf, lib, kind, values.text, size, hexColor(values.color)));
        lines.set(name, line);
        h = size * 0.72;
      }
      const cos = Math.cos((values.angle * Math.PI) / 180), sin = Math.sin((values.angle * Math.PI) / 180);
      for (const [cx, cy] of spots(W, H, w, h, values.tile)) {
        const [x, y] = at(cx - (w / 2) * cos + (h / 2) * sin, cy - (w / 2) * sin - (h / 2) * cos), opacity = values.opacity / 100;
        if (image) page.drawImage(image, { x, y, width: w, height: h, rotate: lib.degrees(angle), opacity }); else line.draw(page, { x, y, angle, opacity });
      }
    }
  });
}
/** The centres of the watermarks on a page. */
function spots(W, H, w, h, tile) {
  if (!tile) return [[W / 2, H / 2]];
  const list = [], gap = Math.max(w, h) * 1.25;
  for (let y = gap / 2, row = 0; y < H + gap / 2; y += gap * 0.8, row++) for (let x = row % 2 ? 0 : gap / 2; x < W + gap / 2; x += gap) list.push([x, y]);
  return list;
}

const SPOTS = [["bc", "Bottom center"], ["br", "Bottom right"], ["bl", "Bottom left"], ["bo", "Bottom, outer edge"], ["tc", "Top center"], ["tr", "Top right"], ["tl", "Top left"], ["to", "Top, outer edge"]];
async function putText(title, suffix, list, parts, { size, color, font, margin }) {
  const { doc } = app;
  return transform(title, suffix, async ({ pdf, lib }, step, signal) => {
    const kind = await fontFor(pdf, lib, font), ink = hexColor(color), edge = margin * (72 / 25.4), ready = new Map();
    for (const [i, n] of list.entries()) {
      if (i % 50 === 0) { step(i / list.length, `Page ${n}`); await breathe(); signal.throwIfAborted(); }
      const page = pdf.getPage(n - 1), { width: W, height: H, at, turn } = seen(page);
      for (const [where, make] of parts) {
        const text = make(i, n, doc).trim();
        if (!text) continue;
        const line = ready.get(text) ?? (await lineOf(pdf, lib, kind, text, size, ink));
        if (line.picture) ready.set(text, line); // the same words on every page need only one picture
        const side = where[1] === "o" ? (n % 2 ? "r" : "l") : where[1];
        const x = side === "l" ? edge : side === "r" ? W - edge - line.width : (W - line.width) / 2, y = where[0] === "b" ? edge : H - edge - size * 0.72;
        const [px, py] = at(x, y);
        line.draw(page, { x: px, y: py, angle: turn });
      }
    }
  });
}
const FONTS = [["Helvetica", "Plain"], ["TimesRoman", "Book"], ["Courier", "Typewriter"], ["HelveticaBold", "Bold"]];
const look = [{ name: "font", label: "Letters", type: "select", options: FONTS }, { name: "size", label: "Size", type: "number", value: 10, min: 4, max: 72 }, { name: "color", label: "Color", type: "color", value: "#222222" }, { name: "margin", label: "Distance from the edge (mm)", type: "number", value: 10, min: 0, max: 100 }];
const goodLook = (v) => (!(v.size >= 4 && v.size <= 72) ? "Enter a size from 4 to 72." : !(v.margin >= 0 && v.margin <= 100) ? "Enter a distance from 0 to 100." : null);
const roman = (n) => { let out = ""; for (const [value, sign] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]]) while (n >= value) { out += sign; n -= value; } return out; };
export async function pageNumbers() {
  const v = await pageForm({ title: "Page numbers", submit: "Add numbers", fields: [
    { name: "style", label: "Style", type: "select", options: [["{page}", "1"], ["{page} / {pages}", "1 / 12"], ["Page {page}", "Page 1"], ["Page {page} of {pages}", "Page 1 of 12"], ["- {page} -", "- 1 -"], ["{roman}", "i, ii, iii"]] },
    { name: "where", label: "Place", type: "select", options: SPOTS }, { name: "first", label: "Start with", type: "number", value: 1, min: 0 }, pagesField(), ...look], check: (now) => (!Number.isInteger(now.first) || now.first < 0 || now.first > 1e9 ? "Enter a whole number to start with." : now.style === "{roman}" && now.first > 2000 ? "Roman numbers can start with 2000 at most." : goodLook(now)) });
  if (!v) return;
  const last = v.first + v.list.length - 1;
  return putText("Adding page numbers…", "numbered", v.list, [[v.where, (i) => v.style.replace("{pages}", String(last)).replace("{page}", String(v.first + i)).replace("{roman}", roman(v.first + i) || "0")]], v);
}
const date = () => new Date().toLocaleDateString(undefined, { dateStyle: "medium" });
const fill = (text) => (i, n, doc) => text.replace(/\{(page|pages|file|date|title)\}/g, (_, name) => ({ page: String(n), pages: String(doc.pages), file: doc.baseName, date: date(), title: doc.title ?? doc.baseName })[name]);
export async function headerFooter() {
  const field = (name, label) => ({ name, label, value: name === "bl" ? "{file}" : name === "br" ? "{page} / {pages}" : "" });
  const v = await pageForm({ title: "Header and footer", submit: "Add", intro: "You can use {page}, {pages}, {file} and {date}.", fields: [field("tl", "Top left"), field("tc", "Top center"), field("tr", "Top right"), field("bl", "Bottom left"), field("bc", "Bottom center"), field("br", "Bottom right"), pagesField(), ...look], check: (now) => (["tl", "tc", "tr", "bl", "bc", "br"].every((name) => !now[name].trim()) ? "Fill in at least one place." : goodLook(now)) });
  if (!v) return;
  return putText("Adding header and footer…", "header", v.list, ["tl", "tc", "tr", "bl", "bc", "br"].filter((name) => v[name].trim()).map((name) => [name, fill(v[name])]), v);
}
export async function bates() {
  const v = await pageForm({ title: "Bates numbers", submit: "Add numbers", intro: "A running number on every page, used to refer to pages of evidence.", fields: [{ name: "before", label: "Before the number", value: "DOC-" }, { name: "first", label: "First number", type: "number", value: 1, min: 0 }, { name: "digits", label: "Digits", type: "number", value: 6, min: 1, max: 12 }, { name: "after", label: "After the number" }, { name: "where", label: "Place", type: "select", value: "br", options: SPOTS }, pagesField(), ...look],
    check: (now) => (!Number.isInteger(now.first) || now.first < 0 || now.first > 1e12 ? "Enter a whole number to start with." : !(Number.isInteger(now.digits) && now.digits >= 1 && now.digits <= 12) ? "Enter 1 to 12 digits." : goodLook(now)) });
  if (!v) return;
  return putText("Adding numbers…", "Bates", v.list, [[v.where, (i) => `${v.before}${String(v.first + i).padStart(v.digits, "0")}${v.after}`]], v);
}
