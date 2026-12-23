/* Permanent removal: pages with marked areas are replaced by pictures in a new PDF, so the text under the marks is not in the file any more. */
import { app, dialog, editPdf, el, exportPdf, formBox, found, loadPdf, openBytes, pdfjs, plural, renderPage, saveFile, toast, working } from "../../core/api.js";
import { add, make, TYPES } from "./model.js";
import { newIdentity, writing } from "./write.js";

/** Where matches are on their pages, also on pages that are not on screen. hits: from doc.index.search. Returns [{ page, text, rects }]. */
async function placesOf(doc, hits, step, signal) {
  const out = [], byPage = Map.groupBy(hits, (hit) => hit.page);
  let done = 0;
  for (const [n, list] of byPage) {
    signal?.throwIfAborted();
    step?.(done++ / byPage.size, `Page ${n}`);
    const page = await doc.pdf.getPage(n), viewport = page.getViewport({ scale: 1, rotation: 0 }), content = await page.getTextContent({ disableNormalization: true });
    const box = el("div", { className: "textLayer", style: { position: "fixed", left: "0", top: "0", inset: "auto", visibility: "hidden", width: `${viewport.width}px`, height: `${viewport.height}px`, "--total-scale-factor": 1, "--scale-factor": 1, "--user-unit": 1 } });
    document.body.append(box);
    try {
      const layer = new pdfjs.TextLayer({ textContentSource: content, container: box, viewport });
      Object.assign(box.style, { width: `${viewport.width}px`, height: `${viewport.height}px` }); // the layer sets sizes that need the viewer's variables
      await layer.render();
      // The raw text of the page counts line ends; the text layer has one element per piece of text.
      const pieces = [];
      let at = 0, k = 0;
      for (const item of content.items) { if (item.str === undefined) continue; pieces.push({ from: at, to: at + item.str.length, div: layer.textDivs[k++] }); at += item.str.length + (item.hasEOL ? 1 : 0); }
      const origin = box.getBoundingClientRect(), raw = doc.index.pages[n - 1];
      for (const { start, end } of list) {
        const rects = [];
        for (const piece of pieces) {
          const node = piece.div?.firstChild;
          if (piece.to <= start || piece.from >= end || node?.nodeType !== 3) continue;
          const range = document.createRange();
          range.setStart(node, Math.max(0, start - piece.from));
          range.setEnd(node, Math.min(node.length, end - piece.from));
          for (const b of range.getClientRects()) {
            if (b.width < 0.3 || b.height < 0.3) continue;
            const p = viewport.convertToPdfPoint(b.left - origin.left, b.top - origin.top), q = viewport.convertToPdfPoint(b.right - origin.left, b.bottom - origin.top);
            rects.push([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])].map((v) => Math.round(v * 100) / 100));
          }
        }
        if (rects.length) out.push({ page: n, text: raw.slice(start, end).replace(/\s+/g, " "), rects });
      }
    } finally { box.remove(); }
  }
  return out;
}
async function markWord(doc, type, title, submit) {
  const v = await formBox({ title, submit, fields: [{ name: "text", label: "Word or phrase", value: found.query || "" }, { name: "matchCase", label: "Match case", type: "checkbox" }, { name: "wholeWord", label: "Whole words only", type: "checkbox" }], check: (now) => (now.text.trim() ? null : "Enter what to look for.") });
  if (!v) return;
  const places = await working("Looking for matches…", async (step, signal) => {
    if (!doc.index.complete) { step(null, "Reading the document"); await doc.index.ready; }
    return placesOf(doc, doc.index.search(v.text, { matchCase: v.matchCase, wholeWord: v.wholeWord, limit: 5000 }), step, signal);
  });
  if (!places) return;
  if (!places.length) return toast(`“${v.text}” was not found.`);
  add(doc, places.map(({ page, text, rects }) => make(type, page, { rects, text })), `${plural(places.length, TYPES[type].toLowerCase(), type === "redact" ? "marks for removal" : undefined)}`);
  return places.length;
}
export async function highlightMatches(doc) { const count = await markWord(doc, "highlight", "Highlight every match", "Highlight"); if (count) toast(`Highlighted ${plural(count, "match", "matches")}`); }
export async function markMatches(doc) {
  const count = await markWord(doc, "redact", "Mark every match for removal", "Mark");
  if (count) toast(`Marked ${plural(count, "match", "matches")}. Nothing is removed yet.`, { action: ["Apply…", () => applyRedactions(doc)] });
}

