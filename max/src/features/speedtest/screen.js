/* The speed test: what will be measured, the run, the results, and earlier results. */
import { app, confirmBox, copyText, db, el, formatSize, idle, loadPdf, overlay, plural, setTool, toast } from "../../core/api.js";
import { count, tests, time } from "./measure.js";

const SPACE = "speedtest", KEEP = 50;
let layer = null;
const shown = (result) => (result.skip ? ["–", ""] : result.ms !== undefined ? time(result.ms) : [result.value, result.unit]);
const date = (t) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const button = (label, onclick, primary) => el("button", { type: "button", className: `button${primary ? " primary" : ""}`, textContent: label, onclick });
const about = (run) => `${run.name}, ${plural(run.pages, "page")}, ${formatSize(run.size)}`;
const machine = (run) => `${plural(run.cores, "processor core")}, window ${run.window}, screen scale ${run.scale}`;

/** Results come from the database, where a restored backup may have put anything. */
function good(run) {
  const text = (value) => typeof value === "string", number = Number.isFinite;
  return !!run && number(run.t) && text(run.name) && number(run.pages) && number(run.size) && number(run.cores) && text(run.window) && number(run.scale) && Array.isArray(run.results)
    && run.results.every((r) => r && text(r.id) && (text(r.skip) || (text(r.note) && (number(r.ms) || (text(r.value) && text(r.unit) && number(r.raw))))));
}
const earlier = async () => (await db.all(SPACE)).map(([, run]) => run).filter(good).sort((a, b) => b.t - a.t);

export async function openSpeedTest() {
  if (layer) return;
  setTool(null);
  layer = overlay({ title: "Speed test", className: "speedtest", onClose: () => { layer = null; } });
  const past = await earlier();
  if (!layer) return;
  layer.root.replaceChildren(el("div", { className: "speedtest-page" },
    el("h1", { textContent: "See how fast it is" }),
    el("p", { textContent: `This measures the real work on “${app.doc.name}” (${plural(app.doc.pages, "page")}) on this computer. It takes about 15 seconds, and the pages move by themselves for a moment.` }),
    el("div", { className: "row" }, button("Start", run, true)),
    history(past)));
  layer.root.querySelector(".primary").focus();
}

