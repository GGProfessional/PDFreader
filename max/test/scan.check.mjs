// Checks the scan features in a browser. Usage: node test/scan.check.mjs [--dir dist] [--port 5205] [--shots folder] [--part 1|2]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, degrees, rgb } from "@cantoo/pdf-lib";
import { browse } from "./browser.mjs";
import { mixed } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", null), part = Number(option("--part", 0));
const folder = mkdtempSync(join(tmpdir(), "folio-scan-"));
writeFileSync(join(folder, "mixed.pdf"), await mixed());
const QR = [[25, "fec4bfc102506ea7ebb75ae5dbaf7aec127507faaafe00a300f281ced4a228b4a13e0923c0c93d76bb638fc509b22d53d7f11255ff8057457f972af045713ba7cfd5d56b7eeaf1ad0542d4feea7f8"], [21, "fe3bfc17506e8ebb7595dba4aec14907faafe00800fb95572d4e5de31551b9d92a71007163faf0d04daebac71dd50c2ea7d90591cfeea90"]];

const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", 5205)) });
let failed = 0;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  ${JSON.stringify(detail)}`}`); };
const shot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
const toast = (pattern, timeout = 30000) => page.waitForFunction((p) => [...document.querySelectorAll(".toast.show")].map((t) => t.textContent).find((t) => new RegExp(p).test(t)), pattern, { timeout }).then((h) => h.jsonValue());
const run = (id) => page.evaluate((id) => { folio.runCommand(id); }, id);
const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
const goTo = async (n) => { await page.evaluate((n) => folio.app.view.goTo(n), n); await page.waitForSelector(`.view-box[data-slot=full] .page[data-page-number="${n}"] .textLayer`); await page.waitForTimeout(250); };
/** Drags over a rectangle given in PDF units. */
const drag = async (n, rect) => {
  await page.evaluate(([n, [x1, y1, x2, y2]]) => { const v = folio.app.view, r = v.screenRect(n, [x1, y1, x2, y2]), stage = v.box.getBoundingClientRect(); if (r.top < stage.top || r.bottom > stage.bottom) v.goTo(n, { x: Math.min(x1, x2), y: Math.max(y1, y2) }); }, [n, rect]);
  await page.waitForTimeout(80);
  const box = await page.evaluate(([n, rect]) => { const r = folio.app.view.screenRect(n, rect); return [r.left, r.top, r.right, r.bottom]; }, [n, rect]);
  await page.mouse.move(box[0], box[1]); await page.mouse.down(); await page.mouse.move((box[0] + box[2]) / 2, (box[1] + box[3]) / 2); await page.mouse.move(box[2], box[3]); await page.mouse.up();
  await page.waitForTimeout(60);
};
const savedFile = async (act) => { const waiting = page.waitForEvent("download"); await act(); const file = await waiting; return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }; };

