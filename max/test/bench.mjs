/*
 * Compares Folio Max with the minimal Folio 1.0 on this computer: same Electron, same files, same conditions, fresh data for every run.
 * Usage: node test/bench.mjs <folder of Folio 1.0, built> [--runs 3] [--json file] [--skip-big] [--skip-tabs]
 * Folio Max runs as it is built, with every feature in it. FOLIO_DIST=<folder> measures another build.
 *
 * "Drawn" means that the page can be seen and its text can be selected. "Seen" means that there is a picture of the page.
 * Electron's sandbox does not run as root: use another account, such as `runuser -u nobody -- env HOME=/some/folder xvfb-run -a node test/bench.mjs ...`.
 */
import { closeSync, existsSync, openSync, readdirSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { randomFillSync } from "node:crypto";
import { join, resolve } from "node:path";
import { report } from "./fixtures.mjs";
import { launchApp, root, tempFolder } from "./helpers.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const runs = Number(option("--runs", "3")), folder = tempFolder();
const APPS = {
  "Folio 1.0": {
    folder: resolve(process.argv[2]), ready: () => document.readyState === "complete" && !!document.querySelector("#welcome-open")?.offsetHeight,
    name: "#doc-name", drawn: ".textLayer span", search: "#find-input", count: "#find-count", input: "#page-input", tabs: false,
  },
  "Folio Max": {
    folder: root, ready: () => document.documentElement.dataset.ready === "true",
    name: ".tab[aria-selected=true] span", drawn: ".view-box[data-slot=full] .textLayer span", search: "#find input", count: "#find output", input: "#page-input", tabs: true,
  },
};

const long = join(folder, "long.pdf"), short = join(folder, "short.pdf"), big = join(folder, "big.pdf");
writeFileSync(long, await report(1000));
writeFileSync(short, await report(12, "A short report"));

/** A scan-like file: 60 pages with an uncompressed picture of 5 MB each, and a line of text. */
function writeBig(path) {
  const file = openSync(path, "w"), offsets = [];
  let at = 0;
  const put = (data) => { at += writeSync(file, data); };
  const object = (n, ...parts) => { offsets[n] = at; put(`${n} 0 obj\n`); parts.forEach(put); put("\nendobj\n"); };
  const pages = 60, w = 1250, h = 1340, picture = Buffer.alloc(w * h * 3);
  put("%PDF-1.7\n");
  object(1, "<</Type/Catalog/Pages 2 0 R>>");
  object(2, `<</Type/Pages/Count ${pages}/Kids[${Array.from({ length: pages }, (_, i) => `${4 + i * 3} 0 R`).join(" ")}]>>`);
  object(3, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>");
  for (let i = 0; i < pages; i++) {
    const id = 4 + i * 3, body = `q 500 0 0 536 56 150 cm /Im Do Q BT /F1 16 Tf 60 740 Td (Scanned page ${i + 1}) Tj ET`;
    object(id, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>/XObject<</Im ${id + 2} 0 R>>>>/Contents ${id + 1} 0 R>>`);
    object(id + 1, `<</Length ${body.length}>>stream\n${body}\nendstream`);
    randomFillSync(picture);
    object(id + 2, `<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Length ${picture.length}>>stream\n`, picture, "\nendstream");
  }
  const start = at;
  put(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${offsets.length}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`);
  closeSync(file);
}

const features = existsSync(join(root, "src/features")) ? readdirSync(join(root, "src/features")).filter((name) => existsSync(join(root, "src/features", name, "index.js"))).length : "all";
const results = {};
const note = (what, name, ms) => ((results[what] ??= {})[name] ??= []).push(ms);
/** Resolves with the time at which a document is drawn. Checked in the page, on every frame. */
const drawn = (page, ui, name) => page.waitForFunction(([title, spans, want]) => document.querySelector(title)?.textContent.replace(/\.pdf$/, "") === want && document.querySelector(spans) && Date.now(), [ui.name, ui.drawn, name], { polling: "raf", timeout: 60_000 }).then((h) => h.jsonValue());
/** Resolves with the time at which the page can be seen: the page itself, or the picture that Folio Max keeps of it. */
const seen = (page) => page.waitForFunction(() => document.querySelector(".page canvas:not([hidden]), .last-look img") && Date.now(), null, { polling: "raf", timeout: 60_000 }).then((h) => h.jsonValue());
/** Scrolls for four seconds, like a person with a good mouse. Resolves with the time of the slowest frame in a hundred. */
const scroll = (page) => page.evaluate(() => new Promise((done) => {
  const box = document.querySelector(".view-box[data-slot=full]"), times = [];
  let last = 0;
  const step = (now) => { if (last) times.push(now - last); last = now; box.scrollTop += 60; if (times.length < 240) requestAnimationFrame(step); else done(times.sort((a, b) => a - b)[237]); };
  requestAnimationFrame(step);
}));
/** The memory of all processes of the app, in MB. */
const memory = (app) => app.evaluate(({ app: electron }) => electron.getAppMetrics().reduce((sum, { memory: { workingSetSize } }) => sum + workingSetSize, 0) / 1024);
/** Opens a file like a double-click in the file manager while the app runs. Resolves with the time it took. */
async function openWhileRunning(app, page, ui, path, name) {
  const started = await app.evaluate(({ app: electron }, file) => { const now = Date.now(); electron.emit("second-instance", {}, ["folio", file], "/"); return now; }, path);
  return (await drawn(page, ui, name)) - started;
}
/** Types a word in the search field and waits until the number of results stops changing. */
async function search(page, ui, word) {
  await page.keyboard.press("Control+f");
  return page.evaluate(([field, output, text]) => new Promise((done) => {
    const input = document.querySelector(field), count = document.querySelector(output);
    const started = performance.now();
    let last = started;
    let timer = setTimeout(() => done(null), 40_000);
    const watch = new MutationObserver(() => {
      last = performance.now();
      if (!/ of [\d,]+$/.test(count.textContent)) return;
      clearTimeout(timer);
      timer = setTimeout(() => { watch.disconnect(); done([last - started, count.textContent]); }, 1200);
    });
    watch.observe(count, { childList: true, characterData: true, subtree: true });
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }), [ui.search, ui.count, word]);
}

for (let run = 0; run < runs; run++) for (const [name, ui] of Object.entries(APPS)) {
  const data = tempFolder();
  let started = Date.now();
  let { app, page } = await launchApp(ui.folder, data, [], ui.ready);
  if (run === 0) console.log(name, await page.evaluate(() => navigator.userAgent.match(/Electron\S+/)[0]), ui.tabs ? `with ${features} groups of features` : "");
  await app.close(); // the first start fills the caches; people start an app many times
  started = Date.now();
  ({ app, page } = await launchApp(ui.folder, data, [], ui.ready));
  note("Start the app until it can be used", name, (await page.evaluate(() => Date.now())) - started);
  await page.waitForTimeout(700);
  note("Open a 1,000-page file", name, await openWhileRunning(app, page, ui, long, "long"));
  let found = await search(page, ui, "lantern");
  note("Search it right away, all results", name, found[0]);
  if (run === 0) console.log(name, "found", found[1]);
  note("Search for another word", name, (await search(page, ui, "harbour"))[0]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator(ui.drawn).first().evaluate(() => document.activeElement?.blur());
  const jump = Date.now();
  await page.keyboard.press("End");
  note("Jump to page 1,000", name, (await page.waitForFunction(() => document.querySelector('.page[data-page-number="1000"] .textLayer span') && Date.now(), null, { polling: "raf" }).then((h) => h.jsonValue())) - jump);
  await openWhileRunning(app, page, ui, short, "short");
  await page.waitForTimeout(500);
  if (ui.tabs) {
    const at = await page.evaluate(() => { const now = Date.now(); [...document.querySelectorAll(".tab")].find((tab) => tab.title === "long.pdf").click(); return now; });
    note("Go back to the other open file", name, (await drawn(page, ui, "long")) - at);
  } else note("Go back to the other open file", name, await openWhileRunning(app, page, ui, long, "long"));
  await page.waitForTimeout(500);
  await app.close();

  started = Date.now(); // a double-click on a known file with the app closed
  ({ app, page } = await launchApp(ui.folder, data, [long], ui.ready));
  const picture = seen(page), text = drawn(page, ui, "long");
  note("Start with a known 1,000-page file, until seen", name, (await picture) - started);
  note("Start with a known 1,000-page file, until drawn", name, (await text) - started);
  await page.waitForTimeout(400);
  found = await search(page, ui, "lantern");
  note("First search in a known file, all results", name, found[0]);
  await app.close();
}
if (!process.argv.includes("--skip-big")) {
  writeBig(big);
  for (let run = 0; run < runs; run++) for (const [name, ui] of Object.entries(APPS)) {
    const { app, page } = await launchApp(ui.folder, tempFolder(), [], ui.ready);
    await page.waitForTimeout(700);
    note("Open a 300 MB scan", name, await openWhileRunning(app, page, ui, big, "big"));
    await app.close();
  }
  unlinkSync(big);
}

/* Things that Folio 1.0 has no equal for */
const extra = {};
if (!process.argv.includes("--skip-tabs")) {
  const ui = APPS["Folio Max"], tabs = [];
  for (let i = 1; i <= 12; i++) { const path = join(folder, `tab-${i}.pdf`); writeFileSync(path, await report(12, `Report ${i}`)); tabs.push(path); }
  const { app, page } = await launchApp(ui.folder, tempFolder(), [], ui.ready);
  await openWhileRunning(app, page, ui, long, "long");
  await page.waitForTimeout(4000);
  extra["Scrolling, slowest frame in a hundred (ms)"] = await scroll(page);
  extra["Memory with one 1,000-page file open (MB)"] = await memory(app);
  for (const [i, path] of tabs.entries()) await openWhileRunning(app, page, ui, path, `tab-${i + 1}`);
  await page.waitForTimeout(3000);
  extra["Memory with 13 files open (MB)"] = await memory(app);
  await page.waitForTimeout(62_000);
  extra["The same after a minute (MB)"] = await memory(app);
  await app.close();
}

const median = (list) => { const sorted = [...list].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };
const rows = Object.entries(results).map(([what, times]) => { const [a, b] = Object.keys(APPS).map((name) => median(times[name])); return { what, old: Math.round(a * 10) / 10, max: Math.round(b * 10) / 10, faster: Math.round((a / b) * 10) / 10 }; });
console.log(`\n${"Median of " + runs + " runs, in ms".padEnd(24)}`.padEnd(52), "Folio 1.0  Folio Max  times faster");
for (const row of rows) console.log(row.what.padEnd(50), String(row.old).padStart(10), String(row.max).padStart(10), String(row.faster).padStart(10));
for (const [what, value] of Object.entries(extra)) console.log(what.padEnd(50), " ".repeat(10), value.toFixed(1).padStart(10));
if (option("--json")) writeFileSync(option("--json"), JSON.stringify({ runs, results, rows, extra }, null, 2));
