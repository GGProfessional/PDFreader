/* Tools that change which pages there are, and their size and place. */
import { app, clamp, clearSelection, dialog, el, emptyNote, formBox, iconButton, outlineOf, parsePages, plural, setTool, toast, tool, working } from "../../core/api.js";
import { addOutline, blobBytes, breathe, checkNumbers, checkPages, copyInto, createPdf, edit, finish, flatten, moveOutline, openForEdit, pad, pageForm, pagesField, pickPdfs, problem, readOutline, rebuildForm, samePassword, saveZip, seen, setPages, toBytes, transform } from "./engine.js";

const here = () => String(app.view.page);
export const SIZES = { A4: [595.28, 841.89], Letter: [612, 792], Legal: [612, 1008], A3: [841.89, 1190.55], A5: [419.53, 595.28] };

/* ---- By range */
export async function removePages() {
  const choice = await pageForm({ title: "Delete pages", submit: "Delete", fields: [pagesField(here(), "Pages to delete")], intro: "You get a new copy without these pages.", check: () => null });
  if (!choice) return;
  if (choice.list.length >= app.doc.pages) return toast("A PDF needs at least one page.");
  const gone = new Set(choice.list);
  return transform("Deleting pages…", "pages removed", ({ pdf, lib }) => { setPages(pdf, lib, pdf.getPages().filter((_, i) => !gone.has(i + 1))); });
}
export async function extractPages(list = null) {
  const pages = list ?? (await pageForm({ title: "Extract pages", submit: "Extract", fields: [pagesField(here())] }))?.list;
  if (!pages) return;
  return transform("Extracting pages…", `page${pages.length === 1 ? "" : "s"} ${span(pages)}`, ({ pdf, lib }) => { const all = pdf.getPages(); setPages(pdf, lib, pages.map((n) => all[n - 1])); });
}
const span = (pages) => (pages.length === 1 ? pages[0] : pages.at(-1) - pages[0] === pages.length - 1 ? `${pages[0]}-${pages.at(-1)}` : `${pages[0]} and others`);
export async function rotatePages() {
  const choice = await pageForm({ title: "Rotate pages", submit: "Rotate", fields: [pagesField(here()), { name: "turn", label: "Direction", type: "radio", value: 90, options: [[90, "Right"], [-90, "Left"], [180, "Upside down"]] }] });
  if (!choice) return;
  return transform("Rotating…", "rotated", ({ pdf, lib }) => { for (const n of choice.list) { const page = pdf.getPage(n - 1); page.setRotation(lib.degrees((page.getRotation().angle + choice.turn + 360) % 360)); } });
}
export const reversePages = () => transform("Reversing the order…", "reversed", ({ pdf, lib }) => setPages(pdf, lib, [...pdf.getPages()].reverse()));