async function run() {
  const { doc, view } = app, stop = new AbortController();
  layer?.close();
  // A small window, not a full one: the browser does not draw pages that are covered.
  const rows = tests.map((test) => el("li", {}, el("span", { textContent: test.name }), el("b")));
  let finished = false;
  const box = overlay({ title: "Speed test is running", className: "speedtest-run", bare: true, onClose: () => { if (!finished) stop.abort(); } });
  box.root.append(el("div", { className: "speedtest-card" }, el("h2", { textContent: "Measuring…" }), el("ol", {}, ...rows), button("Cancel", () => box.close())));
  view.rememberPosition();
  const place = { hash: doc.saved.hash, page: view.page, top: view.box.scrollTop, left: view.box.scrollLeft };
  const results = [];
  let copy = null;
  try {
    await idle();
    // A second copy of the file, so that nothing is ready in advance. Huge files are measured as they are.
    copy = doc.size < 150e6 ? await loadPdf(await doc.bytes(), doc.password === undefined ? {} : { password: doc.password }) : doc.pdf;
    for (const [i, test] of tests.entries()) {
      stop.signal.throwIfAborted();
      if (doc.closed) stop.abort();
      rows[i].className = "now";
      let result;
      try { result = await test.run({ doc, view, copy, signal: stop.signal }); } catch (error) { if (stop.signal.aborted) throw error; console.warn(error); result = { skip: "This could not be measured here." }; }
      results.push({ id: test.id, ...result });
      rows[i].className = "done";
      rows[i].lastChild.textContent = shown(result).join(" ");
      await new Promise((next) => setTimeout(next, 30));
    }
    finished = true;
  } catch (error) { if (!stop.signal.aborted) { console.error(error); toast("The speed test stopped because something went wrong."); } } finally {
    if (copy && copy !== doc.pdf) copy.destroy();
    if (!doc.closed) { view.goTo(place.page, null, { remember: false }); view.box.scrollTo(place.left, place.top); }
    box.close();
  }
  if (!finished) return;
  const made = { t: Date.now(), name: doc.name.slice(0, 300), pages: doc.pages, size: doc.size, cores: navigator.hardwareConcurrency || 1, window: `${innerWidth} × ${innerHeight}`, scale: Math.round((devicePixelRatio || 1) * 100) / 100, results };
  await db.set(SPACE, String(made.t), made);
  const all = await earlier();
  for (const old of all.slice(KEEP)) await db.delete(SPACE, String(old.t));
  show(made, all.slice(0, KEEP));
}
const nameOf = (id) => tests.find((test) => test.id === id)?.name ?? id;
/** What the search speed means, in words. */
function compared(run) {
  const search = run.results.find((result) => result.id === "search");
  if (!Number.isFinite(search?.compare) || !Number.isFinite(search.pages)) return null;
  return `To keep up with the search, you would have to read ${count(search.compare)} pages a second. At two minutes a page, reading ${search.pages === 1 ? "this page" : `these ${search.pages.toLocaleString("en")} pages`} takes about ${span(search.pages * 2)}; the search took ${time(search.ms).join(" ")}.`;
}
const span = (minutes) => (minutes < 90 ? plural(minutes, "minute") : plural(Math.round(minutes / 60), "hour"));
function show(result, all) {
  layer?.close();
  layer = overlay({ title: "Speed test", className: "speedtest", onClose: () => { layer = null; } });
  const line = compared(result);
  layer.root.replaceChildren(el("div", { className: "speedtest-page" },
    el("h1", { textContent: "This is how fast it is" }),
    el("p", { className: "note", textContent: `${about(result)}. ${date(result.t)}. ${machine(result)}.` }),
    el("dl", { className: "speedtest-results" }, ...result.results.map((one) => {
      const [value, unit] = shown(one);
      return el("div", { className: one.skip ? "skip" : "", dataset: { test: one.id } }, el("dt", { textContent: nameOf(one.id) }), el("dd", {}, el("strong", { textContent: one.skip ? "Not measured" : value }), !one.skip && el("span", { textContent: unit }), el("p", { className: "note", textContent: one.skip ?? one.note })));
    })),
    line && el("p", { className: "speedtest-line", textContent: line }),
    el("div", { className: "row" }, button("Copy the result", () => copyText(asText(result)), true), button("Run it again", run)),
    el("p", { className: "note", textContent: "Other programs and power saving change these numbers. Run it a few times and compare." }),
    history(all, result)));
  layer.root.querySelector(".primary").focus({ preventScroll: true });
}
export function asText(run) {
  return ["Folio Max speed test", `${about(run)}`, `${date(run.t)}, ${machine(run)}`, "", ...run.results.map((one) => `${nameOf(one.id)}: ${one.skip ? `not measured. ${one.skip}` : `${shown(one).join(" ")}. ${one.note}`}`), "", compared(run)].filter((part) => part !== null).join("\n");
}
function history(all, current) {
  if (!all.length) return false;
  const columns = [["draw", "Page drawn"], ["jump", "Jump"], ["index", "Pages read"], ["search", "Search"], ["thumbs", "Small pictures"], ["scroll", "Scrolling"]];
  const short = { "pages a second": "/s", "a second": "/s", "frames a second": "/s" };
  return el("section", { className: "speedtest-past" }, el("h2", { textContent: "Earlier results" }), el("div", { className: "speedtest-table" }, el("table", {},
    el("thead", {}, el("tr", {}, ...["When", "PDF", ...columns.map(([, label]) => label)].map((text) => el("th", { scope: "col", textContent: text })))),
    el("tbody", {}, ...all.map((run) => el("tr", { className: run.t === current?.t ? "on" : "" }, el("td", {}, el("button", { type: "button", title: "Show this result", textContent: date(run.t), onclick: () => show(run, all) })), el("td", { title: run.name, textContent: `${run.name.length > 28 ? `${run.name.slice(0, 27)}…` : run.name} (${run.pages.toLocaleString("en")} p.)` }),
      ...columns.map(([id]) => { const one = run.results.find((r) => r.id === id); const [value, unit] = one ? shown(one) : ["–", ""]; return el("td", { textContent: `${value}${short[unit] ? ` ${short[unit]}` : unit ? ` ${unit}` : ""}` }); })))))),
    button("Delete the earlier results", async () => { if (await confirmBox("Delete the earlier results?", "All saved results of the speed test will be gone.", "Delete", true)) { await db.clear(SPACE); layer?.root.querySelector(".speedtest-past")?.remove(); } }));
}
