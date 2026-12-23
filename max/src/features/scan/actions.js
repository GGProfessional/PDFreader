/* What the person can do with recognised text. */
import { app, confirmBox, editPdf, exportPdf, formBox, on, pageText, parsePages, pdfjs, plural, saveFile, toast, working } from "../../core/api.js";
import { renderRegion, uprightOf } from "./geometry.js";
import { read, withWorkers, workerCount } from "./ocr.js";
import { addPages, itemsOf, recordOf, removeAll } from "./record.js";

/** Something is drawn as an image on the first page. (Asked only when no page has text: empty pages are not scans.) */
export async function looksLikeScan(doc) {
  try {
    const { OPS } = pdfjs;
    const { fnArray } = await (await doc.pdf.getPage(1)).getOperatorList();
    return fnArray.some((op) => [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat].includes(op));
  } catch { return false; }
}
const box = (viewport) => ({ x0: 0, y0: 0, x1: viewport.width, y1: viewport.height });
/** About 300 dots per inch, which recognition works best with, but not more than it can use for huge pages. */
const scaleFor = ({ width, height }) => Math.min(300 / 72, 4200 / Math.max(width, height));

async function missingPages(doc) {
  const pages = [];
  for (let n = 1; n <= doc.pages; n++) {
    if (!(await pageText(doc, n)).trim() && !recordOf(doc)?.pages[n]) pages.push(n);
  }
  return pages;
}
export async function recogniseMissing() {
  const pages = await missingPages(app.doc);
  if (!pages.length) return toast("Every page of this file already has text.");
  return recognise(pages);
}
export async function recogniseForm() {
  const { doc, view } = app;
  const choice = await formBox({
    title: "Recognize text", submit: "Start", intro: "Reads the text in scanned pages, so that you can search, select, highlight and copy it. It works for English and runs on this computer.",
    fields: [
      { name: "range", label: "Read", type: "select", value: "missing", options: [["missing", "Pages without text"], ["page", "This page"], ["some", "Some pages"]] },
      { name: "pages", label: "Which", placeholder: "1-5, 8, 12-", show: (v) => v.range === "some" },
    ],
    check: (v) => v.range === "some" && !parsePages(v.pages || "x", doc.pages) && `Enter pages between 1 and ${doc.pages}, such as 1-5, 8.`,
  });
  if (!choice) return;
  if (choice.range === "missing") return recogniseMissing();
  return recognise(choice.range === "page" ? [view.page] : parsePages(choice.pages, doc.pages));
}
let busy = false;
/** Recognises pages of the current document. Pages that are done stay done if it is stopped. */
export async function recognise(pages) {
  if (busy) return toast("Text is being recognized already. Wait until it is done, or cancel it.");
  const { doc, view } = app;
  const typed = [];
  for (const n of pages) if (!recordOf(doc)?.pages[n] && (await pageText(doc, n)).trim()) typed.push(n);
  if (typed.length && !(await confirmBox("Replace the text?", typed.length === pages.length && pages.length === 1 ? "This page already has text that can be searched. Recognized text is usually less exact." : `${plural(typed.length, "page")} already ${typed.length === 1 ? "has" : "have"} text that can be searched. Recognized text is usually less exact.`, "Recognize anyway"))) return;
  const rotation = view.viewer.pagesRotation, here = view.page;
  const queue = [...pages.filter((n) => n >= here), ...pages.filter((n) => n < here)]; // the page on screen comes first
  const turns = new Map(); // how many pages lie which way
  let done = {}, words = 0, count = 0, broken = 0, told = performance.now(), known;
  const flushDone = async () => { const part = done; done = {}; told = performance.now(); if (Object.keys(part).length) await addPages(doc, part); };
  const closing = new AbortController(), stopWatching = on("doc-close", (event) => { if (event.doc === doc) closing.abort(); });
  busy = true;
  let finished;
  try {
    finished = await working("Recognizing text…", async (step, cancel) => {
      const signal = AbortSignal.any([cancel, closing.signal]);
      step(null, "Getting ready");
      const started = performance.now();
      try {
        await withWorkers(workerCount(pages.length), signal, async (lane) => {
          while (queue.length) {
            const n = queue.shift();
            for (let again = false; ; again = true) {
              try {
                const page = await doc.pdf.getPage(n), viewport = uprightOf(page, rotation), scale = scaleFor(viewport);
                const canvas = await renderRegion(page, viewport, box(viewport), scale);
                page.cleanup(); // the large picture of a scan is not needed again
                signal.throwIfAborted();
                const found = await read(lane, canvas, { scale, known });
                signal.throwIfAborted();
                canvas.width = canvas.height = 0;
                if (found.words.length > 3 && found.sure > 70) { known = found.turn; turns.set(found.turn, (turns.get(found.turn) ?? 0) + 1); }
                done[n] = { rotation: (rotation + found.turn) % 360, ...(found.angle && { angle: found.angle }), words: found.words };
                words += found.words.length;
                break;
              } catch (error) {
                signal.throwIfAborted();
                console.warn(`Page ${n} was not read:`, error);
                if (again) { broken++; break; }
                await lane.renew(); // the worker may have run out of memory
              }
            }
            count++;
            const left = ((performance.now() - started) / count) * (pages.length - count);
            step(count / pages.length, `Page ${count} of ${pages.length}${count > 5 && left > 9000 ? `, about ${left > 90000 ? `${Math.round(left / 60000)} minutes` : `${Math.ceil(left / 10000) * 10} seconds`} left` : ""}`);
            if (count === 1 || performance.now() - told > 8000) await flushDone();
          }
        });
      } catch (error) { if (closing.signal.aborted) return false; throw error; }
      return true;
    });
  } finally { busy = false; stopWatching?.(); await flushDone(); }
  if (closing.signal.aborted || doc.closed) return;
  if (!finished) return toast(count ? `Stopped. The text of ${plural(count - broken, "page")} is kept.` : "Stopped.");
  if (broken) return toast(`${plural(broken, "page")} could not be read.`);
  const [turn] = turns.keys(), same = turns.size === 1 && turn;
  const offer = same && app.doc === doc && app.view.viewer.pagesRotation === rotation && { action: [pages.length === 1 ? "Turn the page" : "Turn the pages", () => { if (app.doc === doc) app.view.rotate(turn); }], ms: 12000 };
  toast(words ? `Found ${plural(words, "word")} on ${plural(pages.length, "page")}. You can search and select them now.` : "No text was found.", offer || undefined);
}
export async function removeRecognised() {
  if (!(await confirmBox("Remove the recognized text?", "The pages stay as they are, but their text can no longer be searched. You can recognize it again.", "Remove", true))) return;
  await removeAll(app.doc);
  toast("The recognized text was removed.");
}

