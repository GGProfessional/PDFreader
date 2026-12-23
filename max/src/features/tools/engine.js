/* What all the PDF tools share: opening the current document for editing, page lists, tidying up, and handing over the result. */
import { app, editPdf, exportPdf, formBox, loadPdf, openBytes, parsePages, pdfLib, pickFiles, saveFile, toast, working } from "../../core/api.js";

export const breathe = () => new Promise((done) => setTimeout(done));
/** Makes an error whose text is shown to the person. */
export const problem = (friendly) => Object.assign(new Error(friendly), { friendly });

/** A copy of the document as it looks now (annotations and form entries included), open for editing. */
export async function edit(doc = app.doc) {
  return { ...(await editPdf(await exportPdf(doc), doc.password)), doc };
}
export async function createPdf() {
  const lib = await pdfLib();
  const pdf = await lib.PDFDocument.create({ updateMetadata: false });
  pdf.setProducer("Folio Max");
  return { lib, pdf };
}
export const samePassword = (doc) => (doc?.password !== undefined ? { userPassword: doc.password, ownerPassword: doc.password } : null);

/** Makes the bytes of a finished PDF. lock: what pdf-lib's encrypt() takes; clean: remove everything that is no longer used. */
export async function toBytes({ pdf, lib }, { lock = null, clean = true, streams = true } = {}) {
  await pdf.flush();
  if (clean) removeUnused(pdf, lib);
  const id = () => lib.PDFHexString.of([...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, "0")).join(""));
  pdf.context.trailerInfo.ID = pdf.context.obj([id(), id()]); // it is a new document, with its own annotations and place in the library
  if (lock) { try { pdf.encrypt(lock); } catch { throw problem("This file is marked as an archive copy (PDF/A), which cannot be locked."); } }
  return pdf.save({ useObjectStreams: streams, addDefaultPage: false, updateFieldAppearances: false });
}
/** Opens the result in a new tab. The original stays as it is. */
export async function finish(work, suffix, options = {}) {
  const { doc } = work;
  const lock = options.lock ?? samePassword(doc);
  const name = options.name ?? `${doc.baseName} (${suffix}).pdf`;
  const bytes = await toBytes(work, { ...options, lock });
  const tab = await openBytes(bytes, name, lock ? { password: lock.userPassword } : {});
  if (tab && options.message !== false) toast(options.message ?? "This is a new copy. Press Ctrl+S to save it.");
  return tab;
}
/** Runs a job on a copy with progress, then opens the result. job(work, step, signal) may return finish options, or false to stop. */
export async function transform(title, suffix, job) {
  const { doc } = app;
  return working(title, async (step, signal) => {
    step(null, "Reading the file…");
    const work = await edit(doc);
    const options = await job(work, step, signal);
    signal.throwIfAborted();
    if (options === false) return null;
    step(1, "Finishing…");
    await breathe();
    return finish(work, suffix, options);
  });
}

/* ---- Choosing pages */
export const pagesField = (value = "", label = "Pages") => ({ name: "pages", label, value, placeholder: "all", hint: "Such as 1-5, 8, 12-. Also: odd, even, all." });
export const checkPages = (text, count) => (parsePages(text, count) ? null : `Enter pages between 1 and ${count}, such as 1-5, 8.`);
/** A form that has a page field; resolves with { ...values, list } or null. */
export async function pageForm({ title, submit, fields, intro, check, wide, preview }) {
  const { doc } = app;
  const values = await formBox({ title, submit, fields, intro, wide, preview, check: async (v) => ("pages" in v ? checkPages(v.pages, doc.pages) : null) ?? (await check?.(v)) });
  return values && { ...values, list: parsePages(values.pages ?? "", doc.pages) };
}

/* ---- Reading other PDFs, also locked ones */
export async function openForEdit(bytes, name) {
  let password;
  for (;;) {
    try { return { ...(await editPdf(bytes, password)), password }; } catch (error) {
      if (!/encrypted|password/i.test(error.message)) { console.error(error); throw problem(`“${name}” is not a PDF, or it is damaged.`); }
      const wrong = password !== undefined && password !== "";
      if (password === undefined) { password = ""; continue; } // many locked files open without a password
      const made = await formBox({ title: "This PDF is locked", intro: wrong ? "That password did not work. Try again." : `Enter the password for “${name}”.`, fields: [{ name: "password", label: "Password", type: "password" }], submit: "Open" });
      if (!made) throw new DOMException("Cancelled", "AbortError");
      password = made.password;
    }
  }
}
export const pickPdfs = (multiple = true) => pickFiles("application/pdf,.pdf", multiple);

