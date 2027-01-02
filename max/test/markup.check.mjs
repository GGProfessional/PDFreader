// Checks the markup feature. Usage: node test/markup.check.mjs --dir dist --port 5201 [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, StandardFonts, degrees } from "@cantoo/pdf-lib";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", null);
let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === "" ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`); if (!ok) failed++; };
const folder = mkdtempSync(join(tmpdir(), "markup-")), file = (name, bytes) => { const path = join(folder, name); writeFileSync(path, bytes); return path; };

const { page, open, errors, close, context } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5201")) });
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
/** Three pages that say a name and a number everywhere a PDF can: on the page, and in all the places nobody looks at. */
const NAME = "Falconhurst", NUMBER = "4471-9923";
async function telltale({ password } = {}) {
  const pdf = await PDFDocument.create(), c = pdf.context, N = (text) => PDFName.of(text), T = (text) => PDFHexString.fromText(text), S = (text) => PDFString.of(text), face = await pdf.embedFont(StandardFonts.TimesRoman);
  pdf.setTitle(`Report on ${NAME}`); pdf.setAuthor(NAME); pdf.setKeywords([NAME, NUMBER]);
  const [one, two, three] = [1, 2, 3].map(() => pdf.addPage([595, 842]));
  one.drawText("A page about someone", { x: 60, y: 760, size: 20, font: face }); two.drawText("Nothing special here", { x: 60, y: 760, size: 20, font: face }); three.drawText("The end of it", { x: 60, y: 760, size: 20, font: face });
  one.node.setFontDictionary(N("F9"), face.ref);
  // Wide spaces between narrow letters: the text layer puts words of such a line in the wrong place.
  one.node.addContentStream(c.register(c.flateStream(`BT /F9 12 Tf 9 Tw 60 700 Td (i i i i i i i i i i i i i ${NAME} MWMWMWMWMWMW) Tj ET BT /F9 12 Tf 0 Tw 60 620 Td (Account ${NUMBER} is closed) Tj ET`)));
  const form = pdf.getForm(), person = form.createTextField("person"), about = form.createTextField(`about.${NAME}`), pick = form.createDropdown("pick");
  person.setText(`${NAME} junior`); person.addToPage(one, { x: 60, y: 560, width: 200, height: 22 }); person.addToPage(two, { x: 60, y: 560, width: 200, height: 22 });
  about.setText("fine"); about.addToPage(two, { x: 60, y: 500, width: 200, height: 22 }); pick.setOptions(["One", `${NAME} two`]); pick.addToPage(three, { x: 60, y: 560, width: 200, height: 22 });
  const note = (target, parts) => target.node.addAnnot(c.register(c.obj({ Type: "Annot", Rect: [300, 640, 320, 660], ...parts })));
  note(two, { Subtype: "Text", Contents: T(`${NAME} said so`), RC: S(`<body>${NAME}</body>`) }); note(two, { Subtype: "Link", A: { S: "URI", URI: S(`https://example.com/${NAME}`) } }); note(two, { Subtype: "Link", Dest: S(`sec.${NAME}`) }); note(three, { Subtype: "Link", Dest: N(`old${NAME}`) });
  note(three, { Subtype: "FileAttachment", FS: { Type: "Filespec", F: S(`${NAME}.txt`), EF: { F: c.register(c.flateStream(`inside ${NAME}`, { Type: "EmbeddedFile" })) } } });
  await pdf.attach(new TextEncoder().encode(`attached ${NAME}`), `${NAME}.txt`, { mimeType: "text/plain", description: NAME }); await pdf.flush();
  const [root, first, second, last] = [1, 2, 3, 4].map(() => c.nextRef());
  c.assign(root, c.obj({ Type: "Outlines", First: first, Last: last, Count: 3 })); c.assign(first, c.obj({ Title: T(`Chapter on ${NAME.toUpperCase()}`), Parent: root, Next: second, Dest: [one.ref, "Fit"] })); c.assign(second, c.obj({ Title: T("Nothing special"), Parent: root, Prev: first, Next: last, Dest: [two.ref, "Fit"] })); c.assign(last, c.obj({ Title: T("The end"), Parent: root, Prev: second, Dest: [three.ref, "Fit"] }));
  const set = (key, value) => pdf.catalog.set(N(key), value), names = pdf.catalog.lookup(N("Names")) ?? c.obj({});
  names.set(N("Dests"), c.obj({ Names: [S(`sec.${NAME}`), [three.ref, "Fit"]] })); names.set(N("JavaScript"), c.obj({ Names: [S("x"), { S: "JavaScript", JS: S(`var a="${NAME}"`) }] }));
  set("Outlines", root); set("Names", names); set("Dests", c.obj({ [`old${NAME}`]: [two.ref, "Fit"] })); set("PageLabels", c.obj({ Nums: [0, { P: S(`${NAME}-`), S: "D" }] })); set("Metadata", c.register(c.stream(`<x>${NAME}</x>`, { Type: "Metadata", Subtype: "XML" })));
  set("OCProperties", c.obj({ OCGs: [c.register(c.obj({ Type: "OCG", Name: T(`Layer ${NAME}`) }))], D: {} })); set("StructTreeRoot", c.register(c.obj({ Type: "StructTreeRoot", K: { S: "P", Alt: T(NAME) } }))); two.node.set(N("PieceInfo"), c.obj({ App: { Private: T(NAME) } }));
  if (password) pdf.encrypt({ userPassword: password, ownerPassword: password });
  return pdf.save();
}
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
  const download = async (label) => { await page.locator("button[aria-label='Export or delete']").click(); const [got] = await Promise.all([page.waitForEvent("download"), page.locator("#menu button", { hasText: label }).click()]); return readFileSync(await got.path(), "utf8"); };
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
    doc.saved.annotations = [1, 2, 3].flatMap((n) => [make("stamp", n, { rect: n % 2 ? [40, 60, 100, 260] : [40, 60, 240, 120], text: "TOP" }), make("text", n, { rect: n % 2 ? [120, 60, 160, 260] : [40, 140, 240, 180], text: "Some words", size: 24 }), make("image", n, { rect: [280, 440, 360, 520], image: picture }), make("underline", n, { rects: [n % 2 ? [200, 60, 220, 260] : [40, 200, 240, 220]], text: "" }), make("ellipse", n, { rect: [40, 400, 140, 540] }), make("stamp", n, { id: `side${n}`, turn: 90, rect: n % 2 ? [200, 300, 360, 340] : [300, 60, 340, 220], text: "SIDE" }), make("ink", n, { color: "#1f5fd6", strokes: [[[200, 400, 0.2], [230, 440, 0.5], [260, 400, 0.9], [270, 460, 1]]] })]);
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

  /* A photo of a signature with a shadow over it, a typed one, a stamp of one's own, today's date */
  await open(file("mixed-2.pdf", Buffer.concat([await mixed(), Buffer.from("\n% again\n")])));
  const placing = () => page.waitForFunction(() => folio.activeTool() === "markup-place"), rest = async () => { await put(); await put(); }, last = async () => (await list()).at(-1);
  await run("markup-stamps"); await page.locator("#menu button", { hasText: "Your own text" }).click(); await page.locator("dialog textarea").fill("Seen by\nMara Čeh"); await page.locator("dialog .primary").click(); await placing(); await click(600, 200); await rest();
  check("a stamp with your own text", (await last()).text === "Seen by\nMara Čeh");
  await run("markup-date-stamp"); await placing(); await click(600, 320); await rest();
  check("a date stamp", (await last()).text.includes(String(new Date().getFullYear())), (await last()).text);
  await run("markup-sign"); await page.locator("dialog button", { hasText: "New signature" }).click(); await page.locator("dialog button", { hasText: /^Type$/ }).click(); await page.locator("dialog input[type=text]").fill("Žofia O’Brien"); await page.locator("dialog .primary").click(); await placing(); await click(200, 480); await rest();
  const inkOf = (item) => page.evaluate(async (src) => { const img = new Image(); img.src = src; await img.decode(); const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0); const { data } = g.getImageData(0, 0, c.width, c.height); let ink = 0, light = 0; for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 20) { ink++; if (data[i] > 150) light++; } return [ink / (c.width * c.height), light / Math.max(1, ink)]; }, item.image);
  const typed = await inkOf(await last());
  check("a typed signature", (await last()).type === "signature" && typed[0] > 0.02 && typed[0] < 0.6, typed);
  const photo = Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 2400; c.height = 1400; const g = c.getContext("2d"), shade = g.createLinearGradient(0, 0, 2400, 1400); shade.addColorStop(0, "#f4f1ea"); shade.addColorStop(1, "#a9a49a"); g.fillStyle = shade; g.fillRect(0, 0, 2400, 1400); g.strokeStyle = "#1a2350"; g.lineWidth = 16; g.beginPath(); g.moveTo(700, 800); g.bezierCurveTo(900, 200, 1100, 1200, 1300, 600); g.bezierCurveTo(1400, 500, 1500, 900, 1800, 650); g.stroke(); return c.toDataURL().split(",")[1]; }), "base64");
  await run("markup-sign"); await page.locator("dialog button", { hasText: "New signature" }).click(); await page.locator("dialog button", { hasText: /^Picture$/ }).click();
  const [photos] = await Promise.all([page.waitForEvent("filechooser"), page.locator("dialog button", { hasText: "Choose a picture" }).click()]); await photos.setFiles(file("photo.png", photo));
  await page.waitForFunction(() => document.querySelector("dialog canvas.markup-typed:not([hidden])[width='600']") === null || document.querySelectorAll("dialog canvas.markup-typed")[1].width !== 600); await page.locator("dialog .primary").click(); await placing(); await click(450, 480); await rest();
  const inked = await inkOf(await last());
  check("a photographed signature keeps only the ink, also in a shadow", inked[0] > 0.01 && inked[0] < 0.25 && inked[1] < 0.05, inked);

  /* A pen that feels pressure */
  await tool("markup-ink");
  const cdp = await context.newCDPSession(page), sheet = await box(), pen = (type, x, y, force) => cdp.send("Input.dispatchMouseEvent", { type, x: sheet.x + x, y: sheet.y + y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, force, pointerType: "pen" });
  await pen("mousePressed", 100, 620, 0.1); for (let i = 1; i <= 20; i++) await pen("mouseMoved", 100 + i * 15, 620 + Math.sin(i / 3) * 20, i / 20); await pen("mouseReleased", 400, 620, 0);
  await rest();
  const widths = await page.evaluate(() => [...document.querySelectorAll("[data-layer=markup] svg path")].map((p) => Number(p.getAttribute("stroke-width"))).filter(Boolean).slice(-10));
  check("pressing harder draws wider", (await last()).strokes[0].at(-2)[2] > 0.8 && widths.at(-1) > widths[0] * 1.2, widths);

  /* The measuring scale, set from a line of known length */
  await tool("markup-measure"); await drag([[100, 560], [400, 560]]); await rest(); await click(200, 560); await page.locator(".markup-edit [title=More]").click(); await page.locator("#menu button", { hasText: "Set the scale" }).click();
  await page.locator("dialog input").nth(0).fill("12.5"); await page.locator("dialog input").nth(1).fill("m"); await page.locator("dialog .primary").click(); await page.waitForSelector("dialog", { state: "detached" });
  const labels = () => page.evaluate(() => [...document.querySelectorAll("[data-layer=markup] text")].map((node) => node.textContent));
  check("the scale is set from a known length", (await labels()).includes("12.5 m"), await labels());
  await rest(); await page.keyboard.press("Control+z"); check("and undone", (await labels()).some((text) => text.endsWith(" cm")), await labels()); await page.keyboard.press("Control+y");

  /* Every match, copy and paste, filters */
  let size = (await list()).length;
  await run("markup-highlight-matches"); await page.locator("dialog input").first().fill("lantern"); await page.locator("dialog .primary").click(); await page.waitForFunction((n) => folio.app.doc.saved.annotations.length > n, size);
  const matches = await page.evaluate(() => folio.app.doc.index.search("lantern").length);
  check("every match is highlighted", (await list()).length - size === matches && matches > 5, matches);
  await page.keyboard.press("Control+z"); check("with one undo for all", (await list()).length === size); await page.keyboard.press("Control+y"); size += matches;
  await page.mouse.click(...await spot("stamp", 0.5, 0.9)); await page.waitForSelector(".markup-edit"); await page.keyboard.press("Control+c"); await page.keyboard.press("Control+v"); await page.waitForFunction((n) => folio.app.doc.saved.annotations.length === n, size + 1); await page.keyboard.press("Control+v"); await page.waitForFunction((n) => folio.app.doc.saved.annotations.length === n, size + 2);
  const [copyA, copyB] = (await list()).slice(-2);
  check("copies do not hide each other", copyA.rect[0] !== copyB.rect[0], [copyA.rect, copyB.rect]);
  await rest(); await page.evaluate(() => folio.app.view.goTo(4)); await page.waitForFunction(() => folio.app.view.page === 4); await page.keyboard.press("Control+v"); await page.waitForFunction((n) => folio.app.doc.saved.annotations.length === n, size + 3);
  const far = await last();
  check("a copy on a lower page stays on the paper", far.page === 4 && far.rect[1] >= 0 && far.rect[3] <= 595.01, far.rect);
  await rest(); await page.evaluate(() => folio.app.view.goTo(1)); await page.waitForFunction(() => folio.app.view.page === 1);
  await page.evaluate(() => { const { doc } = folio.app, a = doc.saved.annotations.find((item) => item.type === "highlight"); a.tags = ["law"]; const b = doc.saved.annotations.find((item) => item.type === "stamp"); b.tags = ["law", "todo"]; doc.changed("annotations"); });
  await run("panel-annotations"); await page.waitForSelector(".markup-list .item");
  const filters = page.locator(".markup-filter select"), shownNow = () => page.locator(".markup-list .item").count(), all2 = await list();
  await filters.nth(0).selectOption("stamp"); const kinds2 = await shownNow(); await filters.nth(1).selectOption("#e5383b"); const both = await shownNow(); await filters.nth(0).selectOption(""); await filters.nth(1).selectOption(""); await filters.nth(2).selectOption("law"); const tagged = await shownNow(); await filters.nth(2).selectOption("");
  check("filters by kind, colour and tag", kinds2 === all2.filter((a) => a.type === "stamp").length && both === all2.filter((a) => a.type === "stamp" && a.color === "#e5383b").length && both < kinds2 && tagged === 2, [kinds2, both, tagged]);
  await page.locator("#dock-left [aria-label='Close panel']").click();

  /* Dark pages: highlights and marker have to be seen, with readable text in them */
  await page.waitForTimeout(200);
  const tintTo = async (name) => { await run("reading-tint"); await page.locator("#menu button").filter({ hasText: new RegExp(`^${name}$`) }).click(); };
  for (const tint of ["Dark", "White on black", "Night"]) {
    await tintTo(tint); await page.waitForFunction(() => document.body.classList.contains("rd-dark-pages"));
    await page.waitForTimeout(150);
    const at2 = await page.evaluate(() => { const a = folio.app.doc.saved.annotations.find((item) => item.type === "highlight"), r = folio.app.view.screenRect(a.page, a.rects[0]); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
    const read = async (clip) => page.evaluate(async (data) => { const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode(); const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0); const { data: p } = g.getImageData(0, 0, c.width, c.height), counts = new Map(); for (let i = 0; i < p.length; i += 4) { const key = `${p[i]},${p[i + 1]},${p[i + 2]}`; counts.set(key, (counts.get(key) ?? 0) + 1); } const lights = [...counts.keys()].map((key) => key.split(",").reduce((sum, v) => sum + Number(v), 0)); return { back: [...counts].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number), span: Math.max(...lights) - Math.min(...lights) }; }, (await page.screenshot({ clip })).toString("base64"));
    const marked = await read(at2), paper = await read({ ...at2, y: at2.y - 40, height: 20 }), apart2 = Math.hypot(...marked.back.map((v, i) => v - paper.back[i]));
    check(`highlights are seen on ${tint.toLowerCase()} pages`, apart2 > 45 && marked.span > 200, { marked, paper, apart2 });
    await shot(`tint-${tint}`);
  }
  await tintTo("Original"); await page.waitForFunction(() => !document.body.classList.contains("rd-tinted"));

  /* A turned view: things go where the pointer is, and are upright for the reader */
  await page.evaluate(() => folio.app.view.rotate(90)); await page.waitForTimeout(500);
  const wide = await box(); await tool("markup-rect"); await drag([[300, 60], [420, 120]]); await rest();
  const seen = await page.evaluate(() => { const r = folio.app.view.screenRect(1, folio.app.doc.saved.annotations.at(-1).rect); return [r.x, r.y, r.width, r.height].map(Math.round); });
  check("a rectangle in a turned view is where it was drawn", [wide.x + 300, wide.y + 60, 120, 60].every((v, i) => Math.abs(v - seen[i]) <= 1.5), seen);
  await tool("markup-text"); await click(300, 300); await page.keyboard.type("Upright for me"); await page.keyboard.press("Escape");
  const upright = await page.evaluate(() => { const r = [...document.querySelectorAll("[data-layer=markup] text")].find((node) => node.textContent === "Upright for me").getBoundingClientRect(); return [r.width, r.height]; });
  check("text in a turned view reads upright", upright[0] > upright[1] * 2, upright);
  await shot("turned-view"); await page.evaluate(() => folio.app.view.rotate(-90)); await page.waitForTimeout(300);

  /* The same file in both halves */
  await run("toggle-split"); await page.locator("#menu button", { hasText: "This file twice" }).click(); await page.waitForSelector('.view-box[data-slot=second] .page[data-page-number="1"] .canvasWrapper'); await page.waitForTimeout(300);
  await page.evaluate(() => { for (const node of document.querySelectorAll(".view-box:not([data-slot=none])")) node.view.goTo(1); }); await page.waitForTimeout(200);
  size = (await list()).length; await tool("markup-ellipse");
  for (const slot of ["second", "first"]) { const half = await page.locator(`.view-box[data-slot=${slot}] .page[data-page-number="1"]`).boundingBox(), x = Math.max(half.x, 60) + (slot === "first" ? 160 : 260); await page.mouse.move(x, half.y + 430); await page.mouse.down(); await page.mouse.move(x + 60, half.y + 470, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(80); }
  const halves = await page.evaluate(() => ["first", "second"].map((slot) => document.querySelectorAll(`.view-box[data-slot=${slot}] [data-layer=markup] ellipse`).length));
  check("drawing in both halves shows in both halves", (await list()).length === size + 2 && halves.join() === "2,2", [(await list()).length - size, halves, await page.evaluate(() => folio.activeTool())]);
  await shot("split"); await rest(); await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
  check("undo works across the halves", (await list()).length === size && (await page.evaluate(() => document.querySelectorAll(".view-box:not([data-slot=none]) [data-layer=markup] ellipse").length)) === 0);
  await run("toggle-split");

  /* Removal for good, from every hidden place */
  const redacted = async () => { await run("markup-redact-apply"); await page.locator("dialog .primary").click(); await page.waitForFunction(() => folio.app.doc.name.includes("(redacted)"), null, { timeout: 40000 }); return Buffer.from(await page.evaluate(async () => { const bytes = await folio.app.doc.bytes(); let s = ""; for (let i = 0; i < bytes.length; i += 30000) s += String.fromCharCode(...bytes.subarray(i, i + 30000)); return btoa(s); }), "base64"); };
  const source = await telltale(), before2 = (await everything(source)).toLowerCase();
  check("the test file says it in many places", before2.split(NAME.toLowerCase()).length > 30 && before2.includes(NUMBER));
  await open(file(`${NAME}.pdf`, source));
  await run("markup-redact-matches"); await page.locator("dialog input").first().fill(NAME); await page.locator("dialog .primary").click(); await page.waitForFunction(() => folio.app.doc.saved.annotations.length > 0);
  const marks = await list();
  // The place of the name follows from the widths of its letters, not from what the app says.
  const width = (await (await PDFDocument.create()).embedFont(StandardFonts.TimesRoman)), start = 60 + width.widthOfTextAtSize("i ".repeat(13), 12) + 13 * 9, end = start + width.widthOfTextAtSize(NAME, 12);
  check("a mark is exactly on a word in a spread line", Math.abs(marks[0].rects[0][0] - start) < 0.5 && Math.abs(marks[0].rects[0][2] - end) < 0.5, [marks[0].rects, start, end]);
  check("form entries and comments are marked too", marks.filter((a) => a.page === 1).length === 2 && marks.filter((a) => a.page === 2).length === 2, marks.map((a) => [a.page, a.rects]));
  let gone = await redacted();
  let said = (await everything(gone)).toLowerCase();
  check("a word is gone from the whole file", !said.includes(NAME.toLowerCase()) && !said.includes("inside ") && !said.includes("attached "), said.slice(Math.max(0, said.indexOf(NAME.toLowerCase()) - 80)).slice(0, 160));
  check("what was not marked is kept", said.includes(NUMBER) === false && said.includes("nothing special") && said.includes("the end of it") && said.includes("removed"));
  check("the name of the new file does not say it", !(await page.evaluate(() => folio.app.doc.name)).includes(NAME));
  const dark = await page.evaluate(async ([x1, x2]) => { const g = (await folio.renderPage(folio.app.doc, 1, { scale: 2 })).getContext("2d"), { data } = g.getImageData(Math.floor(x1 * 2), (842 - 710) * 2, Math.ceil((x2 - x1) * 2), 26), field = g.getImageData(130, (842 - 578) * 2, 300, 24).data; const share = (d) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 90) n++; return n / (d.length / 4); }; return [share(data), share(field)]; }, [start, end]);
  check("black covers the word and the form entry", dark.every((share) => share > 0.99), dark);

  // Areas, drawn over things without saying what they are. The file is locked with a password this time.
  await page.setInputFiles("#file", file("locked.pdf", await telltale({ password: "open me" }))); await page.locator("dialog input").first().fill("open me"); await page.locator("dialog .primary").click(); await page.waitForFunction(() => folio.app.doc?.name === "locked.pdf");
  await page.evaluate(async (rects) => { const { doc } = folio.app; await doc.index.ready; doc.saved.annotations = rects.map((rect, i) => ({ id: `r${i}`, page: 1, type: "redact", color: "#000000", rect, tags: [], comment: "" })); doc.changed("annotations"); }, [[start - 2, 695, end + 2, 713], [100, 615, 300, 634], [55, 555, 265, 585]]);
  gone = await redacted(); said = (await everything(gone)).toLowerCase();
  check("what is below marked areas is gone from the whole file", !said.includes(NAME.toLowerCase()) && !said.includes(NUMBER) && !said.includes("junior") && said.includes("the end of it"), [NAME.toLowerCase(), NUMBER, "junior"].filter((word) => said.includes(word)));
  await shot("areas");

  /* Removal for good, of every match */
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
