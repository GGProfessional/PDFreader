/* Making files smaller, and pages as pictures (compress, grayscale). */
import { app, dialog, el, exportPdf, formatSize, openBytes, renderPage, saveFile, toast, working } from "../../core/api.js";
import { addOutline, blobBytes, breathe, createPdf, each, edit, moveOutline, pageForm, readOutline, removeUnused, samePassword, toBlob, toBytes, withLoaded } from "./engine.js";
import { fontFor, hiddenText } from "./words.js";

/** Makes a new PDF in which every page is a picture. options: { dpi, quality, gray, text, list } */
async function asPictures(doc, { dpi, quality, gray, text }, step, signal) {
  const made = await createPdf(), kind = text ? await fontFor(made.pdf, made.lib, "Helvetica") : null;
  let lost = 0;
  const work = await edit(doc), contents = readOutline(work.pdf, work.lib), before = work.pdf.getPages(), places = new Map();
  await withLoaded(await exportPdf(doc), doc.password, async (pdf) => {
    for (let n = 1; n <= pdf.numPages; n++) {
      signal.throwIfAborted();
      step((n - 1) / pdf.numPages, `Page ${n} of ${pdf.numPages}`);
      const source = await pdf.getPage(n), port = source.getViewport({ scale: 1 });
      const scale = Math.min(dpi / 72, 12000 / Math.max(port.width, port.height));
      const canvas = await renderPage({ pdf }, n, { scale, intent: "print" });
      if (gray) grayscale(canvas);
      const page = made.pdf.addPage([port.width, port.height]);
      if (before[n - 1]) places.set(before[n - 1].ref, page.ref);
      page.drawImage(await made.pdf.embedJpg(await blobBytes(await toBlob(canvas, "image/jpeg", quality))), { x: 0, y: 0, width: port.width, height: port.height });
      canvas.width = canvas.height = 0;
      if (kind) lost += hiddenText(page, made.lib, kind, (await source.getTextContent()).items, port);
      source.cleanup();
    }
  });
  addOutline(made.pdf, made.lib, moveOutline(contents, places, true));
  return { made, lost };
}
function grayscale(canvas) {
  const pen = canvas.getContext("2d");
  pen.globalCompositeOperation = "saturation";
  pen.fillStyle = "#000";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.globalCompositeOperation = "source-over";
}
export async function grayPages() {
  const v = await pageForm({ title: "Turn gray", submit: "Turn gray", intro: "Every page becomes a gray picture. Links and form fields do not work in the copy.", fields: [{ name: "dpi", label: "Sharpness", type: "select", value: 200, options: [[150, "Normal"], [200, "Good"], [300, "Best (large file)"]] }, { name: "text", label: "Keep the text searchable", type: "checkbox", value: true, hint: "Works for Western letters." }] });
  if (!v) return;
  const { doc } = app;
  return working("Turning gray…", async (step, signal) => { const { made } = await asPictures(doc, { ...v, quality: 0.85, gray: true }, step, signal); return hand(await toBytes(made, { lock: samePassword(doc) }), doc, "gray"); });
}
async function hand(bytes, doc, suffix) { const tab = await openBytes(bytes, `${doc.baseName} (${suffix}).pdf`, doc.password !== undefined ? { password: doc.password } : { secret: doc.locked }); toast("This is a new copy. Press Ctrl+S to save it."); return tab; }

