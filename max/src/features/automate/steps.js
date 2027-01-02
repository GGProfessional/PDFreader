/*
 * What can be done to every PDF of a batch.
 * STEPS: { id: { title, hint, icon, fields, note(values), check(values), make(work, values, tools) } }
 *   work: { pdf, lib, name, date, files, lock, unlock }: a pdf-lib document that the steps change one after the other; files collects texts and pictures.
 */
import { editPdf, el, loadPdf, pdfLib, renderPage } from "../../core/api.js";

export const problem = (friendly) => Object.assign(new Error(friendly), { friendly });
const breathe = () => new Promise((done) => setTimeout(done));
const pad = (n, last) => String(n).padStart(String(last).length, "0");
const blobBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const toBlob = (canvas, type, quality) => new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(problem("A page is too large to become a picture."))), type, quality));

/* ---- Pages: files have different lengths, so a range may go past the end. "last" is the last page. */
/** Page numbers that exist in a file of `count` pages, or null if the text does not make sense. */
export function pagesOf(text, count) {
  const words = String(text ?? "").trim().toLowerCase(), every = Array.from({ length: count }, (_, i) => i + 1);
  if (!words || words === "all") return every;
  const found = new Set();
  for (const part of words.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (part === "odd" || part === "even") { for (const n of every) if (n % 2 === (part === "odd" ? 1 : 0)) found.add(n); continue; }
    const match = /^(\d+|last)(?:\s*([-–])\s*(\d+|last)?)?$/.exec(part);
    if (!match) return null;
    const value = (word) => (word === "last" ? count : Number(word)), from = value(match[1]), to = match[3] ? value(match[3]) : match[2] ? count : from;
    if (from < 1 || (match[1] !== "last" && match[3] !== "last" && match[3] && to < from)) return null;
    for (let n = from; n <= Math.min(to, count); n++) found.add(n);
  }
  return found.size || words.split(",").some((s) => s.trim()) ? [...found].sort((a, b) => a - b) : null;
}
const pagesField = (value = "", label = "Pages") => ({ name: "pages", label, value, placeholder: "all" });
const checkPages = (v) => (pagesOf(v.pages, 9) ? null : "Write pages like 1-3, 8, last. Also: odd, even, all.");

