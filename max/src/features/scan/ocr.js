/* Text recognition with Tesseract, in a few workers. Everything it needs is part of the app; nothing is fetched from the internet. */
import Tesseract from "tesseract.js/dist/tesseract.esm.min.js";
import { clamp } from "../../core/api.js";

const at = (path) => new URL(path, location.href).href;
const idle = [];
let resting = null;
async function makeWorker() {
  return Tesseract.createWorker("eng", 1, { workerPath: at("/ocr/worker.min.js"), corePath: at("/ocr/core.wasm.js"), langPath: at("/ocr").replace(/\/$/, ""), workerBlobURL: false, cacheMethod: "none", errorHandler: (error) => console.warn("Text recognition:", error) });
}
/** Workers take a while to start and much memory, so they are kept for a minute after use. */
export async function withWorkers(count, signal, use) {
  clearTimeout(resting);
  const all = [];
  const stop = () => { for (const worker of all) worker.terminate(); };
  signal?.addEventListener("abort", stop);
  const aborted = new Promise((_, reject) => { signal?.addEventListener("abort", () => reject(signal.reason)); });
  aborted.catch(() => {});
  const one = async () => {
    const worker = idle.pop() ?? (await makeWorker());
    if (signal?.aborted) { worker.terminate(); throw signal.reason; }
    all.push(worker);
    await use(worker);
  };
  try { await Promise.race([Promise.all(Array.from({ length: count }, one)), aborted]); idle.push(...all); } catch (error) { stop(); throw error; } finally {
    signal?.removeEventListener("abort", stop);
    resting = setTimeout(() => { for (const worker of idle.splice(0)) worker.terminate(); }, 60000);
  }
}
export const workerCount = (jobs) => clamp(Math.min(jobs, (navigator.hardwareConcurrency || 2) - 1), 1, 3);

/** Reads a canvas. Returns words [[text, x0, x1, baseline, size, endOfLine]] in units of the canvas divided by `scale`. */
export async function read(worker, canvas, scale = 1) {
  const image = await new Promise((done) => canvas.toBlob(done, "image/png"));
  const { data } = await worker.recognize(image, {}, { text: false, blocks: true });
  const round = (n) => Math.round((n / scale) * 100) / 100;
  const words = [];
  for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs) for (const line of paragraph.lines) {
    // Specks and picture edges come out as unsure single signs. They would only be in the way.
    const good = line.words.filter((word) => word.text.trim() && word.confidence >= (/[\p{L}\p{N}]/u.test(word.text) ? 25 : 55));
    if (!good.length || (good.length === 1 && good[0].text.length < 2 && good[0].confidence < 70)) continue;
    const { baseline: b, rowAttributes: row } = line;
    const slope = b.x1 > b.x0 ? (b.y1 - b.y0) / (b.x1 - b.x0) : 0;
    const size = row?.rowHeight > 3 ? row.rowHeight : line.bbox.y1 - line.bbox.y0;
    good.forEach((word, i) => words.push([word.text.trim(), round(word.bbox.x0), round(word.bbox.x1), round(b.y0 + slope * (word.bbox.x0 - b.x0)), round(size), i === good.length - 1 ? 1 : 0]));
  }
  return words;
}