/** Packs data that is not packed, keeps one of each identical font or picture, and drops what is not used. Nothing visible changes. */
export async function tidy({ pdf, lib }) {
  const { PDFName, PDFRawStream, PDFRef } = lib, N = PDFName.of;
  const { deflateSync } = await import("fflate").then((m) => ({ deflateSync: m.zlibSync }));
  removeUnused(pdf, lib);
  const known = new Map(), same = new Map();
  let count = 0;
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.transform) continue;
    if (++count % 200 === 0) await breathe();
    if (!object.dict.get(N("Filter")) && object.contents.length > 80 && object.dict.get(N("Type")) !== N("Metadata")) {
      const packed = deflateSync(object.contents, { level: 9 });
      if (packed.length < object.contents.length) { const dict = object.dict.clone(pdf.context); dict.set(N("Filter"), N("FlateDecode")); dict.delete(N("DecodeParms")); dict.set(N("Length"), pdf.context.obj(packed.length)); pdf.context.assign(ref, PDFRawStream.of(dict, packed)); }
    }
    const now = pdf.context.lookup(ref);
    if (now.contents.length < 500) continue;
    const digest = `${now.dict.toString()}|${[...new Uint8Array(await crypto.subtle.digest("SHA-256", now.contents))].join()}`;
    if (known.has(digest)) same.set(ref, known.get(digest)); else known.set(digest, ref);
  }
  if (!same.size) return;
  const seen = new Set();
  const visit = (object) => { if (!object || seen.has(object)) return; seen.add(object); each(object, lib, (holder, key, value) => { if (value instanceof PDFRef) { if (same.has(value)) holder.set(key, same.get(value)); } else if (typeof value === "object") visit(value); }); };
  for (const [, object] of pdf.context.enumerateIndirectObjects()) visit(object);
}
/** Makes the photos in a PDF smaller: fewer dots and stronger JPEG. Text and drawings are not touched. Returns the number of changed pictures. */
export async function shrinkPhotos({ pdf, lib }, { size, quality }, step, signal) {
  const { PDFName, PDFRawStream, PDFNumber, PDFArray, PDFStream } = lib, N = PDFName.of;
  const pictures = pdf.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream && !object.transform && object.dict.lookup(N("Subtype")) === N("Image"));
  let changed = 0;
  for (const [i, [ref, object]] of pictures.entries()) {
    step(i / pictures.length, `Picture ${i + 1} of ${pictures.length}`);
    await breathe();
    signal.throwIfAborted();
    const get = (name) => object.dict.lookup(N(name));
    const width = get("Width"), height = get("Height"), filter = get("Filter") instanceof PDFArray && get("Filter").size() === 1 ? get("Filter").lookup(0) : get("Filter");
    if (!(width instanceof PDFNumber) || !(height instanceof PDFNumber) || get("ImageMask")?.asBoolean?.() || get("Decode") || get("Mask") instanceof PDFArray) continue;
    let space = get("ColorSpace"), channels = space === N("DeviceRGB") || space === N("CalRGB") ? 3 : space === N("DeviceGray") ? 1 : 0;
    if (space instanceof PDFArray && space.lookup(0) === N("ICCBased")) { const profile = space.lookup(1); channels = profile instanceof PDFStream ? profile.dict.lookup(N("N"))?.asNumber?.() ?? 0 : 0; } else if (space instanceof PDFArray && space.lookup(0) === N("CalRGB")) channels = 3;
    if (channels !== 3 && channels !== 1) continue; // print colours and palettes are left alone
    const w = width.asNumber(), h = height.asNumber();
    if (w * h < 10000 || w * h > 2e8) continue;
    let source = null;
    try {
      if (filter === N("DCTDecode")) source = await createImageBitmap(new Blob([object.contents], { type: "image/jpeg" }));
      else if (filter === N("FlateDecode") && get("BitsPerComponent")?.asNumber?.() === 8) {
        const parms = get("DecodeParms"), predictor = parms?.lookup?.(N("Predictor"))?.asNumber?.() ?? 1;
        let data = lib.decodePDFRawStream(object).decode();
        if (predictor > 1) data = predictor >= 10 ? unpredict(data, w, h, channels) : null;
        if (data?.length >= w * h * channels) source = pixels(data, w, h, channels);
      }
    } catch { continue; }
    if (!source || source.width !== w || source.height !== h) continue;
    const k = Math.min(1, size / Math.max(w, h)), canvas = el("canvas", { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
    const pen = canvas.getContext("2d");
    pen.imageSmoothingQuality = "high";
    pen.drawImage(source, 0, 0, canvas.width, canvas.height);
    const bytes = await blobBytes(await toBlob(canvas, "image/jpeg", quality));
    if (bytes.length > object.contents.length * 0.92) continue;
    const dict = object.dict.clone(pdf.context);
    for (const [name, value] of [["Width", canvas.width], ["Height", canvas.height], ["BitsPerComponent", 8], ["Length", bytes.length]]) dict.set(N(name), PDFNumber.of(value));
    dict.set(N("Filter"), N("DCTDecode"));
    dict.set(N("ColorSpace"), N("DeviceRGB"));
    dict.delete(N("DecodeParms"));
    pdf.context.assign(ref, PDFRawStream.of(dict, bytes));
    changed++;
  }
  return changed;
}
/** Undoes the PNG row filters that PDFs use inside packed pictures. */
function unpredict(data, w, h, n) {
  const row = w * n, out = new Uint8Array(row * h);
  if (data.length < (row + 1) * h) return null;
  for (let y = 0; y < h; y++) {
    const type = data[y * (row + 1)], from = y * (row + 1) + 1, to = y * row;
    for (let x = 0; x < row; x++) {
      const left = x >= n ? out[to + x - n] : 0, up = y ? out[to + x - row] : 0, corner = x >= n && y ? out[to + x - row - n] : 0;
      let guess = 0;
      if (type === 1) guess = left; else if (type === 2) guess = up; else if (type === 3) guess = (left + up) >> 1; else if (type === 4) { const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner); guess = a <= b && a <= c ? left : b <= c ? up : corner; }
      out[to + x] = data[from + x] + guess;
    }
  }
  return out;
}
function pixels(data, w, h, n) {
  const image = new ImageData(w, h), to = image.data;
  for (let i = 0, at = 0; i < w * h; i++, at += n) { to[i * 4] = data[at]; to[i * 4 + 1] = data[at + (n === 3 ? 1 : 0)]; to[i * 4 + 2] = data[at + (n === 3 ? 2 : 0)]; to[i * 4 + 3] = 255; }
  const canvas = el("canvas", { width: w, height: h });
  canvas.getContext("2d").putImageData(image, 0, 0);
  return canvas;
}

