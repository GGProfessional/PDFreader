/* How PDF.js finds its fonts, character maps and image decoders: in the app itself, and only if a PDF asks for them. Also used in workers. */
const BASE = new URL("/pdfjs/", location.href).href;
const files = new Map();
class LocalData {
  async fetch({ kind, filename }) {
    const folder = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm", iccUrl: "iccs" }[kind]
      ?? (/\.bcmap$/.test(filename) ? "cmaps" : /\.(pfb|ttf)$/.test(filename) ? "standard_fonts" : /\.icc$/.test(filename) ? "iccs" : "wasm");
    const url = `${BASE}${folder}/${encodeURIComponent(filename)}`;
    if (!files.has(url)) files.set(url, fetch(url).then(async (r) => { if (!r.ok) throw new Error(`Not found: ${filename}`); return new Uint8Array(await r.arrayBuffer()); }));
    return (await files.get(url)).slice();
  }
}
export const PDF_OPTIONS = { BinaryDataFactory: LocalData, cMapUrl: `${BASE}cmaps/`, standardFontDataUrl: `${BASE}standard_fonts/`, wasmUrl: `${BASE}wasm/`, iccUrl: `${BASE}iccs/`, useWorkerFetch: false, enableXfa: true, verbosity: 0 };
