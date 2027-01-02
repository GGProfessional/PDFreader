// Checks the PDF tools in a browser: every tool runs through its own window, and the new PDF is read again.
// Usage: node test/tools.check.mjs [--dir dist] [--port 5203] [--part 1 | --part 2] [--only "part of a name|another"]
// Part 1 runs every tool once, part 2 uses awkward files. Together they take about two minutes.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName, PDFNumber, PDFString, degrees, rgb } from "@cantoo/pdf-lib";
import { unzipSync } from "fflate";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const only = option("--only", ""), part = option("--part", "");
let section = "1";
const folder = mkdtempSync(join(tmpdir(), "folio-tools-"));
const file = (name, data) => { const path = join(folder, name); writeFileSync(path, data); return path; };
const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5203")) });
let failed = 0;
async function check(name, job) {
  if (part && part !== section) return;
  if (only && !only.split("|").some((part) => name.includes(part))) return;
  const start = Date.now();
  try { const note = await job(); console.log(`ok   ${name}${note ? ` (${note})` : ""}${process.env.TIMES ? ` ${Date.now() - start} ms` : ""}`); } catch (error) { failed++; console.log(`FAIL ${name}: ${error.message.split("\n").slice(0, 3).join(" | ")}`); await page.screenshot({ path: join(folder, "failed.png") }); await page.evaluate(() => { document.querySelectorAll("dialog").forEach((node) => node.close()); document.querySelectorAll(".overlay header button").forEach((node) => node.click()); }); }
}
const must = (value, message) => { if (!value) throw new Error(message); };
const same = (a, b, what) => must(JSON.stringify(a) === JSON.stringify(b), `${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);

const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const dialog = page.locator("dialog[open]").last();
const field = (label) => dialog.locator(".field", { has: page.locator(`.label:text-is("${label}")`) });
const fill = (label, value) => field(label).locator("input, textarea").first().fill(String(value));
const pick = (label, text) => field(label).locator("select").selectOption({ label: text });
const radio = (label, text) => field(label).locator("label", { hasText: text }).first().click();
const tick = (label, on = true) => field(label).locator("input").setChecked(on);
const submit = () => dialog.locator("footer .primary").click();
/** Runs a tool that ends in a new tab, and returns what is in it. */
async function result(action) {
  const before = await page.evaluate(() => folio.app.doc?.id);
  await action();
  await page.waitForFunction((id) => folio.app.doc && folio.app.doc.id !== id && folio.app.doc.openTime, before, { timeout: 25_000 });
  return look();
}
const look = () => page.evaluate(async () => {
  const { doc } = folio.app, pages = [], texts = [];
  for (let n = 1; n <= Math.min(doc.pages, 60); n++) { const p = await doc.pdf.getPage(n), v = p.getViewport({ scale: 1 }); pages.push([Math.round(v.width), Math.round(v.height), p.rotate]); texts.push((await folio.pageText(doc, n)).replace(/\s+/g, " ").trim()); }
  return { name: doc.name, count: doc.pages, pages, texts, size: doc.size, ids: doc.id };
});
async function download(action) { const [item] = await Promise.all([page.waitForEvent("download", { timeout: 25_000 }), action()]); const path = join(folder, item.suggestedFilename()); await item.saveAs(path); return { name: item.suggestedFilename(), bytes: readFileSync(path) }; }
const bytesOf = async () => Buffer.from(await page.evaluate(async () => { const bytes = await folio.app.doc.bytes(); let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); }), "base64");
const only1 = async (path) => { await page.evaluate(async () => { while (folio.app.tabs.length) await folio.closeTab(folio.app.tabs[0]); }); await open(path); };

const report12 = file("report-12.pdf", await report(12)), mix = file("mixed.pdf", await mixed());
const chapter = (text) => Number(/^(\d+)\. Chapter/.exec(text)?.[1] ?? 1);

await check("delete pages", async () => {
  await only1(report12);
  const r = await result(async () => { await run("tools-delete"); await fill("Pages to delete", "2-4, 12"); await submit(); });
  same(r.texts.map(chapter), [1, 5, 6, 7, 8, 9, 10, 11], "pages");
  const text = (await bytesOf()).toString("latin1");
  must(text.length < 36000 * 0.85, `the removed pages are still in the file (${text.length} bytes)`);
});
await check("extract pages, keeping links and form", async () => {
  await only1(mix);
  const r = await result(async () => { await run("tools-extract"); await fill("Pages", "1-3"); await submit(); });
  same(r.count, 3, "pages");
  const pdf = await PDFDocument.load(await bytesOf());
  same(pdf.getForm().getFields().map((f) => f.getName()), ["name", "agree"], "fields");
  same(await page.evaluate(async () => (await (await folio.app.doc.pdf.getPage(1)).getAnnotations()).filter((a) => a.dest).length), 1, "links");
});
await check("rotate and reverse", async () => {
  await only1(mix);
  let r = await result(async () => { await run("tools-rotate"); await fill("Pages", "1"); await submit(); });
  same(r.pages[0], [842, 595, 90], "page 1");
  r = await result(() => run("tools-reverse"));
  must(r.texts[0].startsWith("Wide page") && r.texts[3].startsWith("Annual"), "order");
});
await check("crop by margins on a turned page", async () => {
  const r = await result(async () => { await run("tools-crop-margins"); await fill("Top (mm)", 0); await fill("Bottom (mm)", 0); await fill("Left (mm)", 50.8); await fill("Right (mm)", 0); await submit(); });
  same(r.pages[3], [842 - 144, 595, 90], "size");
  const box = (await PDFDocument.load(await bytesOf())).getPage(3).getCropBox();
  same([Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)], [0, 144, 595, 698], "the cut side");
});
await check("crop with a rectangle", async () => {
  await only1(mix);
  await run("tools-crop");
  await page.waitForFunction(() => document.body.classList.contains("has-tool"));
  const box = await page.locator('.view-box[data-slot=full] .page[data-page-number="1"] .canvasWrapper').boundingBox();
  const r = await result(async () => {
    await page.mouse.move(box.x + 100, box.y + 100); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + 250); await page.mouse.move(box.x + 500, box.y + 300); await page.mouse.up();
    await submit();
  });
  const k = 595 / box.width;
  must(Math.abs(r.pages[0][0] - 400 * k) < 2 && Math.abs(r.pages[0][1] - 200 * k) < 2, `size ${r.pages[0]}`);
  same(r.pages[1].slice(0, 2), [595, 842], "page 2");
});
await check("resize to Letter", async () => {
  await only1(mix);
  const r = await result(async () => { await run("tools-resize"); await pick("Paper", "Letter"); await submit(); });
  same(r.pages.map((p) => p.slice(0, 2)), [[612, 792], [612, 792], [612, 792], [792, 612]], "sizes");
  must(r.texts[0].includes("Annual Lantern Study"), "text");
});
await check("pages per sheet and booklet", async () => {
  await only1(report12);
  let r = await result(async () => { await run("tools-per-sheet"); await radio("Pages per sheet", "4"); await submit(); });
  same([r.count, r.pages[0].slice(0, 2)], [3, [595, 842]], "4 per sheet");
  must([2, 3, 4].every((n) => r.texts[0].includes(`${n}. Chapter`)), "pages on sheet 1");
  await only1(report12);
  r = await result(async () => { await run("tools-booklet"); await submit(); });
  same([r.count, r.pages[0].slice(0, 2)], [6, [842, 595]], "booklet");
  must(r.texts[0].includes("12. Chapter") && r.texts[0].includes("The Harbour Report") && r.texts[1].includes("2. Chapter") && r.texts[1].includes("11. Chapter"), "order");
});
await check("merge files with ranges", async () => {
  await only1(report12);
  const r = await result(async () => {
    await run("tools-merge");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByRole("button", { name: "Add files" }).click()]);
    await chooser.setFiles([mix, mix]);
    await page.waitForFunction(() => document.querySelectorAll(".tools-files li").length === 3);
    await dialog.locator("li input").nth(0).fill("2-3");
    await dialog.locator("li").nth(1).getByRole("button", { name: /up/ }).click();
    await submit();
  });
  same(r.count, 10, "pages");
  must(r.texts[0].startsWith("Annual") && chapter(r.texts[4]) === 2 && r.texts[6].startsWith("Annual"), "order");
  const pdf = await PDFDocument.load(await bytesOf());
  same(pdf.getForm().getFields().map((f) => f.getName()), ["name", "agree", "name 2", "agree 2"], "fields");
  same(await page.evaluate(async () => { const out = []; for (const n of [1, 7]) for (const a of await (await folio.app.doc.pdf.getPage(n)).getAnnotations()) if (a.dest) out.push(await folio.app.doc.pdf.getPageIndex(a.dest[0])); return out; }), [1, 7], "links go to the copied pages");
  same(await page.evaluate(async () => (await folio.app.doc.pdf.getOutline()).length), 3, "contents");
});
await check("split by contents and by pages", async () => {
  const zip = unzipSync((await download(async () => { await run("tools-split"); await pick("Split", "At the contents (3 parts)"); await submit(); })).bytes);
  const counts = []; for (const part of Object.values(zip)) counts.push((await PDFDocument.load(part)).getPageCount());
  same(counts, [4, 2, 4], "parts");
  await only1(report12);
  const each = unzipSync((await download(async () => { await run("tools-split"); await fill("Pages per file", 5); await submit(); })).bytes);
  same(Object.keys(each), ["report-12 1 (pages 1-5).pdf", "report-12 2 (pages 6-10).pdf", "report-12 3 (pages 11-12).pdf"], "names");
  const sized = unzipSync((await download(async () => { await run("tools-split"); await pick("Split", "By file size"); await fill("Largest size (MB)", 0.05); await submit(); })).bytes);
  must(Object.values(sized).every((part) => part.length <= 50000), "sizes");
});
await check("two-sided scans", async () => {
  const front = file("front.pdf", await report(3)), back = file("back.pdf", await mixed());
  const r = await result(async () => { await run("tools-interleave"); await field("Fronts").locator("input").setInputFiles(front); await field("Backs").locator("input").setInputFiles(back); await submit(); });
  same(r.count, 7, "pages");
  must(r.texts[1].startsWith("Wide") && chapter(r.texts[2]) === 2 && r.texts[6].startsWith("Annual"), "order");
});
await check("organiser: move, turn, copy, delete, blank, undo, other file", async () => {
  await only1(report12);
  await run("tools-organise");
  await page.waitForSelector(".tools-page canvas");
  const at = (n) => page.locator(".tools-page").nth(n);
  const a = await at(0).boundingBox(), c = await at(3).boundingBox();
  await page.mouse.move(a.x + 50, a.y + 60); await page.mouse.down(); await page.mouse.move(c.x + 60, c.y + 60, { steps: 6 }); await page.mouse.move(c.x + c.width - 20, c.y + 60); await page.mouse.up(); // 2 3 4 1 5 …
  await at(0).click(); await page.keyboard.press("r"); // 2 turned
  await at(1).click(); await page.keyboard.press("Control+d"); // 3 twice
  await at(5).click(); await at(7).click({ modifiers: ["Shift"] }); await page.keyboard.press("Delete"); // 5, 6, 7 gone
  await page.keyboard.press("Control+z"); await page.keyboard.press("Control+y");
  await page.keyboard.press("End");
  await page.getByRole("button", { name: "Insert" }).click(); await page.locator("#menu button", { hasText: "Empty page" }).click();
  await page.getByRole("button", { name: "Insert" }).click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#menu button", { hasText: "Pages of another PDF" }).click()]);
  await chooser.setFiles(mix);
  await page.waitForFunction(() => document.querySelectorAll(".tools-page").length === 15);
  const r = await result(() => page.getByRole("button", { name: "Make the new PDF" }).click());
  same(r.texts.slice(0, 10).map(chapter), [2, 3, 3, 4, 1, 8, 9, 10, 11, 12], "order");
  same([r.count, r.texts[10], r.pages[0][2]], [15, "", 90], "count, blank page, turn");
  must(r.texts[11].startsWith("Annual"), "inserted pages");
  must(!(await page.locator(".overlay").count()), "the window did not close");
});
await check("watermark, page numbers, header, Bates", async () => {
  await only1(mix);
  await result(async () => { await run("tools-rotate"); await fill("Pages", "2"); await submit(); });
  let r = await result(async () => { await run("tools-watermark"); await fill("Text", "TOP SECRET"); await submit(); });
  must(r.texts.every((text) => text.includes("TOP SECRET")), "watermark");
  r = await result(async () => { await run("tools-numbers"); await pick("Style", "Page 1 of 12"); await submit(); });
  must(r.texts[1].includes("Page 2 of 4"), "number");
  r = await result(async () => { await run("tools-header"); await fill("Top left", "Größe {page}"); await submit(); });
  must(r.texts[2].includes("Größe 3"), "header");
  r = await result(async () => { await run("tools-bates"); await fill("First number", 41); await submit(); });
  must(r.texts[3].includes("DOC-000044"), "Bates");
});
await check("lock, open with the password, unlock", async () => {
  await only1(mix);
  await result(async () => { await run("tools-lock"); await fill("Password", "s3cret ü"); await fill("Password again", "s3cret ü"); await submit(); });
  const bytes = await bytesOf();
  must(!bytes.toString("latin1").includes("lantern@example"), "the text is readable");
  for (const options of [{}, { password: "wrong" }]) { let opened = true; try { await PDFDocument.load(bytes, options); } catch { opened = false; } must(!opened, "it opens without the right password"); }
  const path = file("locked.pdf", bytes);
  await page.evaluate(async () => { while (folio.app.tabs.length) await folio.closeTab(folio.app.tabs[0]); });
  await page.setInputFiles("#file", path);
  await dialog.locator("input").fill("nope"); await submit();
  await page.locator("dialog p", { hasText: "did not work" }).waitFor();
  await dialog.locator("input").fill("s3cret ü"); await submit();
  await page.waitForFunction(() => folio.app.doc?.openTime);
  await page.evaluate(() => folio.app.doc.changed("data"));
  const r = await result(() => run("tools-unlock"));
  must(r.texts[0].includes("Annual"), "text");
  same((await PDFDocument.load(await bytesOf())).getPageCount(), 4, "pages");
});
await check("hidden data is really gone; details; attached files", async () => {
  const pdf = await PDFDocument.load(await mixed());
  pdf.setAuthor("Jane Private"); pdf.setTitle("Old title");
  pdf.addJavaScript("hello", "app.alert('SCRIPTED')");
  pdf.catalog.set(PDFName.of("OpenAction"), pdf.context.obj({ S: "JavaScript", JS: PDFString.of("SCRIPTED2") }));
  await pdf.attach(new TextEncoder().encode("attached text"), "note.txt", { mimeType: "text/plain" });
  await only1(file("dirty.pdf", await pdf.save({ useObjectStreams: false })));
  const saved = await download(async () => { await run("tools-attachments"); await dialog.getByRole("button", { name: "Save note.txt" }).click(); });
  same(saved.bytes.toString(), "attached text", "attached file");
  await dialog.locator("footer .primary").click();
  await result(async () => { await run("tools-details"); await fill("Title", "Neuer Titel €"); await submit(); });
  same(await page.evaluate(async () => (await folio.app.doc.pdf.getMetadata()).info.Title), "Neuer Titel €", "title");
  await result(async () => { await run("tools-clean"); await tick("Attached files"); await tick("Links"); await submit(); });
  const clean = await PDFDocument.load(await bytesOf(), { updateMetadata: false });
  same([clean.getAuthor(), clean.getTitle(), clean.getAttachments().length, clean.getDocumentJavaScripts().length], [undefined, undefined, 0, 0], "leftovers");
  const text = Buffer.from(await clean.save({ useObjectStreams: false })).toString("latin1");
  must(!/Jane|SCRIPTED|note\.txt|example\.com\/study\)/.test(text), "leftovers in the file");
  await run("tools-properties");
  must((await dialog.innerText()).includes("210 × 297 mm (A4)"), "properties");
  await dialog.locator("footer .primary").click();
});
const photo = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 2200; c.height = 1400; const p = c.getContext("2d"), d = p.createImageData(2200, 1400); for (let i = 0, k = 0; i < d.data.length; i += 4, k++) { const x = k % 2200, y = (k / 2200) | 0; d.data[i] = 128 + 100 * Math.sin(x / 90) + (k * 7919) % 17; d.data[i + 1] = 128 + 90 * Math.cos(y / 70); d.data[i + 2] = (x + y) % 256; d.data[i + 3] = 255; } p.putImageData(d, 0, 0); return [c.toDataURL("image/png").split(",")[1], c.toDataURL("image/jpeg", 0.95).split(",")[1]]; });
const [png, jpg] = photo.map((data) => Buffer.from(data, "base64"));
const pictured = await PDFDocument.create();
for (const image of [await pictured.embedPng(png), await pictured.embedJpg(jpg)]) { const p = pictured.addPage([595, 842]); p.drawText("Photo page", { x: 60, y: 780 }); p.drawImage(image, { x: 60, y: 300, width: 440, height: 280 }); }
const photos = file("photos.pdf", await pictured.save());
await check("compress photos, tidy, pages as pictures, grey", async () => {
  await only1(photos);
  const start = await page.evaluate(() => folio.app.doc.size);
  let r = await result(async () => { await run("tools-compress"); await submit(); await dialog.getByRole("button", { name: "Open the copy" }).click(); });
  must(r.size < start * 0.4 && r.texts[0].includes("Photo page"), `size ${start} to ${r.size}`);
  const note = `${start} to ${r.size} bytes`;
  await only1(photos);
  r = await result(async () => { await run("tools-compress"); await pick("Way", "Turn pages into pictures"); await submit(); await dialog.getByRole("button", { name: "Open the copy" }).click(); });
  must(r.texts[1].includes("Photo page"), "the text cannot be searched any more");
  await only1(photos);
  await result(async () => { await run("tools-gray"); await submit(); });
  const color = await page.evaluate(async () => { const c = await folio.renderPage(folio.app.doc, 1, { width: 200 }), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let most = 0; for (let i = 0; i < d.length; i += 4) most = Math.max(most, Math.abs(d[i] - d[i + 1]), Math.abs(d[i + 1] - d[i + 2])); return most; });
  must(color < 8, `there is still colour (${color})`);
  await only1(report12);
  await run("tools-compress"); await pick("Way", "Only tidy up, change nothing visible"); await submit();
  await dialog.locator(".tools-sizes").waitFor();
  await dialog.locator("header button").click();
  return note;
});
await check("the hidden text lies over the letters", async () => {
  await only1(mix);
  await result(async () => { await run("tools-compress"); await pick("Way", "Turn pages into pictures"); await submit(); const any = dialog.getByRole("button", { name: /^Open/ }); await any.click(); });
  const [a, b] = await page.evaluate(async () => { const at = async (pdf) => { const { items } = await (await pdf.getPage(1)).getTextContent(); const i = items.find((item) => item.str.startsWith("The harbour")); return [i.transform[4], i.transform[5], i.width]; }; const other = await folio.app.tabs.find((tab) => tab.doc.name === "mixed.pdf").doc.pdf; return [await at(other), await at(folio.app.doc.pdf)]; });
  must(a.every((n, i) => Math.abs(n - b[i]) < 2), `${a} and ${b}`);
});
await check("take out pictures", async () => {
  await only1(photos);
  const zip = unzipSync((await download(() => run("tools-extract-images"))).bytes);
  same(Object.keys(zip), ["picture 1.png", "picture 2.jpg"], "files");
  must(Buffer.from(zip["picture 2.jpg"]).equals(jpg), "the JPG is not the original");
  same([Buffer.from(zip["picture 1.png"]).readUInt32BE(16), Buffer.from(zip["picture 1.png"]).readUInt32BE(20)], [2200, 1400], "PNG size");
});
await check("pages to pictures, text, Markdown, web page", async () => {
  await only1(mix);
  const zip = unzipSync((await download(async () => { await run("tools-images"); await radio("Format", "JPG"); await pick("Dots per inch", "72"); await fill("Pages", "1-3"); await submit(); })).bytes);
  same(Object.keys(zip), ["mixed 1.jpg", "mixed 2.jpg", "mixed 3.jpg"], "pictures");
  must((await download(async () => { await run("tools-text"); await submit(); })).bytes.toString().includes("Nobody saw who carried it."), "text");
  const md = (await download(async () => { await run("tools-markdown"); await submit(); })).bytes.toString();
  must(md.startsWith("# Annual Lantern Study\n\n") && md.includes("The example above"), `Markdown: ${md.slice(0, 700)}`);
  const html = (await download(async () => { await run("tools-html"); await submit(); })).bytes.toString();
  must(html.includes("<h1>Annual Lantern Study</h1>") && !/<script/.test(html), "web page");
});
await check("pictures and text to PDF, also dropped", async () => {
  await page.evaluate(async ([data]) => { const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); const move = new DataTransfer(); move.items.add(new File([bytes], "b.jpg", { type: "image/jpeg" })); move.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>'], "a.svg", { type: "image/svg+xml" })); window.dispatchEvent(new DragEvent("drop", { dataTransfer: move })); }, [photo[1]]);
  let r = await result(() => submit());
  same(r.pages.map((p) => p.slice(0, 2)), [[150, 75], [1650, 1050]], "sizes");
  r = await result(async () => { await run("tools-from-text"); await fill("Or write it here", `# Big title\n\nSome **bold** and *slanted* words with \`code\` and [a link](https://example.com).\n\n- one\n- two\n\n> quoted\n\n\`\`\`\nlet  x = 1;\n\`\`\`\n\n日本語 и русский\n\n${"A long paragraph goes on and on. ".repeat(250)}`); await submit(); await page.waitForFunction(() => document.querySelector("dialog[open] h2")?.textContent === "How it looks"); await submit(); });
  must(r.count >= 3 && /Big title Some bold and slanted words with code and a link \(https:\/\/example.com\)\. • one • two quoted let x = 1;/.test(r.texts[0].replace(/\u00a0/g, " ").replace(/\s+/g, " ")), r.texts[0].slice(0, 300));
  await page.locator(".toast", { hasText: "added as pictures" }).waitFor();
});
await check("compare", async () => {
  const pdf = await PDFDocument.load(readFileSync(report12)); pdf.insertPage(4).drawText("An added page"); pdf.getPage(1).drawText("inserted words here", { x: 60, y: 60, size: 11 });
  await only1(report12); await open(file("newer.pdf", await pdf.save())); await page.evaluate(() => folio.showTab(folio.app.tabs[0]));
  await run("tools-compare"); await submit();
  await page.waitForSelector(".tools-sides i.added");
  same(await page.locator(".tools-changes b").count(), 2, "changed pages");
  same(await page.locator(".tools-sides i.added").count(), 3, "marked words");
  await page.locator(".tools-compare .seg button", { hasText: "Pixels" }).click();
  await page.locator(".tools-compare .note", { hasText: "looks different" }).waitFor();
  await page.keyboard.press("Escape");
});
await check("repair", async () => {
  const good = Buffer.from(await mixed()).toString("latin1"), broken = Buffer.from(good.replace(/startxref\s+\d+/, "startxref\n12"), "latin1");
  await only1(file("broken.pdf", broken));
  const r = await result(() => run("tools-repair"));
  same(r.count, 4, "pages");
  must(r.texts[0].includes("Annual"), "text");
});
await check("organiser asks before changes are lost", async () => {
  await only1(report12);
  const ask = page.locator("dialog h2", { hasText: "Close without making a new PDF?" }), pages = page.locator(".tools-page");
  await run("tools-organise"); await page.waitForSelector(".tools-page canvas");
  await page.keyboard.press("Escape"); await page.locator(".tools-organise").waitFor({ state: "detached" });
  await run("tools-organise"); await page.waitForSelector(".tools-page canvas");
  await pages.nth(2).click(); await page.keyboard.press("Delete");
  for (const leave of [() => page.keyboard.press("Escape"), () => page.locator(".tools-organise header button").click(), () => pages.nth(4).dblclick()]) {
    await leave(); await ask.waitFor(); await dialog.locator("footer button", { hasText: "Cancel" }).click(); await ask.waitFor({ state: "detached" });
    same(await pages.count(), 11, "pages after Cancel");
  }
  await page.keyboard.press("Escape"); await ask.waitFor(); await dialog.locator("footer button", { hasText: "Close" }).click();
  await page.locator(".tools-organise").waitFor({ state: "detached" });
});
await check("2, 6 and 9 per sheet", async () => {
  for (const [n, sheets] of [[2, 6], [6, 2], [9, 2]]) {
    await only1(report12);
    const r = await result(async () => { await run("tools-per-sheet"); await radio("Pages per sheet", String(n)); await submit(); });
    same(r.count, sheets, `${n} per sheet`);
    must(r.texts[0].includes(`${n}. Chapter`) && !r.texts[0].includes(`${n + 1}. Chapter`), `pages on sheet 1 of ${n}`);
  }
});
await check("PNG and WebP pictures, picture as watermark, attaching a file, print limits removed", async () => {
  await only1(mix);
  for (const [name, magic] of [["PNG", "\x89PNG"], ["WebP", "RIFF"]]) {
    const files = Object.values(unzipSync((await download(async () => { await run("tools-images"); await radio("Format", name); await pick("Dots per inch", "72"); await fill("Pages", "1-2"); await submit(); })).bytes));
    must(files.length === 2 && files.every((data) => Buffer.from(data).toString("latin1").startsWith(magic)), name);
  }
  const small = file("mark.png", Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 300; c.height = 200; const p = c.getContext("2d"); p.fillStyle = "#08f"; p.fillRect(0, 0, 300, 200); return c.toDataURL().split(",")[1]; }), "base64"));
  await result(async () => { await run("tools-watermark"); await radio("Watermark", "Picture"); await field("Picture").locator("input").setInputFiles(small); await submit(); });
  const drawn = await page.evaluate(async () => { const p = await folio.app.doc.pdf.getPage(1), v = p.getViewport({ scale: 1 }), c = document.createElement("canvas"); c.width = v.width; c.height = v.height; const g = c.getContext("2d"); await p.render({ canvasContext: g, canvas: c, viewport: v }).promise; return [...g.getImageData(v.width / 2, v.height / 2, 1, 1).data]; });
  must(drawn[2] > drawn[0] + 20, `the watermark picture is not drawn: ${drawn}`);
  await result(async () => { await run("tools-attachments"); const [chooser] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByRole("button", { name: "Attach a file" }).click()]); await chooser.setFiles(small); });
  same((await PDFDocument.load(await bytesOf())).getAttachments().map((item) => item.name), ["mark.png"], "attached");
  const limited = await PDFDocument.load(await mixed()); limited.encrypt({ userPassword: "", ownerPassword: "boss", permissions: { printing: false, copying: false } });
  await only1(file("limited.pdf", await limited.save()));
  await result(() => run("tools-unlock"));
  same(await page.evaluate(() => folio.app.doc.pdf.getPermissions()), null, "limits");
});
await check("1000 pages in the organiser", async () => {
  await only1(file("report-1000.pdf", await report(1000)));
  const ms = await page.evaluate(async () => { const t = performance.now(); folio.runCommand("tools-organise"); while (!document.querySelector(".tools-page canvas")) await new Promise((r) => setTimeout(r, 10)); return Math.round(performance.now() - t); });
  await page.keyboard.press("End");
  const t = Date.now();
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => document.querySelectorAll(".tools-page").length === 999);
  const r = await result(() => page.getByRole("button", { name: "Make the new PDF" }).click());
  same(r.count, 999, "pages");
  must(ms < 5000, `opening took ${ms} ms`);
  return `opens in ${ms} ms, new PDF in ${Date.now() - t} ms`;
});
/* ---- Awkward files */
section = "2";
const outlined = (pdf, entries) => { const N = PDFName.of, root = pdf.context.nextRef(), refs = entries.map(() => pdf.context.nextRef()); entries.forEach(([title, page, kid], i) => { const item = pdf.context.obj({ Title: PDFString.of(title), Parent: root, Dest: [pdf.getPage(page).ref, N("XYZ"), 0, 700, null], ...(i ? { Prev: refs[i - 1] } : {}), ...(refs[i + 1] ? { Next: refs[i + 1] } : {}) }); if (kid) { const ref = pdf.context.register(pdf.context.obj({ Title: PDFString.of(kid[0]), Parent: refs[i], Dest: [pdf.getPage(kid[1]).ref, N("Fit")] })); item.set(N("First"), ref); item.set(N("Last"), ref); item.set(N("Count"), PDFNumber.of(1)); } pdf.context.assign(refs[i], item); }); pdf.context.assign(root, pdf.context.obj({ Type: "Outlines", First: refs[0], Last: refs.at(-1), Count: refs.length })); pdf.catalog.set(N("Outlines"), root); return pdf; };
/** Turned pages, corners away from 0,0, crop boxes (one larger than the paper), left-over scaling, an empty page, a shared list of contents, the same page twice. */
async function oddPages() {
  const pdf = await PDFDocument.create(), N = PDFName.of;
  const kinds = [[[100, 200, 695, 1042], null, 90], [[0, 0, 595, 842], [50, 100, 450, 700], 270], [[-300, -400, 295, 442], null, 180], [[0, 0, 842, 595], [-50, -50, 900, 700], 0], [[0, 0, 200, 300], null, 0], [[0, 0, 595, 842], [100, 100, 500, 400], 90], [[0, 0, 595, 842], null, 0], [[0, 0, 595, 842], null, 0]];
  for (const [i, [media, crop, turn]] of kinds.entries()) {
    const p = pdf.addPage(), [x, y, x2, y2] = crop && i !== 3 ? crop : media;
    if (i !== 5) { p.drawRectangle({ x: x + 5, y: y + 5, width: 60, height: 30, color: rgb(0, 0.6, 0) }); p.drawRectangle({ x: x2 - 45, y: y2 - 25, width: 40, height: 20, color: rgb(0, 0, 0.8) }); p.drawText(`Odd ${i + 1}`, { x: x + 80, y: y + 100, size: 20 }); }
    p.node.set(N("MediaBox"), pdf.context.obj(media)); if (crop) p.node.set(N("CropBox"), pdf.context.obj(crop)); p.setRotation(degrees(turn));
  }
  pdf.getPage(4).node.set(N("Contents"), pdf.context.register(pdf.context.stream("0.5 0 0 0.5 30 40 cm 1 0 0 rg 0 0 50 50 re f")));
  pdf.getPage(5).node.delete(N("Contents"));
  await pdf.flush();
  const shared = pdf.context.register(pdf.context.obj([pdf.context.register(pdf.context.stream("0 0.6 0 rg 20 20 90 90 re f"))]));
  for (const i of [6, 7]) pdf.getPage(i).node.set(N("Contents"), shared);
  const tree = pdf.catalog.lookup(N("Pages")); tree.lookup(N("Kids")).push(pdf.getPage(6).ref); tree.set(N("Count"), PDFNumber.of(9));
  return pdf.save();
}
const oddFile = file("odd.pdf", await oddPages());
/** What a tool changed on a page, as the reader shows it: [left, top, right, bottom] in points, the page size, and the amount of ink. */
const changes = (n, name = "odd.pdf") => page.evaluate(async ([n, name]) => {
  const draw = async (doc) => { const p = await doc.pdf.getPage(n), v = p.getViewport({ scale: 2 }), c = document.createElement("canvas"); c.width = v.width; c.height = v.height; const g = c.getContext("2d", { willReadFrequently: true }); await p.render({ canvasContext: g, canvas: c, viewport: v }).promise; return g.getImageData(0, 0, c.width, c.height); };
  const a = await draw(folio.app.tabs.find((tab) => tab.doc.name === name).doc), b = await draw(folio.app.doc);
  if (a.width !== b.width || a.height !== b.height) return { size: "different" };
  let l = 1e9, t = 1e9, r = -1, d = -1, count = 0;
  for (let i = 0; i < a.data.length; i += 4) if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 60) { const x = (i / 4) % a.width, y = Math.floor(i / 4 / a.width); l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); d = Math.max(d, y + 1); count++; }
  return { box: [l, t, r, d].map((v) => v / 2), width: a.width / 2, height: a.height / 2, count };
}, [n, name]);
const near = (a, b, by, what) => must(Math.abs(a - b) <= by, `${what}: got ${a}, expected about ${b}`);
await check("odd pages: numbers, headers and watermarks sit right", async () => {
  await only1(oddFile);
  same(await page.evaluate(() => folio.app.doc.pages), 9, "pages");
  await result(async () => { await run("tools-numbers"); await submit(); });
  for (let n = 1; n <= 9; n++) { const { box: [l, t, r, b], width, height } = await changes(n); near((l + r) / 2, width / 2, 2, `number on page ${n}, across`); near(height - b, 28.3, 1.5, `number on page ${n}, from the edge`); must(b - t > 5 && b - t < 9 && r - l < 9, `number on page ${n} is not upright: ${[l, t, r, b]}`); }
  await only1(oddFile);
  await result(async () => { await run("tools-header"); await fill("Top right", "見出し 🚀"); await fill("Bottom left", ""); await fill("Bottom right", ""); await submit(); });
  for (let n = 1; n <= 9; n++) { const { box: [l, t, r, b], width } = await changes(n); near(r, width - 28.3, 4, `header on page ${n}, right`); near(t, 28.3, 5, `header on page ${n}, top`); must(r - l > 30 && b - t < 16, `header on page ${n}: ${[l, t, r, b]}`); }
  for (const [text, angle] of [["DRAFT", 45], ["Черновик 草稿 🚀", 45], ["Черновик ".repeat(30).trim(), 0]]) {
    await only1(oddFile);
    await result(async () => { await run("tools-watermark"); await fill("Text", text); await field("Angle").locator("input").fill(String(angle)); await field("Strength (%)").locator("input").fill("100"); await submit(); });
    for (let n = 1; n <= 9; n++) { const { box: [l, t, r, b], width, height } = await changes(n); near((l + r) / 2, width / 2, width * 0.04, `${text.slice(0, 12)} on page ${n}, across`); near((t + b) / 2, height / 2, width * 0.04, `${text.slice(0, 12)} on page ${n}, up`); if (!angle) near(r - l, width * 0.6, width * 0.03, `width of the long watermark on page ${n}`); }
  }
});
await check("odd pages: sheets, crop, paper size", async () => {
  await only1(oddFile);
  await result(async () => { await run("tools-per-sheet"); await radio("Pages per sheet", "9"); await tick("Line around each page", false); await submit(); });
  const far = await page.evaluate(async () => { // every cell against the page itself
    const old = folio.app.tabs.find((tab) => tab.doc.name === "odd.pdf").doc, sheet = await folio.renderPage(folio.app.doc, 1, { scale: 2 }), W = sheet.width / 2, H = sheet.height / 2, cw = (W - 56) / 3, ch = (H - 56) / 3, out = [];
    for (let i = 0; i < 9; i++) {
      const v = (await old.pdf.getPage(i + 1)).getViewport({ scale: 1 }), k = Math.min(cw / v.width, ch / v.height), w = Math.round(v.width * k * 2), h = Math.round(v.height * k * 2), one = await folio.renderPage(old, i + 1, { width: w });
      const x = (18 + (i % 3) * (cw + 10) + (cw - v.width * k) / 2) * 2, y = (18 + Math.floor(i / 3) * (ch + 10) + (ch - v.height * k) / 2) * 2;
      const data = [[one, 0, 0, one.width, one.height], [sheet, x, y, w, h]].map(([source, ...from]) => { const c = document.createElement("canvas"); c.width = 60; c.height = 60; const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.fillStyle = "#fff"; g.fillRect(0, 0, 60, 60); g.drawImage(source, ...from, 0, 0, 60, 60); return g.getImageData(0, 0, 60, 60).data; });
      let sum = 0; for (let j = 0; j < data[0].length; j++) sum += Math.abs(data[0][j] - data[1][j]); out.push(Math.round((sum / data[0].length) * 10) / 10);
    }
    return out;
  });
  must(far.every((n) => n < 4), `cells that differ from their page: ${far}`);
  await only1(oddFile);
  let r = await result(async () => { await run("tools-crop-margins"); for (const side of ["Top", "Bottom", "Right"]) await fill(`${side} (mm)`, 0); await fill("Left (mm)", 10); await submit(); });
  same(r.pages.map((p) => p[0]), [842, 600, 595, 842, 200, 300, 595, 595, 595].map((w) => Math.round(w - 28.35)), "widths after the crop");
  await run("tools-crop-margins"); await fill("Left (mm)", 500); await submit();
  await page.locator(".toast", { hasText: "larger than the page" }).waitFor();
  await only1(oddFile);
  r = await result(async () => { await run("tools-resize"); await fill("Margin (mm)", 10); await submit(); });
  must(r.pages.every(([w, h]) => (w === 595 && h === 842) || (w === 842 && h === 595)), `sizes ${JSON.stringify(r.pages)}`);
  same(r.pages.map((p) => p[2]), [90, 270, 180, 0, 0, 90, 0, 0, 0], "turns");
});
await check("bad values are refused in words", async () => {
  await only1(mix);
  const refused = async (id, values, text) => { await run(id); for (const [label, value] of values) await fill(label, value); await submit(); await page.locator("dialog[open] .error", { hasText: text }).waitFor({ timeout: 2000 }); await page.keyboard.press("Escape"); await page.waitForFunction(() => !document.querySelector("dialog[open]")); };
  for (const bad of ["0", "9", "3-1", "x", "1;2", "-3", "1.5", ","]) await refused("tools-extract", [["Pages", bad]], "Enter pages between 1 and 4");
  await refused("tools-resize", [["Margin (mm)", 500]], "from 0 to 60");
  await refused("tools-resize", [["Margin (mm)", ""]], "enter a number");
  await refused("tools-crop-margins", [["Top (mm)", -5]], "0 or more");
  await refused("tools-numbers", [["Size", 900]], "from 4 to 72");
  await refused("tools-bates", [["Digits", 2.5]], "1 to 12 digits");
  await refused("tools-watermark", [["Text", "  "]], "Enter a text");
  await refused("tools-split", [["Pages per file", 0]], "1 or more");
  await refused("tools-lock", [["Password", "a"], ["Password again", "b"]], "not the same");
  const r = await result(async () => { await run("tools-extract"); await fill("Pages", " 4-, 2 – 3 ,2"); await submit(); });
  same(r.count, 3, "a loosely written range");
  await run("tools-delete"); await fill("Pages to delete", "all"); await submit(); await page.locator(".toast", { hasText: "at least one page" }).waitFor();
});
await check("contents lists survive merge, split and sheets", async () => {
  const book = async (name, title) => file(name, await outlined(await PDFDocument.load(await report(6, title)), [["Part one", 0, ["Deeper", 1]], ["Part two", 3], ["The end", 5]]).save());
  const a = await book("book-a.pdf", "Book A"), b = await book("book-b.pdf", "Book B");
  const tree = () => page.evaluate(async () => { const { pdf } = folio.app.doc, read = async (list) => Promise.all(list.map(async ({ title, dest, items }) => [title, (await pdf.getPageIndex(dest[0])) + 1, ...(items.length ? [await read(items)] : [])])); return read(await pdf.getOutline() ?? []); });
  await only1(a);
  await result(async () => {
    await run("tools-merge");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByRole("button", { name: "Add files" }).click()]);
    await chooser.setFiles([b]); await page.waitForFunction(() => document.querySelectorAll(".tools-files li").length === 2);
    await dialog.locator("li input").nth(1).fill("2-4"); await submit();
  });
  same(await tree(), [["book-a", 1, [["Part one", 1, [["Deeper", 2]]], ["Part two", 4], ["The end", 6]]], ["book-b", 7, [["Part one", 7, [["Deeper", 7]]], ["Part two", 9]]]], "merged contents");
  await only1(a);
  const zip = unzipSync((await download(async () => { await run("tools-split"); await pick("Split", "At the contents (3 parts)"); await submit(); })).bytes);
  same(Object.keys(zip), ["book-a 1 Part one.pdf", "book-a 2 Part two.pdf", "book-a 3 The end.pdf"], "parts");
  await only1(file("part.pdf", Object.values(zip)[0]));
  same([await tree(), await page.evaluate(() => folio.app.doc.pages)], [[["Part one", 1, [["Deeper", 2]]]], 3], "contents of a part");
  await only1(a);
  await result(async () => { await run("tools-per-sheet"); await submit(); });
  same(await tree(), [["Part one", 1, [["Deeper", 1]]], ["Part two", 2], ["The end", 3]], "contents of the sheets");
  await only1(a);
  await result(async () => { await run("tools-gray"); await submit(); });
  same((await tree()).length, 3, "contents of the grey copy");
  await only1(a);
  const ranges = unzipSync((await download(async () => { await run("tools-split"); await pick("Split", "At the ranges I enter"); await fill("Ranges", "1,6; 2-3;"); await submit(); })).bytes);
  same(Object.keys(ranges), ["book-a 1 (pages 1 and others).pdf", "book-a 2 (pages 2-3).pdf"], "names of ranges");
});
const annotate = () => page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations.push({ id: "mine1", page: 1, type: "highlight", color: "#ffcc00", opacity: 0.5, rects: [[60, 710, 300, 730]], text: "x", comment: "my comment", tags: [], created: 1, modified: 1 }, { id: "mine2", page: 1, type: "text", color: "#cc0000", opacity: 1, rect: [300, 300, 540, 340], text: "Typed here", size: 20, comment: "", tags: [], created: 1, modified: 1 }); doc.changed("annotations"); });
await check("notes made in the app and form entries come along", async () => {
  await only1(mix);
  await annotate();
  await page.evaluate(async () => { const { pdf } = folio.app.doc, list = await (await pdf.getPage(3)).getAnnotations(); pdf.annotationStorage.setValue(list.find((a) => a.fieldName === "name").id, { value: "Filled in" }); });
  await result(async () => { await run("tools-extract"); await fill("Pages", "1, 3"); await submit(); });
  const pdf = await PDFDocument.load(await bytesOf());
  same(pdf.getForm().getTextField("name").getText(), "Filled in", "form entry");
  const types = () => page.evaluate(async () => (await (await folio.app.doc.pdf.getPage(1)).getAnnotations()).map((a) => a.subtype).filter((type) => type !== "Popup").sort());
  same(await types(), ["FreeText", "Highlight", "Link", "Link"], "annotations");
  await page.evaluate(() => folio.showTab(folio.app.tabs[0]));
  await result(async () => { await run("tools-clean"); await tick("Comments and drawings by others"); await submit(); });
  same(await types(), ["FreeText", "Highlight", "Link", "Link"], "marks made here stay");
  await page.evaluate(() => folio.showTab(folio.app.tabs[0]));
  await result(async () => { await run("tools-booklet"); await submit(); });
  const ink = await page.evaluate(async () => { const c = await folio.renderPage(folio.app.doc, 1, { scale: 1 }), d = c.getContext("2d").getImageData(c.width / 2, 0, c.width / 2, c.height).data; let yellow = 0, red = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] > 230 && d[i + 2] < 180 && d[i + 1] > 180) yellow++; if (d[i] > 180 && d[i + 1] < 120 && d[i + 2] < 120) red++; } return [yellow, red]; });
  must(ink[0] > 300 && ink[1] > 20, `marks on the booklet: ${ink}`);
});
await check("locked files: tools keep the lock, wrong passwords fail elsewhere too", async () => {
  await only1(mix);
  await result(async () => { await run("tools-lock"); await fill("Password", "tür 5"); await fill("Password again", "tür 5"); await tick("Ask readers not to print, copy or change"); await submit(); });
  const refuses = async (bytes) => { for (const options of [{}, { password: "" }, { password: "tur 5" }]) must(!(await PDFDocument.load(bytes, options).then(() => true, () => false)), `it opens with ${JSON.stringify(options)}`); const path = file("check-lock.pdf", bytes); for (const extra of [[], ["-upw", "wrong"], ["-opw", ""]]) { const out = spawnSync("pdftotext", [...extra, path, "-"]); if (!out.error) must(out.status !== 0 && !out.stdout.toString().includes("Lantern"), "another program opens it without the password"); } const right = spawnSync("pdftotext", ["-enc", "UTF-8", "-upw", "tür 5", path, "-"]); if (!right.error) must(right.stdout.toString().includes("Annual Lantern Study"), "another program cannot open it with the password"); };
  await refuses(await bytesOf());
  const may = await page.evaluate(async () => [...await folio.app.doc.pdf.getPermissions()]);
  must(![4, 8, 16].some((flag) => may.includes(flag)), `the limits are not in the file: ${may}`);
  await annotate();
  let r = await result(async () => { await run("tools-numbers"); await submit(); });
  must(r.texts[0].endsWith("1") && r.count === 4, "numbers in a locked file");
  await refuses(await bytesOf());
  const zip = unzipSync((await download(async () => { await run("tools-split"); await submit(); })).bytes);
  for (const part of Object.values(zip)) must(!(await PDFDocument.load(part).then(() => true, () => false)), "a part has no lock");
  r = await result(async () => { await run("tools-merge"); await page.waitForSelector(".tools-files li input"); await submit(); });
  await page.locator(".toast", { hasText: "has no password" }).waitFor();
  const limited = await PDFDocument.load(await mixed()); limited.encrypt({ userPassword: "", ownerPassword: "boss", permissions: { printing: false } });
  await only1(file("limits.pdf", await limited.save()));
  await annotate();
  r = await result(async () => { await run("tools-extract"); await fill("Pages", "1"); await submit(); });
  must(r.count === 1 && r.texts[0].includes("Annual"), "a file that only asks for limits");
});
await check("one page, and cancelling half-way", async () => {
  const single = file("one.pdf", await report(1));
  for (const [id, count] of [["tools-reverse", 1], ["tools-per-sheet", 1], ["tools-booklet", 2], ["tools-rotate", 1], ["tools-repair", 1]]) { await only1(single); const r = await result(async () => { await run(id); if (!["tools-reverse", "tools-repair"].includes(id)) await submit(); }); same(r.count, count, id); }
  await run("tools-delete"); await submit(); await page.locator(".toast", { hasText: "at least one page" }).waitFor();
  await only1(file("long.pdf", await report(300)));
  for (const start of [async () => { await run("tools-gray"); await submit(); }, async () => { await run("tools-images"); await submit(); }, async () => { await run("tools-split"); await submit(); }]) { // several pages per sheet is done before Cancel can be pressed
    await start();
    await page.locator(".working button").click();
    await page.waitForFunction(() => !document.querySelector(".working"));
    await page.waitForTimeout(150);
    same(await page.evaluate(() => [folio.app.tabs.length, folio.app.doc.name]), [1, "long.pdf"], "after Cancel");
  }
});
await check("pictures: see-through, huge, tiny, wrong; text in other letters", async () => {
  const [clear, dot, huge] = (await page.evaluate(() => [[400, 200], [1, 1], [9000, 500]].map(([w, h]) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const p = c.getContext("2d"); p.fillStyle = "#0a0"; p.fillRect(0, 0, w / 2 || 1, h); return c.toDataURL().split(",")[1]; }))).map((data) => Buffer.from(data, "base64"));
  const from = async (paths) => { const before = await page.evaluate(() => folio.app.doc?.id); const [chooser] = await Promise.all([page.waitForEvent("filechooser"), run("tools-from-images")]); await chooser.setFiles(paths); await submit(); await page.waitForFunction((id) => folio.app.doc && folio.app.doc.id !== id && folio.app.doc.openTime, before); return look(); };
  const r = await from([file("1.png", clear), file("2.png", dot), file("3.png", huge), file("4.png", Buffer.from("not a picture"))]);
  same(r.pages.map((p) => p.slice(0, 2)), [[300, 150], [3, 3], [6750, 375]], "sizes");
  await page.locator(".toast", { hasText: "4.png" }).waitFor();
  const image = (await PDFDocument.load(await bytesOf())).context.enumerateIndirectObjects().map(([, o]) => o).find((o) => o.dict?.get(PDFName.of("SMask")));
  must(image, "the see-through part is lost");
  await only1(mix);
  await result(async () => { await run("tools-watermark"); await radio("Watermark", "Picture"); await field("Picture").locator("input").setInputFiles(file("clear.png", clear)); await field("Strength (%)").locator("input").fill("100"); await field("Angle").locator("input").fill("0"); await submit(); });
  const { box, width } = await changes(2, "mixed.pdf");
  near(box[0], width * 0.2, 2, "left edge of the picture"); near(box[2], width * 0.5, 2, "right edge of the part that is not see-through");
  await run("tools-watermark"); await radio("Watermark", "Picture"); await field("Picture").locator("input").setInputFiles(file("bad.png", Buffer.from("nope"))); await submit();
  await page.locator(".toast", { hasText: "This picture cannot be read" }).waitFor();
  const text = async (name, data) => { const before = await page.evaluate(() => folio.app.doc?.id); await run("tools-from-text"); await field("From files").locator("input").setInputFiles(file(name, data)); await submit(); await page.waitForFunction(() => document.querySelector("dialog[open] h2")?.textContent === "How it looks"); await submit(); await page.waitForFunction((id) => folio.app.doc.id !== id && folio.app.doc.openTime, before); return look(); };
  must((await text("utf16.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Größe\r\nzwei", "utf16le")]))).texts[0].startsWith("Größe zwei"), "UTF-16");
  must((await text("old.txt", Buffer.from("Gr\xf6\xdfe\rzwei\x00\x07", "latin1"))).texts[0].startsWith("Größe zwei"), "old Windows letters");
  const emoji = await text("emoji.md", `# 日本語の見出し 🎉\n\n${"👨‍👩‍👧‍👦🇩🇪".repeat(60)}\n\nمرحبا بالعالم\n\nPlain words`);
  must(emoji.count === 1 && emoji.texts[0].includes("Plain words"), "emoji");
  await page.locator(".view-box[data-slot=full] .page canvas").first().screenshot({ path: join(folder, "emoji.png") });
});
await check("1000 pages through the tools", async () => {
  await only1(file("report-1000.pdf", await report(1000)));
  const times = [];
  for (const [id, before] of [["tools-header", () => fill("Top left", "第一章")], ["tools-per-sheet"]]) {
    await page.evaluate(() => folio.showTab(folio.app.tabs[0]));
    const t = Date.now();
    await result(async () => { await run(id); await before?.(); await submit(); });
    times.push(`${id.slice(6)} ${Date.now() - t} ms`);
  }
  const size = await page.evaluate(() => folio.app.tabs.map((tab) => [tab.doc.name, tab.doc.pages, tab.doc.size]));
  same(size.map((s) => s[1]).sort(), [1000, 1000, 500], "pages");
  const [start, headed] = ["report-1000.pdf", "report-1000 (header).pdf"].map((name) => size.find((s) => s[0] === name)[2]);
  must(headed < start + 600000, `one picture for every page: ${headed}`);
  return times.join(", ");
});
await close();
const bad = errors.filter((text) => !/Warning: (Indexing all PDF objects|Invalid|XRef)|The margins are larger than the page|This picture cannot be read|^(4|bad)\.png /.test(text));
if (bad.length) { failed++; console.log("FAIL page errors:", [...new Set(bad)].slice(0, 8)); }
console.log(failed ? `${failed} failed (${folder})` : "All checks passed.");
process.exit(failed ? 1 : 0);