export async function compress() {
  const { doc } = app;
  const v = await pageForm({ title: "Compress", submit: "Compress", intro: `The file is ${formatSize(doc.size)} now. You see the new size before anything is saved.`, fields: [
    { name: "how", label: "Way", type: "select", options: [["photos", "Make the photos smaller"], ["tidy", "Only tidy up, change nothing visible"], ["pages", "Turn pages into pictures"]] },
    { name: "level", label: "Photo quality", type: "select", value: "medium", options: [["high", "High"], ["medium", "Medium"], ["low", "Low (smallest)"]], show: (now) => now.how === "photos", hint: "Text and drawings stay sharp." },
    { name: "dpi", label: "Sharpness (dots per inch)", type: "select", value: 120, options: [[72, "72, for screens"], [100, "100"], [120, "120"], [150, "150"], [200, "200"], [300, "300, for printing"]], show: (now) => now.how === "pages", hint: "Best for scans. Text pages often get larger." },
    { name: "quality", label: "Picture quality (%)", type: "range", min: 20, max: 95, value: 60, show: (now) => now.how === "pages" },
    { name: "text", label: "Keep the text searchable", type: "checkbox", value: true, show: (now) => now.how === "pages", hint: "Works for Western letters. Links and forms do not work in the copy." },
  ] });
  if (!v) return;
  const result = await working("Compressing…", async (step, signal) => {
    const before = (await exportPdf(doc)).length, lock = samePassword(doc);
    let work, note = "";
    if (v.how === "pages") work = (await asPictures(doc, { ...v, quality: v.quality / 100 }, step, signal)).made;
    else {
      work = await edit(doc);
      if (v.how === "photos") { const count = await shrinkPhotos(work, { high: { size: 2400, quality: 0.8 }, medium: { size: 1600, quality: 0.65 }, low: { size: 1000, quality: 0.45 } }[v.level], step, signal); note = count ? "" : "There were no photos that could be made smaller."; }
      step(null, "Tidying up…");
      await tidy(work);
    }
    return { before, bytes: await toBytes(work, { lock }), note };
  });
  if (!result) return;
  const { before, bytes, note } = result, saved = 1 - bytes.length / before;
  const choice = await dialog({ title: saved > 0.005 ? `${Math.round(saved * 100)}% smaller` : "Not smaller", body: [el("div", { className: "tools-sizes" }, el("span", { textContent: "Before" }), el("i", { style: { width: `${Math.min(100, (before / Math.max(before, bytes.length)) * 100)}%` } }), el("b", { textContent: formatSize(before) }), el("span", { textContent: "After" }), el("i", { className: "new", style: { width: `${(bytes.length / Math.max(before, bytes.length)) * 100}%` } }), el("b", { textContent: formatSize(bytes.length) })),
    note && el("p", { textContent: note }), saved <= 0.005 && el("p", { textContent: "This file is packed well already. Your original is the better one to keep." })].filter(Boolean), actions: saved > 0.005 ? [["Cancel"], ["Save it", "save"], ["Open the copy", "open", { primary: true }]] : [["Open it anyway", "open"], ["Close", null, { primary: true }]] });
  if (choice === "save") saveFile(bytes, `${doc.baseName} (small).pdf`, "application/pdf");
  if (choice === "open") return hand(bytes, doc, "small");
}
