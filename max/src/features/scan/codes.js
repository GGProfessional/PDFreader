/* QR codes. (Bar codes too where the system can read them.) What a code says is only shown; nothing opens by itself. */
import jsQR from "jsqr";
import { app, copyText, dialog, el, toast, working } from "../../core/api.js";
import { renderRegion, uprightOf } from "./geometry.js";

/** Reads the code in a part of a canvas, and paints over it so that the next search finds another one. */
function readOne(pen, x, y, width, height, inverted) {
  const { data } = pen.getImageData(x, y, width, height);
  const code = jsQR(data, width, height, { inversionAttempts: inverted ? "attemptBoth" : "dontInvert" });
  if (!code) return null;
  const { topLeftCorner: a, topRightCorner: b, bottomRightCorner: c, bottomLeftCorner: d } = code.location;
  pen.fillStyle = pen.strokeStyle = "#fff";
  pen.lineWidth = 6;
  pen.beginPath();
  for (const p of [a, b, c, d]) pen.lineTo(x + p.x, y + p.y);
  pen.closePath();
  pen.fill();
  pen.stroke();
  return code.data || null;
}
async function look({ page, viewport, box }, step, signal) {
  const found = new Set();
  const canvas = await renderRegion(page, viewport, box, Math.min(6, 2000 / Math.max(box.x1 - box.x0, box.y1 - box.y0)));
  if (globalThis.BarcodeDetector) {
    try { if ((await BarcodeDetector.getSupportedFormats()).length) for (const code of await new BarcodeDetector().detect(canvas)) found.add(code.rawValue); } catch { /* not on this system */ }
  }
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  // Several codes on one page confuse the reader, so it also looks at overlapping parts of the page.
  for (const parts of [1, 2, 3]) {
    const width = Math.ceil(canvas.width / parts), height = Math.ceil(canvas.height / parts), steps = parts * 2 - 1;
    for (let j = 0; j < steps; j++) for (let i = 0; i < steps; i++) {
      for (let text; found.size < 50 && (text = readOne(pen, (i * width) >> 1, (j * height) >> 1, width, height, parts === 1));) found.add(text);
      await new Promise((next) => setTimeout(next));
      signal?.throwIfAborted();
    }
    step?.(parts / 3);
  }
  return [...found];
}
function show(codes) {
  if (!codes.length) return toast("No QR code was found.");
  const address = (text) => { try { const url = new URL(text.trim()); return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : null; } catch { return null; } };
  return dialog({
    title: codes.length === 1 ? "QR code" : `${codes.length} QR codes`,
    body: codes.map((text) => {
      const url = address(text);
      return el("div", { className: "scan-code" }, el("p", { textContent: text }), el("div", { className: "row" },
        el("button", { type: "button", className: "button", textContent: "Copy", onclick: () => copyText(text) }),
        url && el("button", { type: "button", className: "button", textContent: "Open", onclick: () => window.open(url, "_blank", "noopener") })),
      url && el("small", { textContent: "Anyone can make a QR code. Read the address before you open it." }));
    }), actions: [["Close", true, { primary: true }]],
  });
}
export const readArea = async (area) => show(await look(area));
export async function readPage() {
  const page = await app.doc.pdf.getPage(app.view.page), viewport = uprightOf(page, app.view.viewer.pagesRotation);
  const codes = await working("Looking for QR codes…", (step, signal) => look({ page, viewport, box: { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height } }, step, signal));
  if (codes) return show(codes);
}