const DPI = 200;
/** Makes the new file. Resolves with its bytes. Throws if text is left on a page that should have none. */
export async function redact(doc, step = () => {}, signal) {
  const marks = doc.saved.annotations.filter((a) => a.type === "redact"), pages = Map.groupBy(marks, (a) => a.page);
  step(0, "Adding your annotations");
  // The other annotations go into the copy first, but not onto it twice: `redact` marks are left out by the export.
  writing.warn = false;
  const start = await exportPdf(doc).finally(() => { writing.warn = true; }), picture = await loadPdf(start.slice(), doc.password !== undefined ? { password: doc.password } : {});
  try {
    const { pdf, lib } = await editPdf(start, doc.password), { PDFName, PDFArray, PDFDict, PDFRef } = lib, { context } = pdf, name = (text) => PDFName.of(text);
    const all = pdf.getPages();
    // What pages take over from the page tree is written on each page, so that nothing of a removed page stays behind in the tree.
    for (const page of all) { const resources = page.node.Resources(); if (resources) page.node.set(name("Resources"), resources); const media = page.node.MediaBox(), crop = page.node.CropBox(), turn = page.getRotation().angle; if (media) page.node.set(name("MediaBox"), media); if (crop) page.node.set(name("CropBox"), crop); page.node.set(name("Rotate"), context.obj(turn)); }
    const strip = (node) => { node.delete(name("Resources")); const kids = node.lookup(name("Kids")); if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) { const kid = kids.lookup(i); if (kid instanceof PDFDict && kid.has(name("Kids"))) strip(kid); } };
    strip(pdf.catalog.Pages());

    const widgets = new Set();
    let done = 0;
    for (const [n, items] of pages) {
      signal?.throwIfAborted();
      step(done++ / (pages.size + 1), `Page ${n}`);
      const source = await picture.getPage(n), [x1, y1, x2, y2] = source.view, scale = Math.min(DPI / 72, 6000 / Math.max(x2 - x1, y2 - y1));
      const canvas = await renderPage({ pdf: picture }, n, { scale: scale / source.userUnit, rotation: (360 - source.rotate) % 360, intent: "print" }), g = canvas.getContext("2d");
      const viewport = source.getViewport({ scale: scale / source.userUnit, rotation: 0 });
      g.fillStyle = "#000";
      for (const a of items) for (const [l, b, r, t] of a.rects ?? [a.rect]) { const p = viewport.convertToViewportPoint(l, t), q = viewport.convertToViewportPoint(r, b); g.fillRect(Math.floor(p[0]) - 1, Math.floor(p[1]) - 1, Math.ceil(q[0] - p[0]) + 2, Math.ceil(q[1] - p[1]) + 2); }
      const blob = await new Promise((ready) => canvas.toBlob(ready, "image/jpeg", 0.9)), image = await pdf.embedJpg(await blob.arrayBuffer());
      await image.embed();
      canvas.width = canvas.height = 0;
      const { node } = all[n - 1], notes = node.lookup(name("Annots"));
      if (notes instanceof PDFArray) for (const ref of notes.asArray()) if (ref instanceof PDFRef) widgets.add(ref);
      for (const key of [...node.keys()]) if (!["/Type", "/Parent", "/Rotate"].includes(key.toString())) node.delete(key);
      node.set(name("MediaBox"), context.obj([x1, y1, x2, y2]));
      if (source.userUnit !== 1) node.set(name("UserUnit"), context.obj(source.userUnit));
      node.set(name("Resources"), context.obj({ XObject: { Page: image.ref } }));
      node.set(name("Contents"), context.register(context.flateStream(`q ${x2 - x1} 0 0 ${y2 - y1} ${x1} ${y1} cm /Page Do Q`)));
    }
    // Form fields that were on those pages, with what was typed into them.
    const form = pdf.catalog.lookup(name("AcroForm"));
    if (form instanceof PDFDict) {
      form.delete(name("XFA"));
      const keep = (list) => { // leaves out fields that have nothing left on any page
        const refs = list.asArray().filter((ref) => {
          if (widgets.has(ref)) return false;
          const field = context.lookup(ref), kids = field instanceof PDFDict && field.lookup(name("Kids"));
          if (!(kids instanceof PDFArray)) return true;
          const left = keep(kids);
          field.set(name("Kids"), context.obj(left));
          return left.length > 0;
        });
        return refs;
      };
      const fields = form.lookup(name("Fields"));
      if (fields instanceof PDFArray) form.set(name("Fields"), context.obj(keep(fields)));
      form.delete(name("CO"));
    }
    // Hidden places that can repeat the text: description, structure for screen readers, attachments, scripts, private data of other apps.
    for (const key of ["Metadata", "StructTreeRoot", "MarkInfo", "PieceInfo", "AF", "Names", "OpenAction", "AA", "Collection", "SpiderInfo", "Threads", "Extensions"]) {
      if (key === "Names") { const names = pdf.catalog.lookup(name("Names")); if (names instanceof PDFDict) for (const other of [...names.keys()]) if (other.toString() !== "/Dests") names.delete(other); } else pdf.catalog.delete(name(key));
    }
    for (const page of all) for (const key of ["Metadata", "PieceInfo", "StructParents", "Thumb", "AA", "B", "AF"]) page.node.delete(name(key));
    const gone = marks.map((a) => a.text?.toLowerCase().trim()).filter((text) => text?.length > 2), titles = [], collect = (list) => list?.forEach((item) => { titles.push(item.title.toLowerCase()); collect(item.items); });
    collect(await picture.getOutline().catch(() => null));
    if (titles.some((title) => gone.some((text) => title.includes(text)))) pdf.catalog.delete(name("Outlines"));
    delete context.trailerInfo.Info;
    newIdentity(pdf, lib);
    await pdf.flush();
    sweep(context, lib);
    const bytes = await pdf.save({ addDefaultPage: false, updateFieldAppearances: false });

    step(0.97, "Checking the result");
    const result = await loadPdf(bytes.slice());
    try { for (const n of pages.keys()) { const { items } = await (await result.getPage(n)).getTextContent(); if (items.some((item) => item.str?.trim())) throw new Error(`Text is left on page ${n}`); } } finally { result.destroy(); }
    return bytes;
  } finally { picture.destroy(); }
}
/** Deletes every object that nothing points to any more. Without this the removed text would still be in the file. */
function sweep(context, { PDFRef, PDFDict, PDFArray, PDFStream }) {
  const seen = new Set(), todo = Object.values(context.trailerInfo);
  while (todo.length) {
    const object = todo.pop();
    if (object instanceof PDFRef) { if (!seen.has(object)) { seen.add(object); todo.push(context.lookup(object)); } } else if (object instanceof PDFArray) todo.push(...object.asArray()); else if (object instanceof PDFDict) todo.push(...object.values()); else if (object instanceof PDFStream) todo.push(object.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) context.delete(ref);
}
export async function applyRedactions(doc) {
  const marks = doc.saved.annotations.filter((a) => a.type === "redact");
  if (!marks.length) return toast("Mark something first: choose Redact, then “Mark areas to remove”.");
  const pages = [...new Set(marks.map((a) => a.page))].sort((a, b) => a - b);
  const go = await dialog({ title: "Remove for good?", body: [
    el("p", { textContent: `This makes a new PDF without ${plural(marks.length, "marked area")} on ${pages.length > 12 ? plural(pages.length, "page") : `page${pages.length > 1 ? "s" : ""} ${pages.join(", ")}`}. Those pages become pictures with black boxes, so nothing below the boxes is left in the file, and their text cannot be selected or searched any more.` }),
    el("p", { textContent: "Attachments and hidden information about the file are removed too. Your original file stays as it is." }),
    doc.password !== undefined && el("p", { textContent: "This file is locked with a password. The new PDF is not." }),
  ].filter(Boolean), actions: [["Cancel"], ["Make the new PDF", true, { primary: true }]] });
  if (!go) return;
  let bytes;
  try { bytes = await working("Removing…", (step, signal) => redact(doc, step, signal)); } catch (error) { console.error(error); return toast("The new PDF could not be made safely, so nothing was saved."); }
  if (!bytes) return;
  const name = `${doc.baseName} (redacted).pdf`, words = [...new Set(marks.map((a) => a.text?.trim()).filter((text) => text?.length > 2))];
  await openBytes(bytes, name);
  const left = app.doc !== doc ? await (async () => { const { index } = app.doc; if (!index.complete) await index.ready; return words.reduce((sum, word) => sum + index.search(word).length, 0); })() : 0;
  if (left) toast(`Done. The same words are still in ${plural(left, "other place")} that you did not mark.`, { action: ["Save", () => saveFile(bytes, name, "application/pdf")], ms: 12000 });
  else toast("Done. This is the new PDF. Save it to keep it.", { action: ["Save", () => saveFile(bytes, name, "application/pdf")], ms: 12000 });
}
