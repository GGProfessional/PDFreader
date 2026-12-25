// Copies the reading libraries from node_modules into app/vendor, so the app works offline.
import { cpSync, mkdirSync, rmSync } from "node:fs";
const from = (p) => new URL(`../node_modules/${p}`, import.meta.url);
const to = (p) => new URL(`../app/vendor/${p}`, import.meta.url);
rmSync(to(""), { recursive: true, force: true });
mkdirSync(to(""), { recursive: true });
const copy = (a, b) => cpSync(from(a), to(b), { recursive: true });
copy("pdfjs-dist/legacy/build/pdf.min.mjs", "pdf.min.mjs");
copy("pdfjs-dist/legacy/build/pdf.worker.min.mjs", "pdf.worker.min.mjs");
for (const dir of ["wasm", "cmaps", "standard_fonts"]) copy(`pdfjs-dist/${dir}`, `pdf/${dir}`);
copy("tesseract.js/dist/tesseract.min.js", "tesseract.min.js");
copy("tesseract.js/dist/worker.min.js", "worker.min.js");
copy("tesseract.js-core", "core");
copy("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", "lang/eng.traineddata.gz");
