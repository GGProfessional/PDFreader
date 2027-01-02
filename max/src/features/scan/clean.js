/* Cleans scanned pages: straightens them, removes shadows and yellowed paper, and makes the ink darker. The result is a new PDF. */
import { app, debounce, el, formBox, openBytes, parsePages, pdfLib, plural, toast, working } from "../../core/api.js";
import { renderRegion, uprightOf } from "./geometry.js";

const sheet = (width, height) => el("canvas", { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
const penOf = (canvas) => canvas.getContext("2d", { willReadFrequently: true });

/** The colour of the empty paper everywhere on the page: what is left when a small copy forgets the dark ink. */
function paperOf(canvas) {
  const width = 48, height = Math.max(8, Math.round((canvas.height / canvas.width) * width));
  const mid = sheet(width * 4, height * 4);
  Object.assign(penOf(mid), { imageSmoothingQuality: "high" });
  penOf(mid).drawImage(canvas, 0, 0, mid.width, mid.height);
  const from = penOf(mid).getImageData(0, 0, mid.width, mid.height).data;
  const small = sheet(width, height), image = penOf(small).createImageData(width, height);
  const bright = (x, y, c) => { // the lightest quarter around a point
    const list = [];
    for (let j = -4; j < 8; j++) for (let i = -4; i < 8; i++) { const X = x * 4 + i, Y = y * 4 + j; if (X >= 0 && Y >= 0 && X < mid.width && Y < mid.height) list.push(from[(Y * mid.width + X) * 4 + c]); }
    list.sort((a, b) => b - a);
    return list[Math.floor(list.length / 8)];
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const k = (y * width + x) * 4; for (let c = 0; c < 3; c++) image.data[k + c] = Math.max(40, bright(x, y, c)); image.data[k + 3] = 255; }
  penOf(small).putImageData(image, 0, 0);
  const paper = sheet(canvas.width, canvas.height), pen = penOf(paper);
  pen.imageSmoothingQuality = "high";
  pen.filter = `blur(${Math.round(canvas.width / 60)}px)`;
  pen.drawImage(small, -canvas.width * 0.03, -canvas.height * 0.03, canvas.width * 1.06, canvas.height * 1.06);
  return paper;
}
/** The angle of the lines of text, in degrees: turned the right way, their ink falls on few rows. */
export function skewOf(canvas) {
  const width = Math.min(900, canvas.width), small = sheet(width, (canvas.height / canvas.width) * width);
  penOf(small).drawImage(canvas, 0, 0, small.width, small.height);
  const { data } = penOf(small).getImageData(0, 0, small.width, small.height);
  const xs = [], ys = [], edge = Math.round(width * 0.04); // dark scanner borders do not count
  for (let y = edge; y < small.height - edge; y++) for (let x = edge; x < width - edge; x++) {
    const k = (y * width + x) * 4;
    if (data[k] * 0.3 + data[k + 1] * 0.59 + data[k + 2] * 0.11 < 140) { xs.push(x); ys.push(y); }
  }
  const step = Math.ceil(xs.length / 40000) || 1;
  if (xs.length < 300) return 0;
  const score = (degrees) => {
    const t = Math.tan((degrees * Math.PI) / 180), rows = new Float32Array(small.height + width);
    for (let i = 0; i < xs.length; i += step) rows[Math.round(ys[i] - xs[i] * t + width / 2)]++;
    let sum = 0;
    for (let i = 1; i < rows.length; i++) sum += (rows[i] - rows[i - 1]) ** 2;
    return sum;
  };
  let best = 0, top = score(0) * 1.03; // straight pages stay untouched
  const search = (from, to, by) => { for (let a = from; a <= to + 1e-9; a += by) { const s = score(a); if (s > top) { top = s; best = a; } } };
  search(-8, 8, 0.5);
  if (!best) search(-0.5, 0.5, 0.1); else search(best - 0.45, best + 0.45, 0.05);
  return Math.abs(best) < 0.08 ? 0 : best;
}
/** options: { straighten, shadows, ink: 0..100, look: "colour" | "grey" | "black" }. Returns { canvas, angle }. */
export function clean(source, { straighten = true, shadows = true, ink = 50, look = "grey" }) {
  let canvas = source, angle = 0;
  const paper = shadows ? penOf(paperOf(source)).getImageData(0, 0, source.width, source.height).data : null;
  const pen = penOf(source), image = pen.getImageData(0, 0, source.width, source.height), { data } = image;
  const low = 20 + ink * 0.9, high = 250 - ink * 0.45, table = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) table[i] = ((i - low) / (high - low)) * 255;
  const limit = 200 - ink * 0.2 + (ink > 50 ? (ink - 50) * 0.8 : 0);
  for (let k = 0; k < data.length; k += 4) {
    let r = data[k], g = data[k + 1], b = data[k + 2];
    if (paper) { r = Math.min(255, (r / paper[k]) * 255); g = Math.min(255, (g / paper[k + 1]) * 255); b = Math.min(255, (b / paper[k + 2]) * 255); }
    if (look === "colour") { data[k] = table[Math.round(r)]; data[k + 1] = table[Math.round(g)]; data[k + 2] = table[Math.round(b)]; } else {
      const grey = Math.round(r * 0.3 + g * 0.59 + b * 0.11);
      data[k] = data[k + 1] = data[k + 2] = look === "black" ? (grey < limit ? 0 : 255) : table[grey];
    }
  }
  pen.putImageData(image, 0, 0);
  if (straighten) {
    angle = skewOf(source);
    if (angle) {
      canvas = sheet(source.width, source.height);
      const out = penOf(canvas);
      out.fillStyle = "#fff";
      out.fillRect(0, 0, canvas.width, canvas.height);
      out.imageSmoothingQuality = "high";
      out.translate(canvas.width / 2, canvas.height / 2);
      out.rotate((-angle * Math.PI) / 180);
      out.drawImage(source, -canvas.width / 2, -canvas.height / 2);
    }
  }
  return { canvas, angle };
}
/** One bit per pixel: by far the smallest form of a black and white page. */
function bits(canvas) {
  const { data } = penOf(canvas).getImageData(0, 0, canvas.width, canvas.height), row = Math.ceil(canvas.width / 8), out = new Uint8Array(row * canvas.height);
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) if (data[(y * canvas.width + x) * 4] > 127) out[y * row + (x >> 3)] |= 128 >> (x & 7);
  return out;
}
const draw = async (doc, n, rotation, scale) => {
  const page = await doc.pdf.getPage(n), viewport = uprightOf(page, rotation);
  return { viewport, canvas: await renderRegion(page, viewport, { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height }, Math.min(scale, 6000 / Math.max(viewport.width, viewport.height))) };
};