async function ordinary() {
  await open(join(folder, "mixed.pdf"));

  // Tables from ordinary text
  await goTo(2);
  await run("scan-table-find");
  await page.waitForSelector(".scan-table td");
  const table = () => page.evaluate(() => [...document.querySelectorAll(".scan-table tr")].slice(1).map((row) => [...row.querySelectorAll("td")].map((c) => c.textContent)));
  const wanted = [["Year", "Country", "Lanterns", "Income"], ["2017", "Norway", "120", "1,440"], ["2018", "Ireland", "340", "4,080"], ["2019", "Wales", "515", "6,180"], ["2020", "Portugal", "90", "1,080"]];
  check("finds the table on a page", JSON.stringify(await table()) === JSON.stringify(wanted), await table());
  await shot("table");
  await page.locator(".scan-table td").nth(5).fill('=HYPERLINK("x")');
  const csv = (await savedFile(() => page.locator("dialog button", { hasText: "CSV" }).click())).bytes.toString("utf8");
  check("CSV cannot carry a formula", csv.includes(`"'=HYPERLINK(""x"")"`) && csv.includes('"1,440"'), csv);
  const xlsx = await savedFile(() => page.locator("dialog button", { hasText: "Excel" }).click());
  const sheet = strFromU8(unzipSync(xlsx.bytes)["xl/worksheets/sheet1.xml"]);
  check("Excel file has numbers and plain text", xlsx.name.endsWith(".xlsx") && sheet.includes('s="1"><v>1440</v>') && sheet.includes("=HYPERLINK(&quot;x&quot;)</t>") && !sheet.includes("<f>"), sheet.slice(0, 400));
  await page.locator("dialog button", { hasText: "Copy" }).click();
  await page.waitForSelector("dialog", { state: "detached" });
  check("copies the table with tabs", (await clipboard()).startsWith("Year\tCountry\tLanterns\tIncome"), await clipboard());
  await run("scan-table");
  await drag(2, [50, 735, 540, 610]);
  await page.waitForSelector(".scan-table td");
  check("grabs a table from a dragged rectangle", JSON.stringify(await table()) === JSON.stringify(wanted), await table());
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog", { state: "detached" });

  // Snips
  await goTo(1);
  await run("scan-snip");
  await drag(1, [55, 712, 250, 690]);
  await shot("snip");
  await page.locator("#pop button", { hasText: "Copy text" }).click();
  await toast("Text copied");
  check("copies the text in a rectangle", (await clipboard()).startsWith("The harbour was quiet before the"), await clipboard());
  await run("scan-snip");
  await drag(1, [55, 712, 250, 690]);
  await page.locator("#pop button", { hasText: "Copy picture" }).click();
  await toast("Picture copied");
  const size = await page.evaluate(async () => { const [item] = await navigator.clipboard.read(); const image = await createImageBitmap(await item.getType("image/png")); return [image.width, image.height]; });
  check("copies a rectangle as an image", Math.abs(size[0] - 585) < 8 && Math.abs(size[1] - 66) < 6, size);
  await run("scan-snip");
  await drag(1, [55, 712, 250, 690]);
  const png = await savedFile(() => page.locator("#pop button[title*=PNG]").click());
  check("saves a rectangle as PNG", png.name === "mixed, page 1.png" && png.bytes.subarray(1, 4).toString() === "PNG", png.name);
  check("the rectangle goes away and the tool is put down", (await page.locator(".scan-band").count()) === 0 && (await page.evaluate(() => folio.activeTool())) === null);
  await run("scan-snip");
  await page.keyboard.press("Escape");
  check("Esc puts the snip tool down", (await page.evaluate(() => folio.activeTool())) === null);

  // Colours
  await goTo(4);
  await run("scan-colour");
  await page.waitForFunction(() => folio.activeTool() === "scan-colour");
  const at = await page.evaluate(() => { const r = folio.app.view.screenRect(4, [180, 260, 180, 260]); return [r.left, r.top]; });
  await page.mouse.move(at[0] - 5, at[1]); await page.mouse.move(at[0], at[1]);
  await shot("loupe");
  await page.mouse.down(); await page.mouse.up();
  check("picks the colour of the page", (await page.locator("#pop").innerText()).includes("#3366CC"), await page.locator("#pop").innerText());
  await page.locator("#pop button", { hasText: "rgb" }).click();
  await toast("copied");
  check("copies the colour", (await clipboard()) === "rgb(51, 102, 204)", await clipboard());
  await page.keyboard.press("Escape");

  // A scan: a straight page, a page turned with /Rotate, a crooked page with a shadow, and one with QR codes
  await page.evaluate(async (codes) => {
    const f = folio, lib = await f.pdfLib(), pdf = await lib.PDFDocument.create();
    const jpeg = async (canvas) => pdf.embedJpg(await (await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85))).arrayBuffer());
    pdf.addPage([595, 842]).drawImage(await jpeg(await f.renderPage(f.app.doc, 1, { scale: 200 / 72 })), { x: 0, y: 0, width: 595, height: 842 });
    const turned = pdf.addPage([842, 595]);
    turned.drawImage(await jpeg(await f.renderPage(f.app.doc, 2, { scale: 200 / 72 })), { x: 842, y: 0, width: 595, height: 842, rotate: lib.degrees(90) });
    turned.setRotation(lib.degrees(90));
    const straight = await f.renderPage(f.app.doc, 1, { scale: 200 / 72 }), crooked = f.el("canvas", { width: straight.width, height: straight.height }), pen = crooked.getContext("2d");
    pen.fillStyle = "#fff"; pen.fillRect(0, 0, crooked.width, crooked.height);
    pen.translate(crooked.width / 2, crooked.height / 2); pen.rotate((3 * Math.PI) / 180); pen.drawImage(straight, -crooked.width / 2, -crooked.height / 2); pen.resetTransform();
    const shadow = pen.createLinearGradient(0, 0, crooked.width, 0); shadow.addColorStop(0, "#fff6dc"); shadow.addColorStop(1, "#8f8674");
    pen.globalCompositeOperation = "multiply"; pen.fillStyle = shadow; pen.fillRect(0, 0, crooked.width, crooked.height);
    pdf.addPage([595, 842]).drawImage(await jpeg(crooked), { x: 0, y: 0, width: 595, height: 842 });
    const last = pdf.addPage([595, 842]);
    codes.forEach(([n, data], k) => [...data].map((c) => parseInt(c, 16).toString(2).padStart(4, "0")).join("").slice(0, n * n).split("").forEach((bit, i) => { if (bit === "1") last.drawRectangle({ x: 100 + k * 220 + (i % n) * 4, y: 700 - Math.floor(i / n) * 4, width: 4.05, height: 4.05 }); }));
    await f.openBytes(await pdf.save(), "scan.pdf");
  }, QR);
  await toast("looks like a scan");
  check("offers to recognise a scan", true);
  await shot("offer");
  await page.locator(".toast button", { hasText: "Recognize" }).click();
  const found = await toast("^Found ");
  const texts = await page.evaluate(() => folio.app.doc.index.pages);
  check("recognises a page", texts[0].includes("The harbour was quiet before the storm. A lantern moved along the old stone wall."), texts[0]);
  check("recognises a page that is turned in the file", texts[1].includes("2018 Ireland 340 4,080"), texts[1]);
  check("recognises a crooked page with a shadow", /harbour was quiet/.test(texts[2]), texts[2]);
  check("says how much it found", /on 4 pages/.test(found), found);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("harbour");
  await page.waitForFunction(() => document.querySelector(".view-box[data-slot=full] .highlight.selected"));
  const near = await page.evaluate(() => { const r = document.querySelector(".view-box[data-slot=full] .highlight.selected").getBoundingClientRect(), v = folio.app.view, w = v.screenRect(1, [83.7, 692, 125, 706]); return [r.left - w.left, r.top - w.top, r.width - w.width]; });
  check("search marks the word where it is on the scan", near.every((d) => Math.abs(d) < 6), near);
  await shot("search");
  await page.keyboard.press("Escape");
  const picked = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.view-box[data-slot=full] .page[data-page-number="1"] .textLayer span')].filter((s) => s.textContent.trim());
    const from = spans.findIndex((s) => s.textContent === "Nobody"), range = document.createRange();
    range.setStart(spans[from].firstChild, 0); range.setEnd(spans[from + 4].firstChild, spans[from + 4].firstChild.length);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    const s = folio.currentSelection();
    return [s.text, s.parts.length, s.parts[0].rects.length];
  });
  check("recognised text can be selected as one line", picked[0] === "Nobody saw who carried it." && picked[1] === 1 && picked[2] === 1, picked);
  await page.evaluate(() => getSelection().removeAllRanges());

  // Codes
  await goTo(4);
  await run("scan-code");
  await page.waitForSelector(".scan-code");
  const codes = await page.locator(".scan-code p").allInnerTexts();
  check("reads two QR codes on a page", codes.sort().join("|") === "Folio says hi|https://example.com/qr", codes);
  check("only a web address can be opened", (await page.locator(".scan-code button", { hasText: "Open" }).count()) === 1);
  await shot("codes");
  await page.keyboard.press("Escape");

  // The searchable copy, read back with nothing of ours in between
  const copy = await savedFile(() => run("scan-save"));
  const read = await page.evaluate(async (bytes) => {
    const pdf = await folio.loadPdf(new Uint8Array(bytes)), out = [];
    for (const n of [1, 2]) { const { items } = await (await pdf.getPage(n)).getTextContent(); out.push([folio.rawText(items), items.find((i) => /harbour|Ireland/.test(i.str))?.transform]); }
    await pdf.destroy();
    return out;
  }, [...copy.bytes]);
  check("saves a searchable PDF", copy.name === "scan (searchable).pdf" && /harbour was quiet before the storm/.test(read[0][0].replace(/\s+/g, " ")) && /Ireland/.test(read[1][0]), read);
  check("its hidden text is in the right place", Math.abs(read[0][1][5] - 695) < 3, read[0][1]);

  // Cleaning
  await goTo(3);
  await run("scan-clean");
  await page.waitForFunction(() => /Turned by [23]\.\d°/.test(document.querySelector(".scan-compare")?.textContent), null, { timeout: 5000 }).then(() => check("sees that a page is crooked", true), async () => check("sees that a page is crooked", false, await page.locator(".scan-compare").innerText()));
  await shot("clean");
  await page.locator("dialog .seg label", { hasText: "Black" }).click();
  await page.locator("dialog input[placeholder^=All]").fill("3");
  await page.locator("dialog footer .primary").click();
  await page.waitForFunction(() => folio.app.doc.name === "scan (clean).pdf", null, { timeout: 15000 });
  await page.waitForSelector(".view-box[data-slot=full] .canvasWrapper canvas");
  const paper = await page.evaluate(async () => { const c = await folio.renderPage(folio.app.doc, 1, { width: 600 }), d = c.getContext("2d"); const at = (x, y) => d.getImageData(x, y, 1, 1).data[0]; return [at(580, 700), at(20, 700), at(300, 500), folio.app.doc.size]; });
  check("removes the shadow from the paper", paper.slice(0, 3).every((n) => n > 245), paper);
  await page.waitForTimeout(300);
  await shot("cleaned");

  // It is all still there after a restart
  await page.reload();
  await page.waitForSelector("html[data-ready=true]");
  await page.locator(".tab", { hasText: /^scan$/ }).click();
  await page.waitForFunction(() => document.querySelector(".tab[aria-selected=true]").title === "scan.pdf" && folio.app.doc.index.complete);
  await goTo(1);
  await page.waitForFunction(() => [...document.querySelectorAll('.view-box[data-slot=full] .page[data-page-number="1"] .textLayer span')].some((s) => s.textContent === "harbour"), null, { timeout: 5000 });
  check("recognised text is kept after a restart", true);
  await run("scan-forget");
  await page.locator("dialog footer button", { hasText: "Remove" }).click();
  await toast("was removed");
  check("recognised text can be removed", await page.evaluate(() => folio.app.doc.index.pages.join("").trim() === "" && !document.querySelector('.view-box[data-slot=full] .page[data-page-number="1"] .textLayer span')));

  // Stopping, and a snip of a scan
  await run("scan-recognise");
  await page.waitForSelector("dialog select");
  await shot("form");
  await page.locator("dialog footer .primary").click();
  await page.locator(".working button").click();
  check("recognition can be stopped", /^Stopped/.test(await toast("Stopped")));
  await run("scan-snip");
  await drag(1, [55, 790, 340, 750]);
  await page.locator("#pop button", { hasText: "Copy text" }).click();
  await toast("Text copied");
  check("reads the text in a snip of a scan", (await clipboard()) === "Annual Lantern Study", await clipboard());
  if (shots) { await page.evaluate(() => { folio.setTheme("Ink"); folio.showRibbon("tools"); }); await goTo(2); await run("scan-table-find"); await page.waitForSelector(".scan-table td", { timeout: 20000 }); await shot("table-dark"); await page.keyboard.press("Escape"); await run("scan-snip"); await drag(2, [120, 40, 300, 400]); await shot("snip-dark"); await page.keyboard.press("Escape"); await goTo(3); await run("scan-clean"); await page.waitForTimeout(900); await shot("clean-dark"); await page.keyboard.press("Escape"); }
}

