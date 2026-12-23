/* Bringing things from an open PDF to the board. */
import { activeTool, app, el, formBox, parsePages, pickFiles, plural, renderPage, setTool, toast, tool, working } from "../../core/api.js";
import { fullHeight } from "./draw.js";
import { added, addImage, addToBoard, board, load, newItem } from "./model.js";

const open = async () => (await import("./board.js")).openBoard();
const say = (message) => { added.quiet?.(); added.quiet = toast(message, { action: ["Open the board", open] }); };
export const sourceOf = (doc, page, rect, mark) => ({ doc: doc.id, name: doc.name, page, ...(rect ? { rect } : {}), ...(mark ? { mark } : {}) });
const blobOf = (canvas, type = "image/jpeg", quality = 0.88) => new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("The picture could not be made"))), type, quality));

export const quote = (doc, page, rect, text, color, mark) => { const long = text.length; return newItem("quote", { text, color, w: long > 500 ? 420 : long > 160 ? 320 : 250, size: 15, src: sourceOf(doc, page, rect, mark) }); };

const fitted = (item) => ({ ...item, h: Math.ceil(fullHeight(item)) });

export async function addSelection(selection) {
  const [{ page, rects }] = selection.parts;
  if (await addToBoard([fitted(quote(selection.doc, page, rects[0], selection.text, null))])) say(`Added to “${board().name}”.`);
}

const TEXT = new Set(["highlight", "underline", "strike", "squiggle"]);
export async function addHighlights() {
  const { doc } = app;
  await load();
  const here = new Set(board().items.map((item) => item.src?.mark).filter(Boolean)), seen = new Set(), list = [];
  let known = 0;
  const marks = doc.saved.annotations.filter((a) => TEXT.has(a.type) && a.text?.trim() && a.rects?.length).sort((a, b) => a.page - b.page || b.rects[0][3] - a.rects[0][3]);
  for (const a of marks) {
    const key = a.group ?? a.id; // a highlight over two pages is one quote
    if (seen.has(key)) continue;
    seen.add(key);
    if (here.has(key)) { known++; continue; }
    list.push(fitted(quote(doc, a.page, a.rects[0], a.comment?.trim() ? `${a.text.trim()}\n\n${a.comment.trim()}` : a.text.trim(), a.color, key)));
  }
  if (!list.length) return toast(known ? "All highlights of this file are on the board already." : "This file has no highlights with text yet.");
  if (await addToBoard(list)) say(`${plural(list.length, "highlight")} added to “${board().name}”.${known ? ` ${known} ${known === 1 ? "was" : "were"} there already.` : ""}`);
}

export async function addPages(pages, doc = app.doc) {
  const rotation = app.doc === doc ? app.view.viewer.pagesRotation : 0, list = [];
  const done = await working("Adding pages to the board…", async (step, signal) => {
    for (const [i, n] of pages.entries()) {
      signal.throwIfAborted();
      step(i / pages.length, `Page ${n}`);
      const canvas = await renderPage(doc, n, { width: 1100, rotation, background: "#ffffff" });
      list.push(newItem("image", { image: await addImage(await blobOf(canvas)), ratio: canvas.height / canvas.width, w: canvas.width > canvas.height ? 420 : 300, page: true, src: sourceOf(doc, n) }));
    }
    return true;
  });
  if (!done || !list.length) return null;
  if (await addToBoard(list)) say(`${pages.length === 1 ? `Page ${pages[0]}` : plural(pages.length, "page")} added to “${board().name}”.`);
  return list;
}
const MOST = 200;
export async function askPages() {
  const { doc } = app;
  const range = (text) => parsePages(text, doc.pages);
  const values = await formBox({ title: "Add pages to the board", submit: "Add", fields: [{ name: "pages", label: "Pages", value: String(app.view.page), placeholder: "1-3, 8", hint: `For example 1-3, 8. This file has ${plural(doc.pages, "page")}.` }],
    check: ({ pages }) => { const list = range(pages); return !list ? "Enter pages such as 1-3, 8." : list.length > MOST ? `Choose at most ${MOST} pages at a time.` : null; } });
  return values && addPages(range(values.pages), doc);
}

/* ---- Pictures from outside */
export async function pictureItem(blob) {
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap, k = Math.min(1, 1800 / Math.max(width, height));
  const canvas = el("canvas", { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) });
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return newItem("image", { image: await addImage(await blobOf(canvas, blob.type === "image/jpeg" ? "image/jpeg" : "image/png")), ratio: height / width, w: Math.min(420, Math.max(80, width)) });
}
export const choosePictures = () => pickFiles("image/png,image/jpeg,image/webp,image/gif", true);

/* ---- The clip tool: drag a rectangle, again and again, until Esc */
let band = null, first = null, closeHint = null;
const clear = () => { band?.remove(); band = null; first = null; };
const inPage = ({ pageView, x, y }) => { const [x1, y1, x2, y2] = pageView.pdfPage.view; return [Math.min(x2, Math.max(x1, x)), Math.min(y2, Math.max(y1, y))]; };
function draw(point) {
  const rect = [...first, ...inPage(point)], at = point.view.screenRect(point.page, rect);
  Object.assign(band.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
  return { at, rect };
}
tool({
  id: "board-clip", cursor: "crosshair",
  down(point) { if (!point.pageView.pdfPage) return false; closeHint?.(); clear(); first = inPage(point); band = el("div", { className: "board-band" }); document.body.append(band); draw(point); },
  move(point) { if (first) draw(point); },
  async up(point) {
    if (!first) return;
    const { at, rect } = draw(point);
    clear();
    if (at.width < 6 || at.height < 6) return toast("Drag a rectangle over the part you want.");
    try { await clip(point.view.doc, point.page, rect, point.view.viewer.pagesRotation); } catch (error) { console.error(error); toast("That part could not be added to the board."); }
  },
  stop() { closeHint?.(); clear(); },
});
export function startClip() {
  setTool("board-clip");
  closeHint?.();
  closeHint = activeTool() === "board-clip" ? toast("Drag a rectangle over each part you want on the board. Esc stops.", { ms: 6000 }) : null;
}
async function clip(doc, n, [ax, ay, bx, by], rotation) {
  const page = await doc.pdf.getPage(n), turn = (page.rotate + rotation) % 360, plain = page.getViewport({ scale: 1, rotation: turn });
  const p = plain.convertToViewportPoint(ax, ay), q = plain.convertToViewportPoint(bx, by);
  const x = Math.min(p[0], q[0]), y = Math.min(p[1], q[1]), w = Math.abs(p[0] - q[0]), h = Math.abs(p[1] - q[1]);
  const scale = Math.min(3, 2200 / Math.max(w, h));
  const canvas = el("canvas", { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });
  await page.render({ canvas, viewport: page.getViewport({ scale, rotation: turn, offsetX: -x * scale, offsetY: -y * scale }), background: "#ffffff" }).promise;
  const image = await addImage(await blobOf(canvas, canvas.width * canvas.height < 6e5 ? "image/png" : "image/jpeg", 0.92));
  const item = newItem("image", { image, ratio: canvas.height / canvas.width, w: Math.min(560, Math.max(120, w)), src: sourceOf(doc, n, [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]) });
  if (await addToBoard([item])) say(`Added to “${board().name}”.`);
}
