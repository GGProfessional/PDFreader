/* Drag a rectangle on a page, then copy it, read it or save it. The table tool uses the same rectangle. */
import { activeTool, app, copyImage, copyText, el, hidePop, popButton, saveFile, setTool, showPop, toast, tool, working } from "../../core/api.js";
import { inside, renderRegion, textOf, toUpright, uprightOf, wordsOf } from "./geometry.js";
import { recordOf, wordsFrom } from "./record.js";

let band = null, first = null;
const clear = () => { band?.remove(); band = null; first = null; };
// The rectangle stays while its toolbar is open.
new MutationObserver(() => { if (document.getElementById("pop").hidden && !first) clear(); }).observe(document.getElementById("pop"), { attributes: true, attributeFilter: ["hidden"] });

function clampTo(point) {
  const [x1, y1, x2, y2] = point.pageView.pdfPage.view;
  return [Math.min(x2, Math.max(x1, point.x)), Math.min(y2, Math.max(y1, point.y))];
}
function draw(point) {
  const [x, y] = clampTo(point);
  const at = point.view.screenRect(point.page, [first[0], first[1], x, y]);
  Object.assign(band.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
  return { at, rect: [first[0], first[1], x, y] };
}
function areaTool(id, use) {
  tool({
    id, cursor: "crosshair",
    down(point) { if (!point.pageView.pdfPage) return false; closeHint?.(); hidePop(); clear(); first = clampTo(point); band = el("div", { className: "scan-band" }); document.body.append(band); draw(point); },
    move(point) { if (first) draw(point); },
    up(point) {
      if (!first) return;
      const { at, rect } = draw(point);
      first = null;
      setTimeout(() => setTool(null)); // after the click that belongs to this drag
      if (at.width < 6 || at.height < 6) { clear(); return toast("Drag a rectangle over the part you want."); }
      const { pdfPage } = point.pageView, viewport = uprightOf(pdfPage, point.view.viewer.pagesRotation);
      use({ doc: point.view.doc, page: pdfPage, pageView: point.pageView, viewport, box: toUpright(viewport, rect), at });
    },
    stop: () => { closeHint?.(); if (first) clear(); },
  });
}
let closeHint = null;
export function start(id) {
  setTool(id);
  closeHint?.();
  if (activeTool() === id) closeHint = toast(id === "scan-snip" ? "Drag a rectangle over the part you want. Esc cancels." : "Drag a rectangle over the table. Esc cancels.", { ms: 6000 });
}

/** The annotations made in this app lie above the page as drawings. They are painted into the picture, as they look on screen. */
async function addMarks(canvas, pageView, viewport, box) {
  const pen = canvas.getContext("2d");
  for (const [name, blend] of [["markup-under", "multiply"], ["markup", "source-over"]]) {
    const drawn = pageView?.div.querySelector(`.layer-${name} svg`);
    if (!drawn) continue;
    const copy = drawn.cloneNode(true), k = drawn.viewBox.baseVal.width / viewport.width;
    copy.setAttribute("viewBox", [box.x0 * k, box.y0 * k, (box.x1 - box.x0) * k, (box.y1 - box.y0) * k].join(" "));
    copy.setAttribute("width", canvas.width);
    copy.setAttribute("height", canvas.height);
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
    await image.decode();
    pen.globalCompositeOperation = blend;
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  }
  pen.globalCompositeOperation = "source-over";
}
async function picture({ page, pageView, viewport, box }) {
  const canvas = await renderRegion(page, viewport, box, Math.min(3, 6000 / Math.max(box.x1 - box.x0, box.y1 - box.y0)));
  await addMarks(canvas, pageView, viewport, box);
  return canvas;
}
/** The text in a part of a page. A part without any text is recognised first. */
async function textOfArea(area) {
  const known = recordOf(area.doc)?.pages[area.page.pageNumber];
  if (known?.words.length) return wordsFrom(area.page, known, area.viewport, area.box).map(({ text, end }) => text + (end ? "\n" : " ")).join("").trim();
  const text = textOf(inside(await wordsOf(area.page, area.viewport), area.box));
  if (text) return text;
  const { read, withWorkers } = await import("./ocr.js");
  let found = "";
  await working("Recognizing text…", (step, signal) => withWorkers(1, signal, async (lane) => {
    const { box } = area, scale = Math.min(300 / 72, 4200 / Math.max(box.x1 - box.x0, box.y1 - box.y0)), margin = 10;
    const drawn = await renderRegion(area.page, area.viewport, box, scale);
    const canvas = el("canvas", { width: drawn.width + margin * 2, height: drawn.height + margin * 2 }), pen = canvas.getContext("2d"); // letters at the very edge are read badly
    pen.fillStyle = "#fff"; pen.fillRect(0, 0, canvas.width, canvas.height); pen.drawImage(drawn, margin, margin);
    found = (await read(lane, canvas, { small: box.y1 - box.y0 < 160 })).words.map(([word, , , , , end]) => word + (end ? "\n" : " ")).join("").trim();
  }));
  return found;
}
areaTool("scan-snip", (area) => {
  const act = (fn) => async () => { hidePop(); try { await fn(); } catch (error) { console.error(error); toast("That did not work for this part of the page."); } };
  const name = `${area.doc.baseName}, page ${area.page.pageNumber}.png`;
  showPop(area.at, [
    popButton("scan-snip", "Copy as a picture", act(async () => copyImage(await picture(area))), "Copy picture"),
    popButton("text", "Copy the text in it", act(async () => { const text = await textOfArea(area); if (text) await copyText(text, "Text copied"); else toast("There is no text in this part."); }), "Copy text"),
    popButton("save", "Save as a picture (PNG)", act(async () => { const canvas = await picture(area); saveFile(await new Promise((done) => canvas.toBlob(done, "image/png")), name); })),
    popButton("scan-table", "Copy as a table", act(async () => (await import("./table.js")).grab(area))),
    popButton("scan-code", "Read the QR code in it", act(async () => (await import("./codes.js")).readArea(area))),
  ], "scan");
});
areaTool("scan-table", async (area) => { clear(); (await import("./table.js")).grab(area); });

export async function copyPage() {
  const page = await app.doc.pdf.getPage(app.view.page), viewport = uprightOf(page, app.view.viewer.pagesRotation);
  await copyImage(await picture({ page, pageView: app.view.pageView(app.view.page), viewport, box: { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height } }));
}