/* ---- Size and place */
/** Changes the crop box. margins are what is cut off, as a reader sees the page: { top, right, bottom, left } in points. */
function trim(page, { top, right, bottom, left }) {
  const { width, height, at } = seen(page);
  const a = at(left, bottom), b = at(width - right, height - top);
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]);
  if (left + right >= width - 10 || top + bottom >= height - 10) throw problem("The margins are larger than the page.");
  page.setCropBox(x, y, w, h);
}
const MM = 72 / 25.4;
const cropNote = "The cut parts are hidden, not erased. To remove them for good, use Compress with “Turn pages into pictures” afterwards.";
export async function cropMargins() {
  const field = (name, label) => ({ name, label, type: "number", value: 10, min: 0, step: 1 });
  const choice = await pageForm({ title: "Crop by margins", submit: "Crop", intro: cropNote, fields: [field("top", "Top (mm)"), field("bottom", "Bottom (mm)"), field("left", "Left (mm)"), field("right", "Right (mm)"), pagesField()], check: (v) => (["top", "bottom", "left", "right"].some((side) => !(v[side] >= 0)) ? "Enter a number of millimeters, 0 or more." : null) });
  if (!choice) return;
  const margins = Object.fromEntries(["top", "bottom", "left", "right"].map((side) => [side, choice[side] * MM]));
  return transform("Cropping…", "cropped", ({ pdf }) => { for (const n of choice.list) trim(pdf.getPage(n - 1), margins); });
}
let start = null, frame = null;
const place = (a, b) => {
  const box = a.view.screenRect(a.page, [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)]), outer = a.pageView.div.getBoundingClientRect();
  Object.assign(frame.style, { left: `${box.left - outer.left - a.pageView.div.clientLeft}px`, top: `${box.top - outer.top - a.pageView.div.clientTop}px`, width: `${box.width}px`, height: `${box.height}px` });
};
tool({
  id: "tools-crop", cursor: "crosshair",
  start() { clearSelection(); toast("Draw a rectangle around the part to keep. Esc stops."); },
  stop() { frame?.remove(); frame = null; start = null; },
  down(point) { start = point; frame?.remove(); frame = el("div", { className: "tools-crop-frame" }); point.pageView.div.append(frame); place(point, point); },
  move(point) { if (start) place(start, point); },
  async up(point) {
    if (!start) return;
    const from = start, { view } = from, pdfPage = from.pageView.pdfPage;
    start = null;
    const port = pdfPage.getViewport({ scale: 1 }); // the page as it is stored, without a turn of the view
    const a = port.convertToViewportPoint(from.x, from.y), b = port.convertToViewportPoint(point.x, point.y);
    const left = clamp(Math.min(a[0], b[0]), 0, port.width), right = clamp(Math.max(a[0], b[0]), 0, port.width), top = clamp(Math.min(a[1], b[1]), 0, port.height), bottom = clamp(Math.max(a[1], b[1]), 0, port.height);
    if (right - left < 15 || bottom - top < 15) return frame?.remove();
    const unit = pdfPage.userUnit || 1;
    const margins = { left: left / unit, right: (port.width - right) / unit, top: top / unit, bottom: (port.height - bottom) / unit };
    const choice = await pageForm({ title: "Crop to this rectangle", submit: "Crop", intro: cropNote, fields: [{ name: "where", label: "Crop", type: "radio", options: [["one", `Page ${from.page}`], ["all", "All pages"], ["some", "Some"]] }, { ...pagesField(), show: (v) => v.where === "some" }] });
    setTool(null);
    if (!choice) return view.focus();
    const list = choice.where === "one" ? [from.page] : choice.list;
    return transform("Cropping…", "cropped", ({ pdf }) => { for (const n of list) trim(pdf.getPage(n - 1), margins); });
  },
});
export const cropDraw = () => setTool("tools-crop");

export async function resizePages() {
  const choice = await pageForm({ title: "Change the paper size", submit: "Change", fields: [
    { name: "size", label: "Paper", type: "select", options: Object.keys(SIZES).map((name) => [name, name]) },
    { name: "margin", label: "Margin (mm)", type: "number", value: 0, min: 0, max: 60 }, pagesField()] });
  if (!choice) return;
  return transform("Changing the size…", choice.size, ({ pdf, lib }) => {
    for (const n of choice.list) {
      const page = pdf.getPage(n - 1), box = page.getCropBox();
      let [w, h] = SIZES[choice.size];
      if (box.width > box.height) [w, h] = [h, w];
      const edge = Math.max(0, choice.margin || 0) * MM, k = Math.min((w - 2 * edge) / box.width, (h - 2 * edge) / box.height);
      page.scaleContent(k, k);
      page.scaleAnnotations(k, k);
      // Moving the paper instead of what is on it keeps links and comments in place.
      const x = box.x * k - (w - box.width * k) / 2, y = box.y * k - (h - box.height * k) / 2;
      page.node.delete(lib.PDFName.of("UserUnit")); // would make the paper another size again
      for (const set of ["setMediaBox", "setCropBox", "setBleedBox", "setTrimBox", "setArtBox"]) page[set](x, y, w, h);
    }
  });
}

