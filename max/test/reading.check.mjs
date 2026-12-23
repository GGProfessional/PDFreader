// Checks the reading features in a browser. Usage: node test/reading.check.mjs [--dir dist] [--port 5202] [--shots folder]
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots");
const folder = mkdtempSync(join(tmpdir(), "reading-"));
const long = join(folder, "report.pdf"), varied = join(folder, "mixed.pdf");
writeFileSync(long, await report(40));
writeFileSync(varied, await mixed());
const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", 5202)) });
let failed = 0;
async function check(name, run) {
  try { const result = await run(); if (result === false) throw new Error("not as expected"); console.log(`ok    ${name}${typeof result === "string" ? ` (${result})` : ""}`); } catch (error) { failed++; console.log(`FAIL  ${name}: ${String(error).split("\n")[0]}`); }
}
const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 6000 });
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const viewer = (expression) => page.evaluate(`folio.app.view.viewer.${expression}`);
const equal = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };

try {
  await open(long);
  await check("layouts", async () => {
    for (const [id, scroll, spread] of [["two", 0, 1], ["book", 0, 2], ["page", 3, 0], ["sideways", 1, 0], ["grid", 2, 0], ["single", 0, 0]]) {
      await run(`reading-layout-${id}`);
      await page.waitForTimeout(150);
      equal([await viewer("scrollMode"), await viewer("spreadMode")], [scroll, spread]);
      if (id === "book") await shot("book");
    }
  });
  await check("page colours", async () => {
    await run("reading-tint-dark");
    await until(() => document.body.classList.contains("rd-tinted"));
    const seen = async () => { const box = await page.locator('.page[data-page-number="1"]').boundingBox(); return page.evaluate(async ([data]) => { const image = await createImageBitmap(await (await fetch(data)).blob()); const c = new OffscreenCanvas(4, 4).getContext("2d"); c.drawImage(image, 0, 0); return [...c.getImageData(1, 1, 1, 1).data.slice(0, 3)]; }, [`data:image/png;base64,${(await page.screenshot({ clip: { x: box.x + 60, y: Math.max(box.y + 60, 170), width: 4, height: 4 } })).toString("base64")}`]); };
    await page.evaluate(() => folio.app.view.goTo(1));
    await page.waitForTimeout(400);
    equal(await seen(), [27, 27, 26]);
    await shot("dark-pages");
    await run("reading-tint-sepia");
    await page.waitForTimeout(200);
    equal(await seen(), [243, 228, 198]);
    await run("reading-tint-box");
    await page.locator(".rd-tint-box input[type=range]").first().press("ArrowRight");
    await shot("tint-box");
    await page.locator(".rd-tint-box footer button", { hasText: "Reset" }).click();
    equal(await page.evaluate(() => document.body.classList.contains("rd-tinted")), false);
  });
  await check("cropping", async () => {
    const before = await viewer("currentScale");
    await run("reading-crop");
    await until(() => document.querySelector(".rd-crop"));
    await page.waitForTimeout(500);
    await page.evaluate(() => folio.app.view.goTo(3));
    await page.waitForTimeout(500);
    await shot("crop");
    if ((await viewer("currentScale")) <= before) throw new Error("the text did not get larger");
    if (await page.evaluate(() => folio.app.view.box.scrollWidth > folio.app.view.box.clientWidth + 2)) throw new Error("it scrolls sideways");
    // The heading of page 3 is just below the top edge after a jump.
    const top = await page.evaluate(() => { const span = [...document.querySelectorAll('.page[data-page-number="3"] .textLayer span')].find((s) => s.textContent.startsWith("3.")); return span.getBoundingClientRect().top - folio.app.view.box.getBoundingClientRect().top; });
    if (top < 0 || top > 60) throw new Error(`the heading is at ${top}`);
    await run("reading-crop");
    await until(() => !document.querySelector(".rd-crop"));
    equal(await viewer("currentScale"), before);
  });
  await page.mouse.move(700, 450);
  await check("ruler and line focus", async () => {
    await run("reading-ruler");
    await page.waitForSelector(".rd-ruler-ruler", { state: "attached" });
    await page.mouse.move(700, 400);
    const y = () => page.evaluate(() => parseFloat(document.querySelector(".rd-ruler").style.getPropertyValue("--y")));
    const first = await y();
    await page.mouse.move(700, 500);
    equal(Math.round((await y()) - first), 100);
    await run("reading-line-focus");
    await page.waitForSelector(".rd-ruler-focus", { state: "attached" });
    await shot("line-focus");
    await run("reading-line-focus");
    await page.waitForSelector(".rd-ruler", { state: "detached" });
  });
  await check("magnifier", async () => {
    await page.evaluate(() => folio.app.view.goTo(4));
    await run("reading-loupe");
    await page.mouse.move(640, 420);
    await page.waitForTimeout(900);
    await page.mouse.move(642, 421);
    await page.waitForSelector(".rd-glass:not([hidden])");
    await shot("loupe");
    const dark = await page.evaluate(() => { const c = document.querySelector(".rd-glass canvas"); const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 90) n++; return n; });
    if (dark < 100) throw new Error("the glass is empty");
    await run("reading-loupe");
  });
  await check("minimap", async () => {
    await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations.push({ id: "x", page: 1, type: "highlight", color: "#ff0000", opacity: 1, rects: [[60, 500, 500, 640]] }); doc.changed("annotations"); });
    await run("reading-minimap");
    await page.keyboard.press("Control+f");
    await page.keyboard.type("lantern");
    await page.waitForTimeout(1200);
    await shot("minimap");
    const box = await page.locator(".rd-map").boundingBox();
    await page.mouse.click(box.x + box.width - 3, box.y + box.height * 0.75);
    await until(() => folio.app.view.page > 26 && folio.app.view.page < 34);
    await page.keyboard.press("Escape");
    await run("reading-minimap");
    await page.waitForSelector(".rd-map", { state: "detached" });
  });
  await check("scrolling by itself", async () => {
    await page.evaluate(() => { folio.prefs.set("reading-auto-speed", 200); folio.app.view.goTo(5); });
    const top = () => page.evaluate(() => folio.app.view.box.scrollTop);
    const before = await top();
    await run("reading-autoscroll");
    await page.waitForTimeout(700);
    if ((await top()) < before + 40) throw new Error("it does not move");
    await page.keyboard.press("Space");
    await page.waitForTimeout(80);
    const rest = await top();
    await page.waitForTimeout(250);
    equal(await top(), rest);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".rd-bar", { state: "detached" });
  });
  await check("presentation", async () => {
    await page.evaluate(() => folio.app.view.goTo(2));
    await run("reading-present");
    await page.waitForSelector(".rd-slide canvas");
    await page.waitForTimeout(900);
    const started = Date.now();
    await page.keyboard.press("ArrowRight");
    await until(() => document.querySelector(".rd-present output").textContent === "3 / 40");
    const took = Date.now() - started;
    await page.keyboard.press("p");
    await page.mouse.move(600, 300); await page.mouse.down(); await page.mouse.move(760, 380, { steps: 5 }); await page.mouse.up();
    const inked = () => page.evaluate(() => { const c = document.querySelector(".rd-slide-ink"); return c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v) => v > 0); });
    equal(await inked(), true);
    await page.keyboard.press("n");
    await page.waitForSelector(".rd-next canvas");
    await shot("present");
    await page.keyboard.press("c");
    equal(await inked(), false);
    await page.keyboard.press("s");
    await page.waitForSelector(".rd-spot:not([hidden])");
    await page.keyboard.press("l");
    await page.waitForSelector(".rd-laser:not([hidden])");
    await page.keyboard.press("l");
    await page.keyboard.press("b");
    await page.waitForSelector(".rd-blank:not([hidden])");
    await page.keyboard.press("b");
    await page.keyboard.press("g");
    await page.waitForSelector(".rd-slides canvas");
    await page.waitForTimeout(400);
    await shot("slides");
    await page.keyboard.press("Escape");
    await page.keyboard.type("12");
    await page.keyboard.press("Enter");
    await until(() => document.querySelector(".rd-present output").textContent === "12 / 40");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".rd-present", { state: "detached" });
    await until(() => folio.app.view.page === 12);
    return `page turned in ${took} ms`;
  });
  await check("reader view", async () => {
    await run("reading-reader");
    await until(() => [...document.querySelectorAll(".rd-column h2, .rd-column h3")].some((node) => node.textContent.startsWith("12.")));
    await page.waitForTimeout(300);
    const section = await page.evaluate(() => { const node = document.querySelectorAll(".rd-column section")[11]; return { p: node.querySelectorAll("p").length, last: node.lastChild.textContent, h: node.querySelectorAll("h2, h3").length }; });
    if (section.p < 4 || section.p > 14 || section.h !== 1) throw new Error(`${section.p} paragraphs, ${section.h} headings`);
    if (/^\d+$/.test(section.last)) throw new Error("the page number is still there");
    await shot("reader");
    const before = await page.evaluate(() => document.querySelectorAll(".rd-column section")[11].textContent);
    await page.keyboard.press("b");
    if (!(await page.locator(".rd-column section b").count())) throw new Error("no bold beginnings");
    equal(await page.evaluate(() => document.querySelectorAll(".rd-column section")[11].textContent), before);
    await page.locator(".rd-reader-tools button").last().click();
    await page.locator(".rd-look select").nth(1).selectOption("Dark");
    await shot("reader-settings");
    await page.locator(".rd-look select").nth(1).selectOption("Theme");
    await page.keyboard.press("Escape");
    await page.locator(".overlay-root").focus();
    await page.keyboard.press("b");
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(300);
    await page.keyboard.press("Escape");
    await until(() => folio.app.view.page === 13);
  });
  await check("speed reader", async () => {
    await run("reading-speed");
    await until(() => document.querySelector(".rd-word")?.textContent.startsWith("13"));
    await shot("speed");
    await page.evaluate(() => { const input = document.querySelector(".rd-speed input"); input.value = 1200; input.oninput(); });
    const word = () => page.locator(".rd-word").textContent();
    const first = await word();
    await page.keyboard.press("Space");
    await page.waitForTimeout(900);
    await page.keyboard.press("Space");
    if ((await word()) === first) throw new Error("the word stays the same");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowRight");
    if (!(await page.locator(".rd-context mark").count())) throw new Error("the sentence is not shown");
    await page.keyboard.press("Escape");
  });
  await check("reading aloud without a voice", async () => {
    await page.evaluate(() => { speechSynthesis.getVoices = () => []; });
    await run("reading-aloud");
    await page.waitForSelector(".toast:has-text('No voice was found')");
  });
  await check("reading aloud", async () => {
    // A made-up voice that says one word every 25 ms.
    await page.evaluate(() => {
      window.said = [];
      speechSynthesis.getVoices = () => [{ name: "Cloud", lang: "en-GB", localService: false }, { name: "Test", lang: "en-GB", localService: true, default: true }];
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      let turn = 0;
      speechSynthesis.cancel = () => { turn++; };
      speechSynthesis.speak = async (line) => {
        const mine = ++turn;
        said.push([line.text, line.voice.name]);
        line.onstart?.({});
        for (const match of line.text.matchAll(/\S+/g)) { await new Promise((r) => setTimeout(r, 25)); if (mine !== turn) return; line.onboundary?.({ name: "word", charIndex: match.index, charLength: match[0].length }); }
        line.onend?.({});
      };
      folio.app.view.goTo(1);
    });
    await page.waitForTimeout(400);
    await run("reading-aloud");
    await page.waitForSelector(".rd-said-word", { state: "attached" });
    await page.waitForTimeout(700);
    await shot("aloud");
    const at = await page.evaluate(() => { const mark = document.querySelector(".rd-said-word").getBoundingClientRect(); return document.elementsFromPoint(mark.x + mark.width / 2, mark.y + mark.height / 2).some((node) => node.closest(".textLayer") && node.tagName === "SPAN"); });
    if (!at) throw new Error("the mark is not on the text");
    const said = await page.evaluate(() => window.said);
    if (said[0][0].trim() !== "The Harbour Report" || said.some(([, name]) => name !== "Test") || said.length < 2) throw new Error(JSON.stringify(said.slice(0, 2)));
    await page.locator(".rd-bar button[title='Sentence forward']").click();
    await page.waitForTimeout(100);
    await page.locator(".rd-bar button[title=Pause]").click();
    const count = await page.evaluate(() => window.said.length);
    await page.waitForTimeout(300);
    equal(await page.evaluate(() => window.said.length), count);
    await page.locator(".rd-bar button[title='Stop reading']").click();
    equal(await page.locator(".rd-said-word").count(), 0);
  });
  await check("time left and focus timer", async () => {
    await until(() => /left in the file/.test(document.getElementById("status-time-left").textContent));
    await run("reading-timer");
    await page.locator("#menu button", { hasText: "25 minutes" }).click();
    await until(() => /^Focus 2[45]:/.test(document.getElementById("status-focus").textContent));
    await shot("status");
    await page.locator("#status-focus").click();
    await page.locator("#menu button", { hasText: "Stop the timer" }).click();
    equal(await page.locator("#status-focus").textContent(), "");
    return page.locator("#status-time-left").textContent();
  });
  await open(varied);
  await check("link previews", async () => {
    await page.waitForSelector(".view-box[data-slot=full] .annotationLayer a");
    const links = page.locator(".view-box[data-slot=full] .annotationLayer section[data-annotation-id] a");
    const n = await links.count();
    let inner = false, outer = false;
    for (let i = 0; i < n; i++) {
      await links.nth(i).hover();
      await page.waitForSelector(".rd-preview:not([hidden])", { timeout: 3000 }).catch(() => {});
      if (await page.locator(".rd-preview:not([hidden]) canvas").count()) { inner = true; await shot("preview"); }
      if (/example\.com\/study/.test(await page.locator(".rd-preview").textContent())) outer = true;
      await page.mouse.move(900, 780);
      await page.waitForTimeout(80);
    }
    if (!inner || !outer) throw new Error(`inside ${inner}, web ${outer}, ${n} links`);
  });
  await check("layout and colour come back after a restart", async () => {
    await run("reading-layout-book");
    await run("reading-tint-night");
    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForSelector("html[data-ready=true]");
    await until(() => folio.app.tabs.some((tab) => tab.view.viewer.spreadMode === 2) && document.body.classList.contains("rd-tinted"));
  });
  await check("no errors on the page", () => { const real = errors.filter((text) => !text.includes("willReadFrequently")); if (real.length) throw new Error(real.join(" | ")); });
} finally { await close(); }
process.exit(failed ? 1 : 0);
