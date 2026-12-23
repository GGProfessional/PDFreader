// Checks the batch window, macros and opening rules in a browser. Everything that comes out is read again.
// Usage: node test/automate.check.mjs [--dir dist] [--port 5416] [--only name] [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import { unzipSync } from "fflate";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const only = option("--only", ""), shots = option("--shots", "");
const folder = mkdtempSync(join(tmpdir(), "folio-automate-"));
const file = (name, data) => { const path = join(folder, name); writeFileSync(path, data); return path; };
const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5416")) });
let failed = 0;
async function check(name, job) {
  if (only && !name.includes(only)) return;
  try { const note = await job(); console.log(`ok   ${name}${note ? ` (${note})` : ""}`); } catch (error) { failed++; console.log(`FAIL ${name}: ${error.message.split("\n").slice(0, 3).join(" | ")}`); await page.screenshot({ path: join(shots || folder, `failed-${name.slice(0, 12).replace(/\W/g, "-")}.png`) }); await page.evaluate(() => { document.querySelectorAll("dialog").forEach((node) => node.close()); document.querySelectorAll(".overlay header button").forEach((node) => node.click()); }); }
}
const must = (value, message) => { if (!value) throw new Error(message); };
const same = (a, b, what) => must(JSON.stringify(a) === JSON.stringify(b), `${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);
const shot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const window_ = page.locator(".overlay.automate"), dialog = page.locator("dialog[open]").last();
const steps = () => page.locator(".automate-steps > li:not(.automate-none)");
const button = (name, from = window_) => from.getByRole("button", { name, exact: true });
const show = async () => { if (!(await window_.count())) await run("automate-batch"); await window_.waitFor(); };
const clearSteps = async () => { while (await steps().count()) await steps().first().getByRole("button", { name: /^Remove/ }).click(); };
async function addStep(title, values = {}) {
  await button("Add a step").click();
  await page.locator("#menu").getByRole("menuitem", { name: title, exact: true }).click();
  const field = (label) => steps().last().locator(".automate-field", { has: page.locator(`span:text-is("${label}")`) });
  for (const [label, value] of Object.entries(values)) {
    if (typeof value === "boolean") await field(label).locator("input").setChecked(value); else if (await field(label).locator("select").count()) await field(label).locator("select").selectOption({ label: value }); else await field(label).locator("input").fill(String(value));
  }
}
async function choose(...paths) {
  if (await button("Clear").isVisible()) await button("Clear").click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Choose files").click()]);
  await chooser.setFiles(paths.map((path) => ({ name: path.split(/[\\/]/).at(-1), mimeType: "application/pdf", buffer: readFileSync(path) }))); // not by path: the name has an accent
}
async function go() {
  await page.getByRole("button", { name: /^Run on/ }).click();
  await page.waitForFunction(() => /done|failed|Canceled/i.test(document.querySelector(".automate-out h3")?.textContent ?? ""), null, { timeout: 40_000 });
}
async function zip() {
  const [item] = await Promise.all([page.waitForEvent("download"), button("Save all as one zip").click()]);
  const path = join(folder, item.suggestedFilename());
  await item.saveAs(path);
  return unzipSync(readFileSync(path));
}
/** Reads a PDF with the reader itself: page sizes, turns and text. */
const read = (bytes, password) => page.evaluate(async ([data, password]) => {
  const pdf = await folio.loadPdf(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), password ? { password } : {}), pages = [];
  for (let n = 1; n <= pdf.numPages; n++) { const p = await pdf.getPage(n); pages.push({ turn: p.rotate, text: (await p.getTextContent()).items.map((i) => i.str).join(" ") }); }
  const { info, metadata } = await pdf.getMetadata();
  pdf.destroy();
  return { pages, author: info.Author ?? null, title: info.Title ?? null, meta: !!metadata };
}, [Buffer.from(bytes).toString("base64"), password]);
const prefs = (key, value) => page.evaluate(([key, value]) => folio.prefs.set(key, value), [key, value]);

const twelve = file("report-12.pdf", await report(12)), three = file("Short étude.pdf", await report(3, "Short")), mix = file("mixed.pdf", await mixed());
const bad = file("broken.pdf", "this is not a PDF");
const secret = await PDFDocument.load(await report(2, "Secret")); secret.encrypt({ userPassword: "key", ownerPassword: "key" });
const locked = file("locked.pdf", await secret.save());
const withEmpty = await PDFDocument.load(await report(2)); withEmpty.insertPage(1, [612, 792]);
const hollow = file("hollow.pdf", await withEmpty.save());

await check("batch: many steps, order, names, zip, failures", async () => {
  await run("automate-batch");
  must(await button("Run").isDisabled(), "Run is on without files");
  await choose(twelve, three, bad, locked);
  await addStep("Page numbers", { Style: "Page 1 of 12", Place: "Top right" });
  await addStep("Keep only some pages", { Keep: "2-5" });
  await addStep("Turn pages", { Turn: "To the right", Pages: "1" });
  await addStep("Watermark", { Text: "Copy of {name}" });
  await addStep("Remove hidden data");
  await addStep("Save more compactly");
  await button("Move Keep only some pages up").click();
  same(await steps().locator("strong").allTextContents().then((all) => all.slice(0, 2)), ["1. Keep only some pages", "2. Page numbers"], "order");
  await steps().nth(5).locator(".automate-grip").dragTo(steps().nth(4));
  same(await steps().nth(4).locator("strong").textContent(), "5. Save more compactly", "dragged");
  await page.getByLabel("Names of the new files").fill("{n} {name} {pages}p");
  await shot("batch-steps");
  await go();
  same(await page.locator(".automate-out h3").textContent(), "2 done, 2 failed", "result");
  const reasons = await page.locator(".automate-failed li").allTextContents();
  must(/not a PDF/.test(reasons[0]) && /locked/.test(reasons[1]), `reasons: ${reasons}`);
  await shot("batch-result");
  await page.getByLabel("Password of locked files").fill("key");
  await button("Try the failed again").click();
  await page.waitForFunction(() => document.querySelector(".automate-out h3")?.textContent === "3 done, 1 failed");
  const made = await zip();
  same(Object.keys(made).sort(), ["1 report-12 4p.pdf", "2 Short étude 2p.pdf", "4 locked 1p.pdf"], "names");
  const a = await read(made["1 report-12 4p.pdf"]);
  same(a.pages.map((p) => p.turn), [90, 0, 0, 0], "turns");
  must(/2\. Chapter/.test(a.pages[0].text) && /Page 1 of 4/.test(a.pages[0].text) && /Copy of report-12/.test(a.pages[3].text) && /5\. Chapter/.test(a.pages[3].text), "text of the pages");
  same([a.author, a.title, a.meta], [null, null, false], "details");
  must(!Buffer.from(made["1 report-12 4p.pdf"]).includes("Harbour Report"), "the title is still in the file");
  must(made["1 report-12 4p.pdf"].length < 36492, "it did not get smaller");
  const b = await read(made["4 locked 1p.pdf"], "key"); // stays locked
  same(b.pages.length, 1, "locked pages");
  must(await read(made["4 locked 1p.pdf"]).then(() => false, () => true), "the copy of a locked file is not locked");
});
await check("batch: text, pictures, grey, empty pages, lock", async () => {
  await show();
  await clearSteps();
  await choose(three, hollow);
  await addStep("Delete empty pages");
  await addStep(/^Pages as pictures, or in gr[ae]y$/, { Sharpness: "Small" });
  await addStep("Text as a .txt file");
  await addStep("Pages as picture files", { Kind: "JPEG (smaller)", Sharpness: "Small", Pages: "1, last" });
  await page.getByLabel("Names of the new files").fill("{name}");
  await go();
  const made = await zip();
  same(Object.keys(made).sort(), ["Short étude.pdf", "Short étude.txt", "Short étude/Short étude 1.jpg", "Short étude/Short étude 3.jpg", "hollow.pdf", "hollow.txt", "hollow/hollow 1.jpg", "hollow/hollow 2.jpg"].sort(), "names");
  must(/2\. Chapter about/.test(Buffer.from(made["hollow.txt"]).toString("utf8")), "text file");
  must(made["hollow/hollow 1.jpg"][0] === 0xff && made["hollow/hollow 1.jpg"][1] === 0xd8, "not a JPEG");
  const grey = await read(made["hollow.pdf"]);
  must(grey.pages.length === 2 && /Harbour Report/.test(grey.pages[0].text), "searchable text of the grey pages");
  await clearSteps();
  await addStep("Lock with a password", { Password: "one", Again: "two" });
  await page.getByRole("button", { name: /^Run on/ }).click();
  must(/not the same/.test(await page.locator(".automate-options .error").textContent()), "two different passwords were taken");
  await steps().last().getByLabel("Again").fill("one");
  await page.waitForTimeout(50);
  must(!(await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes('"password":'), "the password was stored");
  await go();
  same((await read((await zip())["hollow.pdf"], "one")).pages.length, 3, "locked copy");
});
await check("batch: open tabs, library, preview, saved lists, open as tabs", async () => {
  if (await window_.count()) await button("Close (Esc)").click();
  await open(mix);
  await show();
  if (await button("Clear").isVisible()) await button("Clear").click();
  await button("Open tabs").click();
  await button("From the library").click();
  await dialog.getByRole("button", { name: "Choose all shown" }).click();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await page.locator(".automate-files .automate-name").nth(1).waitFor();
  await clearSteps();
  await addStep("Delete pages", { Delete: "2-3" });
  await addStep("Reverse the page order");
  await button("Try on the first file").click();
  await page.locator(".automate-pages canvas").nth(1).waitFor();
  await shot("batch-preview");
  await button("Saved lists").click();
  await page.getByRole("menuitem", { name: "Save these steps as a list" }).click();
  await dialog.locator("input").fill("My list");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  await clearSteps();
  await button("Saved lists").click();
  await page.getByRole("menuitem", { name: "My list" }).click();
  same(await steps().count(), 2, "steps of the list");
  await go();
  await button("Open as tabs").click();
  await page.waitForFunction(() => folio.app.tabs.length >= 3 && folio.app.doc?.openTime && folio.app.doc.pages === 2);
  same(await window_.count(), 0, "the window is still open");
});
await check("batch: cancel, and dropped files stay out of the tabs", async () => {
  const long = file("long.pdf", await report(200));
  await show();
  if (await button("Clear").isVisible()) await button("Clear").click();
  const data = await page.evaluateHandle((b64) => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "dropped.pdf", { type: "application/pdf" })); return d; }, readFileSync(three).toString("base64"));
  const tabs = await page.evaluate(() => folio.app.tabs.length);
  for (const type of ["dragenter", "dragover", "drop"]) await page.locator(".automate-files").dispatchEvent(type, { dataTransfer: data });
  same(await page.locator(".automate-files .automate-name").count(), 1, "dropped file");
  same(await page.evaluate(() => folio.app.tabs.length), tabs, "tabs");
  must(!(await page.locator("#drop").isVisible()), "the drop message shows");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Choose files").click()]);
  await chooser.setFiles(long);
  await clearSteps();
  await addStep(/^Pages as pictures, or in gr[ae]y$/);
  await page.getByRole("button", { name: /^Run on/ }).click();
  await page.waitForFunction(() => document.querySelector(".automate-files li:nth-child(2)")?.dataset.state === "busy");
  await page.waitForTimeout(400);
  await button("Cancel").click();
  await page.waitForFunction(() => document.querySelector(".automate-out h3")?.textContent === "Canceled");
  same(await page.locator(".automate-made li").count(), 1, "files that were ready");
  await page.keyboard.press("Escape");
  same(await window_.count(), 0, "Esc does not close the window");
});
await check("macros: record, edit, shortcut, repeat, Ctrl+K", async () => {
  await page.evaluate(async () => { while (folio.app.tabs.length) await folio.closeTab(folio.app.tabs[0]); });
  await open(twelve);
  await page.evaluate(() => folio.app.view.goTo(1));
  await run("automate-record");
  await page.locator(".automate-bar").waitFor();
  await page.locator(".view-box[data-slot=full]").focus();
  await page.keyboard.press("w");
  await page.keyboard.press("ArrowRight");
  await shot("recording");
  await button("Stop", page.locator(".automate-bar")).click();
  same(await dialog.locator(".automate-actions .automate-name").allTextContents(), ["Fit to width", "Next page"], "recorded");
  await dialog.getByRole("button", { name: "Add a command" }).click();
  await dialog.getByRole("searchbox").fill("bookmark this");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("dialog[open]").length === 1);
  await dialog.getByLabel("What to do with Bookmark this page").selectOption({ label: "Turn on" });
  await dialog.getByLabel("Name").fill("Mark and go");
  await dialog.locator(".automate-key").click();
  await page.keyboard.press("Control+k");
  must(/already used/.test(await dialog.locator(".error").textContent()), "a used shortcut was taken");
  await dialog.locator(".automate-key").click();
  await page.keyboard.press("Alt+Shift+9".replace("9", "Q"));
  await dialog.getByLabel("How many times").fill("3");
  await shot("macro-edit");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector("dialog") && folio.commands().some((item) => item.id.startsWith("automate-macro-"))); // closed, and then saved
  await page.keyboard.press("Alt+Shift+Q");
  const three = await page.waitForFunction(() => folio.app.doc.saved.marks.length === 3).then(() => true, () => false);
  must(three, await page.evaluate(() => JSON.stringify([folio.app.doc.saved.marks.map((mark) => mark.page), folio.app.view.page, document.getElementById("toasts").innerText, document.querySelector(".automate-bar")?.innerText, document.activeElement?.className])));
  const state = await page.evaluate(() => ({ marks: folio.app.doc.saved.marks.map((m) => m.page), scale: folio.app.view.viewer.currentScaleValue }));
  must(state.scale === "page-width" && new Set(state.marks).size === 3, JSON.stringify(state));
  await page.keyboard.press("Control+k");
  await page.locator("#palette input").fill("mark and go");
  must(/Macro: Mark and go/.test(await page.locator("#palette .results button").first().textContent()), "not in Ctrl+K");
  await page.keyboard.press("Escape");
  await page.reload();
  await page.waitForSelector("html[data-ready=true]");
  same(await page.evaluate(() => folio.commands().filter((c) => c.id.startsWith("automate-macro-")).map((c) => folio.keysOf(c)[0])), ["Alt+Shift+Q"], "after a restart");
  await run("automate-macros");
  await shot("macros");
  await dialog.getByRole("button", { name: "Delete Mark and go" }).click();
  same(await page.evaluate(() => folio.commands().filter((c) => c.id.startsWith("automate-macro-")).length), 0, "deleted");
  await dialog.getByRole("button", { name: "Done" }).click();
});
await check("macros: a window in the middle, stop, loops", async () => {
  await prefs("automate-macros", [{ id: "a", title: "Asks", times: 1, steps: [{ type: "command", id: "shortcuts" }, { type: "page", page: 0 }] }, { id: "b", title: "Slow", times: 1, steps: [{ type: "wait", seconds: 60 }] }, { id: "c", title: "Loop", times: 1, steps: [{ type: "command", id: "automate-macro-c" }] }, { id: "bad id!", title: 3 }, null]);
  await page.evaluate(() => folio.app.view.goTo(1));
  await run("automate-macro-a");
  await dialog.waitFor();
  await page.waitForTimeout(300);
  same(await page.evaluate(() => folio.app.view.page), 1, "it did not wait for the window");
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.waitForFunction(() => folio.app.view.page === folio.app.doc.pages);
  await run("automate-macro-b");
  await button("Stop", page.locator(".automate-bar.playing")).click();
  await page.waitForFunction(() => !document.querySelector(".automate-bar"));
  await run("automate-macro-c");
  await page.waitForFunction(() => /again and again/.test(document.getElementById("toasts").textContent));
  await prefs("automate-macros", []);
});
await check("rules: colour, layout, zoom, first time, other files keep theirs", async () => {
  await page.evaluate(async () => { while (folio.app.tabs.length) await folio.closeTab(folio.app.tabs[0]); });
  await run("automate-rules");
  await dialog.getByRole("button", { name: "Add a rule" }).click();
  await dialog.getByLabel("File name has").fill("report-*");
  await dialog.getByLabel("At least this many pages").fill("10");
  await dialog.getByRole("combobox", { name: /^Page colou?r/ }).selectOption({ label: "Dark" });
  await dialog.getByRole("combobox", { name: /^Layout/ }).selectOption({ label: "Two pages side by side" });
  await dialog.getByRole("combobox", { name: /^Zoom/ }).selectOption({ label: "Real size" });
  await dialog.getByLabel("Only the first time a file is opened").check();
  await shot("rule-edit");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("dialog[open]").length === 1);
  await shot("rules");
  await dialog.getByRole("button", { name: "Done" }).click();
  const state = () => page.evaluate(() => ({ dark: document.body.classList.contains("rd-dark-pages"), spread: folio.app.view.viewer.spreadMode, zoom: folio.app.view.viewer.currentScaleValue }));
  await open(mix);
  same((await state()).dark, false, "a file that does not fit");
  await open(twelve);
  await page.waitForFunction(() => folio.app.view.viewer.currentScaleValue === "page-actual");
  same(await state(), { dark: true, spread: 1, zoom: "page-actual" }, "a file that fits");
  await page.evaluate(() => folio.showTab(folio.app.tabs[0]));
  await page.waitForFunction(() => !document.body.classList.contains("rd-dark-pages"));
  await page.evaluate(() => { folio.showTab(folio.app.tabs[1]); });
  await page.waitForFunction(() => document.body.classList.contains("rd-dark-pages"));
  await page.evaluate(async () => { folio.app.view.setZoom("1.5"); await folio.closeTab(folio.app.tabs[1]); });
  await page.waitForFunction(() => !document.body.classList.contains("rd-dark-pages"));
  await open(twelve);
  await page.waitForTimeout(500);
  const again = await state();
  must(again.zoom !== "page-actual" && again.dark, `the second time: ${JSON.stringify(again)}`);
  await run("reading-tint-sepia"); // by hand: stays, also with other files in front
  await page.evaluate(() => folio.showTab(folio.app.tabs[0]));
  same(await page.evaluate(() => folio.prefs.get("reading-tint")), "Sepia", "colour chosen by hand");
  await prefs("automate-rules", []);
  await run("reading-tint-original");
});
if (shots) for (const theme of ["Paper", "Ink", "Contrast"]) { await page.evaluate((name) => folio.setTheme(name), theme); await run("automate-batch"); await window_.waitFor(); await clearSteps(); await addStep("Watermark"); await addStep("Lock with a password"); await shot(`theme-${theme}`); await page.keyboard.press("Escape"); }
await close();
const seen = errors.filter((text) => !/Warning: (Indexing all PDF objects|Invalid|XRef)/.test(text));
if (seen.length) { failed++; console.log("FAIL page errors:", [...new Set(seen)].slice(0, 8)); }
console.log(failed ? `${failed} failed (${folder})` : "All checks passed.");
process.exit(failed ? 1 : 0);