/* ---- pdf-lib helpers */
const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"];
/** Leaves exactly these pages, in this order. The others go with everything that is on them. */
function setPages({ pdf, lib }, pages) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFNumber } = lib, N = PDFName.of, { context, catalog } = pdf;
  const old = pdf.getPages(), kept = new Set(pages.map((page) => page.ref)), root = catalog.get(N("Pages")), tree = catalog.lookup(N("Pages"), PDFDict);
  for (const { node } of pages) for (const name of INHERITED) { const value = node.getInheritableAttribute(N(name)); if (value && !node.get(N(name))) node.set(N(name), value); }
  for (const { ref, node } of old) {
    if (kept.has(ref)) continue;
    const list = node.lookup(N("Annots"));
    if (list instanceof PDFArray) for (const item of list.asArray()) if (item instanceof PDFRef) context.delete(item);
    context.delete(ref);
  }
  for (const { node } of pages) node.set(N("Parent"), root);
  tree.set(N("Kids"), context.obj(pages.map((page) => page.ref)));
  tree.set(N("Count"), PDFNumber.of(pages.length));
  for (const name of INHERITED) tree.delete(N(name));
  catalog.delete(N("PageLabels"));
  pdf.pageCache.invalidate();
  pdf.pageCount = pages.length;
  if (kept.size < old.length) { dropFields(pdf, lib); dropOutline(pdf, lib, old.filter((page) => !kept.has(page.ref)).map((page) => page.ref)); }
}
function dropFields(pdf, lib) {
  const { PDFName, PDFDict, PDFArray, PDFRef } = lib, N = PDFName.of, form = pdf.catalog.lookup(N("AcroForm")), seen = new Set();
  if (!(form instanceof PDFDict)) return;
  const alive = (ref) => {
    const field = ref instanceof PDFRef ? pdf.context.lookup(ref) : ref;
    if (!(field instanceof PDFDict) || seen.has(field)) return false;
    seen.add(field);
    const kids = field.lookup(N("Kids"));
    if (!(kids instanceof PDFArray)) return true;
    const kept = kids.asArray().filter(alive);
    field.set(N("Kids"), pdf.context.obj(kept));
    return kept.length > 0 || kids.size() === 0;
  };
  const fields = form.lookup(N("Fields"));
  if (fields instanceof PDFArray) form.set(N("Fields"), pdf.context.obj(fields.asArray().filter(alive)));
  form.delete(N("CO"));
}
/** Takes lines out of the contents list that lead to pages that are gone. Lines with other lines below them stay. */
function dropOutline(pdf, lib, gone) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFNumber, PDFString, PDFHexString } = lib, N = PDFName.of, { context, catalog } = pdf;
  const root = catalog.lookup(N("Outlines")), lost = new Set(gone), seen = new Set();
  if (!(root instanceof PDFDict)) return;
  const places = new Map(), read = (node) => {
    if (!(node instanceof PDFDict) || seen.has(node)) return;
    seen.add(node);
    const names = node.lookup(N("Names")), kids = node.lookup(N("Kids"));
    if (names instanceof PDFArray) for (let i = 0; i + 1 < names.size(); i += 2) { const key = names.lookup(i); if (key?.decodeText) places.set(key.decodeText(), names.lookup(i + 1)); }
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) read(kids.lookup(i));
  };
  const names = catalog.lookup(N("Names")), dests = catalog.lookup(N("Dests"));
  if (names instanceof PDFDict) read(names.lookup(N("Dests")));
  const targetOf = (value) => {
    let dest = value instanceof PDFRef ? context.lookup(value) : value;
    if (dest instanceof PDFString || dest instanceof PDFHexString) dest = places.get(dest.decodeText());
    else if (dest instanceof PDFName) dest = dests instanceof PDFDict ? dests.lookup(dest) : null;
    if (dest instanceof PDFDict) dest = dest.lookup(N("D"));
    return dest instanceof PDFArray && dest.size() ? dest.get(0) : null;
  };
  const visit = (node) => {
    const kept = [];
    for (let ref = node.get(N("First")); ref instanceof PDFRef && !seen.has(ref);) {
      seen.add(ref);
      const item = context.lookup(ref);
      if (!(item instanceof PDFDict)) break;
      const next = item.get(N("Next")), below = visit(item), action = item.lookup(N("A"));
      const dest = item.get(N("Dest")) ?? (action instanceof PDFDict ? action.get(N("D")) : null);
      if (below || !lost.has(targetOf(dest))) kept.push([ref, item]);
      ref = next;
    }
    kept.forEach(([, item], i) => { for (const [name, other] of [["Prev", kept[i - 1]], ["Next", kept[i + 1]]]) if (other) item.set(N(name), other[0]); else item.delete(N(name)); });
    if (kept.length) { node.set(N("First"), kept[0][0]); node.set(N("Last"), kept.at(-1)[0]); node.set(N("Count"), PDFNumber.of(node === root ? kept.length : -kept.length)); } else for (const name of ["First", "Last", "Count"]) node.delete(N(name));
    return kept.length;
  };
  if (!visit(root)) catalog.delete(N("Outlines"));
}
/** Removes everything that nothing points to any more. */
function sweep(pdf, lib) {
  const { PDFRef, PDFDict, PDFArray, PDFStream } = lib, { context } = pdf, seen = new Set();
  const stack = [context.trailerInfo.Root, context.trailerInfo.Info].filter(Boolean);
  while (stack.length) {
    const item = stack.pop(), dict = item instanceof PDFStream ? item.dict : item;
    if (item instanceof PDFRef) { if (!seen.has(item)) { seen.add(item); const target = context.lookup(item); if (target) stack.push(target); } } else if (dict instanceof PDFDict) stack.push(...dict.values()); else if (dict instanceof PDFArray) for (const value of dict.asArray()) stack.push(value);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) context.delete(ref);
}
/** The bytes of the document as it is now. lock: a password */
export async function save({ pdf, lib }, lock) {
  await pdf.flush();
  sweep(pdf, lib);
  const id = () => lib.PDFHexString.of([...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, "0")).join(""));
  pdf.context.trailerInfo.ID = pdf.context.obj([id(), id()]); // a new document, with its own marks and place in the library
  if (lock !== undefined) { try { pdf.encrypt({ userPassword: lock, ownerPassword: lock }); } catch { throw problem("This is an archive file (PDF/A), which cannot be locked."); } }
  return pdf.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
}
/** Runs fn with the document as PDF.js sees it now. */
async function drawn(work, fn) {
  const pdf = await loadPdf(await save(work)); // also tidies up, which a later step would do anyway
  try { return await fn(pdf); } finally { pdf.destroy(); }
}
const pick = (work, v) => { const list = pagesOf(v.pages, work.pdf.getPageCount()); if (!list) throw problem("The page numbers do not make sense."); return list; };

