/* Text recognition with Tesseract, in a few workers. Everything it needs is part of the app; nothing is fetched from the internet. */
import Tesseract from "tesseract.js/dist/tesseract.esm.min.js";
import { clamp, el } from "../../core/api.js";
import { analyse } from "./analyse.js";

const at = (path) => new URL(path, location.href).href;
const idle = [];
let resting = null;
async function makeWorker() {
  const worker = await Tesseract.createWorker("eng", 1, { workerPath: at("/ocr/worker.min.js"), corePath: at("/ocr/core.wasm.js"), langPath: at("/ocr").replace(/\/$/, ""), workerBlobURL: false, cacheMethod: "none", errorHandler: (error) => console.warn("Text recognition:", error) });
  await worker.setParameters({ thresholding_method: "2", user_defined_dpi: "300" }); // 2: ink is told from paper place by place, so shadows do no harm
  return worker;
}
/**
 * Workers take a while to start and much memory, so they are kept for a minute after use.
 * use(lane): lane.read(image, options) reads with this lane's worker; lane.renew() replaces a worker that failed.
 */
export async function withWorkers(count, signal, use) {
  clearTimeout(resting);
  const lanes = new Set();
  let stopped = false;
  const stop = () => { stopped = true; for (const lane of lanes) lane.worker?.terminate(); };
  const start = async (lane, fresh) => {
    const worker = (!fresh && idle.pop()) || (await makeWorker());
    if (stopped) { worker.terminate(); throw signal?.reason ?? new Error("stopped"); }
    lane.worker = worker;
  };
  const one = async () => {
    const lane = { worker: null, read: (image, options) => lane.worker.recognize(image, options, { text: false, blocks: true }), renew: () => { lane.worker?.terminate(); lane.worker = null; return start(lane, true); } };
    lanes.add(lane);
    await start(lane);
    await use(lane);
  };
  let abort;
  const aborted = new Promise((_, reject) => { abort = () => reject(signal.reason); signal?.addEventListener("abort", abort); });
  aborted.catch(() => {});
  try {
    signal?.throwIfAborted();
    await Promise.race([Promise.all(Array.from({ length: count }, one)), aborted]);
    for (const lane of lanes) if (lane.worker) idle.push(lane.worker);
  } catch (error) { stop(); throw error; } finally {
    signal?.removeEventListener("abort", abort);
    clearTimeout(resting);
    resting = setTimeout(() => { for (const worker of idle.splice(0)) worker.terminate(); }, 60000);
  }
}
/** Half of the processor (and one more), so that the computer stays usable; fewer when there is little memory. */
export function workerCount(jobs) {
  const cores = navigator.hardwareConcurrency || 2;
  return clamp(Math.min(jobs, cores - 1, Math.floor(cores / 2) + 1, (navigator.deviceMemory ?? 8) < 8 ? 2 : 6), 1, 6);
}

const sheet = (width, height) => { const canvas = el("canvas", { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }); return { canvas, pen: canvas.getContext("2d", { willReadFrequently: true }) }; };
function greyOf(pen, y, width, height) {
  const { data } = pen.getImageData(0, y, width, height), grey = new Uint8Array(width * height);
  for (let i = 0, k = 0; i < grey.length; i++, k += 4) grey[i] = (data[k] * 77 + data[k + 1] * 151 + data[k + 2] * 28) >> 8;
  return grey;
}
const pause = () => new Promise((next) => setTimeout(next));
/** The picture as plain grey bytes (a PGM file): made much faster than a PNG. In strips, so that the window never waits. */
async function plain({ canvas, pen }) {
  const { width, height } = canvas, parts = [`P5\n${width} ${height}\n255\n`];
  for (let y = 0; y < height; y += 300) { parts.push(greyOf(pen, y, width, Math.min(300, height - y))); await pause(); }
  return new Blob(parts);
}
/** A canvas turned clockwise by `degrees`, on white, large enough for all of it. part: [from, to] of the height, the middle of the width. */
function turned(source, degrees, part = null) {
  if (!degrees && !part) return { canvas: source, pen: source.getContext("2d", { willReadFrequently: true }) };
  const a = (degrees * Math.PI) / 180, cos = Math.abs(Math.cos(a)), sin = Math.abs(Math.sin(a));
  const width = Math.round(source.width * cos + source.height * sin), height = Math.round(source.width * sin + source.height * cos);
  const box = part ? { x: width * 0.2, y: height * part[0], width: width * 0.6, height: height * (part[1] - part[0]) } : { x: 0, y: 0, width, height };
  const out = sheet(box.width, box.height), { pen } = out;
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, out.canvas.width, out.canvas.height);
  pen.imageSmoothingQuality = "high";
  pen.translate(width / 2 - box.x, height / 2 - box.y);
  pen.rotate(a);
  pen.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}
const letter = /[\p{L}\p{N}]/u;
const AUTO = "3", BLOCK = "6"; // how Tesseract looks for lines: with columns and pictures, or as one block

