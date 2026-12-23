// Text recognition: the worker, one core (every CPU that Electron's Chromium runs on has what it needs) and the English language data.
export default [
  ["tesseract.js/dist/worker.min.js", "ocr/worker.min.js"],
  ["tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js", "ocr/core.wasm.js"],
  ["@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", "ocr/eng.traineddata.gz"],
  ["tesseract.js/LICENSE.md", "ocr/LICENSE-tesseract.txt"],
];