/* Difficult pages. */
const TEXT = ["The keeper climbed the narrow stairs before sunrise and counted every lamp twice.", "Three ships were expected on Tuesday, but only one of them arrived with its cargo intact.", "Nobody in the village could explain why the bell rang during the storm.", "Children gathered shells along the beach while their parents repaired the nets.", "Several letters were found behind the wall, tied together with a blue ribbon.", "Her grandfather had drawn a detailed map of the island and its hidden paths."];
const TEXT2 = ["An unusual silence followed the announcement, and then everyone spoke at once.", "Every window facing the sea had been covered with heavy wooden shutters.", "Gardeners planted forty apple trees beside the old railway station.", "The surveyor measured the distance again and wrote a different number in the margin."];
function wrap(font, size, text, width) { const lines = [""]; for (const word of text.split(" ")) { const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word; if (font.widthOfTextAtSize(next, size) > width) lines.push(word); else lines[lines.length - 1] = next; } return lines; }
async function hardSource() {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.TimesRoman), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const write = (page, text, x, y, width) => { for (const line of wrap(font, 12, text, width)) { page.drawText(line, { x, y, size: 12, font }); y -= 16; } return y - 10; };
  for (let i = 0; i < 2; i++) {
    const page = pdf.addPage([595, 842]);
    page.drawText("The keeper of the lamps", { x: 60, y: 765, size: 20, font: bold });
    if (i) { write(page, TEXT.join(" "), 60, 725, 220); write(page, TEXT2.join(" "), 315, 725, 220); } else { const y = write(page, TEXT.join(" "), 60, 725, 475); write(page, TEXT2.join(" "), 60, y, 475); }
  }
  // Tables: a heading above several columns, empty cells, numbers of every kind; and a form
  const page = pdf.addPage([595, 842]);
  write(page, TEXT[0], 60, 790, 475);
  const right = (text, x, y, f = font) => page.drawText(text, { x: x - f.widthOfTextAtSize(text, 11), y, size: 11, font: f });
  page.drawText("Income in 2019 and 2020", { x: 235, y: 700, size: 11, font: bold });
  [["Region", "2019", "2020", "Change"], ["North", "1,440.50", "980", "-32 %"], ["South West", "", "4,080", ""], ["East", "(120)", "", "+4.5 %"], ["Islands", "7", "12", "+71 %"], ["Total", "", "5,072", ""]].forEach((row, r) => row.forEach((cell, c) => (c ? right(cell, 190 + c * 100, 680 - r * 18, r ? font : bold) : page.drawText(cell, { x: 60, y: 680 - r * 18, size: 11, font: r ? font : bold }))));
  const field = pdf.getForm().createTextField("name"); field.addToPage(page, { x: 60, y: 480, width: 220, height: 24, backgroundColor: rgb(1, 1, 1) });
  // Text with a small code that is turned, and a tiny one
  const codes = pdf.addPage([595, 842]);
  write(codes, TEXT.join(" "), 60, 760, 475);
  codes.drawRectangle({ x: 60, y: 400, width: 6, height: 6, color: rgb(200 / 255, 30 / 255, 100 / 255) });
  QR.forEach(([n, data], k) => {
    const bits = [...data].map((c) => parseInt(c, 16).toString(2).padStart(4, "0")).join(""), size = k ? 22 : 34, turn = k ? -20 : 35, cell = size / n, a = (turn * Math.PI) / 180, x0 = 200 + k * 180, y0 = 500;
    for (let i = 0; i < n * n; i++) if (bits[i] === "1") { const u = (i % n) * cell, v = -(Math.floor(i / n) + 1) * cell; codes.drawRectangle({ x: x0 + u * Math.cos(a) - v * Math.sin(a), y: y0 + u * Math.sin(a) + v * Math.cos(a), width: cell * 1.02, height: cell * 1.02, rotate: degrees(turn) }); }
  });
  return pdf.save();
}
async function difficult() {
  writeFileSync(join(folder, "source.pdf"), await hardSource());
  await open(join(folder, "source.pdf"));

  // A table with empty cells and a heading above two columns
  const table = () => page.evaluate(() => [...document.querySelectorAll(".scan-table tr")].slice(1).map((row) => [...row.querySelectorAll("td")].map((c) => c.textContent).join("|")));
  const rows = ["Region|2019|2020|Change", "North|1,440.50|980|-32 %", "South West||4,080|", "East|(120)||+4.5 %", "Islands|7|12|+71 %", "Total||5,072|"];
  await goTo(3);
  await run("scan-table-find");
  await page.waitForSelector(".scan-table td");
  check("finds a table with empty cells", (await table()).join("\n").endsWith(rows.join("\n")), await table());
  const csv = (await savedFile(() => page.locator("dialog button", { hasText: "CSV" }).click())).bytes.toString("utf8");
  check("keeps percentages as they are", csv.includes("-32 %") && !csv.includes("'"), csv);
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog", { state: "detached" });
  await run("scan-table");
  await drag(3, [50, 715, 540, 580]);
  await page.waitForSelector(".scan-table td");
  check("a heading above two columns stays in one cell", (await table())[0].split("|").filter(Boolean).join() === "Income in 2019 and 2020" && (await table()).slice(1).join("\n") === rows.join("\n"), await table());
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog", { state: "detached" });

  // What was drawn and typed in the app is in a snip
  await page.evaluate(() => { const { doc } = folio.app, base = { page: 3, opacity: 1, width: 1, comment: "", tags: [], created: Date.now(), modified: Date.now() }; doc.saved.annotations.push({ ...base, id: "a1", type: "cover", color: "#3366cc", rect: [300, 480, 340, 504] }, { ...base, id: "a2", type: "highlight", color: "#ffd400", rects: [[60, 780, 200, 805]], text: "" }); doc.changed("annotations"); });
  await page.locator('.view-box[data-slot=full] .page[data-page-number="3"] input[type=text]').fill("MMMMMMMMMMMM");
  await page.keyboard.press("Tab");
  const copyPicture = async () => { await page.evaluate(() => { document.getElementById("toasts").replaceChildren(); return navigator.clipboard.writeText(""); }); await page.locator("#pop button", { hasText: "Copy picture" }).click(); await toast("Picture copied"); };
  await run("scan-snip");
  await drag(3, [50, 510, 350, 470]);
  await copyPicture();
  const pixels = (points) => page.evaluate(async (points) => { const [item] = await navigator.clipboard.read(), image = await createImageBitmap(await item.getType("image/png")), c = folio.el("canvas", { width: image.width, height: image.height }), pen = c.getContext("2d", { willReadFrequently: true }); pen.drawImage(image, 0, 0); return points.map(([x, y, w, h]) => { const d = pen.getImageData(x * c.width, y * c.height, Math.max(1, (w ?? 0) * c.width), Math.max(1, (h ?? 0) * c.height)).data; let dark = 0; for (let k = 0; k < d.length; k += 4) if (d[k] < 110) dark++; return [d[0], d[1], d[2], dark]; }); }, points);
  let seen = await pixels([[270 / 300, 0.45], [0.05, 0.2, 0.5, 0.6]]);
  check("a snip shows what was drawn on the page", seen[0].slice(0, 3).join() === "51,102,204", seen);
  check("a snip shows what was typed into the form", seen[1][3] > 200, seen);
  await run("scan-snip");
  await drag(3, [50, 810, 300, 770]);
  await copyPicture();
  seen = await pixels([[0.045, 0.2], [0.05, 0.15, 0.5, 0.6]]);
  check("a highlight in a snip lets the text show through", seen[0][0] > 240 && seen[0][2] < 90 && seen[1][3] > 100, seen);

  // Codes
  await goTo(4);
  await run("scan-code");
  await page.waitForSelector(".scan-code", { timeout: 30000 });
  const codes = await page.locator(".scan-code p").allInnerTexts();
  check("reads small and turned QR codes among text", codes.sort().join("|") === "Folio says hi|https://example.com/qr", codes);
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog", { state: "detached" });

  // The colour picker takes the colour below the pointer at every zoom
  await goTo(3);
  const { colour, zooms } = { colour: [], zooms: [0.5, 1, 3] };
  await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations.length = 0; doc.changed("annotations"); });
  for (const zoom of zooms) {
    await page.evaluate((zoom) => { const v = folio.app.view; v.viewer.currentScale = zoom; v.goTo(4, { x: 60, y: 460 }); }, zoom);
    await page.waitForTimeout(700);
    const at = await page.evaluate(() => { const r = folio.app.view.screenRect(4, [63, 403, 63, 403]); return [r.left, r.top]; });
    await run("scan-colour");
    await page.waitForFunction(() => folio.activeTool() === "scan-colour");
    await page.mouse.move(at[0] - 3, at[1]); await page.mouse.move(...at); await page.mouse.down(); await page.mouse.up();
    colour.push((await page.locator("#pop").innerText()).match(/#[0-9A-F]{6}/)?.[0]);
    await page.keyboard.press("Escape");
    await page.evaluate(() => { folio.setTool(null); folio.hidePop(); });
  }
  check("picks colours at 50, 100 and 300 percent", colour.join() === "#C81E64,#C81E64,#C81E64", colour);
  await page.evaluate(() => { folio.app.view.viewer.currentScaleValue = "page-width"; });

  // Scans of these pages: crooked, sideways, upside down, two columns, a photo with shadows, a poor copy, an empty page
  await page.evaluate(async () => {
    const f = folio, lib = await f.pdfLib(), pdf = await lib.PDFDocument.create();
    let seed = 5; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const { n, tilt = 0, turn = 0, light, dpi = 150, quality = 0.8, noise = 0 } of [{ n: 1, tilt: 3 }, { n: 1, turn: 90 }, { n: 1, turn: 180, tilt: -2 }, { n: 2 }, { n: 1, light: true, tilt: 1 }, { n: 1, dpi: 100, quality: 0.4, noise: 25 }, { n: 0 }, { n: 3, tilt: 2 }]) {
      const page = await f.renderPage(f.app.doc, n || 1, { scale: dpi / 72 }), side = turn % 180 !== 0;
      const c = f.el("canvas", { width: side ? page.height : page.width, height: side ? page.width : page.height }), pen = c.getContext("2d", { willReadFrequently: true });
      pen.fillStyle = "#fff"; pen.fillRect(0, 0, c.width, c.height);
      if (n) { pen.translate(c.width / 2, c.height / 2); pen.rotate(((turn + tilt) * Math.PI) / 180); pen.drawImage(page, -page.width / 2, -page.height / 2); pen.resetTransform(); }
      if (light) { const shade = pen.createLinearGradient(0, 0, c.width, c.height * 0.4); shade.addColorStop(0, "#fff3d8"); shade.addColorStop(1, "#5d564a"); pen.globalCompositeOperation = "multiply"; pen.fillStyle = shade; pen.fillRect(0, 0, c.width, c.height); }
      if (noise) { const image = pen.getImageData(0, 0, c.width, c.height), d = image.data; for (let k = 0; k < d.length; k += 4) { const v = (random() - 0.5) * noise * 2; d[k] += v; d[k + 1] += v; d[k + 2] += v; } pen.putImageData(image, 0, 0); }
      const width = (c.width * 72) / dpi, height = (c.height * 72) / dpi, blob = await new Promise((done) => c.toBlob(done, "image/jpeg", quality));
      pdf.addPage([width, height]).drawImage(await pdf.embedJpg(await blob.arrayBuffer()), { x: 0, y: 0, width, height });
    }
    window.hard = await pdf.save();
    await f.openBytes(window.hard.slice(), "hard.pdf");
  });
  await toast("looks like a scan");
  await run("scan-recognise-all");
  const time = Date.now(), found = await toast("^Found ", 60000);
  console.log(`     8 pages in ${((Date.now() - time) / 1000).toFixed(1)} s, ${found}`);
  const texts = await page.evaluate(() => folio.app.doc.index.pages.map((page) => page.replace(/\s+/g, " ")));
  const full = [...TEXT, ...TEXT2].join(" ");
  const share = (text, wanted) => { const words = wanted.split(" "); let at = 0, hit = 0; const list = text.split(" "); for (const word of words) { const next = list.indexOf(word, at); if (next >= 0 && next - at < 12) { hit++; at = next + 1; } } return Math.round((hit / words.length) * 100); };
  ["a page that is 3 degrees crooked", "a page that lies sideways", "a crooked page that is upside down", "two columns, one after the other", "a photo with a strong shadow", "a poor copy"].forEach((name, i) => check(`recognises ${name}`, share(texts[i], full) >= (i === 5 ? 93 : 97), [share(texts[i], full), texts[i]]));
  check("an empty page stays empty", texts[6] === "", texts[6]);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("grandfather");
  await page.waitForFunction(() => document.querySelector(".view-box[data-slot=full] .highlight.selected"));
  const count = await page.evaluate(() => folio.app.doc.index.search("grandfather").length);
  check("finds a word on all six of them", count === 6, count);
  await page.keyboard.press("Escape");

  // The word is marked where its picture is, also on pages that lie differently
  await goTo(3);
  const place = await page.evaluate(async () => {
    const find = (n, word) => [...document.querySelectorAll(`.view-box[data-slot=full] .page[data-page-number="${n}"] .textLayer span`)].find((s) => s.textContent === word);
    const node = find(3, "grandfather"), range = document.createRange();
    range.selectNodeContents(node); getSelection().removeAllRanges(); getSelection().addRange(range);
    const { page, rects } = folio.currentSelection().parts[0], doc = folio.app.doc, scale = 3;
    const drawn = await folio.renderPage(doc, page, { scale }), { width, height } = drawn, pen = folio.el("canvas", { width, height }).getContext("2d", { willReadFrequently: true }), [x1, y1, x2, y2] = rects[0];
    pen.drawImage(drawn, 0, 0);
    const dark = (x, y, w, h) => { const d = pen.getImageData(x, y, w, h).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] < 128) n++; return n / (w * h); };
    const w = (x2 - x1) * scale, h = (y2 - y1) * scale, x = x1 * scale, y = height - y2 * scale;
    getSelection().removeAllRanges();
    return { inside: dark(x, y, w, h), left: dark(x - 7, y + h * 0.3, 5, h * 0.4), right: dark(x + w + 2, y + h * 0.3, 5, h * 0.4), size: [w / scale, h / scale] };
  });
  check("selecting covers the word on an upside-down page", place.inside > 0.08 && place.left < 0.05 && place.right < 0.05 && Math.abs(place.size[0] - 58) < 6, place);
  await shot("upside-down");

  // The crooked page: a table from it, and the reader view
  await goTo(8);
  await run("scan-table-find");
  await page.waitForSelector(".scan-table td");
  const crooked = (await table()).join("\n");
  check("reads a table from a crooked scan", ["North|1,440.50|980|", "South West||4,080|", "Islands|7|12|"].every((row) => crooked.includes(row)), crooked);
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog", { state: "detached" });
  for (const [n, name] of [[1, "a crooked page"], [2, "a sideways page"], [4, "two columns"]]) {
    await goTo(n);
    await run("reading-reader");
    const ok = await page.waitForFunction((text) => [...document.querySelectorAll(".overlay p, .overlay h1, .overlay h2, .overlay section")].some((p) => p.textContent.replace(/\s+/g, " ").includes(text)), `${TEXT[2]} ${TEXT[3]}`, { timeout: 8000 }).then(() => true, () => false);
    check(`reader view shows ${name}`, ok, await page.evaluate(() => [...document.querySelectorAll(".overlay section p, .overlay section h1, .overlay section h2")].slice(0, 14).map((p) => `${p.tagName} ${p.textContent.slice(0, 90)}`)));
    if (n === 1) await shot("reader");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".overlay", { state: "detached" });
  }
  await run("study-stats");
  check("the study tools can use the text", await page.waitForFunction(() => /[1-9]\d* ?words|words\s*[1-9]|[1-9][\d,]{2,}/i.test(document.querySelector(".panel-study")?.innerText ?? ""), null, { timeout: 8000 }).then(() => true, () => false));
  await page.keyboard.press("Escape");

  // The searchable copy, opened again as a file of its own
  const copy = await savedFile(() => run("scan-save"));
  writeFileSync(join(folder, "copy.pdf"), copy.bytes);
  await page.evaluate(() => document.getElementById("toasts").replaceChildren()); // the offer for an earlier file
  await open(join(folder, "copy.pdf"));
  await page.waitForFunction(() => folio.app.doc.name === "copy.pdf" && folio.app.doc.index.complete);
  const again = await page.evaluate(() => [folio.app.doc.index.search("grandfather").map((hit) => hit.page).join(), folio.app.doc.index.search("detailed map of the island").length, document.querySelectorAll(".toast.show").length && [...document.querySelectorAll(".toast.show")].some((t) => /looks like a scan/.test(t.textContent))]);
  check("a searchable PDF opens with its text", again[0] === "1,2,3,4,5,6" && again[1] === 6 && !again[2], again);

  // Closing the tab while its pages are read
  const openAs = (name, code, only) => page.evaluate(async ([name, code, only]) => { const lib = await folio.pdfLib(), pdf = await lib.PDFDocument.load(window.hard), id = lib.PDFHexString.of(code.repeat(16)); pdf.context.trailerInfo.ID = pdf.context.obj([id, id]); if (only) for (let n = pdf.getPageCount(); n > 0; n--) if (n !== only) pdf.removePage(n - 1); await folio.openBytes((window.made ??= {})[name] ??= await pdf.save(), name); }, [name, code, only]); // the same bytes the second time: made again, the file would have another date in it
  await openAs("closing.pdf", "1f");
  await page.waitForFunction(() => folio.app.doc.name === "closing.pdf" && folio.app.doc.index.complete);
  await run("scan-recognise-all");
  await page.waitForFunction(() => /Page [1-9]/.test(document.querySelector(".working")?.textContent), null, { timeout: 40000 });
  await page.waitForFunction(() => folio.app.doc.index.pages.some((text) => text.length > 100), null, { timeout: 20000 });
  check("the first page can be used while the others are read", true);
  await page.evaluate(() => { folio.closeTab(); });
  await page.waitForSelector(".working", { state: "detached", timeout: 1500 });
  check("closing the tab ends the recognition at once", true);
  await page.evaluate(() => { folio.showTab(folio.app.tabs.find((tab) => tab.doc.name === "hard.pdf")); });
  await goTo(2);
  check("other documents are not disturbed", await page.evaluate(() => folio.app.doc.index.search("grandfather").length === 6));
  await openAs("closing.pdf", "1f");
  await page.waitForFunction(() => folio.app.doc.name === "closing.pdf" && folio.app.doc.index.complete);
  check("what was read before the tab was closed is kept", await page.waitForFunction(() => folio.app.doc.index.search("grandfather").length > 0, null, { timeout: 4000 }).then(() => true, () => false));

  // A document that lies sideways can be turned
  await openAs("sideways.pdf", "2e", 2);
  await page.waitForFunction(() => folio.app.doc.name === "sideways.pdf" && folio.app.doc.index.complete);
  await run("scan-recognise-page");
  await page.locator(".toast button", { hasText: "Turn the page" }).click({ timeout: 30000 });
  check("a sideways page can be turned the right way up", (await page.evaluate(() => folio.app.view.viewer.pagesRotation)) === 270);
  await page.waitForFunction(() => { const s = [...document.querySelectorAll('.view-box[data-slot=full] .page[data-page-number="1"] .textLayer span')].find((s) => s.textContent === "grandfather"); if (!s) return false; const r = s.getBoundingClientRect(); return r.width > r.height * 2; });
  await page.waitForTimeout(300);
  await shot("turned");
}

try {
  if (part !== 2) await ordinary();
  if (part !== 1) await difficult();
  check("no errors on the page", !errors.length, errors);
} catch (error) { failed++; console.log(`FAIL ${error.message.split("\n").slice(0, 4).join(" ")}`, errors); await shot("failed"); } finally { await close(); }
process.exit(failed ? 1 : 0);
