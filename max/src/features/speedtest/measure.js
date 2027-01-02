/*
 * The measurements. Each one does the real work of the app on the open PDF and takes the time.
 * tests: [{ id, name, run({ doc, view, copy, signal }) => { value, unit, text, note } or { skip: "why" } }]
 */
import { clamp, nextFrame, on, rawText, renderPage, TextIndex } from "../../core/api.js";

const sorted = (list) => [...list].sort((a, b) => a - b);
const median = (list) => { const s = sorted(list), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export const count = (n) => (n >= 100 ? Math.round(n).toLocaleString("en") : n.toLocaleString("en", { maximumFractionDigits: n < 10 ? 1 : 0 }));
/** A duration as [number, unit], with as many digits as the clock can stand for. */
export const time = (ms) => (ms < 0.01 ? ["under 0.01", "ms"] : ms < 1 ? [ms.toFixed(2), "ms"] : ms < 10 ? [ms.toFixed(1), "ms"] : ms < 1000 ? [String(Math.round(ms)), "ms"] : [(ms / 1000).toFixed(ms < 10000 ? 2 : 1), "s"]);
const said = (ms) => time(ms).join(" ");
const spread = (pages, n) => [...new Set(Array.from({ length: Math.min(n, pages) }, (_, i) => 1 + Math.round((i * (pages - 1)) / Math.max(1, Math.min(n, pages) - 1))))];
const pagesOf = (n) => `${n.toLocaleString("en")} page${n === 1 ? "" : "s"}`;
/** Runs quick work again and again for a while; the clock is too coarse for a single run. Returns the time of one run in ms. */
function repeat(fn, least = 60) { let runs = 0; const start = performance.now(); let end; do { fn(runs++); end = performance.now(); } while (end - start < least); return { ms: (end - start) / runs, runs }; }

/** Some words of the document: a frequent one, a rare one and a few between. */
function someWords(pages) {
  const seen = new Map();
  let read = 0;
  for (const page of pages) { for (const word of (page ?? "").toLowerCase().match(/\p{L}{4,}/gu) ?? []) seen.set(word, (seen.get(word) ?? 0) + 1); if ((read += page?.length ?? 0) > 4e5) break; }
  const words = [...seen].sort((a, b) => b[1] - a[1]).map(([word]) => word);
  return words.length ? [...new Set([0, 0.1, 0.4, 0.7, 1].map((k) => words[Math.round(k * (words.length - 1))]))] : [];
}

async function readAll({ doc, copy, signal }) {
  const { pages } = doc, index = new TextIndex(pages), queue = Array.from({ length: pages }, (_, i) => i + 1);
  // The same way as when a file is opened: several workers for a long document, the open copy for a short one.
  const workers = pages > 40 && doc.size < 150e6 ? Math.min(clamp(Math.floor((navigator.hardwareConcurrency || 2) / 2), 1, 4), Math.ceil(pages / 60), Math.max(1, Math.floor(300e6 / doc.size))) : 0;
  const start = performance.now(), late = () => performance.now() - start > 12000;
  const add = (n, raw) => { index.set(n, raw); index.prepare(n); };
  await Promise.all(Array.from({ length: workers }, async () => {
    const worker = new Worker("/index-worker.js", { type: "module", name: "speed test" });
    try {
      const data = await doc.source.bytes();
      await new Promise((done, fail) => {
        worker.onerror = (event) => { event.preventDefault(); fail(new Error(event.message)); };
        worker.onmessage = ({ data: { texts, failed } }) => {
          if (failed) return fail(new Error(failed));
          for (const [n, raw] of texts ?? []) add(n, raw);
          const next = signal.aborted || late() ? [] : queue.splice(0, 12);
          if (!next.length) return done();
          worker.postMessage({ pages: next });
        };
        worker.postMessage({ open: data, password: doc.password }, [data.buffer]);
      });
    } finally { worker.terminate(); }
  }));
  while (queue.length && !late()) {
    signal.throwIfAborted();
    const n = queue.shift(), page = await copy.getPage(n);
    add(n, rawText((await page.getTextContent({ disableNormalization: true })).items));
  }
  return { ms: performance.now() - start, done: index.done, workers };
}

export const tests = [
  { id: "start", name: "Starting the app", async run() {
    const ready = performance.getEntriesByName("ready")[0]?.startTime;
    if (!ready) return { skip: "The app did not note when it was ready." };
    const paint = performance.getEntriesByName("first-contentful-paint")[0]?.startTime;
    return { ms: ready, note: `From loading the window until everything answers, at the last start${paint ? `. Something was on screen after ${said(paint)}` : ""}.` };
  } },
  { id: "open", name: "Opening this file", async run({ doc }) { return doc.openTime ? { ms: doc.openTime, note: `Until its first page was drawn, when you opened it.` } : { skip: "It was not noted for this file." }; } },
  { id: "draw", name: "Drawing a page", async run({ doc, view, copy, signal }) {
    const width = Math.round((view.pageView(view.page).div.clientWidth || 800) * Math.min(devicePixelRatio || 1, 2)), times = [];
    const start = performance.now();
    for (const n of spread(doc.pages, 12)) { signal.throwIfAborted(); const from = performance.now(); await renderPage({ pdf: copy }, n, { width }); times.push(performance.now() - from); if (performance.now() - start > 8000) break; }
    return { ms: median(times), note: times.length > 1 ? `The middle one of ${pagesOf(times.length)} that were never drawn before, ${width} pixels wide. The slowest took ${said(Math.max(...times))}.` : `One page, ${width} pixels wide.` };
  } },
  { id: "jump", name: "Jumping to a page", async run({ doc, view, signal }) {
    if (doc.pages < 8) return { skip: "This needs a PDF with 8 pages or more." };
    const times = [], drawn = (n) => !!view.pageView(n).div.querySelector(".canvasWrapper canvas:not([hidden])");
    for (let i = 0; i < 40 && times.length < 10; i++) {
      signal.throwIfAborted();
      const n = 1 + Math.floor(Math.random() * doc.pages);
      if (drawn(n)) continue;
      const from = performance.now();
      const done = new Promise((resolve) => { const off = on("page-render", ({ tab, page }) => { if (tab.view === view && page === n) { off(); resolve(true); } }); setTimeout(() => { off(); resolve(false); }, 5000); });
      view.goTo(n, null, { remember: false });
      if (await done) times.push(performance.now() - from);
      await wait(60);
    }
    return times.length ? { ms: median(times), note: `From the jump until the page is drawn, the middle one of ${times.length} random jumps. The slowest took ${said(Math.max(...times))}.` } : { skip: "No page was far enough away to jump to." };
  } },
  { id: "index", name: "Reading all the text", async run(context) {
    const { ms, done, workers } = await readAll(context), rate = (done / ms) * 1000;
    return { value: count(rate), raw: rate, unit: "pages a second", more: true, note: `${pagesOf(done)} read and made ready for searching in ${said(ms)}${workers ? `, with ${workers} worker${workers === 1 ? "" : "s"}` : ""}${done < context.doc.pages ? " (stopped after 12 seconds)" : ""}. This happens once for each file.` };
  } },
  { id: "search", name: "Searching every page for a word", async run({ doc }) {
    const { index } = doc, words = someWords(index.pages);
    if (!words.length) return { skip: "There is no text in this PDF." };
    if (!index.complete) await Promise.race([index.ready, wait(15000)]);
    for (let n = 1; n <= doc.pages; n++) { index.prepare(n); if (n % 100 === 0) await wait(0); }
    const each = [];
    for (const word of words) { each.push(repeat(() => index.search(word, { limit: 100000 })).ms); await nextFrame(); }
    const ms = median(each), rate = (index.done / ms) * 1000;
    return { ms, note: `The middle one of ${words.length} words, from the most frequent to a rare one, in ${pagesOf(index.done)}. The slowest took ${said(Math.max(...each))}.`, compare: rate, pages: index.done };
  } },
  { id: "again", name: "Searching again and again", async run({ doc }) {
    const words = someWords(doc.index.pages);
    if (!words.length) return { skip: "There is no text in this PDF." };
    const { ms, runs } = repeat((i) => doc.index.search(words[i % words.length], { limit: 100000 }), 600);
    return { value: count(1000 / ms), raw: 1000 / ms, unit: "searches a second", more: true, note: `${runs.toLocaleString("en")} searches one after the other, each through the whole PDF.` };
  } },
  { id: "thumbs", name: "Drawing small pictures of pages", async run({ doc, copy, signal }) {
    const width = Math.round(150 * Math.min(devicePixelRatio || 1, 2)), start = performance.now(), queue = spread(doc.pages, 400);
    let made = 0;
    await Promise.all([0, 1, 2].map(async () => { while (queue.length && performance.now() - start < 2000) { signal.throwIfAborted(); await renderPage({ pdf: copy }, queue.shift(), { width }); made++; } }));
    const ms = performance.now() - start, rate = (made / ms) * 1000;
    return { value: count(rate), raw: rate, unit: "a second", more: true, note: `${made} picture${made === 1 ? "" : "s"}, ${width} pixels wide, three at a time as in the Pages panel.` };
  } },
  { id: "scroll", name: "Scrolling", async run({ view, signal }) {
    const { box } = view, room = box.scrollHeight - box.clientHeight;
    if (room < 200) return { skip: "This PDF fits in the window, so there is nothing to scroll." };
    const frames = async (length, move) => {
      const gaps = [];
      let last = await nextFrame();
      const start = last;
      while (last - start < length) { signal.throwIfAborted(); move?.((last - start) / 1000); const now = await nextFrame(); gaps.push(now - last); last = now; }
      return gaps;
    };
    const idle = await frames(500), speed = Math.min(2400, room / 2), top = box.scrollTop < room / 2 ? 0 : room;
    box.scrollTop = top;
    await wait(100);
    const gaps = await frames(2000, (s) => { box.scrollTop = top ? top - s * speed : s * speed; });
    const rate = (gaps.length * 1000) / gaps.reduce((a, b) => a + b, 0), most = 1000 / median(idle), slow = gaps.filter((gap) => gap > median(idle) * 1.7).length;
    return { value: count(rate), raw: rate, unit: "frames a second", more: true, note: `Over 2 seconds of steady scrolling. The screen showed ${Math.round(most)} a second when nothing moved, and more is not possible. ${slow ? `${slow} of ${gaps.length} frames came late, the longest gap was ${said(Math.max(...gaps))}.` : "No frame came late."}` };
  } },
];