/* ---- The page tree */
const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"];
/** Puts exactly these pages (PDFPage objects of this document) in the document, in this order. Pages left out are removed with their contents. */
export function setPages(pdf, lib, pages) {
  const { PDFName, PDFDict, PDFArray, PDFNumber } = lib;
  const { context, catalog } = pdf;
  const N = PDFName.of;
  const kept = new Set(pages.map((page) => page.ref));
  const old = pdf.getPages();
  for (const { node } of pages) for (const name of INHERITED) { const value = node.getInheritableAttribute(N(name)); if (value && !node.get(N(name))) node.set(N(name), value); }
  for (const { ref, node } of old) {
    if (kept.has(ref)) continue;
    const list = node.lookup(N("Annots"));
    if (list instanceof PDFArray) for (const item of list.asArray()) if (item instanceof lib.PDFRef) context.delete(item);
    context.delete(ref);
  }
  const root = catalog.get(N("Pages"));
  const tree = catalog.lookup(N("Pages"), PDFDict);
  for (const { node } of pages) node.set(N("Parent"), root);
  tree.set(N("Kids"), context.obj(pages.map((page) => page.ref)));
  tree.set(N("Count"), PDFNumber.of(pages.length));
  for (const name of INHERITED) tree.delete(N(name));
  if (kept.size < old.length) { pruneFields(pdf, lib); pruneOutline(pdf, lib); catalog.delete(N("PageLabels")); }
  pdf.pageCache.invalidate();
  pdf.pageCount = pages.length;
}
/** Adds a copy of a page of the same document. It is not placed yet: use setPages. */
export function twin(pdf, lib, page) {
  const { PDFName, PDFDict, PDFArray, PDFPage, PDFPageLeaf } = lib;
  const { context } = pdf, N = PDFName.of;
  const node = PDFPageLeaf.fromMapWithContext(new Map(page.node.asMap()), context);
  for (const name of INHERITED) { const value = page.node.getInheritableAttribute(N(name)); if (value && !node.get(N(name))) node.set(N(name), value); }
  const list = page.node.lookup(N("Annots"));
  if (list instanceof PDFArray) { // form fields cannot be in two places
    const copies = [];
    for (let i = 0; i < list.size(); i++) {
      const item = list.lookup(i);
      if (!(item instanceof PDFDict) || item.lookup(N("Subtype")) === N("Widget") || item.lookup(N("Subtype")) === N("Popup")) continue;
      const copy = PDFDict.fromMapWithContext(new Map(item.asMap()), context);
      copy.delete(N("P")); copy.delete(N("Popup"));
      copies.push(context.register(copy));
    }
    node.set(N("Annots"), context.obj(copies));
  }
  const contents = page.node.get(N("Contents"));
  if (contents && page.node.lookup(N("Contents")) instanceof PDFArray) node.set(N("Contents"), context.obj(page.node.lookup(N("Contents")).asArray())); // so that drawing on one does not change the other
  const resources = page.node.Resources?.();
  if (resources) node.set(N("Resources"), PDFDict.fromMapWithContext(new Map(resources.asMap()), context));
  node.delete(N("StructParents"));
  return PDFPage.of(node, context.register(node), pdf);
}
/** An empty page that is not placed yet. */
export function blank(pdf, lib, width, height) {
  const { PDFPage, PDFPageLeaf, PDFName } = lib;
  const node = PDFPageLeaf.withContextAndParent(pdf.context, pdf.catalog.get(PDFName.of("Pages")));
  const page = PDFPage.of(node, pdf.context.register(node), pdf);
  page.setMediaBox(0, 0, width, height);
  return page;
}
function pruneFields(pdf, lib) {
  const { PDFName, PDFDict, PDFArray, PDFRef } = lib, N = PDFName.of;
  const form = pdf.catalog.lookup(N("AcroForm"));
  if (!(form instanceof PDFDict)) return;
  const seen = new Set();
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

/** Finds the page object that a destination points to, or null. */
export function destinationPage(pdf, lib, dest) {
  const list = destinationArray(pdf, lib, dest);
  const target = list?.size() ? list.get(0) : null;
  return target instanceof lib.PDFRef ? target : null;
}
function destinationArray(pdf, lib, dest) {
  const { PDFName, PDFDict, PDFArray, PDFString, PDFHexString, PDFRef } = lib, N = PDFName.of;
  const { context, catalog } = pdf;
  let value = dest instanceof PDFRef ? context.lookup(dest) : dest;
  if (value instanceof PDFName) value = catalog.lookupMaybe(N("Dests"), PDFDict)?.lookup(value);
  else if (value instanceof PDFString || value instanceof PDFHexString) {
    const name = value.decodeText();
    pdf.namedPlaces ??= (() => {
      const all = new Map(), done = new Set();
      const read = (node) => {
        if (!(node instanceof PDFDict) || done.has(node)) return;
        done.add(node);
        const names = node.lookup(N("Names")), kids = node.lookup(N("Kids"));
        if (names instanceof PDFArray) for (let i = 0; i + 1 < names.size(); i += 2) { const key = names.lookup(i); if (key?.decodeText) all.set(key.decodeText(), names.lookup(i + 1)); }
        if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) read(kids.lookup(i));
      };
      const names = catalog.lookup(N("Names"));
      if (names instanceof PDFDict) read(names.lookup(N("Dests")));
      return all;
    })();
    value = pdf.namedPlaces.get(name);
  }
  if (value instanceof PDFDict) value = value.lookup(N("D"));
  return value instanceof PDFArray ? value : null;
}
function pruneOutline(pdf, lib) {
  const { PDFName, PDFDict, PDFNumber, PDFRef } = lib, N = PDFName.of;
  const { context } = pdf;
  const root = pdf.catalog.lookup(N("Outlines"));
  if (!(root instanceof PDFDict)) return;
  const seen = new Set();
  const visit = (node) => { // keeps the items that still lead somewhere, and links them to each other again
    const kept = [];
    for (let ref = node.get(N("First")); ref instanceof PDFRef && !seen.has(ref);) {
      seen.add(ref);
      const item = context.lookup(ref);
      if (!(item instanceof PDFDict)) break;
      const next = item.get(N("Next"));
      const below = visit(item);
      const action = item.lookup(N("A"));
      const dest = item.get(N("Dest")) ?? (action instanceof PDFDict && action.lookup(N("S")) === N("GoTo") ? action.get(N("D")) : null);
      const target = dest && destinationPage(pdf, lib, dest);
      if (below || !dest || (target && context.lookup(target))) kept.push([ref, item]);
      ref = next;
    }
    kept.forEach(([, item], i) => {
      for (const [name, other] of [["Prev", kept[i - 1]], ["Next", kept[i + 1]]]) other ? item.set(N(name), other[0]) : item.delete(N(name));
    });
    if (kept.length) { node.set(N("First"), kept[0][0]); node.set(N("Last"), kept.at(-1)[0]); node.set(N("Count"), PDFNumber.of(node === root ? kept.length : -kept.length)); } else for (const name of ["First", "Last", "Count"]) node.delete(N(name));
    return kept.length;
  };
  if (!visit(root)) pdf.catalog.delete(N("Outlines"));
}
/** Makes a flat contents list: [[title, pageRef], ...]. */
export function addOutline(pdf, lib, entries) {
  const { PDFName, PDFHexString } = lib, N = PDFName.of;
  const { context } = pdf;
  if (!entries.length) return;
  const root = context.nextRef(), refs = entries.map(() => context.nextRef());
  entries.forEach(([title, page], i) => context.assign(refs[i], context.obj({ Title: PDFHexString.fromText(title), Parent: root, Dest: [page, N("Fit")], ...(i ? { Prev: refs[i - 1] } : {}), ...(i < refs.length - 1 ? { Next: refs[i + 1] } : {}) })));
  context.assign(root, context.obj({ Type: "Outlines", First: refs[0], Last: refs.at(-1), Count: refs.length }));
  pdf.catalog.set(N("Outlines"), root);
}
/** Copied pages bring their form fields, but not the form itself. This puts the form together again. */
export function rebuildForm(pdf, lib, from) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFHexString, PDFObjectCopier } = lib, N = PDFName.of;
  const { context } = pdf;
  const fields = [], names = new Set();
  for (const page of pdf.getPages()) {
    const list = page.node.lookup(N("Annots"));
    if (!(list instanceof PDFArray)) continue;
    for (let ref of list.asArray()) {
      let field = context.lookup(ref);
      if (!(field instanceof PDFDict) || field.lookup(N("Subtype")) !== N("Widget")) continue;
      for (let guard = 0; field.get(N("Parent")) instanceof PDFRef && guard < 50; guard++) { ref = field.get(N("Parent")); field = context.lookup(ref); }
      if (!(ref instanceof PDFRef) || fields.includes(ref) || !field) continue;
      fields.push(ref);
      const name = field.lookup(N("T"))?.decodeText?.() ?? "field";
      let free = name;
      for (let i = 2; names.has(free); i++) free = `${name} ${i}`;
      names.add(free);
      if (free !== name) field.set(N("T"), PDFHexString.fromText(free));
    }
  }
  if (!fields.length) return;
  const fonts = context.obj({});
  for (const source of from) {
    const form = source.catalog.lookup(N("AcroForm"));
    const theirs = form instanceof PDFDict ? form.lookup(N("DR")) : null, list = theirs instanceof PDFDict ? theirs.lookup(N("Font")) : null;
    if (!(list instanceof PDFDict)) continue;
    const copier = PDFObjectCopier.for(source.context, context);
    for (const [key, value] of list.entries()) if (!fonts.has(key)) fonts.set(key, copier.copy(value));
  }
  pdf.catalog.set(N("AcroForm"), context.register(context.obj({ Fields: fields, DR: { Font: fonts }, DA: lib.PDFString.of("/Helv 0 Tf 0 g") })));
}