/** Draws source pages into the cells of new sheets. cells: [[pageIndex or null, x, y, w, h], ...] per sheet */
async function impose(work, sheets, size, step, signal) {
  const { pdf, lib, doc } = work, contents = readOutline(pdf, lib);
  flatten(pdf, lib);
  const pages = pdf.getPages(), places = new Map();
  for (const page of pages) if (!page.node.Contents()) page.node.set(lib.PDFName.of("Contents"), pdf.context.register(pdf.context.stream("")));
  const made = await createPdf();
  const embedded = [];
  for (let i = 0; i < pages.length; i += 50) {
    step((i / pages.length) * 0.5, `Page ${i + 1} of ${pages.length}`); await breathe(); signal.throwIfAborted();
    const some = pages.slice(i, i + 50);
    embedded.push(...await made.pdf.embedPages(some, some.map((page) => { const { x, y, width, height } = page.getCropBox(); return { left: x, bottom: y, right: x + width, top: y + height }; })));
  }
  for (const [s, cells] of sheets.entries()) {
    if (s % 20 === 0) { step(0.5 + (s / sheets.length) * 0.5, `Sheet ${s + 1} of ${sheets.length}`); await breathe(); signal.throwIfAborted(); }
    const sheet = made.pdf.addPage(size);
    for (const [index, x, y, w, h, line] of cells) {
      if (index === null) continue;
      places.set(pages[index].ref, sheet.ref);
      const { width, height, turn } = seen(pages[index]);
      const k = Math.min(w / width, h / height), left = x + (w - width * k) / 2, bottom = y + (h - height * k) / 2;
      const [ox, oy] = { 0: [0, 0], 90: [0, height], 180: [width, height], 270: [width, 0] }[turn] ?? [0, 0];
      sheet.drawPage(embedded[index], { x: left + ox * k, y: bottom + oy * k, xScale: k, yScale: k, rotate: lib.degrees(-turn) });
      if (line) sheet.drawRectangle({ x: left, y: bottom, width: width * k, height: height * k, borderColor: lib.grayscale(0.7), borderWidth: 0.5 });
    }
  }
  addOutline(made.pdf, made.lib, moveOutline(contents, places, true));
  return { pdf: made.pdf, lib: made.lib, doc };
}
export async function pagesPerSheet() {
  const choice = await pageForm({ title: "Several pages per sheet", submit: "Make sheets", fields: [
    { name: "count", label: "Pages per sheet", type: "radio", value: 2, options: [2, 4, 6, 9].map((n) => [n, String(n)]) },
    { name: "size", label: "Paper", type: "select", options: Object.keys(SIZES).map((name) => [name, name]) },
    { name: "line", label: "Line around each page", type: "checkbox", value: true }, pagesField()] });
  if (!choice) return;
  const { doc } = app;
  return working("Making sheets…", async (step, signal) => {
    const work = await edit(doc);
    const turned = seen(work.pdf.getPage(0)).width > seen(work.pdf.getPage(0)).height;
    const grid = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] }[choice.count];
    let [w, h] = SIZES[choice.size], [columns, rows] = grid;
    if (choice.count === 2 || choice.count === 6) { if (turned) [columns, rows] = [rows, columns]; else [w, h] = [h, w]; } else if (turned) [w, h] = [h, w];
    const edge = 18, gap = 10, cw = (w - 2 * edge - (columns - 1) * gap) / columns, ch = (h - 2 * edge - (rows - 1) * gap) / rows;
    const sheets = [];
    choice.list.forEach((n, i) => {
      const at = i % choice.count;
      if (!at) sheets.push([]);
      sheets.at(-1).push([n - 1, edge + (at % columns) * (cw + gap), h - edge - ch - Math.floor(at / columns) * (ch + gap), cw, ch, choice.line]);
    });
    return finish(await impose(work, sheets, [w, h], step, signal), `${choice.count} per sheet`, { signal });
  });
}
/** The order of pages for a folded booklet: [[left, right], ...], front and back of each sheet; null is an empty page. */
export function bookletOrder(count) {
  const total = Math.ceil(count / 4) * 4, at = (n) => (n <= count ? n - 1 : null), sides = [];
  for (let low = 1, high = total; low < high; low += 2, high -= 2) sides.push([at(high), at(low)], [at(low + 1), at(high - 1)]);
  return sides;
}
export async function booklet() {
  const choice = await formBox({ title: "Booklet", submit: "Make booklet", intro: "Print the result on both sides, turned over on the short edge, then fold the stack in the middle.", fields: [{ name: "size", label: "Paper", type: "select", options: Object.keys(SIZES).map((name) => [name, name]) }] });
  if (!choice) return;
  const { doc } = app;
  return working("Making the booklet…", async (step, signal) => {
    const work = await edit(doc), [h, w] = SIZES[choice.size], edge = 14;
    const sheets = bookletOrder(work.pdf.getPageCount()).map(([left, right]) => [[left, edge, edge, w / 2 - 2 * edge, h - 2 * edge], [right, w / 2 + edge, edge, w / 2 - 2 * edge, h - 2 * edge]]);
    return finish(await impose(work, sheets, [w, h], step, signal), "booklet", { signal });
  });
}

