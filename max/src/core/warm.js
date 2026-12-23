/* The very first script of the page. PDF.js needs a moment to start its two workers, so they start before everything else is loaded (see docs.js). */
if (globalThis.folioWorkers === undefined) globalThis.folioWorkers = { // not if docs.js came first
  parser: new Worker("/pdfjs/pdf.worker.min.mjs", { type: "module", name: "pdf" }),
  renderer: new Worker("/pdfjs/pdf.renderer.min.mjs", { type: "module", name: "draw" }),
};
