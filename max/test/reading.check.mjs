// Checks the reading features in a browser. Usage: node test/reading.check.mjs [--dir dist] [--port 5202] [--shots folder]
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browse, PATIENCE } from "./browser.mjs";
import { PDFDocument, StandardFonts, degrees, rgb } from "@cantoo/pdf-lib";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots");
const folder = mkdtempSync(join(tmpdir(), "reading-"));
const long = join(folder, "report.pdf"), varied = join(folder, "mixed.pdf");
writeFileSync(long, await report(40));
writeFileSync(varied, await mixed());
const { page, open, errors, context, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", 5202)) });
let failed = 0;
const match = option("--match"); // only the checks with this in their name
async function check(name, run) {
  if (match && !name.includes(match)) return;
  try { const result = await run(); if (result === false) throw new Error("not as expected"); console.log(`ok    ${name}${typeof result === "string" ? ` (${result})` : ""}`); } catch (error) { failed++; console.log(`FAIL  ${name}: ${String(error).split("\n")[0]}`); }
}
const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 9000 * PATIENCE });
const soon = async (fn, arg) => (await until(fn, arg)).jsonValue(); // the first value that is not empty
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const viewer = (expression) => page.evaluate(`folio.app.view.viewer.${expression}`);
/** Prints HTML to a PDF, for text that is hard to write by hand. */
async function printed(name, html, options = {}) {
  const maker = await context.newPage();
  await maker.setContent(html);
  const file = join(folder, `${name}.pdf`);
  writeFileSync(file, await maker.pdf({ format: "A4", ...options }));
  await maker.close();
  return file;
}
/** Pages of odd sizes: a cover printed to the edge, a page with a note in the margin, a wide page, a tall page, columns stored line by line, an empty page. */
async function odd() {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  const text = (sheet, x = 100, lines = 30, top = 680) => { for (let i = 0; i < lines; i++) sheet.drawText(`Line ${i + 1} of the harbour text, with a lantern and a wall.`, { x, y: top - i * 16, size: 13, font }); };
  pdf.addPage([595, 842]).drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: rgb(0.2, 0.3, 0.6) });
  for (let n = 2; n <= 60; n++) { const sheet = pdf.addPage([595, 842]); text(sheet); if (n === 31) sheet.drawText("Note", { x: 20, y: 500, size: 13, font }); }
  text(pdf.addPage([1000, 400]), 100, 12, 300);
  text(pdf.addPage([300, 1200]), 20, 40, 1000);
  const columns = pdf.addPage([595, 842]);
  for (let i = 0; i < 20; i++) { columns.drawText(`left${i + 1} goes on in the left column`, { x: 60, y: 700 - i * 15, size: 12, font }); columns.drawText(`right${i + 1} goes on in the right column`, { x: 310, y: 700 - i * 15, size: 12, font }); }
  columns.drawText("arXiv:1234.5678 stamp on the edge", { x: 30, y: 300, size: 16, font, rotate: degrees(90) });
  pdf.addPage([595, 842]);
  return pdf.save();
}
/** A made-up voice that says one word every 25 ms. */
const fakeVoice = () => page.evaluate(() => {
  window.said = [];
  speechSynthesis.getVoices = () => [{ name: "Cloud", lang: "en-GB", localService: false }, { name: "Test", lang: "en-GB", localService: true, default: true }];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  let turn = 0;
  window.speaking = false;
  speechSynthesis.cancel = () => { turn++; window.speaking = false; };
  speechSynthesis.speak = async (line) => {
    const mine = ++turn;
    window.speaking = true;
    said.push([line.text, line.voice.name]);
    line.onstart?.({});
    for (const match of line.text.matchAll(/\S+/g)) { await new Promise((r) => setTimeout(r, 25)); if (mine !== turn) return; line.onboundary?.({ name: "word", charIndex: match.index, charLength: match[0].length }); }
    window.speaking = false;
    line.onend?.({});
  };
});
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
    await fakeVoice();
    await page.evaluate(() => folio.app.view.goTo(1));
    await page.waitForTimeout(400);
    await run("reading-aloud");
    await page.waitForSelector(".rd-said-word", { state: "attached" });
    await page.waitForTimeout(700);
    await shot("aloud");
    const at = await soon(() => { const mark = document.querySelector(".rd-said-word")?.getBoundingClientRect(); return mark && document.elementsFromPoint(mark.x + mark.width / 2, mark.y + mark.height / 2).some((node) => node.closest(".textLayer") && node.tagName === "SPAN"); });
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

  /* ---- Harder cases */
  const said = () => page.evaluate(() => window.said.length);
  const gone = (selector) => page.waitForSelector(selector, { state: "detached", timeout: 4000 });
  const blocks = async (n) => {
    await page.evaluate((k) => folio.app.view.goTo(k), n);
    await run("reading-reader");
    await until((k) => document.querySelectorAll(".rd-column section")[k - 1]?.querySelector("[data-block], .note"), n);
    const list = await page.evaluate((k) => [...document.querySelectorAll(".rd-column section")[k - 1].querySelectorAll("[data-block], .note")].map((node) => [node.className || node.tagName, node.textContent]), n);
    await shot(`reader-${await page.evaluate(() => folio.app.doc.baseName)}-${n}`);
    await page.keyboard.press("Escape");
    return list;
  };
  const STORY = "The harbour was quiet before the storm and nobody saw who carried the lantern along the old stone wall. In the morning the captain wrote a letter about it.";
  await check("reader view: columns, headings, headers, hyphens, lists", async () => {
    const story = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `<p>Part ${"abcdefghijklmnopqrstuvwxyz"[from + i - 1]}. ${STORY} ${STORY}</p>`).join("");
    await open(await printed("columns", `<style>body{font:11pt/1.35 serif;margin:0}h1{font-size:22pt}h2{font-size:14pt}main{columns:2;column-gap:9mm}main p{margin:0;text-indent:5mm;text-align:justify}</style><h1>A study of the lanterns of the northern harbour towns</h1><main>${story(1, 9)}<h2>Methods</h2>${story(10, 26)}<p>We gave an exam-<br>ple of a well-known case, and the well-<br>known case was an exam-<br>ple.</p></main>
      <div style="break-before:page"><p>Take these things with you:</p><ul style="list-style:none"><li>• bread and butter</li><li>• a lantern that burns for at least thirty-six hours without a refill, because the walk along the old wall is a long one, and the night is cold</li><li>• rope</li></ul><p>Then do this:</p><ol><li>Open the door</li><li>Walk to the wall</li></ol><p>${STORY}</p></div>`,
    { displayHeaderFooter: true, headerTemplate: "<p style='font-size:8px;margin-left:60px'>Journal of lanterns</p>", footerTemplate: "<p style='font-size:8px;margin-left:60px'>Page <span class=pageNumber></span></p>", margin: { top: "22mm", bottom: "22mm", left: "18mm", right: "18mm" } }));
    const pages = await page.evaluate(() => folio.app.doc.pages), all = [];
    for (let n = 1; n <= pages; n++) all.push(...(await blocks(n)));
    const text = all.map(([, t]) => t).join("\n");
    if (/Journal|Page \d/.test(text)) throw new Error("a header or a footer is still there");
    equal(all.filter(([tag]) => /^H/.test(tag)), [["H2", "A study of the lanterns of the northern harbour towns"], ["H3", "Methods"]]);
    equal([...text.matchAll(/Part (\w)\./g)].map((m) => m[1]).join(""), "abcdefghijklmnopqrstuvwxyz");
    if (!text.includes("We gave an example of a well-known case, and the well-known case was an example.")) throw new Error("the hyphens are wrong");
    if (all.filter(([, t]) => /^Part/.test(t)).length !== 26) throw new Error("paragraphs run together");
    const items = all.filter(([kind]) => kind === "rd-item").map(([, t]) => t);
    equal(items.map((t) => t.slice(0, 9)), ["• bread a", "• a lante", "• rope", "1. Open t", "2. Walk t"]);
    if (!items[1].endsWith("the night is cold")) throw new Error("a list item is cut");
  });
  await check("reader view: right to left", async () => {
    const he = "הנמל היה שקט לפני הסערה ואיש לא ראה מי נשא את הפנס לאורך חומת האבן הישנה.", ar = "كان الميناء هادئا قبل العاصفة في عام 1987 ولم ير أحد من حمل الفانوس على طول الجدار الحجري القديم.";
    await open(await printed("rtl", `<html dir=rtl><style>body{font:13pt/1.5 sans-serif}</style><p>${he} ${he}</p><p>${ar} ${ar}</p>`));
    equal((await blocks(1)).map(([, t]) => t), [`${he} ${he}`, `${ar} ${ar}`]);
    await run("reading-reader");
    await page.waitForSelector(".rd-column [data-block]");
    const right = await page.evaluate(() => { const p = document.querySelector(".rd-column [data-block]"), range = document.createRange(); range.selectNodeContents(p); const box = p.getBoundingClientRect(); return [...range.getClientRects()].every((line) => box.right - line.right < 3) && getComputedStyle(p).direction; });
    equal(right, "rtl");
    await page.keyboard.press("Escape");
    // The spoken word is marked on the right side of the line first.
    await fakeVoice();
    await run("reading-aloud");
    await page.waitForSelector(".rd-said-word", { state: "attached" });
    const first = await soon(() => { const mark = document.querySelector(".rd-said-word")?.getBoundingClientRect(), sheet = document.querySelector(".view-box[data-slot=full] .page").getBoundingClientRect(); return mark && (mark.left - sheet.left) / sheet.width; });
    if (first < 0.5) throw new Error(`the first word is marked at ${first}`);
    await until(() => window.said.some(([text]) => text.includes("الميناء")));
    await page.waitForTimeout(150);
    await shot("aloud-arabic");
    await until(() => document.querySelector(".rd-said-word"));
    await run("reading-aloud");
    await run("reading-speed");
    await until(() => document.querySelector(".rd-word b")?.textContent === "הנמל");
    await page.keyboard.press("Escape");
  });
  const strange = join(folder, "odd.pdf");
  writeFileSync(strange, await odd());
  await open(strange);
  await check("reader view: columns stored line by line, and an empty page", async () => {
    const [[, text], ...rest] = await blocks(63);
    if (rest.length || /arXiv/.test(text) || text.indexOf("left20") > text.indexOf("right1 ")) throw new Error(`${rest.length} more, ${text.slice(0, 120)}`);
    if (!/^No text/.test((await blocks(64))[0][1])) throw new Error("the empty page has no message");
  });
  await check("cropping odd pages", async () => {
    await page.evaluate(() => folio.app.view.goTo(5));
    const before = await viewer("currentScale");
    const zoom = await viewer("currentScaleValue");
    await run("reading-crop");
    await until(() => document.querySelector(".rd-crop"));
    await page.waitForTimeout(400);
    if ((await viewer("currentScale")) < before * 1.1) throw new Error("a cover without margins stops the cropping");
    const inside = (n) => page.evaluate(async (k) => { const { view } = folio.app; view.goTo(k); await new Promise((r) => setTimeout(r, 700)); const text = [...view.pageView(k).div.querySelectorAll(".textLayer span")].map((s) => s.getBoundingClientRect()), stage = view.box.getBoundingClientRect(); return { left: Math.min(...text.map((b) => b.left)) - stage.left, right: stage.right - Math.max(...text.map((b) => b.right)), top: text[0].top - stage.top }; }, n);
    for (const n of [5, 40]) { const at = await inside(n); if (at.left < 0 || at.right < 0 || at.top < 0 || at.top > 60) throw new Error(`page ${n}: ${JSON.stringify(at)}`); await shot(`crop-${n}`); }
    await inside(31);
    const note = await page.evaluate(() => { const span = [...folio.app.view.pageView(31).div.querySelectorAll(".textLayer span")].find((s) => s.textContent === "Note"); span.scrollIntoView({ block: "center", inline: "center" }); const box = span.getBoundingClientRect(); return document.elementsFromPoint(box.x + 4, box.y + box.height / 2).includes(span); });
    if (!note) throw new Error("the note in the margin is cut off");
    await shot("crop-note");
    const kept = await page.evaluate(() => { folio.app.view.rememberPosition(); return folio.app.doc.saved.scale; });
    equal(kept, zoom);
    // Pressing it twice quickly must not lose the zoom, and another layout ends it.
    await run("reading-crop");
    await run("reading-crop"); await run("reading-crop");
    await until(() => document.querySelector(".rd-crop"));
    await run("reading-layout-two");
    equal(await page.locator(".rd-crop").count(), 0);
    await run("reading-layout-single");
    await page.evaluate((z) => folio.app.view.setZoom(z), zoom);
  });
  await check("every layout: jumps, search and zoom", async () => {
    await page.evaluate(() => folio.showTab(folio.app.tabs.find((tab) => tab.doc.name === "report.pdf")));
    await until(() => folio.app.doc.index.complete);
    const shown = (n) => page.evaluate((k) => { const { view } = folio.app, box = view.pageView(k).div.getBoundingClientRect(), stage = view.box.getBoundingClientRect(); return box.width > 0 && Math.min(box.right, stage.right) - Math.max(box.left, stage.left) > 20 && Math.min(box.bottom, stage.bottom) - Math.max(box.top, stage.top) > 20; }, n);
    for (const id of ["two", "book", "page", "sideways", "grid", "single"]) {
      await run(`reading-layout-${id}`);
      for (const n of [20, 40, 1, 7]) { await page.evaluate((k) => folio.app.view.goTo(k), n); await page.waitForTimeout(60); if (!(await shown(n))) throw new Error(`${id}: page ${n} is not shown`); if ((await viewer("currentPageNumber")) !== n && ["page", "single"].includes(id)) throw new Error(`${id}: page ${await viewer("currentPageNumber")} instead of ${n}`); }
      const scale = await viewer("currentScale");
      await run("zoom-in"); await run("zoom-in");
      if ((await viewer("currentScale")) <= scale) throw new Error(`${id}: no zoom`);
      await page.waitForTimeout(80);
      if (!(await shown(7))) throw new Error(`${id}: zooming lost the page`);
      await page.evaluate(() => folio.app.view.goTo(1));
      await page.keyboard.press("Control+f");
      await page.keyboard.press("Control+a");
      await page.keyboard.type("25. Chapter");
      await page.waitForFunction(() => { const mark = folio.app.view.box.querySelector(".textLayer .highlight.selected"), stage = folio.app.view.box.getBoundingClientRect(), box = mark?.getBoundingClientRect(); return box && box.top >= stage.top && box.bottom <= stage.bottom && box.right > stage.left && box.left < stage.right; }, null, { timeout: 5000 }).catch(() => { throw new Error(`${id}: the match is not shown`); });
      await page.keyboard.press("Escape");
    }
  });
  await check("every page colour", async () => {
    await page.evaluate(() => { folio.showTab(folio.app.tabs.find((tab) => tab.doc.name === "report.pdf")); folio.app.doc.saved.annotations = []; folio.app.doc.changed("annotations"); folio.app.view.goTo(1); }); // a red box drawn earlier is not ink
    await page.waitForTimeout(400);
    const pixels = async () => { const box = await page.locator('.view-box[data-slot=full] .page[data-page-number="1"]').boundingBox(); const data = (await page.screenshot({ clip: { x: box.x + 40, y: box.y + 80, width: 500, height: 80 } })).toString("base64"); return page.evaluate(async (text) => { const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${text}`)).blob()); const c = new OffscreenCanvas(500, 80).getContext("2d"); c.drawImage(image, 0, 0); const { data: d } = c.getImageData(0, 0, 500, 80); const paper = [d[0], d[1], d[2]]; let ink = paper, far = 0; for (let i = 0; i < d.length; i += 4) { const away = Math.abs(d[i] - paper[0]) + Math.abs(d[i + 1] - paper[1]) + Math.abs(d[i + 2] - paper[2]); if (away > far) { far = away; ink = [d[i], d[i + 1], d[i + 2]]; } } return [paper, ink]; }, data); };
    const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    await page.evaluate(() => folio.prefs.set("reading-tint-custom", { paper: "url(x)", ink: "#14213a", contrast: "a lot" }));
    for (const [name, paper, ink] of [["original", "#ffffff", "#000000"], ["dark", "#1b1b1a", "#e9e7e0"], ["sepia", "#f3e4c6", "#3b2a14"], ["night", "#120d08", "#d9a066"], ["solarized", "#fdf6e3", "#3f5a63"], ["solarized-dark", "#002b36", "#a9bbbc"], ["green", "#cfe8cf", "#12301a"], ["rose", "#f8dde2", "#3a1620"], ["white-on-black", "#000000", "#ffffff"], ["custom", "#e8eef7", "#14213a"]]) {
      await run(`reading-tint-${name}`);
      await page.waitForTimeout(80);
      const seen = await pixels();
      if (["night", "white-on-black"].includes(name)) await shot(`tint-${name}`);
      [paper, ink].forEach((hex, i) => { if (rgbOf(hex).some((v, c) => Math.abs(v - seen[i][c]) > (i ? 24 : 4))) throw new Error(`${name}: ${seen[i]} instead of ${rgbOf(hex)}`); });
    }
    await run("reading-tint-original");
    await page.evaluate(() => folio.prefs.set("reading-tint-custom", {}));
  });
  await check("minimap when scrolling sideways and one page at a time", async () => {
    await run("reading-minimap");
    for (const id of ["sideways", "page", "two"]) {
      await run(`reading-layout-${id}`);
      await page.evaluate(() => folio.app.view.goTo(1));
      await page.waitForTimeout(300);
      const box = await page.locator(".rd-map").boundingBox();
      await page.mouse.click(box.x + box.width - 3, box.y + box.height * 0.5);
      await page.waitForFunction(() => Math.abs(folio.app.view.page - 20.5) < 3, null, { timeout: 2000 }).catch(async () => { throw new Error(`${id}: page ${await viewer("currentPageNumber")}`); });
    }
    await run("reading-layout-single");
    await run("reading-minimap");
  });
  await check("magnifier at the edges and while scrolling", async () => {
    await page.evaluate(() => folio.app.view.goTo(4));
    await page.waitForTimeout(300);
    const sheet = await page.locator('.view-box[data-slot=full] .page[data-page-number="4"]').boundingBox();
    await page.mouse.move(sheet.x + 12, 400);
    await run("reading-loupe");
    await page.waitForSelector(".rd-glass:not([hidden])");
    await page.mouse.move(sheet.x + sheet.width - 12, 400);
    await page.waitForTimeout(500);
    await shot("loupe-edge");
    await page.mouse.move(sheet.x - 40, 400);
    equal(await page.evaluate(() => [document.querySelector(".rd-glass").hidden, getComputedStyle(folio.app.view.box).cursor !== "none"]), [true, true]);
    await page.mouse.move(600, 420);
    const picture = () => page.evaluate(() => { const c = document.querySelector(".rd-glass canvas"); return [...c.getContext("2d").getImageData(0, 0, c.width, c.height).data].reduce((h, v) => (h * 31 + v) | 0, 7); });
    await page.waitForTimeout(500);
    const before = await picture();
    await page.mouse.wheel(0, 37);
    await page.waitForTimeout(300);
    if ((await picture()) === before) throw new Error("the glass shows the old place");
    await run("reading-loupe");
  });
  await check("scrolling by itself: the end, one page at a time, another tab", async () => {
    await page.evaluate(() => { folio.prefs.set("reading-auto-speed", 400); folio.app.view.goTo(40); folio.app.view.box.scrollTop -= 100; });
    await run("reading-autoscroll");
    await page.waitForSelector(".toast:has-text('end of the file')");
    await gone(".rd-bar");
    await run("reading-layout-page");
    await page.evaluate(() => { folio.app.view.setZoom(0.3); folio.app.view.goTo(3); });
    await run("reading-autoscroll");
    await until(() => folio.app.view.page >= 5);
    await page.locator(".rd-bar button").last().focus();
    await run("next-tab");
    await gone(".rd-bar");
    equal(await page.evaluate(() => folio.getCommand?.("reading-autoscroll")?.checked() ?? false), false);
    await run("previous-tab");
    await run("reading-layout-single");
    await page.evaluate(() => folio.app.view.setZoom("auto"));
  });
  await check("presentation: wide and tall pages, every key", async () => {
    await page.evaluate(() => { folio.showTab(folio.app.tabs.find((tab) => tab.doc.name === "odd.pdf")); folio.app.view.goTo(60); });
    await run("reading-present");
    const at = (n) => page.waitForFunction((text) => document.querySelector(".rd-present output")?.textContent === text && document.querySelector(".rd-slide canvas"), `${n} / 64`, { timeout: 9000 * PATIENCE }).catch(async () => { throw new Error(`${await page.locator(".rd-present output").first().textContent()} instead of ${n}`); });
    await at(60);
    for (const [key, n] of [["ArrowRight", 61], ["ArrowDown", 62], ["PageDown", 63], ["Space", 64], ["ArrowRight", 64], ["ArrowLeft", 63], ["ArrowUp", 62], ["PageUp", 61], ["Backspace", 60], ["Enter", 61], ["Shift+Space", 60], ["Home", 1], ["ArrowLeft", 1], ["End", 64], ["Shift+Space", 63]]) { await page.keyboard.press(key); await at(n); }
    for (const [n, ratio] of [[61, 2.5], [62, 0.25], [5, 595 / 842]]) {
      await page.keyboard.type(String(n)); await page.keyboard.press("Enter"); await at(n);
      await until((r) => { const box = document.querySelector(".rd-slide canvas").getBoundingClientRect(), ink = document.querySelector(".rd-slide-ink").getBoundingClientRect(); return Math.abs(box.width / box.height - r) < 0.02 && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && (box.width >= innerWidth - 1 || box.height >= innerHeight - 1) && Math.abs(ink.left - box.left) < 1 && Math.abs(ink.width - box.width) < 1; }, ratio);
      await shot(`present-${n}`);
    }
    await page.keyboard.press("w");
    equal(await page.evaluate(() => document.querySelector(".rd-blank").style.background), "white");
    await page.keyboard.press("b");
    equal(await page.evaluate(() => [document.querySelector(".rd-blank").hidden, document.querySelector(".rd-blank").style.background]), [false, "black"]);
    await page.keyboard.press("ArrowRight"); await at(6);
    equal(await page.evaluate(() => document.querySelector(".rd-blank").hidden), true);
    await page.keyboard.press("?"); await page.waitForSelector(".rd-keys:not([hidden])"); await page.keyboard.press("?");
    // A number typed while all pages are shown goes there.
    await page.keyboard.press("g"); await page.keyboard.press("End");
    equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Page 64");
    await page.keyboard.type("9"); await page.keyboard.press("Enter"); await at(9);
    equal(await page.evaluate(() => document.querySelector(".rd-slides").hidden), true);
    // After a click on the laser button, the space bar turns the page.
    await page.mouse.move(700, 500);
    await page.locator(".rd-present [data-mode=laser]").click();
    await page.keyboard.press("Space"); await at(10);
    equal(await page.evaluate(() => document.querySelector(".rd-laser").hidden), false);
    // Turning the page in the middle of a stroke does not draw on the next page.
    await page.keyboard.press("p");
    await page.mouse.move(650, 300); await page.mouse.down(); await page.mouse.move(700, 340); await page.keyboard.press("ArrowRight"); await at(11); await page.waitForTimeout(600); await page.mouse.move(740, 400); await page.mouse.up();
    equal(await page.evaluate(() => { const c = document.querySelector(".rd-slide-ink"); return c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v) => v > 0); }), false);
    // A file that is opened from outside ends the presentation.
    await run("next-tab");
    await gone(".rd-present");
    await until(() => !document.fullscreenElement);
  });
  await check("speed reader: empty pages, the end and back to the start", async () => {
    await page.evaluate(() => { folio.showTab(folio.app.tabs.find((tab) => tab.doc.name === "odd.pdf")); folio.app.view.goTo(64); });
    await run("reading-speed");
    await page.waitForSelector(".rd-speed-box output:has-text('No text was found')");
    for (const key of ["ArrowLeft", "ArrowRight", "Space", "ArrowUp"]) await page.keyboard.press(key);
    await page.keyboard.press("Escape");
    await page.evaluate(() => { folio.prefs.set("reading-speed-wpm", 600); folio.app.view.goTo(63); });
    await run("reading-speed");
    await until(() => document.querySelector(".rd-word")?.textContent === "left1");
    const rate = () => page.locator(".rd-speed label output").textContent();
    await page.keyboard.press("ArrowUp"); equal(await rate(), "620 words a minute");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); equal(await rate(), "580 words a minute");
    await page.evaluate(() => { const input = document.querySelector(".rd-speed input"); input.max = 60000; input.value = 60000; input.oninput(); });
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector(".rd-word").textContent === "column" && !document.querySelector(".playing"), null, { timeout: 9000 * PATIENCE });
    await page.keyboard.press("Space");
    await until(() => document.querySelector(".playing"));
    await page.keyboard.press("Space");
    await page.evaluate(() => folio.prefs.set("reading-speed-wpm", 320));
    await run("next-tab");
    await gone(".rd-speed");
  });
  await check("reading aloud: next page, tabs, library, sleep timer, the end", async () => {
    await page.evaluate(() => { folio.showTab(folio.app.tabs.find((tab) => tab.doc.name === "odd.pdf")); folio.app.view.goTo(61); });
    await fakeVoice();
    await run("reading-aloud");
    await until(() => document.querySelector(".rd-said-word"));
    for (let i = 0; i < 14 && (await viewer("currentPageNumber")) === 61; i++) { const before = await said(); await page.locator(".rd-bar button[title='Sentence forward']").click(); await until((n) => window.said.length > n, before); } // the next page takes a moment
    await until(() => folio.app.view.page === 62 && window.speaking);
    await run("next-tab");
    await page.waitForTimeout(80);
    const count = await said();
    equal(await page.locator(".rd-bar").isVisible(), false);
    await run("previous-tab");
    await page.waitForSelector(".rd-bar button[title='Go on']");
    await page.waitForTimeout(400);
    equal(await said(), count);
    await page.locator(".rd-bar button[title='Go on']").click();
    await until((n) => window.said.length > n, count);
    await run("home");
    await page.waitForTimeout(60);
    equal(await page.evaluate(() => window.speaking), false);
    await run("next-tab");
    await page.evaluate(() => folio.showTab(folio.app.tabs.find((tab) => tab.doc.name === "odd.pdf")));
    // The sleep timer, with the waiting left out.
    await page.evaluate(() => { const real = window.setTimeout; window.setTimeout = (fn, ms, ...rest) => real(fn, ms === 300000 ? 200 : ms, ...rest); window.realTimeout = real; });
    await page.evaluate(() => document.getElementById("toasts").replaceChildren()); // a message can lie over the bar for a moment
    await page.locator(".rd-bar button[title='Go on']").click();
    await page.locator(".rd-bar button[title='Sleep timer']").click();
    await page.locator("#menu button", { hasText: "5 minutes" }).first().click();
    await page.waitForSelector(".toast:has-text('as you asked')");
    await page.evaluate(() => { window.setTimeout = window.realTimeout; });
    equal([await page.locator(".rd-bar").count(), await page.evaluate(() => window.speaking)], [0, false]);
    // Nothing to read, and the tab that is closed: a second view of the same file.
    await page.evaluate(() => folio.app.view.goTo(64));
    await run("reading-aloud");
    await page.waitForSelector(".toast:has-text('There is no text to read')");
    await page.evaluate(() => { folio.app.view.goTo(5); });
    await page.evaluate(() => { folio.duplicateTab(); });
    await until(() => folio.app.view.page === 5 && document.querySelector(".view-box[data-slot=full] .textLayer span"));
    await run("reading-aloud");
    await until(() => window.speaking && document.querySelector(".rd-bar"));
    await run("close-tab");
    await gone(".rd-bar");
    equal(await page.evaluate(() => window.speaking), false);
  });
  await check("ruler, magnifier and previews when the tab changes", async () => {
    await run("reading-ruler"); await run("reading-loupe");
    await run("next-tab"); await run("home");
    equal(await page.locator(".rd-ruler").isVisible(), false);
    await run("next-tab");
    await page.evaluate(() => folio.showTab(folio.app.tabs[0]));
    await run("reading-loupe");
    await gone(".rd-glass");
    await page.evaluate(() => folio.prefs.set("reading-ruler-height", 100));
    equal(await page.evaluate(() => document.querySelector(".rd-ruler").style.getPropertyValue("--h")), "100px");
    await page.mouse.move(700, 850); await page.mouse.move(700, 832);
    const low = await page.evaluate(() => { const r = document.querySelector(".rd-ruler"); return parseFloat(r.style.getPropertyValue("--y")) + 100 <= r.offsetHeight + 1; });
    equal(low, true);
    await run("reading-ruler");
  });
  await check("the focus timer ends", async () => {
    await run("reading-timer");
    await page.locator("#menu button", { hasText: "15 minutes" }).click();
    await page.evaluate(() => { const real = Date.now; let ahead = 15 * 60000; Date.now = () => real() + ahead; window.later = (ms) => { ahead += ms; }; });
    await page.waitForSelector(".toast:has-text('You read with focus for 15 minutes')");
    await until(() => /^Break [45]:/.test(document.getElementById("status-focus").textContent));
    await page.evaluate(() => later(5 * 60000 + 1000));
    await page.waitForSelector(".toast:has-text('The break is over')");
    equal(await page.locator("#status-focus").textContent(), "");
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
    await links.first().hover();
    await page.waitForSelector(".rd-preview:not([hidden])");
    await run("next-tab");
    equal(await page.locator(".rd-preview:not([hidden])").count(), 0);
    await run("previous-tab");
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