/* ---- Putting files together */
/** Joins page lists of several open PDFs. Their own contents lists come along, each below the name of its file. parts: [{ pdf, title, pages: [numbers] }] */
async function join(parts, { step, signal, outline = true }) {
  const made = await createPdf(), entries = [];
  for (const [i, part] of parts.entries()) {
    step(i / parts.length, part.title);
    await breathe();
    signal.throwIfAborted();
    const copies = await copyInto(made, part.pdf, part.pages.map((n) => n - 1));
    for (const page of copies) made.pdf.addPage(page);
    if (copies[0]) entries.push({ title: part.title, page: copies[0].ref, kids: moveOutline(readOutline(part.pdf, made.lib), placesOf(part.pdf, part.pages, copies)) });
  }
  rebuildForm(made.pdf, made.lib, parts.map((part) => part.pdf));
  if (outline) addOutline(made.pdf, made.lib, entries.length > 1 ? entries : entries[0]?.kids ?? []);
  return made;
}
/** Which page object became which copy. */
function placesOf(pdf, numbers, copies) { const all = pdf.getPages(); return new Map(numbers.map((n, i) => [all[n - 1].ref, copies[i].ref])); }
const nameOf = (name) => name.replace(/\.pdf$/i, "");

export async function merge(files = null) {
  let rows = [];
  const list = el("ol", { className: "tools-files" }), note = el("p", { className: "note", role: "status" }), error = el("p", { className: "error", role: "alert" });
  const move = (row, by) => { const at = rows.indexOf(row), to = clamp(at + by, 0, rows.length - 1); rows.splice(at, 1); rows.splice(to, 0, row); draw(); list.children[to].querySelector(`[data-move="${by}"]`)?.focus(); };
  let held = null;
  const draw = () => {
    list.replaceChildren(...rows.map((row, i) => {
      const range = el("input", { value: row.range, placeholder: "all pages", "aria-label": `Pages of ${row.name}`, title: "Such as 1-5, 8, 12-", oninput: () => { row.range = range.value; count(); } });
      const node = el("li", { draggable: true, ondragstart: () => { held = row; }, ondragover: (e) => { if (held) e.preventDefault(); }, ondrop: (e) => { if (!held || held === row) return; e.preventDefault(); const to = rows.indexOf(row); rows.splice(rows.indexOf(held), 1); rows.splice(to, 0, held); held = null; draw(); }, ondragend: () => { held = null; } },
        el("span", { textContent: row.name, title: row.name }), el("small", { textContent: plural(row.count, "page") }), range,
        iconButton("up", `Move ${row.name} up`, () => move(row, -1), { type: "button", disabled: i === 0, dataset: { move: -1 } }), iconButton("down", `Move ${row.name} down`, () => move(row, 1), { type: "button", disabled: i === rows.length - 1, dataset: { move: 1 } }),
        iconButton("trash", `Remove ${row.name}`, () => { rows = rows.filter((other) => other !== row); draw(); }, { type: "button" }));
      return node;
    }));
    if (!rows.length) list.append(emptyNote("No files yet", "Add two or more PDFs. They are joined from top to bottom."));
    count();
  };
  const count = () => { error.textContent = ""; let total = 0; for (const row of rows) total += checkPages(row.range, row.count) ? 0 : pagesOf(row).length; note.textContent = rows.length ? `${plural(rows.length, "file")}, ${plural(total, "page")}` : ""; };
  const add = async (chosen) => { for (const file of chosen) { try { const work = await openForEdit(await blobBytes(file), file.name); rows.push({ name: file.name, title: nameOf(file.name), pdf: work.pdf, count: work.pdf.getPageCount(), range: "", locked: !!work.password }); draw(); } catch (e) { if (e.name !== "AbortError") error.textContent = e.friendly ?? "This file could not be added."; } } };
  const addTab = async (doc) => { try { const work = await edit(doc); rows.push({ doc, name: doc.name, title: doc.baseName, pdf: work.pdf, count: work.pdf.getPageCount(), range: "", locked: doc.locked }); draw(); } catch (e) { console.error(e); error.textContent = `“${doc.name}” could not be added.`; } };
  draw();
  const open = [...app.docs.values()];
  if (files) add(files); else if (app.doc) addTab(app.doc);
  const outline = el("input", { type: "checkbox", checked: true });
  const go = await dialog({ title: "Merge PDFs", wide: true, body: [list, error, el("div", { className: "row" }, el("button", { type: "button", className: "button", textContent: "Add files", onclick: async () => add(await pickPdfs()) }), open.length > 0 && el("button", { type: "button", className: "button", textContent: open.length === 1 ? "Add the open file" : "Add all open files", onclick: async () => { for (const doc of open) if (!rows.some((row) => row.doc === doc)) await addTab(doc); } }), note), el("label", { className: "field checkbox" }, el("span", { className: "label", textContent: "Add a contents list" }), outline, el("small", { textContent: "One entry for each file, with its own contents below." }))],
    actions: [["Cancel"], ["Merge", () => {
      const bad = rows.find((row) => checkPages(row.range, row.count));
      if (bad) { error.textContent = `${bad.name}: ${checkPages(bad.range, bad.count)}`; return undefined; }
      if (!rows.length) { error.textContent = "Add at least one file."; return undefined; }
      return true;
    }, { primary: true }]] });
  if (!go) return;
  return working("Merging…", async (step, signal) => {
    const made = await join(rows.map((row) => ({ pdf: row.pdf, title: row.title, pages: pagesOf(row) })), { step, signal, outline: outline.checked });
    return finish(made, "", { secret: rows.some((row) => !!row.locked), signal, name: "Merged.pdf", message: `Merged. ${rows.some((row) => row.locked) ? "The new file has no password. " : ""}Press Ctrl+S to save the new file.` });
  });
}
const pagesOf = (row) => parsePages(row.range, row.count);