/** The lines that make sense, how sure they are (0..100), and how many letters they have. */
async function lines(lane, sheet, mode) {
  const { data } = await lane.read(await plain(sheet), { tessedit_pageseg_mode: mode });
  const out = [];
  let letters = 0, sure = 0;
  for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs) for (const line of paragraph.lines) {
    for (const word of line.words) { const n = word.text.trim().length; letters += n; sure += n * word.confidence; }
    // Specks and picture edges come out as unsure single signs. They would only be in the way.
    const good = line.words.filter((word) => word.text.trim() && word.confidence >= (letter.test(word.text) ? 25 : 55));
    if (!good.length || (good.length === 1 && good[0].text.length < 2 && good[0].confidence < 70)) continue;
    out.push({ line, good });
  }
  return { out, letters, sure: letters ? sure / letters : 0, weight: sure };
}
/** Which way up: reads a few lines both ways (or all four, if the picture says little). Returns how far to turn the page clockwise. */
async function wayUp(lane, canvas, look, known) {
  const across = look.sideways ? [270, 90] : [0, 180];
  if (across[1] === known) across.reverse();
  const list = look.sure < 2 ? [...across, ...(look.sideways ? [0, 180] : [270, 90])] : across;
  let best = across[0], top = 0;
  for (const turn of list) {
    // The place of the text is known as the page lies now; turned over, it is counted from the other end.
    const [from, to] = look.lines, part = !across.includes(turn) ? [0.4, 0.55] : turn >= 180 ? [1 - to, 1 - from] : [from, to];
    const { sure, letters } = await lines(lane, turned(canvas, turn - look.angle, part), BLOCK);
    const score = letters < 6 ? sure / 3 : sure;
    if (score > top) { top = score; best = turn; }
    if (score > 70) break;
  }
  return top > 45 ? best : (known ?? 0);
}
/**
 * Reads a canvas, whatever way up it is and also if it is crooked.
 * scale: pixels per unit. known: the turn of other pages of the same document, tried first. small: a snip, usually the right way up.
 * Returns { turn, angle, sure, words: [[text, x0, x1, baseline, size, endOfLine], ...] }, in units of the canvas after it is turned clockwise by `turn`.
 * flat: leaves the lines straight instead of putting them back where they are on a crooked page (for tables).
 */
export async function read(lane, canvas, { scale = 1, known, small = false, flat = false, mode = AUTO } = {}) {
  let look = { ink: 1, sideways: false, angle: 0, lines: [0, 1], sure: 0 }, turn = 0, page, result = null;
  if (small) {
    page = turned(canvas, 0);
    result = await lines(lane, page, BLOCK);
    if (result.sure < 65) result = null;
  }
  if (!result) {
    const shrink = Math.min(1, 900 / Math.max(canvas.width, canvas.height)), tiny = sheet(canvas.width * shrink, canvas.height * shrink);
    tiny.pen.imageSmoothingQuality = "high";
    tiny.pen.drawImage(canvas, 0, 0, tiny.canvas.width, tiny.canvas.height);
    await pause();
    look = analyse({ width: tiny.canvas.width, height: tiny.canvas.height, grey: greyOf(tiny.pen, 0, tiny.canvas.width, tiny.canvas.height) });
    if (look.ink < 6) return { turn: known ?? 0, angle: 0, sure: 0, words: [] }; // an empty page
    await pause();
    const fits = known !== undefined && (known % 180 === 90) === look.sideways;
    turn = fits ? known : await wayUp(lane, canvas, look, known);
    for (let again = false; ; again = true) {
      if (page && page.canvas !== canvas) page.canvas.width = 0;
      page = turned(canvas, turn - look.angle);
      result = await lines(lane, page, mode);
      // Tables, forms and pages with few words are often read better as one block.
      if (mode === AUTO && (result.letters < 250 || result.letters < look.ink / 60)) { const other = await lines(lane, page, BLOCK); if (other.weight >= result.weight * 0.98) result = other; }
      if (again || !fits || result.sure > 60) break;
      const other = await wayUp(lane, canvas, look); // this page lies differently from the ones before
      if (other === turn) break;
      turn = other;
    }
  }
  const side = turn % 180 !== 0, width = side ? canvas.height : canvas.width, height = side ? canvas.width : canvas.height;
  const a = flat ? 0 : (look.angle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), { width: W, height: H } = page.canvas;
  const back = (x, y) => [(x - W / 2) * cos - (y - H / 2) * sin + width / 2, (x - W / 2) * sin + (y - H / 2) * cos + height / 2];
  const round = (n) => Math.round((n / scale) * 100) / 100;
  const words = [], sizeOf = ({ line, good }) => { const row = line.rowAttributes?.rowHeight; return { size: row > 3 ? row : line.bbox.y1 - line.bbox.y0, weight: good.reduce((n, word) => n + word.text.length, 0) }; };
  // The size of a line is only measured roughly. Lines of nearly the usual size get exactly that, so that ordinary text is not taken for headings.
  const sizes = result.out.map(sizeOf).sort((p, q) => p.size - q.size), half = sizes.reduce((n, s) => n + s.weight, 0) / 2;
  let count = 0;
  const usual = sizes.find((s) => (count += s.weight) >= half)?.size ?? 0;
  for (const { line, good } of result.out) {
    const { baseline: b } = line, slope = b.x1 > b.x0 ? (b.y1 - b.y0) / (b.x1 - b.x0) : 0, measured = sizeOf({ line, good }).size;
    const size = Math.abs(measured - usual) < usual * 0.2 ? usual : measured;
    good.forEach((word, i) => {
      const [x, y] = back(word.bbox.x0, b.y0 + slope * (word.bbox.x0 - b.x0));
      words.push([word.text.trim(), round(x), round(x + (word.bbox.x1 - word.bbox.x0) * cos), round(y), round(size), i === good.length - 1 ? 1 : 0]);
    });
  }
  if (page.canvas !== canvas) page.canvas.width = 0;
  return { turn, angle: look.angle, sure: result.sure, words };
}
