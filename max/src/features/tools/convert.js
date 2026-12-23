/* From PDF to other formats, and the other way round. */
import { app, el, exportPdf, formBox, pageText, pickFiles, plural, renderPage, saveFile, toast, working } from "../../core/api.js";
import { addOutline, blobBytes, breathe, checkNumbers, createPdf, edit, finish, pad, pageForm, pagesField, saveZip, toBlob, toBytes, withLoaded } from "./engine.js";
import { decodePicture, embedPicture } from "./stamp.js";
import { fontFor, lineOf } from "./words.js";
import { SIZES } from "./pages.js";

/* ---- Pages as picture files */
export async function toImages() {
  const { doc } = app;
  const v = await pageForm({ title: "Pages to pictures", submit: "Make pictures", fields: [{ name: "type", label: "Format", type: "radio", options: [["png", "PNG"], ["jpeg", "JPG"], ["webp", "WebP"]] }, { name: "dpi", label: "Dots per inch", type: "select", value: 150, options: [[72, "72"], [150, "150"], [300, "300"], [600, "600 (very large)"]] }, { name: "quality", label: "Quality (%)", type: "range", min: 20, max: 100, value: 85, show: (now) => now.type !== "png" }, pagesField()] });
  if (!v) return;
  return working("Making pictures…", (step, signal) => exportPdf(doc).then((bytes) => withLoaded(bytes, doc.password, async (pdf) => {
    const end = v.type === "jpeg" ? "jpg" : v.type, files = {}, base = doc.baseName.replace(/[\\/:*?"<>|]+/g, " ");
    for (const [i, n] of v.list.entries()) {
      signal.throwIfAborted();
      step(i / v.list.length, `Page ${n}`);
      const port = (await pdf.getPage(n)).getViewport({ scale: 1 });
      const canvas = await renderPage({ pdf }, n, { scale: Math.min(v.dpi / 72, 14000 / Math.max(port.width, port.height)), intent: "print" });
      const blob = await toBlob(canvas, `image/${v.type}`, v.quality / 100);
      canvas.width = canvas.height = 0;
      if (v.list.length === 1) { saveFile(blob, `${base} page ${n}.${end}`); return 1; }
      files[`${base} ${pad(n, doc.pages)}.${end}`] = await blobBytes(blob);
    }
    await saveZip(files, `${doc.baseName} (pictures).zip`);
    toast(`Saved ${plural(v.list.length, "picture")} in one zip.`);
    return v.list.length;
  })));
}

/* ---- Text, Markdown and web page */
export async function toText() {
  const { doc } = app;
  const v = await pageForm({ title: "Save as text", submit: "Save", fields: [pagesField(), { name: "mark", label: "Mark where pages start", type: "checkbox" }] });
  if (!v) return;
  const parts = await working("Reading…", async (step, signal) => { const list = []; for (const [i, n] of v.list.entries()) { if (i % 50 === 0) { signal.throwIfAborted(); step(i / v.list.length); } list.push(`${v.mark ? `--- ${n} ---\n` : ""}${(await pageText(doc, n)).trim()}`); } return list; });
  if (!parts) return;
  if (!parts.join("").trim()) return toast("No text was found. If this is a scan, recognize its text first.");
  saveFile(parts.join("\n\n"), `${doc.baseName}.txt`, "text/plain;charset=utf-8");
}
/** Finds lines, headings, lists and paragraphs from sizes and places: [{ kind: "h1".."h3" | "p" | "li", number?, runs: [{ text, bold, italic }], page }] */
export async function blocksOf(doc, list, step = () => {}, signal = null) {
  const pages = [], sizes = new Map();
  for (const [i, n] of list.entries()) {
    if (i % 10 === 0) { signal?.throwIfAborted(); step((i / list.length) * 0.9, `Page ${n}`); await breathe(); }
    const page = await doc.pdf.getPage(n), { items } = await page.getTextContent();
    const height = page.getViewport({ scale: 1 }).height, lines = [], names = new Map();
    const font = (id) => { if (!names.has(id)) { let name = ""; try { if (page.commonObjs.has(id)) name = page.commonObjs.get(id)?.name ?? ""; } catch { /* not loaded */ } names.set(id, { bold: /bold|black|heavy|semibold/i.test(name), italic: /italic|oblique/i.test(name) }); } return names.get(id); };
    if (items.some((item) => item.fontName && !page.commonObjs.has(item.fontName))) await page.getOperatorList().catch(() => {}); // brings the names of the fonts
    let line = null;
    for (const item of items) {
      if (item.str === undefined) continue;
      const size = Math.hypot(item.transform[2], item.transform[3]) || 10, x = item.transform[4], y = item.transform[5];
      if (!line || Math.abs(line.y - y) > Math.min(size, line.size) * 0.5) { if (item.str.trim() === "") continue; line = { y, x, end: x, size, runs: [], page: n }; lines.push(line); }
      const style = font(item.fontName), last = line.runs.at(-1), gap = x - line.end > size * 0.2 && last && !/\s$/.test(last.text) && !/^\s/.test(item.str) ? " " : "";
      if (last && last.bold === style.bold && last.italic === style.italic) last.text += gap + item.str; else if (item.str) line.runs.push({ text: gap + item.str, ...style });
      if (item.str.trim()) { line.size = Math.max(line.size, size); const key = Math.round(size * 2) / 2; sizes.set(key, (sizes.get(key) ?? 0) + item.str.length); }
      line.end = x + item.width;
    }
    pages.push({ n, height, lines: lines.filter((l) => l.runs.some((run) => run.text.trim())) });
  }
  const normal = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12, large = [...sizes.keys()].filter((size) => size > normal * 1.12).sort((a, b) => b - a), blocks = [];
  for (const { n, height, lines } of pages) {
    let before = null;
    const right = Math.max(...lines.map((line) => line.end), 0);
    for (const line of lines) {
      const text = line.runs.map((run) => run.text).join("").trim(), size = Math.round(line.size * 2) / 2, level = large.findIndex((s) => s <= size);
      if (/^\d{1,4}$/.test(text) && (line.y < height * 0.08 || line.y > height * 0.94)) continue; // a page number
      const all = line.runs.filter((run) => run.text.trim()).every((run) => run.bold);
      const bullet = /^([•‣◦▪●○–-])\s+/.exec(text), number = /^(\d{1,3})[.)]\s+/.exec(text);
      const kind = size > normal * 1.12 && text.length < 200 ? `h${Math.min(3, level + 1)}` : all && text.length < 90 && !/[.,;]$/.test(text) && (!before || before.y - line.y > line.size * 1.7) ? "h3" : bullet || number ? "li" : "p";
      const last = blocks.at(-1), close = before && before.y > line.y && before.y - line.y < line.size * 1.75 && Math.abs(before.size - line.size) < 1;
      const goesOn = last && close && ((kind === "p" && (last.kind === "p" || last.kind === "li") && (before.end > right - (right - before.x) * 0.25 || (/\p{L}-$/u.test(last.runs.at(-1).text) && /^\p{Ll}/u.test(text)))) || (kind === last.kind && /^h/.test(kind)));
      if (goesOn) {
        const tail = last.runs.at(-1);
        if (/\p{L}-$/u.test(tail.text) && /^\p{Ll}/u.test(text)) tail.text = tail.text.slice(0, -1); else if (!/\s$/.test(tail.text)) tail.text += " ";
        last.runs.push(...line.runs);
      } else {
        const runs = line.runs.map((run) => ({ ...run }));
        if (kind === "li") { let cut = (bullet ?? number)[0].length; runs[0].text = runs[0].text.trimStart(); while (cut && runs.length) { const take = Math.min(cut, runs[0].text.length); runs[0].text = runs[0].text.slice(take); cut -= take; if (!runs[0].text) runs.shift(); } }
        blocks.push({ kind, number: kind === "li" && number ? Number(number[1]) : null, runs, page: n });
      }
      before = line;
    }
  }
  return blocks.filter((block) => block.runs.length);
}
const plainOf = (block) => block.runs.map((run) => run.text).join("").replace(/\s+/g, " ").trim();
const mdText = (text) => text.replace(/([\\`*_[\]<>])/g, "\\$1");
const styled = (runs, one, bold, italic) => runs.map((run) => { const [, a, core, b] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text.replace(/\s+/g, " ")); let text = one(core); if (!core) return a + b; if (run.italic) text = italic(text); if (run.bold) text = bold(text); return a + text + b; }).join("").trim();
export function markdownOf(blocks) {
  let out = "", before = null;
  for (const block of blocks) {
    const text = /^h/.test(block.kind) ? mdText(plainOf(block)) : styled(block.runs, mdText, (t) => `**${t}**`, (t) => `*${t}*`).replace(/^(#{1,6}\s|[+-]\s|\d+\.\s)/, "\\$1");
    out += (before ? (before === "li" && block.kind === "li" ? "\n" : "\n\n") : "") + ({ h1: "# ", h2: "## ", h3: "### ", li: block.number !== null ? `${block.number}. ` : "- " }[block.kind] ?? "") + text;
    before = block.kind;
  }
  return `${out}\n`;
}
const safe = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export function htmlOf(blocks, title) {
  let inside = "", open = null;
  for (const block of blocks) {
    const want = block.kind === "li" ? (block.number !== null ? "ol" : "ul") : null;
    if (open && open !== want) { inside += `</${open}>\n`; open = null; }
    if (want && open !== want) { inside += want === "ol" && block.number !== 1 ? `<ol start="${block.number}">\n` : `<${want}>\n`; open = want; }
    inside += `<${block.kind}>${/^h/.test(block.kind) ? safe(plainOf(block)) : styled(block.runs, safe, (t) => `<strong>${t}</strong>`, (t) => `<em>${t}</em>`)}</${block.kind}>\n`;
  }
  if (open) inside += `</${open}>\n`;
  return `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${safe(title)}</title>\n<style>body{max-width:42em;margin:3em auto;padding:0 1em;font:18px/1.6 Georgia,serif}h1,h2,h3{line-height:1.25;font-family:system-ui,sans-serif}</style>\n</head>\n<body>\n${inside}</body>\n</html>\n`;
}
async function toBlocks(what, make) {
  const { doc } = app;
  const v = await pageForm({ title: `Save as ${what}`, submit: "Save", intro: "Headings, lists and paragraphs are worked out from the size and place of the text. Tables and pictures do not come along.", fields: [pagesField()] });
  if (!v) return;
  const blocks = await working("Reading…", (step, signal) => blocksOf(doc, v.list, step, signal));
  if (!blocks) return;
  if (!blocks.length) return toast("No text was found. If this is a scan, recognize its text first.");
  make(blocks, doc);
}
export const toMarkdown = () => toBlocks("Markdown", (blocks, doc) => saveFile(markdownOf(blocks), `${doc.baseName}.md`, "text/markdown;charset=utf-8"));
export const toHtml = () => toBlocks("a web page", (blocks, doc) => saveFile(htmlOf(blocks, doc.baseName), `${doc.baseName}.html`, "text/html;charset=utf-8"));

/* ---- Pictures inside the PDF */
export async function extractImages() {
  const { doc } = app;
  const files = await working("Collecting pictures…", async (step, signal) => {
    const { pdf, lib } = await edit(doc), { PDFName, PDFRawStream, PDFNumber, PDFArray } = lib, N = PDFName.of;
    const found = pdf.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream && object.dict.lookup(N("Subtype")) === N("Image"));
    const masks = new Set(found.map(([, object]) => object.dict.get(N("SMask"))).filter(Boolean)), out = {};
    const sheet = await createPdf(), drawn = [];
    let count = 0;
    for (const [ref, object] of found) {
      if (masks.has(ref)) continue;
      const w = object.dict.lookup(N("Width")), h = object.dict.lookup(N("Height"));
      if (!(w instanceof PDFNumber) || !(h instanceof PDFNumber) || w.asNumber() < 8 || h.asNumber() < 8) continue;
      count++;
      const filter = object.dict.lookup(N("Filter")), only = filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter, space = object.dict.lookup(N("ColorSpace"));
      if (only === N("DCTDecode") && !object.dict.get(N("SMask")) && !object.transform && space !== N("DeviceCMYK")) { out[`picture ${pad(count, found.length)}.jpg`] = object.contents; continue; }
      // Everything else is drawn by the reader itself, which knows every kind of picture.
      const k = Math.min(1, 6000 / Math.max(w.asNumber(), h.asNumber())), width = w.asNumber() * k, height = h.asNumber() * k;
      const page = sheet.pdf.addPage([width, height]), copy = lib.PDFObjectCopier.for(pdf.context, sheet.pdf.context).copy(ref);
      const name = page.node.newXObject("Picture", copy);
      page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(width, 0, 0, height, 0, 0), lib.drawObject(name), lib.popGraphicsState());
      drawn.push(count);
    }
    if (drawn.length) await withLoaded(await toBytes(sheet), undefined, async (loaded) => { for (const [i, number] of drawn.entries()) { signal.throwIfAborted(); step(i / drawn.length, `Picture ${i + 1} of ${drawn.length}`); out[`picture ${pad(number, found.length)}.png`] = await blobBytes(await toBlob(await renderPage({ pdf: loaded }, i + 1, { scale: 1 }))); } });
    return out;
  });
  if (!files) return;
  const names = Object.keys(files).sort();
  if (!names.length) return toast("There are no pictures in this file. Drawings made of lines and shapes cannot be taken out.");
  await saveZip(Object.fromEntries(names.map((name) => [name, files[name]])), `${doc.baseName} (pictures inside).zip`);
  toast(`Saved ${plural(names.length, "picture")} in one zip.`);
  return names;
}

/* ---- Pictures to PDF */
const PAPER = [["fit", "Same size as the picture"], ...Object.keys(SIZES).map((name) => [name, name])];
export async function imagesToPdf(files = null) {
  const list = files ?? (await pickFiles("image/*", true));
  if (!list.length) return;
  list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const margin = { name: "margin", label: "Margin (mm)", type: "number", value: 0, min: 0, max: 60 };
  const v = await formBox({ title: list.length === 1 ? "Picture to PDF" : `${list.length} pictures to PDF`, submit: "Make PDF", intro: list.length > 1 ? "One page for each, in the order of their names." : undefined, fields: [{ name: "paper", label: "Page size", type: "select", options: PAPER }, margin], check: (now) => checkNumbers([margin], now) });
  if (!v) return;
  const failed = [];
  const tab = await working("Making the PDF…", async (step, signal) => {
    const made = await createPdf(), edge = Math.max(0, v.margin || 0) * (72 / 25.4);
    for (const [i, file] of list.entries()) {
      signal.throwIfAborted();
      step(i / list.length, file.name);
      let image, turned = null;
      try {
        const bitmap = await decodePicture(file); // the camera may have noted a turn, which PDF does not know
        const head = await embedPicture(made.pdf, file);
        if (head.width !== bitmap.width || head.height !== bitmap.height) { turned = el("canvas", { width: bitmap.width, height: bitmap.height }); turned.getContext("2d").drawImage(bitmap, 0, 0); image = file.type === "image/jpeg" ? await made.pdf.embedJpg(await blobBytes(await toBlob(turned, "image/jpeg", 0.92))) : await made.pdf.embedPng(await blobBytes(await toBlob(turned))); } else image = head;
      } catch (error) { console.warn(file.name, error); failed.push(file.name); continue; }
      const k = Math.max(3 / Math.min(image.width, image.height), Math.min(72 / 96, 14000 / Math.max(image.width, image.height))); // PDF pages can be 3 to 14400 points
      let w = image.width * k + 2 * edge, h = image.height * k + 2 * edge;
      if (v.paper !== "fit") { [w, h] = SIZES[v.paper]; if (image.width > image.height) [w, h] = [h, w]; }
      const s = Math.min((w - 2 * edge) / image.width, (h - 2 * edge) / image.height), page = made.pdf.addPage([w, h]);
      page.drawImage(image, { x: (w - image.width * s) / 2, y: (h - image.height * s) / 2, width: image.width * s, height: image.height * s });
    }
    if (!made.pdf.getPageCount()) return null;
    return finish(made, "", { signal, name: `${list.length === 1 ? list[0].name.replace(/\.\w+$/, "") : "Pictures"}.pdf`, message: failed.length ? false : undefined });
  });
  if (failed.length) toast(`Not a picture that can be read: ${failed.slice(0, 3).join(", ")}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""}`);
  return tab;
}

/* ---- Text and Markdown to PDF */
/** Reads the common parts of Markdown: headings, lists, quotes, code, rules, bold, italic, links. */
export function parseMarkdown(source) {
  const blocks = [], lines = source.replaceAll("\r\n", "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let match;
    if ((match = /^\s*(```|~~~)/.exec(line))) { const code = []; while (++i < lines.length && !lines[i].trim().startsWith(match[1])) code.push(lines[i]); blocks.push({ kind: "code", lines: code }); } else if ((match = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line))) blocks.push({ kind: "h", level: match[1].length, runs: inline(match[2]) });
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) blocks.push({ kind: "rule" });
    else if ((match = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line))) { const task = /^\[([ xX])\]\s+/.exec(match[3]); blocks.push({ kind: "li", depth: Math.min(5, Math.floor(match[1].length / 2)), mark: /\d/.test(match[2]) ? match[2] : "•", text: task ? `${task[1] === " " ? "[  ]" : "[x]"} ${match[3].slice(task[0].length)}` : match[3] }); } else if ((match = /^\s*>\s?(.*)$/.exec(line))) { const last = blocks.at(-1); if (last?.kind === "quote" && last.open) last.text += ` ${match[1]}`; else blocks.push({ kind: "quote", text: match[1], open: true }); } else if (!line.trim()) { const last = blocks.at(-1); if (last) last.open = false; } else { const last = blocks.at(-1); if (last && (last.kind === "p" || last.kind === "li") && last.open !== false) last.text += / {2}$/.test(last.text) ? `\n${line.trim()}` : ` ${line.trim()}`; else blocks.push({ kind: "p", text: line.trim() }); }
  }
  for (const block of blocks) if (block.text !== undefined) block.runs = inline(block.text);
  return blocks;
}
function inline(text) {
  const runs = [];
  const add = (value, style) => { if (value) runs.push({ text: value, ...style }); };
  const read = (value, style, depth) => {
    const pattern = /\\([\\`*_{}[\]()#+\-.!>~|])|(`+)(.+?)\2|!?\[([^\]]*)\]\(([^)\s]*)[^)]*\)|(\*\*|__)(?=\S)(.+?)(?<=\S)\6|(\*|_)(?=\S)(.+?)(?<=\S)\8/g;
    let at = 0;
    for (const m of value.matchAll(pattern)) {
      if (m[8] === "_" && /\w/.test(value[m.index - 1] ?? "")) continue;
      add(value.slice(at, m.index), style);
      at = m.index + m[0].length;
      if (m[1]) add(m[1], style); else if (m[2]) add(m[3], { ...style, code: true }); else if (m[5] !== undefined) { add(m[4] || m[5], { ...style, link: true }); if (/^https?:/.test(m[5]) && m[4] && m[4] !== m[5]) add(` (${m[5]})`, style); } else if (depth < 5) read(m[7] ?? m[9], { ...style, ...(m[6] ? { bold: true } : { italic: true }) }, depth + 1); else add(m[0], style);
    }
    add(value.slice(at), style);
  };
  read(text, {}, 0);
  return runs;
}
const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** The nearest place at or before `cut` that does not take a letter or an emoji apart; at least one letter. */
function whole(text, cut) {
  let end = 0;
  for (const { index, segment } of letters.segment(text)) { if (index && index + segment.length > cut) break; end = index + segment.length; }
  return end;
}
/** The text of a file, whichever way it was saved: UTF-8, UTF-16, or the older Windows letters. Signs that cannot be seen are left out. */
export async function readText(file) {
  const bytes = await blobBytes(file), start = (bytes[0] << 8) | bytes[1];
  let text;
  if (start === 0xfffe || start === 0xfeff) text = new TextDecoder(start === 0xfffe ? "utf-16le" : "utf-16be").decode(bytes);
  else try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = new TextDecoder("windows-1252").decode(bytes); }
  return tidyText(text);
}
const tidyText = (text) => text.replace(/\r\n?|[\u0085\u2028\u2029\f\v]/g, "\n").replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u00ad\ufeff]/g, "");
/** Sets blocks of text on pages. Returns the made PDF and whether some lines had to become pictures. */
export async function typeset(blocks, { paper = "A4", size = 11, title = "" } = {}, step = () => {}, signal = null) {
  const made = await createPdf(), { pdf, lib } = made;
  if (title) pdf.setTitle(title);
  const kinds = {};
  const kind = async (run) => { const name = run.code ? (run.bold ? "CourierBold" : "Courier") : `Helvetica${run.bold ? "Bold" : ""}${run.italic ? "Oblique" : ""}`; return (kinds[name] ??= await fontFor(pdf, lib, name)); };
  const [W, H] = SIZES[paper], edge = 62;
  let page = pdf.addPage([W, H]), y = H - edge, pictures = 0;
  const outline = [];
  const room = (need) => { if (y - need < edge) { page = pdf.addPage([W, H]); y = H - edge; } };
  const measure = document.createElement("canvas").getContext("2d");
  const widthOf = (k, text, s) => { if (k.can(text)) return k.font.widthOfTextAtSize(text, s); measure.font = `${/Bold/.test(k.name) ? "bold " : ""}${s}px ${/Courier/.test(k.name) ? "monospace" : "sans-serif"}`; return measure.measureText(text).width; };
  const set = async (runs, { left = edge, s = size, gap = 1.4, color = [0.1, 0.1, 0.1], mark = null }) => {
    const words = [];
    for (const run of runs) { const k = await kind(run); for (const part of run.text.match(/\n|[^\S\n]+|[^\s]+/g) ?? []) words.push({ text: /^\s+$/.test(part) && part !== "\n" ? " " : part, k, run }); }
    let line = [], width = 0, first = true;
    const flush = async () => {
      while (line.length && line.at(-1).text === " ") line.pop();
      room(s * gap);
      y -= s * gap;
      let x = left;
      if (first && mark) { const k = await kind({}); const l = await lineOf(pdf, lib, k, mark, s, color); l.draw(page, { x: left - l.width - 5, y }); }
      first = false;
      for (let i = 0; i < line.length;) { // neighbours in the same style are drawn at once
        const { k, run } = line[i];
        let text = "";
        while (i < line.length && line[i].k === k && line[i].run.link === run.link) text += line[i++].text;
        const l = await lineOf(pdf, lib, k, text, s, run.link ? [0.05, 0.3, 0.65] : color);
        if (l.picture) pictures++;
        l.draw(page, { x, y });
        x += l.width;
      }
      line = []; width = 0;
    };
    for (let word of words) {
      if (word.text === "\n") { await flush(); continue; }
      let w = widthOf(word.k, word.text, s);
      if (width + w > W - edge - left && line.length) { await flush(); if (word.text === " ") continue; }
      while (w > W - edge - left && word.text.length > 1) { // a word that is longer than the line
        let cut = Math.max(1, Math.floor((word.text.length * (W - edge - left)) / w));
        while (cut > 1 && widthOf(word.k, word.text.slice(0, cut), s) > W - edge - left) cut--;
        cut = whole(word.text, cut);
        line.push({ ...word, text: word.text.slice(0, cut) });
        await flush();
        word = { ...word, text: word.text.slice(cut) };
        w = widthOf(word.k, word.text, s);
      }
      line.push(word);
      width += w;
    }
    if (line.length || !words.length) await flush();
  };
  for (const [i, block] of blocks.entries()) {
    if (i % 40 === 0) { step(i / blocks.length); await breathe(); signal?.throwIfAborted(); }
    if (block.kind === "h") { const s = size * [2, 1.55, 1.28, 1.12, 1, 1][block.level - 1]; room(s * 3.2); if (y < H - edge) y -= s * 0.7; await set(block.runs.map((run) => ({ ...run, bold: true })), { s, gap: 1.25, color: [0, 0, 0] }); if (block.level <= 2) outline.push([block.runs.map((run) => run.text).join(""), page.ref]); y -= s * 0.25; } else if (block.kind === "p") { await set(block.runs, {}); y -= size * 0.6; } else if (block.kind === "li") { await set(block.runs, { left: edge + 20 + block.depth * 18, mark: block.mark }); y -= size * 0.2; } else if (block.kind === "quote") { const start = y, on = page; await set(block.runs, { left: edge + 16, color: [0.35, 0.35, 0.35] }); if (on === page) page.drawLine({ start: { x: edge + 4, y: start - 3 }, end: { x: edge + 4, y: y - 4 }, thickness: 2, color: lib.grayscale(0.75) }); y -= size * 0.6; } else if (block.kind === "rule") { room(size * 2); y -= size; page.drawLine({ start: { x: edge, y }, end: { x: W - edge, y }, thickness: 0.7, color: lib.grayscale(0.7) }); y -= size * 0.6; } else if (block.kind === "code") { for (const line of block.lines) await set([{ text: line.replaceAll("\t", "    ").replace(/^ +/, (s) => "\u00a0".repeat(s.length)), code: true }], { left: edge + 10, s: size * 0.88, gap: 1.3 }); y -= size * 0.7; } else if (block.kind === "line") await set([{ text: block.text.replaceAll("\t", "    ").replace(/ {2,}|^ /g, (s) => "\u00a0".repeat(s.length)), code: block.code }], { s: size, gap: 1.35 });
  }
  if (outline.length > 1) addOutline(pdf, lib, outline);
  return { ...made, pictures };
}
export async function textToPdf(files = null) {
  let list = files, text = null;
  if (!list) {
    const start = await formBox({ title: "Text or Markdown to PDF", submit: "Next", wide: true, fields: [{ name: "files", label: "From files", type: "file", accept: ".txt,.md,.markdown,text/plain,text/markdown", multiple: true }, { name: "text", label: "Or write it here", type: "textarea", rows: 12, placeholder: "# A heading\n\nSome **text**." }], check: (v) => (!v.files.length && !v.text.trim() ? "Choose a file or write something." : null) });
    if (!start) return;
    list = start.files;
    if (!list.length) text = start.text;
  }
  const v = await formBox({ title: "How it looks", submit: "Make PDF", fields: [{ name: "paper", label: "Paper", type: "select", options: Object.keys(SIZES).map((name) => [name, name]) }, { name: "size", label: "Letter size", type: "number", value: 11, min: 6, max: 30 }, { name: "code", label: "Plain text: typewriter letters", type: "checkbox", hint: "Keeps columns of plain text files in line." }], check: (now) => (!(now.size >= 6 && now.size <= 30) ? "Enter a size from 6 to 30." : null) });
  if (!v) return;
  let last = null;
  for (const [name, body, markdown] of text !== null ? [["Text", tidyText(text), true]] : await Promise.all(list.map(async (file) => [file.name.replace(/\.\w+$/, ""), await readText(file), /\.(md|markdown)$/i.test(file.name)]))) {
    last = await working("Making the PDF…", async (step, signal) => {
      const blocks = markdown ? parseMarkdown(body) : body.replaceAll("\r\n", "\n").replace(/\n$/, "").split("\n").map((line) => ({ kind: "line", text: line, code: v.code }));
      const made = await typeset(blocks, { ...v, title: name }, step, signal);
      return finish(made, "", { signal, name: `${name}.pdf`, message: made.pictures ? "Some lines use letters that the built-in PDF fonts do not have. They were added as pictures, so they cannot be searched." : undefined });
    });
    if (!last) return null; // cancelled
  }
  return last;
}
/** Files that were dropped on the window and are not PDFs. */
export async function convertDropped(files) {
  const images = files.filter((file) => /^image\//.test(file.type)), texts = files.filter((file) => /\.(txt|md|markdown)$/i.test(file.name));
  if (images.length) await imagesToPdf(images);
  if (texts.length) await textToPdf(texts);
}