export async function interleave() {
  const choice = await formBox({ title: "Combine two-sided scans", submit: "Combine", intro: "For paper scanned in two goes: one file with the fronts, one with the backs. The pages are put together in turn.", fields: [
    { name: "front", label: "Fronts", type: "file", accept: ".pdf" }, { name: "back", label: "Backs", type: "file", accept: ".pdf" },
    { name: "turn", label: "The backs start with the last page", type: "checkbox", value: true, hint: "This is so when you turned over the whole stack." }], check: (v) => (!v.front.length || !v.back.length ? "Choose both files." : null) });
  if (!choice) return;
  const [front, back] = [await openForEdit(await blobBytes(choice.front[0]), choice.front[0].name), await openForEdit(await blobBytes(choice.back[0]), choice.back[0].name)];
  return working("Combining…", async (step, signal) => {
    const made = await createPdf();
    const a = await copyInto(made, front.pdf, front.pdf.getPageIndices()), b = await copyInto(made, back.pdf, back.pdf.getPageIndices());
    signal.throwIfAborted();
    if (choice.turn) b.reverse();
    for (let i = 0; i < Math.max(a.length, b.length); i++) for (const page of [a[i], b[i]]) if (page) made.pdf.addPage(page);
    rebuildForm(made.pdf, made.lib, [front.pdf, back.pdf]);
    const secret = !!(front.password || back.password), notes = [a.length !== b.length && `The files have ${a.length} and ${b.length} pages, so check the end.`, secret && "The new file has no password."].filter(Boolean);
    return finish(made, "", { secret, signal, name: `${nameOf(choice.front[0].name)} (combined).pdf`, message: notes.length ? notes.join(" ") : undefined });
  });
}