/**
 * Copies pages of another PDF (0-based indices) into `made` without placing them. Links between the copied pages keep working;
 * links to pages that do not come along are removed, because they would drag those pages with them.
 */
export async function copyInto(made, source, indices) {
  const { pdf, lib } = made;
  const { PDFName, PDFDict, PDFArray } = lib, N = PDFName.of;
  const pages = source.getPages();
  if (!source.linksReady) {
    source.linksReady = true;
    const numbers = new Map(pages.map((page, i) => [page.ref, i]));
    for (const { node } of pages) {
      node.delete(N("B")); node.delete(N("StructParents"));
      const list = node.lookup(N("Annots"));
      if (!(list instanceof PDFArray)) continue;
      const kept = [];
      for (const ref of list.asArray()) {
        const annot = source.context.lookup(ref);
        if (!(annot instanceof PDFDict)) continue;
        annot.delete(N("P")); annot.delete(N("StructParent"));
        if (annot.lookup(N("Subtype")) === N("Link")) {
          const action = annot.lookup(N("A"));
          const inside = action instanceof PDFDict && action.lookup(N("S")) === N("GoTo");
          const dest = annot.get(N("Dest")) ?? (inside ? action.get(N("D")) : null);
          if (dest) {
            const target = destinationPage(source, lib, dest);
            if (!numbers.has(target)) continue;
            const view = destinationArray(source, lib, dest);
            annot.set(N("Dest"), source.context.obj([N(`FolioPage${numbers.get(target)}`), ...view.asArray().slice(1)]));
            if (inside) annot.delete(N("A"));
          }
        }
        kept.push(ref);
      }
      node.set(N("Annots"), source.context.obj(kept));
    }
  }
  const copies = await pdf.copyPages(source, indices);
  const places = new Map(indices.map((index, i) => [index, copies[i].ref]));
  for (const { node } of copies) {
    const list = node.lookup(N("Annots"));
    if (!(list instanceof PDFArray)) continue;
    const kept = list.asArray().filter((ref) => {
      const dest = pdf.context.lookup(ref)?.lookup?.(N("Dest"));
      const mark = dest instanceof PDFArray && dest.size() && dest.get(0) instanceof PDFName ? /^FolioPage(\d+)$/.exec(dest.get(0).decodeText())?.[1] : null;
      if (mark === null || mark === undefined) return true;
      if (!places.has(Number(mark))) return false;
      dest.set(0, places.get(Number(mark)));
      return true;
    });
    node.set(N("Annots"), pdf.context.obj(kept));
  }
  return copies;
}

