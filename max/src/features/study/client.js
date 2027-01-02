/* Runs the language engine in a worker and gives it the documents it needs. */
import { idle, on, toast } from "../../core/api.js";
import { makeEngine } from "./engine.js";

let worker = null, next = 0;
const waiting = new Map();
function start() {
  const source = `const engine = (${makeEngine.toString()})();
self.onmessage = async ({ data: { n, name, data } }) => { try { self.postMessage({ n, result: await engine[name](data) }); } catch (error) { self.postMessage({ n, error: String(error && error.message || error) }); } };`;
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  worker = new Worker(url, { name: "study" });
  worker.onmessage = ({ data }) => { const job = waiting.get(data.n); waiting.delete(data.n); if (data.error) job?.reject(new Error(data.error)); else job?.resolve(data.result); };
  worker.onerror = (event) => { console.error(event.message); for (const { reject } of waiting.values()) reject(new Error("The study tools stopped.")); waiting.clear(); worker = null; loaded.clear(); };
}
function call(name, data = {}) {
  if (!worker) start();
  return new Promise((resolve, reject) => { waiting.set(++next, { resolve, reject }); worker.postMessage({ n: next, name, data }); });
}
const loaded = new Map(); // document id -> promise
/** Waits until the whole text of a document is known, then gives it to the engine once. */
export function prepare(doc) {
  if (!loaded.has(doc.id)) loaded.set(doc.id, doc.index.ready.then(async () => { await idle(); return call("load", { id: doc.id, pages: doc.index.pages }); }).catch((error) => { loaded.delete(doc.id); throw error; }));
  return loaded.get(doc.id);
}
/** Asks the engine about a document: await engine(doc, "terms", { count: 20 }). */
export async function engine(doc, name, data = {}) { await prepare(doc); return call(name, { ...data, id: doc.id }); }
export const searchLibrary = (query) => call("library", { query });
export const clozeOf = (doc, text, page = null) => (doc ? engine(doc, "cloze", { text, page }) : call("cloze", { text }));
const drop = (doc) => { if (loaded.delete(doc.id) && worker) call("forget", { id: doc.id }); };
on("doc-close", ({ doc }) => drop(doc));
on("index-ready", ({ doc, cached }) => { if (!cached && loaded.has(doc.id)) drop(doc); }); // new text, from text recognition for example

export const NO_TEXT = "No text was found in this file. If it is a scan, recognize its text first.";
export function failed(error) { if (error?.closed) return; console.error(error); toast("That did not work. Try again."); }
