// The viewer components of PDF.js look for the library in a global variable, so this file has to run before them.
import * as pdfjs from "pdfjs-dist/build/pdf.min.mjs";
globalThis.pdfjsLib = pdfjs;
export { pdfjs };