/* ---- Tidying up */
/** Calls visit(container, key, value) for everything a dictionary, list or stream holds directly. */
export function each(object, lib, visit) {
  const { PDFDict, PDFArray, PDFStream } = lib;
  const dict = object instanceof PDFStream ? object.dict : object;
  if (dict instanceof PDFDict) for (const [key, value] of dict.entries()) visit(dict, key, value);
  else if (dict instanceof PDFArray) dict.asArray().forEach((value, i) => visit(dict, i, value));
}
/** Removes everything that nothing in the document points to any more. Returns the number of removed objects. */
export function removeUnused(pdf, lib) {
  const { context } = pdf;
  const { trailerInfo } = context;
  const seen = new Set(), stack = [trailerInfo.Root, trailerInfo.Info].filter(Boolean);
  while (stack.length) {
    const item = stack.pop();
    if (item instanceof lib.PDFRef) { if (seen.has(item)) continue; seen.add(item); const target = context.lookup(item); if (target) stack.push(target); } else each(item, lib, (_, __, value) => { if (value instanceof lib.PDFRef || value instanceof lib.PDFDict || value instanceof lib.PDFArray || value instanceof lib.PDFStream) stack.push(value); });
  }
  let removed = 0;
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) { context.delete(ref); removed++; }
  return removed;
}

