// Checks the scan features in a browser. Usage: node test/scan.check.mjs [--dir dist] [--port 5205] [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { browse } from "./browser.mjs";
import { mixed } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", null);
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
  const box = await page.evaluate(([n, rect]) => { const r = folio.app.view.screenRect(n, rect); return [r.left, r.top, r.right, r.bottom]; }, [n, rect]);
  await page.mouse.move(box[0], box[1]); await page.mouse.down(); await page.mouse.move((box[0] + box[2]) / 2, (box[1] + box[3]) / 2); await page.mouse.move(box[2], box[3]); await page.mouse.up();
  await page.waitForTimeout(60);
};
const savedFile = async (act) => { const waiting = page.waitForEvent("download"); await act(); const file = await waiting; return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }; };

try {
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
  await page.locator("#pop button", { hasText: "Copy image" }).click();
  await toast("Image copied");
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
  await page.locator(".toast button", { hasText: "Recognise" }).click();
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
  check("no errors on the page", !errors.length, errors);
} catch (error) { failed++; console.log(`FAIL ${error.message.split("\n").slice(0, 4).join(" ")}`, errors); await shot("failed"); } finally { await close(); }
process.exit(failed ? 1 : 0);
