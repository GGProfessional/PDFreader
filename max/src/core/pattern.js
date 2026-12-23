/*
 * Searching with a pattern (regular expression). Some patterns, such as "(a+)+$", can take years on ordinary text,
 * and a running pattern cannot be interrupted. So it runs in a worker, which is stopped when it takes too long.
 */
const LIMIT_MS = 4000;
const work = () => {
  let pages = [];
  self.onmessage = ({ data }) => {
    if (data.changes) { pages.length = data.count; for (const [i, raw] of data.changes) pages[i] = raw; }
    const hits = [];
    try {
      const pattern = new RegExp(data.query, data.matchCase ? "gu" : "giu");
      search: for (let i = 0; i < pages.length; i++) {
        if (typeof pages[i] !== "string") continue;
        for (const match of pages[i].matchAll(pattern)) {
          if (!match[0]) continue;
          hits.push({ page: i + 1, start: match.index, end: match.index + match[0].length });
          if (hits.length >= data.limit) break search;
        }
      }
      self.postMessage({ hits });
    } catch (error) { self.postMessage({ error: String(error) }); }
  };
};
let worker = null, known = [], job = null;
function stop(error) {
  worker?.terminate();
  worker = null;
  known = [];
  const old = job;
  job = null;
  clearTimeout(old?.timer);
  old?.reject(error);
}
/** Like index.search(query, { regex: true }), but answers later. Fails with a SyntaxError for a wrong pattern and with an error named "SlowPattern" for a slow one. A new search ends the one before it (error "AbortError"). */
export async function searchPattern(index, query, { matchCase = false, limit = 100000 } = {}) {
  if (job) stop(new DOMException("Another search began.", "AbortError"));
  if (!query) return [];
  new RegExp(query, "u"); // throws a SyntaxError
  if (!worker) {
    const url = URL.createObjectURL(new Blob([`(${work.toString()})()`], { type: "text/javascript" }));
    worker = new Worker(url, { name: "pattern" });
    URL.revokeObjectURL(url);
    worker.onmessage = ({ data }) => { const done = job; job = null; clearTimeout(done?.timer); if (data.error) done?.reject(new Error(data.error)); else done?.resolve(data.hits); };
    worker.onerror = () => stop(new Error("The search stopped."));
  }
  const { pages } = index;
  const changes = [];
  for (let i = 0; i < pages.length; i++) if (pages[i] !== known[i]) changes.push([i, pages[i]]); // only what the worker does not have yet
  known = [...pages];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stop(Object.assign(new Error("This pattern takes too long."), { name: "SlowPattern" })), LIMIT_MS);
    job = { resolve, reject, timer };
    worker.postMessage({ query, matchCase, limit, count: pages.length, changes });
  });
}