/* ---- Drawing on pages the way they are seen: rotation and crop are taken care of */
/** { width, height, at(x, y) => [x, y] of the page, turn } for a page as a reader sees it (origin bottom left). */
export function seen(page) {
  const box = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const { x, y, width: w, height: h } = box;
  const at = { 0: (a, b) => [x + a, y + b], 90: (a, b) => [x + w - b, y + a], 180: (a, b) => [x + w - a, y + h - b], 270: (a, b) => [x + b, y + h - a] }[turn] ?? ((a, b) => [x + a, y + b]);
  return { width: turn % 180 ? h : w, height: turn % 180 ? w : h, at, turn };
}
/** Draws what other programs draw on top (comments, form entries, stamps) into the page itself, and removes it as an object. Links are kept if asked. */
export function flatten(pdf, lib, pages = pdf.getPages(), { keepLinks = false } = {}) {
  const { PDFName, PDFDict, PDFArray, PDFStream, PDFNumber, PDFRef } = lib, N = PDFName.of;
  const numbers = (dict, name, fallback) => { const list = dict.lookup(N(name)); return list instanceof PDFArray && list.asArray().length === fallback.length ? list.asArray().map((_, i) => { const n = list.lookup(i); return n instanceof PDFNumber ? n.asNumber() : 0; }) : fallback; };
  for (const page of pages) {
    const list = page.node.lookup(N("Annots"));
    if (!(list instanceof PDFArray)) continue;
    const kept = [];
    for (let i = 0; i < list.size(); i++) {
      const annot = list.lookup(i);
      if (!(annot instanceof PDFDict)) continue;
      const type = annot.lookup(N("Subtype"));
      if (type === N("Link")) { if (keepLinks) kept.push(list.get(i)); continue; }
      const flags = annot.lookup(N("F")), hidden = flags instanceof PDFNumber && flags.asNumber() & 0b100010;
      if (hidden || type === N("Popup")) continue;
      let ref = annot.lookup(N("AP")) instanceof PDFDict ? annot.lookup(N("AP")).get(N("N")) : null;
      let form = ref instanceof PDFRef ? pdf.context.lookup(ref) : ref;
      if (form instanceof PDFDict && !(form instanceof PDFStream)) { const state = annot.lookup(N("AS")); ref = state instanceof PDFName ? form.get(state) : null; form = ref instanceof PDFRef ? pdf.context.lookup(ref) : ref; }
      if (!(form instanceof PDFStream) || !(ref instanceof PDFRef)) continue;
      const box = numbers(form.dict, "BBox", [0, 0, 1, 1]), m = numbers(form.dict, "Matrix", [1, 0, 0, 1, 0, 0]), rect = numbers(annot, "Rect", [0, 0, 0, 0]);
      const corners = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
      const bx = Math.min(...xs), by = Math.min(...ys), bw = Math.max(...xs) - bx, bh = Math.max(...ys) - by;
      if (!bw || !bh) continue;
      const rx = Math.min(rect[0], rect[2]), ry = Math.min(rect[1], rect[3]);
      const sx = Math.abs(rect[2] - rect[0]) / bw, sy = Math.abs(rect[3] - rect[1]) / bh;
      form.dict.set(N("Type"), N("XObject")); form.dict.set(N("Subtype"), N("Form"));
      const name = page.node.newXObject("Flat", ref);
      page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(sx, 0, 0, sy, rx - bx * sx, ry - by * sy), lib.drawObject(name), lib.popGraphicsState());
    }
    kept.length ? page.node.set(N("Annots"), pdf.context.obj(kept)) : page.node.delete(N("Annots"));
  }
  if (pages.length === pdf.getPageCount()) pdf.catalog.delete(N("AcroForm"));
}

/* ---- Pages as pictures */
/** Loads a PDF for drawing, runs fn(pdfjsDocument), and always closes it again. */
export async function withLoaded(bytes, password, fn) {
  const pdf = await loadPdf(bytes, password !== undefined ? { password } : {});
  try { return await fn(pdf); } finally { pdf.destroy(); }
}
export const toBlob = (canvas, type = "image/png", quality) => new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(problem("A picture could not be made. The page may be too large."))), type, quality));
export const blobBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());

/** Puts files in a zip and saves it. files: { "name": Uint8Array } */
export async function saveZip(files, name) {
  const { zipSync } = await import("fflate");
  const bytes = zipSync(files, { level: 0 }); // PDFs and pictures are packed already
  saveFile(bytes, name, "application/zip");
  return bytes;
}
export const pad = (n, last) => String(n).padStart(String(last).length, "0");