/* ---- Taking files apart */
export async function split() {
  const { doc } = app;
  const chapters = await chapterStarts(doc);
  const choice = await formBox({ title: "Split into several files", submit: "Split", intro: "You get one zip with all the parts.", fields: [
    { name: "how", label: "Split", type: "select", options: [["every", "Every few pages"], ["ranges", "At the ranges I enter"], ...(chapters.length > 1 ? [["chapters", `At the contents (${chapters.length} parts)`]] : []), ["size", "By file size"]] },
    { name: "every", label: "Pages per file", type: "number", value: 1, min: 1, show: (v) => v.how === "every" },
    { name: "ranges", label: "Ranges", placeholder: "1-3; 4-10; 11-", hint: "A semicolon starts a new file.", show: (v) => v.how === "ranges" },
    { name: "size", label: "Largest size (MB)", type: "number", value: 5, min: 0.05, step: 0.05, show: (v) => v.how === "size" },
  ], check: (v) => {
    if (v.how === "every" && !(Number.isInteger(v.every) && v.every >= 1)) return "Enter a whole number, 1 or more.";
    if (v.how === "size" && !(v.size > 0)) return "Enter a size in megabytes.";
    if (v.how === "ranges") { const parts = v.ranges.split(";").filter((s) => s.trim()); if (!parts.length) return "Enter at least one range."; for (const part of parts) if (checkPages(part, doc.pages)) return checkPages(part, doc.pages); }
    return null;
  } });
  if (!choice) return;
  return working("Splitting…", async (step, signal) => {
    const { pdf, lib } = await edit(doc), last = pdf.getPageCount(), all = Array.from({ length: last }, (_, i) => i + 1), contents = readOutline(pdf, lib);
    let parts = [];
    if (choice.how === "every") for (let i = 0; i < last; i += choice.every) parts.push({ pages: all.slice(i, i + choice.every) });
    if (choice.how === "ranges") parts = choice.ranges.split(";").filter((s) => s.trim()).map((text) => ({ pages: parsePages(text, last) }));
    if (choice.how === "chapters") parts = chapters.map(({ title, page }, i) => ({ title, pages: all.slice(page - 1, chapters[i + 1] ? chapters[i + 1].page - 1 : last) })).filter((part) => part.pages.length);
    const files = {}, lock = samePassword(doc);
    const make = async (pages) => {
      const made = await createPdf();
      const copies = await copyInto(made, pdf, pages.map((n) => n - 1));
      for (const page of copies) made.pdf.addPage(page);
      rebuildForm(made.pdf, made.lib, [pdf]);
      if (contents.length) addOutline(made.pdf, made.lib, moveOutline(contents, placesOf(pdf, pages, copies)));
      return toBytes(made, { lock });
    };
    const name = (i, count, pages, title) => `${doc.baseName.replace(/[\\/:*?"<>|]+/g, " ")} ${pad(i + 1, count)}${title ? ` ${title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 60)}` : ` (page${pages.length > 1 ? "s" : ""} ${span(pages)})`}.pdf`;
    let tooLarge = 0;
    if (choice.how === "size") { // grows each part by estimate, then cuts it back until it fits
      const limit = choice.size * 1e6, made = [];
      let at = 0, guess = Math.max(1, Math.floor(last * Math.min(1, limit / Math.max(1, doc.size))));
      while (at < last) {
        signal.throwIfAborted();
        step(at / last, `Page ${at + 1} of ${last}`);
        let count = Math.min(guess, last - at), bytes = await make(all.slice(at, at + count));
        while (bytes.length > limit && count > 1) { count = Math.max(1, Math.min(count - 1, Math.floor(count * (limit / bytes.length) * 0.95))); bytes = await make(all.slice(at, at + count)); await breathe(); }
        if (bytes.length > limit) tooLarge++;
        made.push([all.slice(at, at + count), bytes]);
        at += count;
        guess = Math.max(1, Math.floor(count * Math.min(2, limit / bytes.length) * 0.95));
      }
      made.forEach(([pages, bytes], i) => { files[name(i, made.length, pages)] = bytes; });
    } else for (const [i, { pages, title }] of parts.entries()) {
      signal.throwIfAborted();
      step(i / parts.length, `File ${i + 1} of ${parts.length}`);
      files[name(i, parts.length, pages, title)] = await make(pages);
      await breathe();
    }
    await saveZip(files, `${doc.baseName} (split).zip`);
    toast(tooLarge ? `Split into ${plural(Object.keys(files).length, "file")}. ${plural(tooLarge, "single page")} could not get below the size.` : `Split into ${plural(Object.keys(files).length, "file")}.`);
    return Object.keys(files);
  });
}
/** Where the top entries of the contents list start: [{ title, page }], in page order. The pages before the first are a part too. */
async function chapterStarts(doc) {
  const starts = [];
  for (const { title, dest } of await outlineOf(doc)) {
    const target = typeof dest === "string" ? await doc.pdf.getDestination(dest).catch(() => null) : dest;
    if (!Array.isArray(target)) continue;
    const index = typeof target[0] === "number" ? target[0] : await doc.pdf.getPageIndex(target[0]).catch(() => null);
    if (index !== null && !starts.some((start) => start.page === index + 1)) starts.push({ title, page: index + 1 });
  }
  starts.sort((a, b) => a.page - b.page);
  if (starts.length && starts[0].page > 1) starts.unshift({ title: "Start", page: 1 });
  return starts;
}