export async function cleanForm() {
  const { doc, view } = app, rotation = view.viewer.pagesRotation;
  const before = el("div", { className: "scan-sheet" }), after = el("div", { className: "scan-sheet" }), said = el("small");
  const first = await draw(doc, view.page, rotation, 620 / 612);
  before.append(first.canvas);
  const preview = debounce((options) => {
    const copy = sheet(first.canvas.width, first.canvas.height);
    penOf(copy).drawImage(first.canvas, 0, 0);
    const { canvas, angle } = clean(copy, options);
    after.replaceChildren(canvas);
    said.textContent = options.straighten ? (angle ? `Turned by ${Math.abs(angle).toFixed(1)}°` : "Already straight") : "";
  }, 60);
  const options = await formBox({
    title: "Clean up a scan", submit: "Make a clean copy", wide: true, preview,
    intro: el("span", {}, "Best for pages of text. You get a new PDF, and this file stays as it is.", el("span", { className: "scan-compare" }, el("span", {}, before, el("small", { textContent: `Page ${view.page} now` })), el("span", {}, after, said))),
    fields: [
      { name: "straighten", label: "Straighten", type: "checkbox", value: true },
      { name: "shadows", label: "Remove shadows", type: "checkbox", value: true },
      { name: "look", label: "Look", type: "radio", options: [["grey", "Gray"], ["black", "Black and white"], ["colour", "Color"]] },
      { name: "ink", label: "Darker ink", type: "range", min: 0, max: 100, value: 50 },
      { name: "pages", label: "Pages", placeholder: `All ${doc.pages}`, hint: "Leave empty for all, or write 1-5, 8" },
    ],
    check: (v) => !parsePages(v.pages, doc.pages) && `Enter pages between 1 and ${doc.pages}, such as 1-5, 8.`,
  });
  if (!options) return;
  const bytes = await cleanPdf(doc, parsePages(options.pages, doc.pages), options, rotation);
  if (bytes) { await openBytes(bytes, `${doc.baseName} (clean).pdf`, doc.password !== undefined ? { password: doc.password } : { secret: doc.locked }); toast("This is the clean copy. Use “Save a copy” to keep it."); }
}
export function cleanPdf(doc, pages, options, rotation = 0) {
  return working(`Cleaning ${plural(pages.length, "page")}…`, async (step, signal) => {
    const lib = await pdfLib(), pdf = await lib.PDFDocument.create();
    for (const [i, n] of pages.entries()) {
      signal.throwIfAborted();
      step(i / pages.length, `Page ${i + 1} of ${pages.length}`);
      const { viewport, canvas: drawn } = await draw(doc, n, rotation, options.look === "black" ? 300 / 72 : 200 / 72);
      await new Promise((next) => setTimeout(next));
      const { canvas } = clean(drawn, options), page = pdf.addPage([viewport.width, viewport.height]);
      if (options.look === "black") {
        const image = pdf.context.register(pdf.context.flateStream(bits(canvas), { Type: "XObject", Subtype: "Image", Width: canvas.width, Height: canvas.height, ColorSpace: "DeviceGray", BitsPerComponent: 1 }));
        const name = page.node.newXObject("Scan", image);
        page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(viewport.width, 0, 0, viewport.height, 0, 0), lib.drawObject(name), lib.popGraphicsState());
      } else {
        const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.82));
        page.drawImage(await pdf.embedJpg(await blob.arrayBuffer()), { x: 0, y: 0, width: viewport.width, height: viewport.height });
      }
      drawn.width = canvas.width = 0;
    }
    if (doc.password !== undefined) pdf.encrypt({ userPassword: doc.password, ownerPassword: doc.password }); // a copy of a locked file stays locked
    return pdf.save();
  });
}
