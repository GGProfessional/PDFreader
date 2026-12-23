// Looks for bugs between features: every command one after another, tabs that open and close while things run, combinations, and memory.
// Usage: node test/together.check.mjs [--dir dist] [--port 5412] [--part 1..8] [--only text] [--verbose]
//   1 every command on a document   2 shuffled, saying yes to every window   3 in split view   4 in the library, and closing the document while each runs
//   5 more of these   6 tabs that come and go   7 combinations, undo and reload   8 memory (1000 pages, opened and closed 10 times)
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName } from "@cantoo/pdf-lib";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const only = option("--only", ""), verbose = process.argv.includes("--verbose");
const folder = mkdtempSync(join(tmpdir(), "folio-together-"));
const file = (name, data) => { const path = join(folder, name); writeFileSync(path, data); return path; };
const mix = file("mixed.pdf", await mixed()), report12 = file("report-12.pdf", await report(12));
// The last three are what PDF.js logs when a tab closes while its first pages are being drawn.
const KNOWN = /Warning: (Indexing all PDF objects|Invalid|XRef)|willReadFrequently|GPU stall|GL Driver Message|AudioContext|offsetParent is not set|Unable to get page.*(Transport destroyed|The PDF was closed)|renderView: Error: pdfPage is not loaded/;
let failed = 0;
const say = (good, name, detail = "") => { if (!good) failed++; console.log(`${good ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`); };
const must = (value, message) => { if (!value) throw new Error(message); };
const same = (a, b, what) => must(JSON.stringify(a) === JSON.stringify(b), `${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);
/** The same shuffled order every time. */
function shuffle(list, seed) {
  const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** What is still open on screen. Runs in the page. */
const inPage = () => {
  window.together = {
    shown: () => [...document.querySelectorAll("dialog[open]")].map((n) => `dialog “${n.getAttribute("aria-label")}”`)
      .concat([...document.querySelectorAll(".overlay")].map((n) => `overlay “${n.getAttribute("aria-label")}”`))
      .concat(document.getElementById("menu").hidden ? [] : ["menu"]),
    left() {
      const { shown } = this, list = shown();
      if (!document.getElementById("pop").hidden) list.push("the small toolbar");
      if (folio.activeTool()) list.push(`tool ${folio.activeTool()}`);
      if (document.querySelector(".working")) list.push(`working “${document.querySelector(".working strong").textContent}”`);
      return list;
    },
    done: true,
    pause: (ms) => new Promise((next) => setTimeout(next, ms)),
    /** Runs a command until it is finished or shows something. */
    async start(id) {
      const mine = (this.run = {});
      this.done = false;
      const item = folio.getCommand(id), end = performance.now() + 2500;
      const before = item.checked ? !!item.checked() : null;
      Promise.resolve(folio.runCommand(id)).finally(() => { if (this.run === mine) this.done = true; });
      await this.pause(15);
      while (!this.done && !this.shown().length && performance.now() < end) await this.pause(15);
      if (this.shown().length) await this.pause(60); // what it loads must be able to finish, too
      return { before, shown: this.shown() };
    },
    async finish() {
      const end = performance.now() + 6000;
      while (performance.now() < end) {
        document.querySelector(".working button")?.click();
        if (this.shown().length || (this.done && !document.querySelector(".working"))) break;
        await this.pause(20);
      }
      return { done: this.done, left: this.left(), more: this.shown().length > 0 };
    },
  };
};

async function session(run) {
  const b = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5412")) });
  await b.context.addInitScript(inPage);
  await b.page.evaluate(inPage);
  b.fresh = () => b.errors.splice(0).filter((text) => !KNOWN.test(text));
  b.check = async (name, job) => {
    if (only && !name.includes(only)) return;
    const start = Date.now();
    let problem = null, note;
    try { note = await job(); } catch (error) { problem = error.message.split("\n").slice(0, 3).join(" | "); await b.page.screenshot({ path: join(folder, `failed-${failed}.png`) }).catch(() => {}); }
    const errors = b.fresh();
    if (errors.length) problem = [problem, `page errors: ${[...new Set(errors)].slice(0, 5).join(" || ")}`].filter(Boolean).join("; ");
    say(!problem, name, problem ?? [note, `${((Date.now() - start) / 1000).toFixed(1)} s`].filter(Boolean).join(", "));
  };
  try { await run(b); } finally { await b.close(); }
}

/* Commands that choose one of several things, or offer a menu: running them again does not switch back. */
const CHOICES = /^(theme-|reading-tint-|reading-layout-|toggle-split$)/;
/** Runs the commands one after another; `reset` brings back the documents before each one. accept: say yes to windows, instead of closing them. */
async function sweep(b, name, ids, reset, { accept = false } = {}) {
  const { page, fresh } = b, start = Date.now();
  const problems = [];
  let ran = 0;
  for (const id of ids) {
    if (only && !id.includes(only)) continue;
    const t = Date.now(), bad = [];
    try {
      await reset(id);
      if (!(await page.evaluate((name) => { const { when } = folio.getCommand(name); return when === "doc" ? !!folio.app.tab : typeof when !== "function" || !!when(); }, id))) continue;
      ran++;
      let info = await page.evaluate((name) => together.start(name), id), end;
      const close = async () => {
        if (accept && info.shown.some((text) => text.startsWith("dialog"))) {
          await page.evaluate(() => { const all = [...document.querySelectorAll("dialog[open]")]; (all.at(-1).querySelector("footer .primary") ?? all.at(-1).querySelector("footer button"))?.click(); });
          await page.evaluate(async () => { for (let i = 0; i < 150; i++) { await together.pause(20); if (!document.querySelector(".working") && (together.done || i > 25)) return; } });
        }
        for (let i = 0; i < 8; i++) {
          if (i || info.shown.length || await page.evaluate(() => together.left().length > 0)) await page.keyboard.press("Escape");
          end = await page.evaluate(() => together.finish());
          if (!end.more && end.done && !end.left.length) break;
        }
        if (!end.done) bad.push("did not finish");
        if (end.left.length) bad.push(`left open: ${end.left.join(", ")}`);
      };
      await close();
      if (info.before !== null && !CHOICES.test(id) && await page.evaluate((name) => !!folio.getCommand(name).checked(), id) !== info.before) {
        const { before } = info;
        info = await page.evaluate((name) => together.start(name), id);
        await close();
        if (await page.evaluate((name) => !!folio.getCommand(name).checked(), id) !== before) bad.push("does not switch back");
      }
    } catch (error) { bad.push(error.message.split("\n")[0]); }
    const errors = fresh();
    if (errors.length) bad.push(`page errors: ${[...new Set(errors)].slice(0, 3).join(" || ")}`);
    if (bad.length) { problems.push(id); say(false, `${name}: ${id}`, bad.join("; ")); await page.screenshot({ path: join(folder, `${name.replace(/\W+/g, "-")}-${id}.png`) }).catch(() => {}); await page.evaluate(() => { document.querySelectorAll("dialog[open]").forEach((n) => n.close()); document.querySelectorAll(".overlay header button").forEach((n) => n.click()); folio.closeMenu(); if (folio.activeTool()) folio.setTool(null); }).catch(() => {}); }
    if (verbose) console.log(`     ${id} ${Date.now() - t} ms`);
  }
  await page.waitForTimeout(400);
  const late = fresh();
  if (late.length) say(false, `${name}: afterwards`, [...new Set(late)].slice(0, 5).join(" || "));
  if (!only) await b.check(`${name}: the reader still works afterwards`, async () => { await reset(""); await still(page); });
  if (!only) must(ran > 40, `only ${ran} commands ran`);
  if (!problems.length) say(true, `${name}: ${ran} commands`, `${((Date.now() - start) / 1000).toFixed(1)} s`);
}
/** The reader can be used: nothing covers the page, text can be selected and searched. */
async function still(page) {
  if (!(await page.evaluate(() => !!folio.app.tab))) return;
  await page.evaluate(() => { const { view } = folio.app; for (const side of ["left", "right"]) folio.closePanel(side); folio.runCommand("reading-layout-single"); view.viewer.pagesRotation = 0; view.setZoom("page-width"); view.goTo(1); document.body.classList.remove("zen"); });
  const span = page.locator('.view-box:not([data-slot=none]) .page[data-page-number="1"] .textLayer span', { hasText: "Lantern" }).first();
  await span.waitFor();
  await page.waitForTimeout(500);
  await span.dblclick();
  await page.waitForFunction(() => folio.currentSelection()?.text.length > 2 && !document.getElementById("pop").hidden, null, { timeout: 4000 }).catch(() => { throw new Error("text cannot be selected with the mouse"); });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+f"); await page.keyboard.type("lantern");
  await page.waitForFunction(() => folio.found.hits.length > 1, null, { timeout: 4000 }).catch(() => { throw new Error("the search finds nothing"); });
  await page.keyboard.press("Escape");
  same(await page.evaluate(() => [folio.found.query, document.getElementById("find").hidden, together.left()]), ["", true, []], "after Esc");
}
/** Closes every tab but those of the files, and shows them the way they were. */
const keep = (b, paths, split = false) => async () => {
  const { page, open } = b;
  const names = paths.map((path) => path.split(/[\\/]/).at(-1));
  const missing = await page.evaluate(async ({ names, split }) => {
    const { app } = folio, stay = new Set();
    for (const name of names) { const tab = app.tabs.find((tab) => tab.doc.name === name && !stay.has(tab)); if (tab) stay.add(tab); }
    for (const tab of [...app.tabs]) if (!stay.has(tab)) await folio.closeTab(tab);
    if (stay.size < names.length) return true;
    const [first, second] = [...stay];
    if (app.tab !== first) folio.showTab(first);
    if ((app.split ?? null) !== (split ? second : null)) folio.splitWith(split ? second : null);
    return false;
  }, { names, split });
  if (!missing) return;
  await open(...paths);
  await page.evaluate(({ name, other }) => { const tab = (n) => folio.app.tabs.find((t) => t.doc.name === n); folio.showTab(tab(name)); if (other) folio.splitWith(tab(other)); }, { name: names[0], other: split && names[1] });
};
const toClose = async (page) => (await every(page)).filter((id) => !/^(theme-|page-|scroll-|zoom-|reading-tint-|fit-|reopen-tab$|guide-sample$)/.test(id)); // the last two open a tab
const every = (page) => page.evaluate(() => folio.commands().map(({ id }) => id));

/** Starts each command and closes its document a moment later. */
async function closing(b, ids, waits) {
  const { page, fresh, open } = b, start = Date.now();
  let bad = 0, ran = 0;
  await open(mix);
  for (const [i, id] of ids.entries()) {
    if (only && !id.includes(only)) continue;
    const wait = waits[i % waits.length];
    let problem = "";
    try {
      const left = await page.evaluate(async ({ id, wait }) => {
        const { app } = folio;
        if (!app.tab) await folio.openFile(window.kept); else window.kept ??= app.doc.source;
        await app.view.firstPage;
        together.start(id);
        await together.pause(wait);
        while (app.tabs.length) await folio.closeTab(app.tabs[0]);
        await together.pause(20);
        return app.tabs.some((tab) => tab.doc.source === window.kept); // the result of a tool may open
      }, { id, wait });
      if (left) problem = "a tab came back";
      ran++;
      let end;
      for (let k = 0; k < 8; k++) { end = await page.evaluate(() => together.finish()); if (!end.more && !end.left.length) break; await page.keyboard.press("Escape"); }
      if (!end.done) problem += " did not finish";
      if (end.left.length) problem += ` left open: ${end.left.join(", ")}`;
      const toast = await page.evaluate(() => { const text = [...document.querySelectorAll(".toast")].map((n) => n.textContent).find((t) => t.includes("did not work")); document.getElementById("toasts").replaceChildren(); return text; });
      if (toast) problem += ` message: ${toast}`;
    } catch (error) { problem += error.message.split("\n")[0]; }
    const errors = fresh();
    if (errors.length) problem += ` page errors: ${[...new Set(errors)].slice(0, 3).join(" || ")}`;
    if (problem) { bad++; say(false, `closed after ${wait} ms: ${id}`, problem); }
  }
  await page.waitForTimeout(500);
  const late = fresh();
  if (late.length) say(false, "closed while running: afterwards", [...new Set(late)].slice(0, 5).join(" || "));
  if (!bad) say(true, `the document closes while a command runs: ${ran} commands`, `${((Date.now() - start) / 1000).toFixed(1)} s`);
}

/** Selects a word on a page with the mouse. */
async function pickWord(page, n, text, word) {
  await page.evaluate((k) => folio.app.view.goTo(k), n);
  const span = page.locator(`.view-box:is([data-slot=full], [data-slot=first]) .page[data-page-number="${n}"] .textLayer span:not(:has(span))`, { hasText: text }).first();
  await span.waitFor();
  await page.waitForTimeout(250);
  const at = await span.evaluate((node, word) => { const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); for (let t; (t = walk.nextNode());) { const i = t.data.indexOf(word); if (i < 0) continue; const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + word.length); const b = r.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; } return null; }, word);
  must(at, `“${word}” is not on page ${n}`);
  await page.mouse.dblclick(...at);
  await page.waitForFunction((w) => folio.currentSelection()?.text.includes(w), word, { timeout: 4000 });
}
const notes = (page) => page.evaluate(() => folio.app.doc.saved.annotations.map((a) => a.type));
const alone = async (b, ...paths) => { await b.page.evaluate(async () => { while (folio.app.tabs.length) await folio.closeTab(folio.app.tabs[0]); }); await b.open(...paths); };
const settled = (page) => page.waitForFunction(() => together.done && !together.left().length, null, { timeout: 15000 });
/** The annotations that are written in a PDF, by kind, without links and form fields. */
async function written(bytes) {
  const pdf = await PDFDocument.load(bytes), kinds = [];
  for (const sheet of pdf.getPages()) for (const ref of sheet.node.Annots()?.asArray() ?? []) kinds.push(pdf.context.lookup(ref).get(PDFName.of("Subtype")).asString().slice(1));
  return kinds.filter((kind) => !["Link", "Widget", "Popup"].includes(kind)).sort();
}
const bytesOf = async (page) => Buffer.from(await page.evaluate(async () => { const bytes = await folio.app.doc.bytes(); let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); }), "base64");
async function download(page, action) { const [item] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), action()]); const path = join(folder, `${Date.now()} ${item.suggestedFilename()}`); await item.saveAs(path); return path; }
/** How many dots of a picture have a colour. */
const COUNT = `window.dots = (canvas, [r, g, b]) => { const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height); let n = 0; for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 14) n++; return n; }`;

async function combinations(b) {
  const { page, open, check } = b;
  const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
  const dialog = page.locator("dialog[open]").last();
  await page.evaluate(COUNT);
  await open(mix);

  await check("highlight, dark pages, search, zoom and rotation fit together", async () => {
    await pickWord(page, 1, "A lantern moved", "lantern");
    await page.keyboard.press("h");
    await page.waitForFunction(() => folio.app.doc.saved.annotations.length === 1);
    await run("reading-tint-dark");
    await page.keyboard.press("Control+f"); await page.keyboard.type("lantern");
    await page.waitForFunction(() => folio.found.hits.length > 3);
    for (const zoom of ["0.6", "1", "2.3"]) for (let turn = 0; turn < 4; turn++) {
      await page.evaluate((z) => { folio.app.view.setZoom(z); folio.app.view.goTo(1); }, zoom);
      await page.waitForFunction(() => { const { app } = folio, p = app.view.pageView(1); return p.renderingState === 3 && p.div.querySelector(".textLayer:not([hidden]) .highlight") && p.div.querySelector(".layer-markup-below svg, [data-layer^=markup] svg"); }, null, { timeout: 8000 });
      await page.waitForTimeout(150);
      const off = await page.evaluate(() => {
        const { app } = folio, a = app.doc.saved.annotations[0], want = app.view.screenRect(1, a.rects[0]), div = app.view.pageView(1).div;
        const near = (r) => Math.max(Math.abs(r.left - want.left), Math.abs(r.right - want.right), Math.abs(r.top - want.top), Math.abs(r.bottom - want.bottom));
        const shape = [...div.querySelectorAll("[data-layer^=markup] svg :is(rect, path, polygon)")].map((n) => near(n.getBoundingClientRect())), hit = [...div.querySelectorAll(".textLayer .highlight")].map((n) => near(n.getBoundingClientRect()));
        return { shape: Math.min(...shape), hit: Math.min(...hit), size: Math.max(want.width, want.height), count: folio.found.hits.length };
      });
      must(off.shape < 3 && off.hit < off.size * 0.2 + 3, `zoom ${zoom}, turned ${turn * 90}: ${JSON.stringify(off)}`);
      await run("rotate"); await page.waitForTimeout(60);
    }
    await page.keyboard.press("Escape"); await run("reading-tint-original");
    same(await notes(page), ["highlight"], "annotations");
  });

  await check("undo and redo across features", async () => {
    await alone(b, report12);
    const state = () => page.evaluate(() => { const { marks, annotations } = folio.app.doc.saved; return JSON.stringify([marks.map((m) => [m.page, m.title]), annotations.map(({ modified, ...a }) => a)]); });
    const empty = await state();
    await pickWord(page, 1, "Harbour Report", "Harbour"); await page.keyboard.press("h"); await page.waitForFunction(() => folio.app.doc.saved.annotations.length === 1);
    await page.keyboard.press("b"); await page.waitForFunction(() => folio.app.doc.saved.marks.length === 1);
    await pickWord(page, 2, "2. Chapter", "Chapter"); await page.keyboard.press("u"); await page.waitForFunction(() => folio.app.doc.saved.annotations.length === 2);
    await run("markup-date-stamp"); await page.waitForFunction(() => folio.app.doc.saved.annotations.length === 3 || folio.activeTool(), null, { timeout: 4000 });
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await page.keyboard.press("b"); await page.waitForFunction(() => folio.app.doc.saved.marks.length === 2);
    const full = await state(), steps = await page.evaluate(() => folio.app.doc.history.past.length);
    must(steps >= 4, `${steps} steps`);
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < steps; i++) await page.keyboard.press("Control+z");
      same(await state(), empty, "after undo");
      must(!(await page.evaluate(() => folio.app.doc.history.canUndo)), "more to undo");
      for (let i = 0; i < steps; i++) await page.keyboard.press("Control+y");
      same(await state(), full, "after redo");
    }
    return `${steps} steps`;
  });

  await check("each PDF tool takes the annotations along once", async () => {
    await alone(b, mix);
    await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations = [
      { id: "h1", page: 1, type: "highlight", color: "#ffd84d", opacity: 0.5, width: 1, comment: "a comment", tags: [], created: 1, modified: 1, rects: [[60, 755, 330, 785]], text: "Annual Lantern Study" },
      { id: "r1", page: 1, type: "rect", color: "#d02090", opacity: 0.5, width: 20, comment: "", tags: [], created: 1, modified: 1, rect: [100, 200, 300, 400] }]; doc.changed("annotations"); });
    const once = await page.evaluate(async () => { const { doc } = folio.app; const copy = await folio.loadPdf(await folio.exportPdf(doc)); const canvas = await folio.renderPage({ pdf: copy }, 1, { scale: 1.5 }); const at = [...canvas.getContext("2d").getImageData(100 * 1.5, Math.round((842 - 300) * 1.5), 1, 1).data].slice(0, 3); const n = dots(canvas, at); await copy.destroy(); return { at, n, share: n / canvas.width / canvas.height }; });
    must(once.n > 5000 && once.at[1] > 60, `the frame is not in the copy: ${JSON.stringify(once)}`);
    const answers = {
      reverse: [], rotate: [["Pages", "1"]], delete: [["Pages to delete", "2"]], extract: [["Pages", "1-3"]], watermark: [["Text", "DRAFT"]], numbers: [], header: [["Top left", "x"]], bates: [], "crop-margins": [["Left (mm)", "5"]], resize: [],
      details: [["Title", "New"]], lock: [["Password", "abc"], ["Password again", "abc"]], repair: [], "per-sheet": null, booklet: null,
    };
    const seen = {};
    for (const [tool, fields] of Object.entries(answers)) {
      await page.evaluate(() => folio.showTab(folio.app.tabs.find((t) => t.doc.name === "mixed.pdf")));
      const before = await page.evaluate(() => folio.app.doc.id);
      await page.evaluate((id) => { together.start(id); }, `tools-${tool}`);
      const made = () => page.waitForFunction((id) => folio.app.doc && folio.app.doc.id !== id && folio.app.doc.openTime, before, { timeout: 8000 });
      await page.waitForFunction((id) => document.querySelector("dialog[open]") || folio.app.doc?.id !== id, before, { timeout: 8000 });
      if (await dialog.count()) {
        for (const [label, value] of fields ?? []) await dialog.locator(".field", { has: page.locator(`.label:text-is("${label}")`) }).locator("input, textarea").first().fill(value);
        await dialog.locator("footer .primary").click();
      }
      await made().catch(async () => { throw new Error(`${tool} made no new PDF: ${await dialog.innerText({ timeout: 300 }).catch(() => "")}`); });
      const got = await page.evaluate(async (at) => { const { doc } = folio.app; let most = 0; for (let n = 1; n <= doc.pages; n++) most = Math.max(most, dots(await folio.renderPage(doc, n, { scale: 1.5 }), at)); return { most, saved: doc.saved.annotations.length }; }, once.at);
      const inFile = tool === "lock" ? ["Highlight", "Square"] : await written(await bytesOf(page));
      seen[tool] = [inFile.length, Math.round((got.most / once.n) * 100)];
      if (fields) must(inFile.join() === "Highlight,Square" && got.saved === 0 && got.most > once.n * 0.5, `${tool}: in the file ${inFile.join() || "none"}, in the app ${got.saved}, colour ${got.most} of ${once.n}`);
      else must((inFile.length === 0 || inFile.length === 2) && got.saved === 0 && got.most > once.n * 0.1, `${tool}: in the file ${inFile.join() || "none"}, in the app ${got.saved}, colour ${got.most} of ${once.n}`);
      await page.evaluate(() => folio.closeTab());
    }
    same(await notes(page), ["highlight", "rect"], "the original");
    return `${Object.keys(seen).length} tools`;
  });

  await check("print with annotations, twice", async () => {
    await page.evaluate(() => { window.printed = []; window.print = () => { printed.push([...document.querySelectorAll("#print-area img")].map((img) => { const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d").drawImage(img, 0, 0); return dots(c, [231, 143, 199]); })); window.dispatchEvent(new Event("afterprint")); }; });
    for (const marks of [true, false]) {
      await run("print"); await dialog.locator(".field.checkbox", { hasText: "With annotations" }).locator("input").setChecked(marks);
      await dialog.locator("footer .primary").click();
      await page.waitForFunction((n) => printed.length === n, marks ? 1 : 2, { timeout: 15000 });
    }
    const [on, off] = await page.evaluate(() => printed);
    must(on.length === 4 && off.length === 4 && on[0] > 5000 && off[0] < 500 && on.slice(1).every((n) => n < 500), JSON.stringify([on, off]));
    await page.waitForFunction(() => !document.querySelector("#print-area img"), null, { timeout: 4000 });
  });

  await check("save a copy, open it, mark it again, save again", async () => {
    const first = await download(page, () => run("save-copy"));
    same(await written(readFileSync(first)), ["Highlight", "Square"], "first copy");
    await alone(b, first);
    same(await notes(page), [], "nothing is imported by itself");
    await pickWord(page, 1, "A lantern moved", "lantern"); await page.keyboard.press("h"); await page.waitForFunction(() => folio.app.doc.saved.annotations.length === 1);
    const second = await download(page, () => run("save-copy"));
    same(await written(readFileSync(second)), ["Highlight", "Highlight", "Square"], "second copy");
  });

  await check("a selection becomes a note, a card and a highlight", async () => {
    await alone(b, report12);
    await pickWord(page, 3, "3. Chapter", "Chapter");
    await page.locator("#pop").getByRole("button", { name: "Add to notes" }).click();
    await page.waitForFunction(() => [...document.querySelectorAll("#dock-right textarea")].some((n) => n.value.includes("Chapter")), null, { timeout: 5000 });
    await pickWord(page, 3, "3. Chapter", "Chapter");
    await page.locator("#pop").getByRole("button", { name: "More for this text" }).click();
    await page.locator("#menu button", { hasText: "Make a flashcard" }).click();
    await dialog.waitFor(); must((await dialog.locator("textarea, input").evaluateAll((list) => list.map((n) => n.value).join())).includes("Chapter"), "the card is empty");
    await page.keyboard.press("Escape"); await page.waitForFunction(() => !together.shown().length);
    await pickWord(page, 3, "3. Chapter", "Chapter"); await page.keyboard.press("h");
    await page.waitForFunction(() => folio.app.doc.saved.annotations.at(-1)?.page === 3);
    await page.evaluate(() => folio.closePanel("right"));
  });

  await check("workspaces and split view", async () => {
    await alone(b, mix, report12);
    await page.evaluate(() => { const { app } = folio; app.view.goTo(7); folio.splitWith(app.tabs.find((t) => t !== app.tab)); });
    await page.waitForTimeout(700);
    await run("workspace-save"); await dialog.locator("input").first().fill("Pair"); await dialog.locator("footer .primary").click();
    await page.waitForFunction(() => !document.querySelector("dialog"));
    await page.evaluate(async () => { while (folio.app.tabs.length) await folio.closeTab(folio.app.tabs[0]); });
    await run("workspace-open"); await page.locator("#menu button", { hasText: "Pair" }).click();
    await page.waitForFunction(() => folio.app.tabs.length === 2 && folio.app.tabs.every((t) => t.doc.openTime || t !== folio.app.tab));
    same(await page.evaluate(() => folio.app.tabs.map((t) => `${t.doc.name} ${t.view.page}`).sort()), ["mixed.pdf 1", "report-12.pdf 7"], "tabs");
    await page.evaluate(() => { const { app } = folio; folio.splitWith(app.tabs.find((t) => t !== app.tab)); });
    await run("workspace-open"); await page.locator("#menu button", { hasText: "Pair" }).click(); // again, while it is open
    await page.waitForTimeout(500);
    same(await page.evaluate(() => folio.app.tabs.length), 2, "tabs after opening it twice");
  });

  await check("a reload in the middle keeps everything", async () => {
    await page.evaluate(() => { const tab = folio.app.tabs.find((t) => t.doc.name === "mixed.pdf"); folio.showTab(tab); folio.splitWith(null); });
    await page.locator('.page[data-page-number="1"] .textLayer span').first().waitFor();
    await run("markup-ink");
    await page.waitForFunction(() => folio.activeTool());
    const box = await page.locator('.view-box[data-slot=full] .page[data-page-number="1"]').boundingBox();
    await page.mouse.move(box.x + 100, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 180, box.y + 340, { steps: 5 }); await page.mouse.up();
    await page.waitForFunction(() => folio.app.doc.saved.annotations.at(-1)?.type === "ink");
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await page.keyboard.press("b");
    await page.waitForFunction(() => folio.app.doc.saved.marks.length === 1);
    await run("find"); await run("tools-rotate"); // a window and a search are open when the page goes away
    await dialog.waitFor();
    const all = () => page.evaluate(async () => { const out = {}; for (const space of ["docs", "notes", "library-lists", "study-cards"]) for (const [key, value] of await folio.db.all(space)) { const { seen, hash, page, scale, ...rest } = value; out[`${space}/${key}`] = JSON.stringify(Array.isArray(value) ? value : rest); } return out; });
    const live = await page.evaluate(() => folio.app.tabs.map((t) => [t.doc.name, t.view.page, JSON.stringify([t.doc.saved.marks, t.doc.saved.annotations])]));
    await page.evaluate(() => folio.flush()); // the desktop app does this before it closes
    const kept = await all();
    await page.reload(); await page.waitForSelector("html[data-ready=true]");
    await page.waitForFunction((n) => folio.app.tabs.length === n, live.length);
    same(await page.evaluate(() => folio.app.tabs.map((t) => [t.doc.name, t.view.page, JSON.stringify([t.doc.saved.marks, t.doc.saved.annotations])]).sort()), live.sort(), "tabs, bookmarks and annotations");
    same(await all(), kept, "everything that is stored");
    same(await page.evaluate(() => together.left()), [], "left open");
  });
}

/** Tabs open, change, split and close quickly while something runs. */
async function tabs(b) {
  const { page, open, check } = b;
  await open(mix, report12);
  await page.evaluate(() => { window.files = folio.app.tabs.map((tab) => tab.doc.source); });
  const start = page.workers().length;
  await check("a tab in the background opens on its page, and pages are right after a quick change", async () => {
    await page.evaluate(async () => { for (const tab of [...folio.app.tabs]) await folio.closeTab(tab); await folio.openFile(files[0]); await folio.openFile(files[1], { background: true, page: 9 }); });
    await page.waitForTimeout(500);
    same(await page.evaluate(() => { folio.showTab(folio.app.tabs[1]); return folio.app.view.page; }), 9, "page");
    await page.waitForTimeout(300);
    same(await page.evaluate(async () => { await folio.closeTab(); await folio.openFile(files[1]); return folio.app.view.pagesReady.then(() => folio.app.view.page); }), 9, "page after opening it again at once");
  });
  for (const id of ["scan-recognise-all", "study-summary", "reading-aloud", "save-copy", "play-galaxy", "tools-compress", "print", "play-book", "study-map", "tools-images", "panel-pages"]) await check(`tabs come and go during ${id}`, async () => {
    await page.evaluate(async (id) => {
      const { app } = folio, { pause } = together;
      const all = () => Promise.all(files.map((f) => folio.openFile(f, { background: true })));
      await all();
      folio.showTab(app.tabs[0]);
      together.start(id);
      for (let round = 0; round < 4; round++) {
        await pause(25);
        folio.showTab(app.tabs[(round + 1) % app.tabs.length]); folio.showTab(app.tabs[0]);
        const extra = folio.duplicateTab(app.tab, { background: true }); folio.splitWith(extra);
        await pause(20);
        app.view?.rotate(90); app.view?.zoom(1);
        await folio.closeTab(app.tabs[0]);
        folio.showTab(null);
        await all();
        folio.showTab(app.tabs.at(-1));
        folio.closeTab(app.tabs.at(-1)); folio.closeTab(app.tabs.at(-1)); // both at once
        folio.runCommand("reopen-tab"); // while it closes
        await all();
      }
    }, id);
    for (let i = 0, end; i < 10; i++) { end = await page.evaluate(() => together.finish()); if (end.done && !end.left.length) break; must(i < 9, `left open: ${end.left.join(", ")}${end.done ? "" : ", did not finish"}`); await page.keyboard.press("Escape"); }
    if (await page.evaluate(() => folio.getCommand("reading-aloud").checked())) await page.evaluate(() => folio.runCommand("reading-aloud"));
    const state = await page.evaluate(() => ({ tabs: folio.app.tabs.length, docs: folio.app.docs.size, shown: document.querySelectorAll("#tabs .tab").length, views: document.querySelectorAll(".view-box").length, selected: document.querySelectorAll("#tabs [aria-selected=true]").length, closed: folio.app.tabs.some((t) => t.doc.closed || t.view.closed) }));
    must(state.tabs === state.shown && state.tabs === state.views && state.docs <= 2 && !state.closed && state.selected === (state.tabs ? 1 : 0), JSON.stringify(state));
    const words = await page.evaluate(async () => { await folio.app.docs.values().next().value?.pdf.getPage(1); for (const tab of folio.app.tabs) { folio.showTab(tab); await tab.view.firstPage; } return folio.app.tabs.length; });
    must(words > 0, "no tab is left");
  });
  await check("no workers are left over", async () => {
    await page.evaluate(async () => { while (folio.app.tabs.length > 2) await folio.closeTab(folio.app.tabs[2]); });
    // Two for each open file, two that wait for the next one, and one of the study tools.
    const most = 2 * await page.evaluate(() => folio.app.docs.size) + 3;
    let now; for (let i = 0; i < 30; i++) { now = page.workers().length; if (now <= most) break; await page.waitForTimeout(300); }
    must(now <= most, `${now} workers, ${start} at the start: ${page.workers().map((w) => w.url().split("/").at(-1)).join(", ")}`);
    return `${now}, ${start} at the start`;
  });
}

/** Opens and closes a file with 1000 pages many times. */
async function memory(b) {
  const ROUNDS = Number(option("--rounds", "10"));
  const { page, open, check, context } = b;
  const big = file("report-1000.pdf", await report(1000));
  const cdp = await context.newCDPSession(page);
  const measure = async () => { await page.waitForTimeout(700); for (let i = 0; i < 3; i++) await cdp.send("HeapProfiler.collectGarbage"); const [{ usedSize }, counts] = [await cdp.send("Runtime.getHeapUsage"), await cdp.send("Memory.getDOMCounters")]; return { mb: Math.round(usedSize / 1e5) / 10, nodes: counts.nodes, listeners: counts.jsEventListeners, workers: page.workers().length }; };
  await check("memory after a file with 1000 pages was opened and closed 10 times", async () => {
    let first = null;
    const list = [];
    for (let i = 0; i < ROUNDS + 1; i++) {
      await open(big);
      await page.evaluate(async (i) => { const { app } = folio; app.view.goTo(1 + ((i * 97) % 1000)); await together.pause(150); if (i % 3 !== 1) for (let k = 0; k < 100 && !app.doc.index.complete; k++) await together.pause(100); await folio.closeTab(); }, i);
      if (!i || i % 5 === 0) { const now = await measure(); list.push(now); first ??= now; }
    }
    const last = list.at(-1), text = list.map((m) => `${m.mb} MB, ${m.nodes} nodes, ${m.listeners} listeners, ${m.workers} workers`).join("; ");
    // The first time fills some caches. After that it must not grow.
    must(last.mb < list[1].mb + 6 && last.mb < first.mb + 25 && last.workers <= first.workers && last.nodes < first.nodes + 1500 && last.listeners < first.listeners + 100, text);
    return text;
  });
}

const parts = {
  1: () => session(async (b) => { await b.open(mix); await sweep(b, "on a document", await every(b.page), keep(b, [mix])); }),
  2: () => session(async (b) => { await b.open(mix); await sweep(b, "shuffled, saying yes", shuffle(await every(b.page), 20261223), keep(b, [mix]), { accept: true }); }),
  3: () => session(async (b) => { await b.open(mix, report12); await sweep(b, "in split view", await every(b.page), keep(b, [mix, report12], true)); }),
  4: () => session(async (b) => {
    await b.page.waitForTimeout(500);
    await sweep(b, "in the library", await every(b.page), async () => { await b.page.evaluate(async () => { while (folio.app.tabs.length) await folio.closeTab(folio.app.tabs[0]); if (folio.app.tab) folio.showTab(null); }); });
    await closing(b, (await toClose(b.page)).filter((_, i) => i % 2 === 0), [0, 30, 120]);
  }),
  5: () => session(async (b) => closing(b, (await toClose(b.page)).filter((_, i) => i % 2), [0, 30, 120])),
  6: () => session(tabs),
  7: () => session(combinations),
  8: () => session(memory),
};

const part = option("--part", "");
for (const [name, run] of Object.entries(parts)) if (!part || part === name) { console.log(`Part ${name}`); try { await run(); } catch (error) { say(false, `part ${name}`, error.stack); } }
console.log(failed ? `${failed} failed (${folder})` : "All checks passed.");
process.exit(failed ? 1 : 0);
