// Checks the markup feature. Usage: node test/markup.check.mjs --dir dist --port 5201 [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts, degrees } from "@cantoo/pdf-lib";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", null);
let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === "" ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`); if (!ok) failed++; };
const folder = mkdtempSync(join(tmpdir(), "markup-")), file = (name, bytes) => { const path = join(folder, name); writeFileSync(path, bytes); return path; };

const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5201")) });
const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const list = () => page.evaluate(() => folio.app.doc.saved.annotations);
const run = (id) => page.evaluate((command) => { folio.runCommand(command); }, id);
const put = () => page.keyboard.press("Escape");
const box = () => page.locator('.view-box[data-slot=full] .page[data-page-number="1"]').boundingBox();
const drag = async (points, steps = 6) => { const b = await box(), at = ([x, y]) => [b.x + x, b.y + y]; await page.mouse.move(...at(points[0])); await page.mouse.down(); for (const p of points.slice(1)) await page.mouse.move(...at(p), { steps }); await page.mouse.up(); await page.waitForTimeout(40); };
const click = async (x, y) => { const b = await box(); await page.mouse.click(b.x + x, b.y + y); await page.waitForTimeout(40); };
const pickText = (from, to = from) => page.evaluate(([a, b]) => { const spans = document.querySelectorAll('.view-box[data-slot=full] .page[data-page-number="1"] .textLayer span[role=presentation]'), range = document.createRange(); range.setStart(spans[a].firstChild, 0); range.setEnd(spans[b].firstChild, spans[b].firstChild.length); getSelection().removeAllRanges(); getSelection().addRange(range); }, [from, to]);
const tool = async (id) => { await run(id); await page.waitForFunction((name) => folio.activeTool() === name, id); };
const saved = (bytes) => file("saved.pdf", bytes);
const exported = async () => Buffer.from(await page.evaluate(async () => { const bytes = await folio.exportPdf(folio.app.doc); let s = ""; for (let i = 0; i < bytes.length; i += 30000) s += String.fromCharCode(...bytes.subarray(i, i + 30000)); return btoa(s); }), "base64");
/** Every stream and string of a PDF, readable. */
async function everything(bytes) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  let text = "";
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream) { text += object.dict.toString(); let data = object.contents; if (String(object.dict.get(PDFName.of("Filter"))).includes("Flate")) { try { data = inflateSync(data); } catch { /* a picture */ } } text += Buffer.from(data).toString("latin1"); } else text += object.toString();
  }
  const words = text.replace(/<([\da-f\s]+)>/gi, (_, hex) => ` ${Buffer.from(hex.replace(/\s/g, ""), "hex").toString("latin1")} `);
  return text + words + words.replaceAll("\0", "") + Buffer.from(bytes).toString("latin1");
}

try {
  await open(file("mixed.pdf", await mixed()));

  /* Marking text */
  await pickText(1);
  await page.locator("#pop button", { hasText: "Highlight" }).click();
  let all = await list();
  check("highlight from the small toolbar", all.length === 1 && all[0].type === "highlight" && all[0].text.startsWith("The World Health"), all);
  await pickText(2);
  await page.waitForSelector("#pop:not([hidden])");
  await shot("selection");
  await page.keyboard.press("u"); await pickText(3); await page.keyboard.press("x"); await pickText(4); await page.keyboard.press("Shift+U");
  check("underline, strike and squiggle by keys", (await list()).map((a) => a.type).join() === "highlight,underline,strike,squiggle", await list());
  await page.keyboard.press("h"); await pickText(5); await page.waitForTimeout(350); await put();
  all = await list();
  check("highlight mode marks what is selected", all.length === 5 && all[4].type === "highlight");
  await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z"); await page.keyboard.press("Control+y");
  check("undo and redo", (await list()).length === 4);

  /* Drawing. The page is 595 x 842 units wide; the window shows it at some scale. */
  await tool("markup-ink"); await drag([[120, 620], [180, 580], [240, 640], [300, 590]]);
  await tool("markup-marker"); await drag([[120, 330], [420, 330]]);
  await tool("markup-rect"); await drag([[340, 560], [440, 630]]);
  await tool("markup-ellipse"); await drag([[460, 560], [560, 630]]);
  await tool("markup-line"); await drag([[580, 560], [660, 630]]);
  await tool("markup-arrow"); await drag([[680, 630], [760, 560]]);
  await shot("tool");
  await tool("markup-measure"); await drag([[120, 540], [420, 540]]);
  all = (await list()).slice(4);
  check("pen, marker, rectangle, ellipse, line, arrow, distance", all.map((a) => a.type).join() === "ink,marker,rect,ellipse,line,arrow,measure", all.map((a) => a.type));
  check("a pen line is kept short", all[0].strokes[0].length > 3 && all[0].strokes[0].length < 25, all[0].strokes[0].length);
  const b = await box();
  await tool("markup-poly");
  for (const [x, y] of [[800, 560], [880, 580], [850, 640]]) await page.mouse.click(b.x + x, b.y + y);
  await page.mouse.click(b.x + 800, b.y + 560);
  await tool("markup-area");
  for (const [x, y] of [[560, 200], [660, 200], [660, 260]]) await page.mouse.click(b.x + x, b.y + y);
  await page.keyboard.press("Enter");
  await put();
  all = await list();
  check("polygon and area", all.at(-2).type === "poly" && all.at(-2).closed && all.at(-1).type === "area" && all.at(-1).points.length === 3, all.slice(-2));
  await tool("markup-text"); await click(500, 300); await page.keyboard.type("Written here, héllo"); await page.keyboard.press("Escape");
  all = await list();
  check("text box", all.at(-1).type === "text" && all.at(-1).text === "Written here, héllo" && all.at(-1).rect[3] > all.at(-1).rect[1], all.at(-1));
  await tool("markup-note"); await click(800, 120); await page.locator("dialog textarea").fill("Check this = later"); await page.locator("dialog input").fill("todo, chapter 1"); await page.locator("dialog .primary").click();
  await page.waitForFunction(() => folio.app.doc.saved.annotations.at(-1).type === "note");
  check("sticky note with tags", (await list()).at(-1).tags.join() === "todo,chapter 1");

  /* Stamp, signature, picture */
  await run("markup-stamps"); await page.locator("#menu button", { hasText: "Approved" }).click(); await page.waitForFunction(() => folio.activeTool() === "markup-place"); await click(850, 330);
  check("stamp", (await list()).at(-1).type === "stamp" && (await list()).at(-1).text === "APPROVED");
  await put(); await put();
  await run("markup-sign"); await page.waitForSelector(".markup-pad");
  const pad = await page.locator(".markup-pad").boundingBox();
  await page.mouse.move(pad.x + 80, pad.y + 120); await page.mouse.down(); await page.mouse.move(pad.x + 180, pad.y + 50, { steps: 8 }); await page.mouse.move(pad.x + 260, pad.y + 130, { steps: 8 }); await page.mouse.move(pad.x + 420, pad.y + 70, { steps: 8 }); await page.mouse.up();
  await shot("sign");
  await page.locator("dialog .primary").click(); await page.waitForFunction(() => folio.activeTool() === "markup-place"); await click(420, 480);
  check("signature is placed", (await list()).at(-1).type === "signature" && (await list()).at(-1).image.startsWith("data:image/png"));
  await put(); await put();
  await run("markup-sign"); await page.waitForSelector(".markup-saved .pick");
  check("signature is kept for the next time", await page.locator(".markup-saved .pick").count() === 1);
  await page.keyboard.press("Escape"); await page.waitForSelector("dialog", { state: "detached" });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), run("markup-image")]);
  await chooser.setFiles(new URL("../assets/icon.png", import.meta.url).pathname); await page.waitForFunction(() => folio.activeTool() === "markup-place"); await click(650, 480);
  check("picture is placed", (await list()).at(-1).type === "image");
  await put(); await put();
  await page.keyboard.press("Control+z"); // it is in the way of the next steps

  /* Selecting and changing */
  const rectOf = async (type) => (await list()).find((a) => a.type === type);
  const spot = async (type, fx, fy) => page.evaluate(([name, x, y]) => { const a = folio.app.doc.saved.annotations.find((item) => item.type === name), r = folio.app.view.screenRect(a.page, a.rect); return [r.left + r.width * x, r.top + r.height * y]; }, [type, fx, fy]);
  const before = await rectOf("stamp");
  await page.mouse.click(...await spot("stamp", 0.5, 0.5)); await page.waitForSelector(".markup-edit");
  await page.waitForTimeout(100); await shot("select");
  const from = await spot("stamp", 0.5, 0.5);
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] - 60, from[1] + 40, { steps: 5 }); await page.mouse.up();
  const after = await rectOf("stamp");
  check("move", after.rect[0] < before.rect[0] - 20 && after.rect[1] < before.rect[1] - 10 && Math.abs((after.rect[2] - after.rect[0]) - (before.rect[2] - before.rect[0])) < 0.1, [before.rect, after.rect]);
  const corner = await spot("stamp", 1, 1);
  await page.mouse.move(...corner); await page.mouse.down(); await page.mouse.move(corner[0] + 50, corner[1] + 20, { steps: 5 }); await page.mouse.up();
  const bigger = await rectOf("stamp");
  check("resize keeps the shape of a stamp", bigger.rect[2] > after.rect[2] + 10 && Math.abs((bigger.rect[2] - bigger.rect[0]) / (bigger.rect[3] - bigger.rect[1]) - (after.rect[2] - after.rect[0]) / (after.rect[3] - after.rect[1])) < 0.05);
  await page.locator(".markup-edit [title=Blue]").click();
  check("colour", (await rectOf("stamp")).color === "#8ecbff");
  const count = (await list()).length;
  await page.keyboard.press("Control+d"); await page.waitForTimeout(100); check("duplicate", (await list()).length === count + 1);
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("Delete"); check("delete by key", (await list()).length === count);
  await put(); await put();
  await tool("markup-select"); await drag([[330, 552], [790, 650]]);
  check("select several", await page.locator(".markup-edit small").first().textContent() === "4 selected", await page.locator("#pop").innerText());
  await put(); await put();
  await tool("markup-eraser"); await drag([[620, 595], [622, 597]]); await put();
  check("eraser", !(await list()).some((a) => a.type === "line") && (await list()).length === count - 1, [count, (await list()).map((a) => a.type)]);

  /* Panel and export */
  await run("panel-annotations"); await page.waitForSelector(".markup-list .item");
  check("panel lists everything", await page.locator(".markup-list .item").count() === count - 1);
  await page.locator("[aria-label='Filter by text or comment']").fill("later"); check("panel filter", await page.locator(".markup-list .item").count() === 1);
  await page.locator("[aria-label='Filter by text or comment']").fill("");
  await page.locator(".markup-list .go").first().click(); await page.waitForTimeout(400);
  await shot("panel");
  await page.evaluate(() => folio.setTheme("Ink")); await tool("markup-ink"); await shot("dark"); await put(); await page.evaluate(() => folio.setTheme("Paper"));
  const download = async (label) => { await page.locator("[aria-label='Export or delete']").click(); const [got] = await Promise.all([page.waitForEvent("download"), page.locator("#menu button", { hasText: label }).click()]); return readFileSync(await got.path(), "utf8"); };
  const md = await download("Save as Markdown"), csv = await download("CSV"), html = await download("HTML");
  check("Markdown, CSV and HTML", md.includes("> The World Health Organization") && md.includes("#todo") && csv.includes(`"todo; chapter 1"`) && html.includes("<h2>Page 1</h2>") && html.includes("Check this = later"), md.slice(0, 300));

  /* Written into the PDF */
  const copy = await exported(), pdf = await PDFDocument.load(copy);
  const annots = pdf.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray), kinds = Array.from({ length: annots.size() }, (_, i) => annots.lookup(i).get(PDFName.of("Subtype")).toString().slice(1));
  check("the copy has real PDF annotations", ["Highlight", "Underline", "StrikeOut", "Squiggly", "Ink", "Square", "Circle", "Line", "Polygon", "FreeText", "Text"].every((kind) => kinds.includes(kind)), kinds);
  const pixels = (bytes, n) => page.evaluate(async ([data, number]) => { const pdf = await folio.loadPdf(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); const canvas = await folio.renderPage({ pdf }, number, { width: 700 }); const url = canvas.toDataURL(); await pdf.destroy(); return url; }, [bytes.toString("base64"), n]);
  if (shots) writeFileSync(join(shots, "copy.png"), Buffer.from((await pixels(copy, 1)).split(",")[1], "base64"));
  await page.locator("#dock-left [aria-label='Close panel']").click();
  await page.setInputFiles("#file", saved(copy)); await page.waitForFunction(() => folio.app.doc.name === "saved.pdf");
  check("the copy is a document of its own", (await list()).length === 0);

  /* Turned pages: what is on screen and what is in the copy have to be in the same place */
  const turned = await PDFDocument.create(), face = await turned.embedFont(StandardFonts.Helvetica);
  for (const angle of [90, 180, 270]) { const p = turned.addPage([400, 600]); p.setRotation(degrees(angle)); p.drawText(`Turned by ${angle}`, { x: 200, y: 300, size: 18, font: face, rotate: degrees(angle) }); }
  await open(file("turned.pdf", await turned.save()));
  const image = "data:image/png;base64," + readFileSync(new URL("../assets/icon.png", import.meta.url)).toString("base64");
  const apart = await page.evaluate(async (picture) => {
    const { doc } = folio.app;
    const make = (type, page, more) => ({ id: `${type}${page}`, page, type, color: "#e5383b", opacity: 1, width: 3, comment: "", tags: [], created: 0, modified: 0, ...more });
    doc.saved.annotations = [1, 2, 3].flatMap((n) => [make("stamp", n, { rect: n % 2 ? [40, 60, 100, 260] : [40, 60, 240, 120], text: "TOP" }), make("text", n, { rect: n % 2 ? [120, 60, 160, 260] : [40, 140, 240, 180], text: "Some words", size: 24 }), make("image", n, { rect: [280, 440, 360, 520], image: picture }), make("underline", n, { rects: [n % 2 ? [200, 60, 220, 260] : [40, 200, 240, 220]], text: "" }), make("ellipse", n, { rect: [40, 400, 140, 540] }), make("ink", n, { color: "#1f5fd6", strokes: [[[200, 400, 0.2], [230, 440, 0.5], [260, 400, 0.9], [270, 460, 1]]] })]);
    doc.changed("annotations");
    const copy = await folio.loadPdf(await folio.exportPdf(doc)), out = [];
    for (const n of [1, 2, 3]) {
      const [plain, written] = [await folio.renderPage(doc, n, { width: 500 }), await folio.renderPage({ pdf: copy }, n, { width: 500 })], g = plain.getContext("2d");
      const box = document.createElement("div"), p = await doc.pdf.getPage(n), viewport = p.getViewport({ scale: 500 / p.getViewport({ scale: 1 }).width });
      window.markupPaint ??= null;
      const view = folio.app.view;
      view.goTo(n); for (let i = 0; i < 60 && !view.pageView(n).div.querySelector("[data-layer=markup] svg"); i++) await new Promise((done) => setTimeout(done, 50));
      const shown = view.pageView(n).div.querySelector("[data-layer=markup] svg").cloneNode(true);
      shown.setAttribute("xmlns", "http://www.w3.org/2000/svg"); shown.setAttribute("width", viewport.width); shown.setAttribute("height", viewport.height);
      const img = new Image(); img.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(shown)], { type: "image/svg+xml" })); await img.decode(); g.drawImage(img, 0, 0, plain.width, plain.height);
      const a = g.getImageData(0, 0, plain.width, plain.height).data, b = written.getContext("2d").getImageData(0, 0, plain.width, plain.height).data;
      let ink = 0, wrong = 0; for (let i = 0; i < a.length; i += 4) { const dark = a[i] + a[i + 1] + a[i + 2] < 600, there = b[i] + b[i + 1] + b[i + 2] < 600; if (dark) ink++; if (dark !== there) wrong++; }
      out.push([Math.round((wrong / ink) * 100), written.toDataURL()]);
    }
    await copy.destroy();
    return out;
  }, image);
  if (shots) apart.forEach(([, url], i) => writeFileSync(join(shots, `turned-${i}.png`), Buffer.from(url.split(",")[1], "base64")));
  check("the copy looks like the screen, on turned pages too", apart.every(([percent]) => percent < 25), apart.map(([percent]) => percent));

  const written = await page.evaluate(async () => {
    const { doc } = folio.app;
    doc.saved.annotations = [{ id: "e", page: 2, type: "text", color: "#1d1d1b", rect: [60, 400, 300, 440], size: 18, text: "Привет 🎉", opacity: 1, tags: [], comment: "" }, { id: "bad", page: 2, type: "image", rect: [0, 0, 10, 10], image: "javascript:x", tags: [] }];
    doc.changed("annotations");
    const copy = await folio.loadPdf(await folio.exportPdf(doc)), g = (await folio.renderPage({ pdf: copy }, 2, { scale: 2 })).getContext("2d"), { data } = g.getImageData(0, 0, g.canvas.width, g.canvas.height), colors = new Set();
    for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 60) colors.add(data[i] >> 5);
    await copy.destroy();
    return colors.size;
  });
  check("letters outside the PDF fonts are kept in the copy", written > 1, written); // the coloured emoji is there

  /* Removal for good */
  await open(file("secret.pdf", await report(12, "Lantern Secrets")));
  const places = await page.evaluate(() => folio.app.doc.index.ready.then((index) => index.search("lantern", { pages: [1] }).length));
  await run("markup-redact-matches"); await page.locator("dialog input").first().fill("lantern"); await page.locator("dialog .primary").click();
  await page.waitForFunction(() => folio.app.doc.saved.annotations.length > 0, null, { timeout: 30000 });
  const total = await page.evaluate(() => [folio.app.doc.saved.annotations.length, folio.app.doc.index.search("lantern").length, folio.app.doc.saved.annotations.filter((a) => a.page === 1).length]);
  check("every match is marked", total[0] === total[1] && total[2] === places, total);
  const fits = await page.evaluate(() => { const view = folio.app.view, a = folio.app.doc.saved.annotations.find((item) => item.page === 1 && item.text === "lantern") ?? folio.app.doc.saved.annotations[0]; const mark = view.screenRect(1, a.rects[0]); const walker = document.createTreeWalker(view.pageView(1).div.querySelector(".textLayer"), NodeFilter.SHOW_TEXT); let best = 1e9; for (let node; (node = walker.nextNode());) for (const m of node.data.matchAll(/lantern/gi)) { const r = document.createRange(); r.setStart(node, m.index); r.setEnd(node, m.index + 7); const c = r.getBoundingClientRect(); best = Math.min(best, Math.abs(c.left - mark.left) + Math.abs(c.right - mark.right) + Math.abs(c.top - mark.top)); } return best; });
  check("marks sit on the words", fits < 4, fits);
  await shot("redact");
  await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations = doc.saved.annotations.filter((a) => a.page <= 2); doc.changed("annotations"); });
  const hidden = await page.evaluate(() => folio.app.doc.index.pages[0].split("\n").filter((line) => line.length > 60).slice(0, 5));
  await run("markup-redact-apply"); await page.locator("dialog .primary").click();
  await page.waitForFunction(() => folio.app.doc.name.includes("(redacted)"), null, { timeout: 40000 });
  await page.waitForTimeout(500); await shot("redacted");
  const clean = Buffer.from(await page.evaluate(async () => { const bytes = await folio.app.doc.bytes(); let s = ""; for (let i = 0; i < bytes.length; i += 30000) s += String.fromCharCode(...bytes.subarray(i, i + 30000)); return btoa(s); }), "base64"), inside = await everything(clean);
  const keep = await page.evaluate(() => folio.app.doc.index.ready.then((index) => [index.pages[0].trim(), index.pages[1].trim(), index.pages[2].length > 200, folio.app.doc.pages]));
  check("removed text is nowhere in the file", hidden.length === 5 && !hidden.some((line) => inside.includes(line)) && !inside.includes("Lantern Secrets"), hidden.filter((line) => inside.includes(line)));
  check("the search for hidden text would have found it", (await everything(await report(12, "Lantern Secrets"))).includes("Lantern Secrets"));
  check("other pages keep their text", keep[0] === "" && keep[1] === "" && keep[2] && keep[3] === 12, keep);
} catch (error) { check(`the check ran to its end (${String(error).split("\n")[0]})`, false); if (shots) await shot("failed"); }
check("no errors on the page", errors.length === 0, errors);
await close();
process.exit(failed ? 1 : 0);
