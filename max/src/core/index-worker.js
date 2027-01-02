/* Reads the text of pages away from the window. PDF.js runs completely inside this worker, so only plain text is sent back. */
import * as pdfjs from "pdfjs-dist/build/pdf.min.mjs";
import { PDF_OPTIONS } from "./pdf-options.js";
import { rawText } from "./text-index.js";

let pdf = null;
self.onmessage = async ({ data: { open, password, pages } }) => {
  try {
    if (open) {
      const parser = "/pdfjs/pdf.worker.min.mjs";
      // PDF.js then works right here instead of starting another worker. Its parser would take over this worker's
      // messages if it noticed where it is, so it finds a "window" while it loads.
      globalThis.window = globalThis;
      globalThis.pdfjsWorker = await import(parser);
      delete globalThis.window;
      pdf = await pdfjs.getDocument({ ...PDF_OPTIONS, data: open, password, disableWorkerRendering: true, disableFontFace: true, isOffscreenCanvasSupported: false }).promise;
      return self.postMessage({ ready: true });
    }
    self.postMessage({ texts: await Promise.all(pages.map(async (n) => {
      try { const page = await pdf.getPage(n); const text = rawText((await page.getTextContent({ disableNormalization: true })).items); page.cleanup(); return [n, text]; } catch { return [n, ""]; }
    })) });
  } catch (error) { self.postMessage({ failed: String(error) }); }
};