const WIN = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "ﬁ": "fi", "ﬂ": "fl", "…": "..." };
/** A copy of the document with the recognised text placed, unseen, over the picture of each word. */
export async function makeSearchable(doc, step, signal) {
  const { lib, pdf } = await editPdf(await exportPdf(doc), doc.password);
  const font = await pdf.embedFont(lib.StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const entries = Object.entries(recordOf(doc).pages);
  for (const [i, [n, entry]] of entries.entries()) {
    signal?.throwIfAborted();
    step?.(i / entries.length, `Page ${i + 1} of ${entries.length}`);
    const page = pages[n - 1];
    const items = itemsOf(await doc.pdf.getPage(+n), entry);
    const name = page.node.newFontDictionary("ScanText", font.ref);
    const { PDFOperator: Op, PDFNumber: Num } = lib;
    const operators = [lib.pushGraphicsState(), lib.beginText(), lib.setTextRenderingMode(lib.TextRenderingMode.Invisible), lib.setFontAndSize(name, 1)];
    for (const item of items) {
      if (item.str === " ") continue;
      const text = [...item.str].map((c) => WIN[c] ?? c).join("").normalize("NFKC").replace(/[^\x20-\x7e\xa1-\xff]/g, "");
      if (!text) continue;
      const [a, b, c, d, e, f] = item.transform;
      const along = Math.hypot(a, b) || 1, natural = font.widthOfTextAtSize(text, 1);
      const stretch = natural > 0 ? item.width / along / natural : 1; // each word gets exactly the width of its picture
      operators.push(Op.of("Tm", [a * stretch, b * stretch, c, d, e, f].map((v) => Num.of(Math.round(v * 1e4) / 1e4))), lib.showText(font.encodeText(`${text} `)));
    }
    operators.push(lib.endText(), lib.popGraphicsState());
    page.pushOperators(...operators);
  }
  return pdf.save();
}
export async function saveSearchable() {
  const { doc } = app;
  if (!Object.keys(recordOf(doc)?.pages ?? {}).length) {
    const missing = await missingPages(doc);
    if (!missing.length) return toast("The text of this file can already be searched. “Save a copy” is enough.");
    await recognise(missing);
    if (doc.closed || app.doc !== doc || !Object.keys(recordOf(doc)?.pages ?? {}).length) return;
  }
  const bytes = await working("Making the searchable PDF…", (step, signal) => makeSearchable(doc, step, signal));
  if (bytes) saveFile(bytes, `${doc.baseName} (searchable).pdf`, "application/pdf");
}