/* ---- Writing on pages */
/** A page as a reader sees it: { width, height, at(x, y), turn }, from the bottom left. */
function seenAs(page) {
  const { x, y, width: w, height: h } = page.getCropBox(), turn = ((page.getRotation().angle % 360) + 360) % 360;
  const at = { 90: (a, b) => [x + w - b, y + a], 180: (a, b) => [x + w - a, y + h - b], 270: (a, b) => [x + b, y + h - a] }[turn] ?? ((a, b) => [x + a, y + b]);
  return { width: turn % 180 ? h : w, height: turn % 180 ? w : h, at, turn };
}
/** A writer for one font. Letters that the PDF fonts do not have are drawn as a picture. */
async function writer({ pdf, lib }, name, color) {
  const font = await pdf.embedFont(lib.StandardFonts[name]), known = new Set(font.getCharacterSet()), made = new Map();
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255), ink = lib.rgb(r, g, b);
  return async (text) => { // for size 1: { width, draw(page, x, y, size, angle, opacity) }
    if (made.has(text)) return made.get(text);
    let line;
    if ([...text].every((c) => known.has(c.codePointAt(0)))) line = { width: font.widthOfTextAtSize(text, 100) / 100, draw: (page, x, y, size, angle, opacity) => page.drawText(text, { x, y, size, font, color: ink, rotate: lib.degrees(angle), opacity }) };
    else {
      const style = `${name === "HelveticaBold" ? "bold " : ""}100px sans-serif`, measure = document.createElement("canvas").getContext("2d");
      measure.font = style;
      const width = Math.min(12000, Math.ceil(measure.measureText(text).width) + 2), canvas = el("canvas", { width, height: 140 }), pen = canvas.getContext("2d");
      pen.font = style; pen.fillStyle = color;
      pen.fillText(text, 0, 105);
      const image = await pdf.embedPng(await blobBytes(await toBlob(canvas)));
      line = { width: width / 100, draw: (page, x, y, size, angle, opacity) => { const a = (angle * Math.PI) / 180, deep = size * 0.35; page.drawImage(image, { x: x + Math.sin(a) * deep, y: y - Math.cos(a) * deep, width: (width / 100) * size, height: 1.4 * size, rotate: lib.degrees(angle), opacity }); } };
    }
    made.set(text, line);
    return line;
  };
}
const EDGES = [["bc", "Bottom center"], ["br", "Bottom right"], ["bl", "Bottom left"], ["tc", "Top center"], ["tr", "Top right"], ["tl", "Top left"]];
async function writeAtEdge(work, list, make, { where, size, color = "#222222" }, { step, signal }) {
  const write = await writer(work, "Helvetica", color), edge = 28;
  for (const [i, n] of list.entries()) {
    if (i % 50 === 0) { step(i / list.length); await breathe(); signal.throwIfAborted(); }
    const text = make(i, n).trim();
    if (!text) continue;
    const page = work.pdf.getPage(n - 1), { width: W, height: H, at, turn } = seenAs(page), line = await write(text), wide = line.width * size;
    const [x, y] = at(where[1] === "l" ? edge : where[1] === "r" ? W - edge - wide : (W - wide) / 2, where[0] === "b" ? edge : H - edge - size * 0.72);
    line.draw(page, x, y, size, turn, 1);
  }
}
export const fill = (text, { name, date, pages, n = "" }) => text.replace(/\{(name|date|pages|n|page)\}/g, (_, key) => String({ name, date, pages, n, page: n }[key]));
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1, 10)}-${pad(d.getDate(), 10)}`; };

/* ---- Pages as pictures */
/** Puts the text back over a picture of a page without showing it, so that it can still be searched. Western letters only. */
function hiddenText(page, lib, font, known, key, items, viewport) {
  const T = viewport.transform, height = page.getHeight(), list = [lib.pushGraphicsState(), lib.beginText(), lib.setTextRenderingMode(3)];
  for (const { str, width, transform: m } of items) {
    const text = [...(str ?? "")].filter((c) => known.has(c.codePointAt(0))).join("");
    if (!text.trim()) continue;
    const a = T[0] * m[0] + T[2] * m[1], b = T[1] * m[0] + T[3] * m[1], c = T[0] * m[2] + T[2] * m[3], d = T[1] * m[2] + T[3] * m[3];
    const size = Math.hypot(c, d) || 1, turn = Math.atan2(b, a), natural = font.widthOfTextAtSize(text, size), stretch = natural && width ? width / natural : 1, cos = Math.cos(turn), sin = Math.sin(turn);
    list.push(lib.setFontAndSize(key, size), lib.setTextMatrix(cos * stretch, -sin * stretch, sin, cos, T[0] * m[4] + T[2] * m[5] + T[4], height - (T[1] * m[4] + T[3] * m[5] + T[5])), lib.showText(font.encodeText(text)));
  }
  if (list.length > 3) page.pushOperators(...list, lib.endText(), lib.popGraphicsState());
}
async function drawPage(pdf, n, dpi, gray) {
  const page = await pdf.getPage(n), port = page.getViewport({ scale: 1 });
  const canvas = await renderPage({ pdf }, n, { scale: Math.min(dpi / 72, 12000 / Math.max(port.width, port.height)), intent: "print" });
  if (gray) { const pen = canvas.getContext("2d"); pen.globalCompositeOperation = "saturation"; pen.fillStyle = "#000"; pen.fillRect(0, 0, canvas.width, canvas.height); }
  return { page, port, canvas };
}
async function rasterise(work, { dpi, gray, text }, { step, signal }) {
  const lib = await pdfLib(), made = await lib.PDFDocument.create({ updateMetadata: false });
  const font = text ? await made.embedFont(lib.StandardFonts.Helvetica) : null, known = font && new Set(font.getCharacterSet());
  await drawn(work, async (pdf) => {
    for (let n = 1; n <= pdf.numPages; n++) {
      signal.throwIfAborted();
      step((n - 1) / pdf.numPages, `page ${n} of ${pdf.numPages}`);
      const { page, port, canvas } = await drawPage(pdf, n, Number(dpi), gray), to = made.addPage([port.width, port.height]);
      to.drawImage(await made.embedJpg(await blobBytes(await toBlob(canvas, "image/jpeg", 0.85))), { x: 0, y: 0, width: port.width, height: port.height });
      canvas.width = canvas.height = 0;
      if (font) hiddenText(to, lib, font, known, to.node.newFontDictionary("Hidden", font.ref), (await page.getTextContent()).items, port);
      page.cleanup();
    }
  });
  for (const name of ["Title", "Author", "Subject"]) { const value = read(work.pdf, name); if (value) made[`set${name}`](value); }
  Object.assign(work, { pdf: made, lib });
}
const read = (pdf, name) => { try { return pdf[`get${name}`]() ?? ""; } catch { return ""; } };

/* ---- Hidden data */
function clean({ pdf, lib }, { info, scripts, files, comments }) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFStream } = lib, N = PDFName.of, { context, catalog } = pdf, names = catalog.lookup(N("Names"));
  const dictOf = (object) => (object instanceof PDFStream ? object.dict : object);
  if (info) {
    delete context.trailerInfo.Info;
    for (const [, object] of context.enumerateIndirectObjects()) { const dict = dictOf(object); if (dict instanceof PDFDict) for (const name of ["Metadata", "PieceInfo", "LastModified"]) dict.delete(N(name)); }
  }
  if (scripts) {
    if (names instanceof PDFDict) names.delete(N("JavaScript"));
    const seen = new Set(), stack = context.enumerateIndirectObjects().map(([, object]) => object);
    while (stack.length) {
      const object = stack.pop();
      if (!object || object instanceof PDFRef || seen.has(object)) continue;
      const dict = dictOf(object);
      if (dict instanceof PDFArray) { seen.add(object); stack.push(...dict.asArray()); }
      if (!(dict instanceof PDFDict)) continue;
      seen.add(object);
      for (const name of ["A", "OpenAction", "Next"]) { const action = dict.lookup(N(name)); if (action instanceof PDFDict && ["JavaScript", "Launch"].some((kind) => action.lookup(N("S")) === N(kind))) dict.delete(N(name)); }
      dict.delete(N("AA"));
      stack.push(...dict.values());
    }
  }
  if (files) { if (names instanceof PDFDict) names.delete(N("EmbeddedFiles")); catalog.delete(N("AF")); }
  if (files || comments) for (const { node } of pdf.getPages()) {
    const list = node.lookup(N("Annots"));
    if (!(list instanceof PDFArray)) continue;
    node.set(N("Annots"), context.obj(list.asArray().filter((ref) => {
      const annot = ref instanceof PDFRef ? context.lookup(ref) : ref, type = annot instanceof PDFDict ? annot.lookup(N("Subtype")) : null;
      return type === N("FileAttachment") ? !files : !comments || type === N("Link") || type === N("Widget");
    })));
  }
}
/** Packs what is not packed yet. Nothing visible changes. */
async function pack({ pdf, lib }) {
  const { PDFName, PDFRawStream } = lib, N = PDFName.of, { zlibSync } = await import("fflate");
  let count = 0;
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.transform || object.dict.get(N("Filter")) || object.contents.length < 80 || object.dict.get(N("Type")) === N("Metadata")) continue;
    if (++count % 100 === 0) await breathe();
    const packed = zlibSync(object.contents, { level: 9 });
    if (packed.length >= object.contents.length) continue;
    const dict = object.dict.clone(pdf.context);
    dict.set(N("Filter"), N("FlateDecode"));
    dict.delete(N("DecodeParms"));
    dict.set(N("Length"), pdf.context.obj(packed.length));
    pdf.context.assign(ref, PDFRawStream.of(dict, packed));
  }
}

const DPI = [["100", "Small"], ["150", "Normal"], ["200", "Good"], ["300", "Best (large)"]];
const goodSize = (v) => (v.size >= 4 && v.size <= 72 ? null : "Enter a size from 4 to 72.");
const color = (value) => ({ name: "color", label: "Color", type: "color", value });
/** makes: "files" if the step gives extra files and does not change the PDF. */
export const STEPS = {
  rotate: { title: "Turn pages", icon: "rotate", fields: [{ name: "turn", label: "Turn", type: "select", options: [["90", "To the right"], ["270", "To the left"], ["180", "Upside down"]] }, pagesField()], check: checkPages,
    make: (work, v) => { for (const n of pick(work, v)) { const page = work.pdf.getPage(n - 1); page.setRotation(work.lib.degrees((page.getRotation().angle + Number(v.turn) + 360) % 360)); } } },
  extract: { title: "Keep only some pages", icon: "pages", fields: [pagesField("1", "Keep")], check: checkPages,
    make: (work, v) => { const list = pick(work, v); if (!list.length) throw problem(`It has only ${work.pdf.getPageCount()} pages, none of those to keep.`); setPages(work, list.map((n) => work.pdf.getPage(n - 1))); } },
  delete: { title: "Delete pages", icon: "trash", fields: [{ ...pagesField("last", "Delete"), placeholder: "" }], check: (v) => (v.pages.trim() ? checkPages(v) : "Write which pages to delete."),
    make: (work, v) => { const gone = new Set(pick(work, v)), left = work.pdf.getPages().filter((_, i) => !gone.has(i + 1)); if (!left.length) throw problem("No page would be left."); if (gone.size) setPages(work, left); } },
  empty: { title: "Delete empty pages", icon: "auto-files", fields: [], note: "Pages with nothing on them. A page with only a page number stays.",
    make: async (work, _, { step, signal }) => {
      const full = await drawn(work, async (pdf) => { const list = []; for (let n = 1; n <= pdf.numPages; n++) { signal.throwIfAborted(); step(n / pdf.numPages, `page ${n} of ${pdf.numPages}`); if (!isEmpty(await renderPage({ pdf }, n, { width: 400 }))) list.push(n); } return list; });
      if (!full.length) throw problem("All its pages are empty.");
      if (full.length < work.pdf.getPageCount()) setPages(work, full.map((n) => work.pdf.getPage(n - 1)));
    } },
  reverse: { title: "Reverse the page order", icon: "undo", fields: [], make: (work) => setPages(work, work.pdf.getPages().reverse()) },
  watermark: { title: "Watermark", icon: "text", fields: [{ name: "text", label: "Text", value: "DRAFT" }, { name: "size", label: "Width (%)", type: "number", value: 60, min: 5, max: 100 }, { name: "strength", label: "Strength (%)", type: "number", value: 25, min: 5, max: 100 }, { name: "angle", label: "Angle", type: "number", value: 45, min: -90, max: 90 }, color("#c0392b"), pagesField()],
    check: (v) => (!v.text.trim() ? "Write the text of the watermark." : !(v.size >= 5 && v.size <= 100) || !(v.strength >= 5 && v.strength <= 100) ? "Width and strength go from 5 to 100." : !(v.angle >= -90 && v.angle <= 90) ? "The angle goes from -90 to 90." : checkPages(v)),
    make: async (work, v, { step, signal }) => {
      const write = await writer(work, "HelveticaBold", v.color), line = await write(fill(v.text.trim(), { ...work, pages: work.pdf.getPageCount() })), a = (v.angle * Math.PI) / 180, list = pick(work, v);
      for (const [i, n] of list.entries()) {
        if (i % 50 === 0) { step(i / list.length); await breathe(); signal.throwIfAborted(); }
        const page = work.pdf.getPage(n - 1), { width: W, height: H, at, turn } = seenAs(page), wide = (W * v.size) / 100, size = wide / line.width, high = size * 0.72;
        const [x, y] = at(W / 2 - (wide / 2) * Math.cos(a) + (high / 2) * Math.sin(a), H / 2 - (wide / 2) * Math.sin(a) - (high / 2) * Math.cos(a));
        line.draw(page, x, y, size, v.angle + turn, v.strength / 100);
      }
    } },
  numbers: { title: "Page numbers", icon: "list", fields: [{ name: "style", label: "Style", type: "select", options: [["{n}", "1"], ["{n} / {pages}", "1 / 12"], ["Page {n}", "Page 1"], ["Page {n} of {pages}", "Page 1 of 12"]] }, { name: "where", label: "Place", type: "select", options: EDGES }, { name: "size", label: "Size", type: "number", value: 10, min: 4, max: 72 }, pagesField()], check: (v) => goodSize(v) ?? checkPages(v),
    make: (work, v, tools) => writeAtEdge(work, pick(work, v), (_, n) => fill(v.style, { n, pages: work.pdf.getPageCount() }), v, tools) },
  line: { title: "Text at the edge", icon: "note", hint: "Such as the file name on every page", fields: [{ name: "text", label: "Text", value: "{name}", hint: "{name}, {date}, {n} and {pages} are filled in." }, { name: "where", label: "Place", type: "select", options: [...EDGES.slice(3), ...EDGES.slice(0, 3)] }, { name: "size", label: "Size", type: "number", value: 9, min: 4, max: 72 }, color("#222222"), pagesField()], check: (v) => (v.text.trim() ? goodSize(v) ?? checkPages(v) : "Write the text."),
    make: (work, v, tools) => writeAtEdge(work, pick(work, v), (_, n) => fill(v.text, { ...work, n, pages: work.pdf.getPageCount() }), v, tools) },
  compress: { title: "Save more compactly", icon: "auto-small", fields: [], note: "Nothing visible changes. Files that are already compact hardly get smaller.", make: pack },
  raster: { title: "Pages as pictures, or in gray", icon: "auto-files", fields: [{ name: "gray", label: "In gray", type: "checkbox", value: true }, { name: "dpi", label: "Sharpness", type: "select", value: "150", options: DPI }, { name: "text", label: "Text can be searched", type: "checkbox", value: true, hint: "For Western letters." }], note: "Links and forms stop working.", make: rasterise },
  clean: { title: "Remove hidden data", icon: "check", fields: [{ name: "info", label: "Author, dates, programs", type: "checkbox", value: true }, { name: "scripts", label: "Scripts", type: "checkbox", value: true }, { name: "files", label: "Attached files", type: "checkbox", value: false }, { name: "comments", label: "Comments and drawings", type: "checkbox", value: false }], check: (v) => (v.info || v.scripts || v.files || v.comments ? null : "Choose what to remove."), make: clean },
  lock: { title: "Lock with a password", icon: "keyboard", fields: [{ name: "password", label: "Password", type: "password", value: "" }, { name: "again", label: "Again", type: "password", value: "" }], note: "Done last. Nobody can open the copies without it, so keep it safe. It is not kept in a saved list.",
    check: (v) => (!v.password ? "Enter a password." : v.password !== v.again ? "The two passwords are not the same." : new TextEncoder().encode(v.password).length > 127 ? "This password is too long." : null), make: (work, v) => { work.lock = v.password; } },
  unlock: { title: "Remove the password", icon: "open", fields: [], note: "For files that open with a password you know. Without this step the copies keep their password.", make: (work) => { work.lock = undefined; } },
  text: { title: "Text as a .txt file", icon: "copy", makes: "files", fields: [{ name: "marks", label: "Write page numbers", type: "checkbox", value: false }, pagesField()], check: checkPages,
    make: async (work, v, { step, signal }) => {
      const list = pick(work, v), parts = [];
      await drawn(work, async (pdf) => { for (const [i, n] of list.entries()) { signal.throwIfAborted(); step(i / list.length, `page ${n}`); const text = linesOf((await (await pdf.getPage(n)).getTextContent()).items); parts.push(v.marks ? `[Page ${n}]\r\n${text}` : text); } });
      if (!parts.some((text) => text.replace(/^\[Page \d+\]/, "").trim())) work.notes.push("No text was found. It may be a scan.");
      work.files.push({ end: ".txt", type: "text/plain", data: new Blob([`\ufeff${parts.join("\r\n\r\n")}\r\n`], { type: "text/plain" }) });
    } },
  pictures: { title: "Pages as picture files", icon: "auto-files", makes: "files", fields: [{ name: "kind", label: "Kind", type: "select", options: [["png", "PNG"], ["jpg", "JPEG (smaller)"]] }, { name: "dpi", label: "Sharpness", type: "select", value: "150", options: DPI }, pagesField()], check: checkPages,
    make: async (work, v, { step, signal }) => {
      const list = pick(work, v), type = v.kind === "png" ? "image/png" : "image/jpeg";
      await drawn(work, async (pdf) => { for (const [i, n] of list.entries()) { signal.throwIfAborted(); step(i / list.length, `page ${n}`); const { page, canvas } = await drawPage(pdf, n, Number(v.dpi)); work.files.push({ folder: true, end: ` ${pad(n, pdf.numPages)}.${v.kind}`, type, data: await toBlob(canvas, type, 0.9) }); canvas.width = canvas.height = 0; page.cleanup(); } });
    } },
};
function isEmpty(canvas) {
  const { width, height } = canvas, { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
  for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) > 24) return false;
  return true;
}
function linesOf(items) { // PDF.js says where lines end; a bigger gap makes a new paragraph
  let out = "", last = null;
  for (const item of items) {
    if (item.str === undefined) continue;
    if (last && item.str && Math.abs(item.transform[5] - last.transform[5]) > Math.max(6, last.height || 10) * 2.2) out = `${out.trimEnd()}\r\n\r\n`;
    out += item.str + (item.hasEOL ? "\r\n" : "");
    if (item.str.trim()) last = item;
  }
  return out.trim();
}

/** The values of a new step. */
export const startValues = (kind) => Object.fromEntries(STEPS[kind].fields.map((field) => [field.name, field.value ?? field.options?.[0][0] ?? ""]));
/** Steps from a saved list. Anything unknown is left out, and every value has to fit its field. */
export function cleanSteps(value) {
  return (Array.isArray(value) ? value.slice(0, 60) : []).filter((step) => step && typeof step === "object" && Object.hasOwn(STEPS, step.kind)).map((step) => ({ kind: step.kind, values: Object.fromEntries(STEPS[step.kind].fields.map((field) => {
    const saved = step.values?.[field.name], usual = field.value ?? field.options?.[0][0] ?? "";
    const good = field.type === "select" ? field.options.some(([v]) => v === saved) : field.type === "color" ? /^#[0-9a-f]{6}$/i.test(saved) : field.type === "password" ? false : typeof saved === typeof usual && (typeof saved !== "string" || saved.length <= 300);
    return [field.name, good ? saved : usual];
  })) }));
}
export const checkStep = ({ kind, values }) => STEPS[kind].check?.(values) ?? null;

/** Opens a file for editing. passwords: what to try. Resolves with { pdf, lib, password } */
async function openPdf(bytes, passwords) {
  let locked = false;
  for (const password of [undefined, "", ...passwords]) {
    try { return { ...(await editPdf(bytes, password)), password }; } catch (error) {
      if (!/encrypted|password/i.test(error.message)) { console.info("Not a PDF:", error.message); throw problem("It is not a PDF, or it is damaged."); }
      locked = true;
    }
  }
  throw problem(locked && passwords.length ? "It is locked, and the password did not work." : "It is locked. Write its password under “Password of locked files”.");
}
/**
 * Does all steps to one file. Resolves with { base, files: [{ folder?, end, data: Blob, type, pages?, password? }], notes, pages }.
 * file: { name (without .pdf), bytes }, options: { passwords, rename, n, step(part, text), signal }
 */
export async function runSteps(file, steps, { passwords = [], rename = "{name}", n = 1, count = 1, step = () => {}, signal }) {
  const { pdf, lib, password } = await openPdf(file.bytes, passwords);
  const work = { pdf, lib, name: file.name, date: today(), files: [], notes: [], lock: password || undefined };
  if (!pdf.getPageCount()) throw problem("It has no pages.");
  if (password === "") work.notes.push("Its limits on printing or copying are not in the copy.");
  for (const [i, { kind, values }] of steps.entries()) {
    signal.throwIfAborted();
    const tell = (part, text) => step((i + part) / (steps.length + 1), `${STEPS[kind].title}${text ? `, ${text}` : ""}`);
    tell(0);
    await STEPS[kind].make(work, values, { step: tell, signal });
    await breathe();
  }
  signal.throwIfAborted();
  step(steps.length / (steps.length + 1), "Saving");
  const pages = work.pdf.getPageCount(), base = tidyName(fill(rename, { name: file.name, date: work.date, pages, n: pad(n, count) })) || tidyName(file.name) || "Untitled";
  const files = [...work.files], changes = steps.some(({ kind }) => !STEPS[kind].makes);
  if (changes || !files.length) files.unshift({ end: ".pdf", data: new Blob([await save(work, work.lock)], { type: "application/pdf" }), type: "application/pdf", pages, password: work.lock });
  return { base, files, notes: work.notes, pages };
}
/** The name of a result. Pictures of one PDF share a folder. */
export const nameOf = (base, { folder, end }) => (folder ? `${base}/${base}${end}` : `${base}${end}`);
/** A file name that Windows takes. */
export const tidyName = (name) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\.pdf$/i, "").replace(/\s+/g, " ").replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, "$1_").replace(/^[ .]+|[ .]+$/g, "").slice(0, 150).trim();
