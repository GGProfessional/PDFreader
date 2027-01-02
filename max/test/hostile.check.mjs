// Opens a PDF that puts scripts, HTML, formulas and tricks everywhere, uses every panel, tool and export on it, then restores a hostile backup.
// Nothing may run, no element may be made from its text, and nothing may leave the page. Usage: node test/hostile.check.mjs [--dir dist] [--port 5408]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts } from "@cantoo/pdf-lib";
import { unzipSync } from "fflate";
import { browse } from "./browser.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const folder = mkdtempSync(join(tmpdir(), "hostile-"));
const IMG = '<img class="pwned" src="x" onerror="window.pwned=1">', SCRIPT = '<script class="pwned">window.pwned=1</script>', SVG = '"><svg class="pwned" onload="window.pwned=1"></svg>';
const FORMULA = "=cmd|'/c calc'!A1", PIXEL = "![x](https://evil.example/pixel.png)";

async function hostilePdf() {
  const pdf = await PDFDocument.create(), { context, catalog } = pdf, N = PDFName.of, font = await pdf.embedFont(StandardFonts.Helvetica), text = (value) => PDFHexString.fromText(value);
  pdf.setTitle(`${IMG} title`, { showInWindowTitleBar: true }); pdf.setAuthor(SCRIPT); pdf.setSubject(SVG); pdf.setKeywords([IMG, "constructor", "__proto__"]); pdf.setCreator(IMG); pdf.setProducer(SCRIPT);
  const lines = [IMG, SCRIPT, SVG, PIXEL, FORMULA, "javascript:window.pwned=1", "__proto__ constructor prototype toString __proto__ constructor toString hasOwnProperty.", "The constructor is a part of the prototype, and the prototype is a part of the constructor."];
  for (let n = 1; n <= 4; n++) {
    const page = pdf.addPage([612, 792]);
    page.drawText(`${n}. ${IMG}`, { x: 40, y: 740, size: 20, font });
    lines.forEach((line, i) => page.drawText(line, { x: 40, y: 690 - i * 24, size: 11, font }));
    [["Name", "Sum"], [FORMULA, "+1+cmd|' /C calc'!A0"], ["@SUM(1;1)", "-2+3+cmd"], ["a;=1+1", IMG]].forEach((row, i) => row.forEach((cell, k) => page.drawText(cell, { x: 40 + k * 280, y: 440 - i * 20, size: 10, font })));
  }
  const [first] = pdf.getPages(), js = context.obj({ S: "JavaScript", JS: PDFString.of("app.alert('x'); window.pwned=1") });
  const annot = (value) => first.node.addAnnot(context.register(context.obj({ Type: "Annot", P: first.ref, ...value })));
  const link = (y, A) => annot({ Subtype: "Link", Rect: [40, y, 300, y + 16], Border: [0, 0, 1], Contents: text(IMG), A });
  link(300, js);
  for (const [i, address] of ["javascript:window.pwned=1", "data:text/html,<script>opener.pwned=1</script>", "file:///C:/Windows/System32/calc.exe", "vbscript:msgbox(1)", 'https://user:pass@evil.example/"><img class=pwned onerror=1>', "ms-settings:privacy"].entries()) link(280 - i * 18, { S: "URI", URI: PDFString.of(address) });
  link(170, { S: "Launch", F: PDFString.of("cmd.exe") });
  link(150, { S: "GoToR", F: PDFString.of("\\\\evil.example\\share\\x.pdf"), D: [0, "Fit"] });
  link(130, { S: "Named", N: "Print" });
  for (const [i, Subtype] of ["Text", "Highlight", "FreeText", "Square", "Stamp"].entries()) annot({ Subtype, Rect: [320, 100 + i * 34, 420, 130 + i * 34], QuadPoints: [320, 130 + i * 34, 420, 130 + i * 34, 320, 100 + i * 34, 420, 100 + i * 34], Contents: text(`${IMG} ${SCRIPT} ${Subtype}`), T: text(SVG), Subj: text(IMG), RC: text(`<body xmlns="http://www.w3.org/1999/xhtml"><p>rich</p>${IMG}${SCRIPT}<iframe src="javascript:parent.pwned=1"/></body>`), C: [1, 0, 0], DA: PDFString.of("/Helv 9 Tf 0 g"), AA: { E: js } });
  annot({ Subtype: "FileAttachment", Rect: [440, 100, 460, 120], Contents: text(IMG), FS: context.obj({ Type: "Filespec", F: PDFString.of("../../evil.exe"), UF: text(IMG) }) });
  const form = pdf.getForm();
  const field = form.createTextField("__proto__.name"); field.setText(IMG); field.addToPage(first, { x: 440, y: 200, width: 140, height: 18 }); field.acroField.dict.set(N("TU"), text(SVG)); field.acroField.dict.set(N("AA"), context.obj({ K: js, F: js, C: js }));
  const list = form.createDropdown("constructor"); list.addOptions([IMG, SCRIPT, "ok"]); list.select(IMG); list.addToPage(first, { x: 440, y: 230, width: 140, height: 18 });
  const box = form.createCheckBox('"><img class="pwned">'); box.addToPage(first, { x: 440, y: 260, width: 14, height: 14 });
  await pdf.attach(new Uint8Array([77, 90]), "..\\..\\Start Menu\\invoice\u202efdp.exe", { mimeType: "text/html" });
  await pdf.attach(new TextEncoder().encode(SCRIPT), `${IMG}.html`, { mimeType: "text/html" });
  const items = [[IMG, { Dest: [first.ref, N("Fit")] }], [SCRIPT, { A: { S: "URI", URI: PDFString.of("javascript:window.pwned=1") } }], [SVG, { A: js }], ["../../__proto__", { Dest: [pdf.getPages()[2].ref, N("Fit")] }]];
  const root = context.obj({ Type: "Outlines", Count: items.length }), rootRef = context.register(root), refs = items.map(() => context.nextRef());
  items.forEach(([title, more], i) => context.assign(refs[i], context.obj({ Title: text(title), Parent: rootRef, ...(i ? { Prev: refs[i - 1] } : {}), ...(refs[i + 1] ? { Next: refs[i + 1] } : {}), ...more })));
  root.set(N("First"), refs[0]); root.set(N("Last"), refs.at(-1));
  catalog.set(N("Outlines"), rootRef);
  catalog.set(N("OpenAction"), js);
  catalog.set(N("AA"), context.obj({ WC: js, WS: js, DS: js, WP: js }));
  catalog.set(N("PageLabels"), context.obj({ Nums: [0, { P: text(IMG) }] }));
  await pdf.flush(); // the attached files make the list of names
  catalog.lookup(N("Names")).set(N("JavaScript"), context.obj({ Names: [PDFString.of("start"), js] }));
  catalog.set(N("Metadata"), context.register(context.stream(`<?xpacket begin="" id="x"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;"><!ENTITY f SYSTEM "file:///etc/passwd">]><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li>&b;&f;${IMG.replaceAll("<", "&lt;")}</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>`, { Type: "Metadata", Subtype: "XML" })));
  return pdf.save();
}
/** A few hundred bytes that claim a hundred million pages: every level of the page tree names the next one a hundred times. */
function manyPages() {
  const kids = (n) => `[${`${n} 0 R `.repeat(100)}]`, objects = ["<</Type/Catalog/Pages 2 0 R>>", ...[3, 4, 5, 6].map((next, i) => `<</Type/Pages/Count ${100 ** (4 - i)}/Kids${kids(next)}${i ? `/Parent ${i + 1} 0 R` : ""}>>`), "<</Type/Page/Parent 5 0 R/MediaBox[0 0 9 9]>>"];
  let file = "%PDF-1.7\n";
  const at = objects.map((body, i) => { const start = file.length; file += `${i + 1} 0 obj\n${body}\nendobj\n`; return start; }), xref = file.length;
  return `${file}xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
}
async function longPage() { const pdf = await PDFDocument.create(); pdf.addPage([10, 14000]); pdf.addPage([3, 3e8]); return pdf.save(); }

const NAME = "<img class=pwned src=x onerror=window.pwned=1>.pdf", path = join(folder, NAME);
writeFileSync(path, await hostilePdf());
writeFileSync(join(folder, "many.pdf"), manyPages(), "latin1");
writeFileSync(join(folder, "long.pdf"), await longPage());

const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5408")) });
let failed = 0;
const ok = (name, good, detail = "") => { if (!good) failed++; console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : ` ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`); };
const requests = [], windows = [], boxes = [], downloads = [];
page.on("request", (request) => { if (!/^(http:\/\/127\.0\.0\.1:\d+\/|blob:http:\/\/127\.0\.0\.1:|data:)/.test(request.url())) requests.push(request.url()); });
page.context().on("page", (other) => { windows.push(other.url()); other.close().catch(() => {}); });
page.on("dialog", (dialog) => { boxes.push(dialog.message()); dialog.dismiss().catch(() => {}); });
page.on("download", (download) => downloads.push(download));

/** Watches for anything that only markup in the text of the PDF could have made. */
const watch = () => page.evaluate(() => {
  window.pwned = 0;
  window.bad = [];
  window.open = (address) => { window.bad.push(`window.open ${address}`); return null; };
  window.print = () => {};
  document.addEventListener("securitypolicyviolation", (e) => window.bad.push(`blocked ${e.violatedDirective}: ${e.blockedURI} ${e.sample}`));
  const look = (node) => {
    if (node.nodeType !== 1) return;
    for (const e of [node, ...node.querySelectorAll("*")]) {
      const strange = e.classList.contains("pwned") || /^(script|iframe|object|embed|base|meta|link|frame|applet|foreignobject)$/i.test(e.localName) || [...e.attributes].some(({ name, value }) => /^on/i.test(name) || (/^(href|src|action|formaction|xlink:href)$/i.test(name) && /^\s*(javascript|vbscript|file|data:text)/i.test(value)));
      if (strange) window.bad.push(e.outerHTML.slice(0, 200));
    }
  };
  new MutationObserver((list) => { for (const { type, target, addedNodes } of list) if (type === "attributes") look(target.cloneNode()); else addedNodes.forEach(look); }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "src", "onerror", "onload", "onclick", "action"] });
});
const clean = async (name) => { const found = await page.evaluate(() => ({ pwned: window.pwned, bad: [...new Set(window.bad)].slice(0, 4), polluted: ["name", "polluted"].filter((key) => key in {}) })); await page.evaluate(() => { window.bad.length = 0; }); ok(name, !found.pwned && !found.bad.length && !found.polluted.length, found); };
const rest = (ms) => page.waitForTimeout(ms);
const hostile = () => page.evaluate((name) => { const tab = folio.app.tabs.find((t) => t.doc.name === name); if (tab && folio.app.tab !== tab) folio.showTab(tab); }, NAME);
/** Runs a command and says yes to what it asks. */
async function use(id, wait = 120) {
  await hostile();
  await page.evaluate((name) => { folio.runCommand(name); }, id);
  await rest(wait);
  for (let i = 0; i < 3 && await page.locator("dialog[open] footer .primary").count(); i++) { await page.locator("dialog[open] footer .primary").last().click({ timeout: 2000 }).catch(() => {}); await rest(wait); }
  for (let i = 0; i < 200 && await page.locator(".working").count(); i++) await rest(50);
  for (let i = 0; i < 3 && await page.locator("dialog[open], .overlay, #menu:not([hidden])").count(); i++) { await page.keyboard.press("Escape"); await rest(30); }
}

try {
  await watch();
  await open(path);
  await page.evaluate(() => folio.app.doc.index.ready);
  await rest(500);
  await clean("the PDF opens and nothing in it runs");
  ok("only safe links can be clicked", await page.evaluate(() => [...document.querySelectorAll(".annotationLayer a[href]")].every((a) => /^(https?|mailto):/.test(a.href) || a.getAttribute("href") === "" || a.href.startsWith(location.origin))), await page.evaluate(() => [...document.querySelectorAll(".annotationLayer a[href]")].map((a) => a.href)));

  const all = await page.evaluate(() => folio.commands().map(({ id, group }) => ({ id, group })));
  for (const { id } of all.filter(({ id }) => id.startsWith("panel-"))) { await hostile(); await page.evaluate((name) => folio.openPanel(name), id.slice(6)); await rest(250); }
  await page.evaluate(() => folio.openPanel("outline"));
  for (const button of await page.locator(".panel-outline .go").all()) await button.click().catch(() => {});
  await clean("every panel shows it as text");
  await page.locator(".annotationLayer section").first().waitFor();
  await page.evaluate(() => folio.app.view.goTo(1));
  await rest(200);
  for (const node of await page.locator('.page[data-page-number="1"] .annotationLayer section').all()) { await node.hover({ timeout: 500, force: true }).catch(() => {}); await rest(60); }
  await clean("comments, links and form fields show it as text");

  // Marks of our own that repeat its text
  await page.evaluate(({ IMG, FORMULA }) => {
    const { doc } = folio.app, now = Date.now(), base = { page: 1, opacity: 1, width: 2, created: now, modified: now };
    doc.saved.annotations.push({ ...base, id: "h1", type: "highlight", color: "#ffe45c", rects: [[40, 690, 300, 702]], text: IMG, comment: FORMULA, tags: [IMG, "__proto__"] }, { ...base, id: "h2", type: "highlight", color: '#ffe45c" onload="pwned=1', rects: [[40, 660, 300, 680]], text: FORMULA, comment: IMG, tags: [] },
      { ...base, id: "t1", type: "text", color: "#111111", rect: [40, 100, 200, 140], text: IMG, size: 12, comment: "", tags: [] }, { ...base, id: "s1", type: "stamp", color: "#111111", rect: [40, 40, 200, 90], text: IMG, comment: "", tags: [] }, { ...base, id: "i1", type: "image", rect: [200, 40, 240, 90], image: "javascript:window.pwned=1", color: "#111111", comment: "", tags: [] });
    doc.changed("annotations");
    folio.repaint();
    folio.emit("note-add", { text: `${IMG}\n![x](https://evil.example/pixel.png)\n[link](javascript:window.pwned=1)`, doc, page: 1 });
    folio.emit("card-add", { front: IMG, back: FORMULA, doc, page: 1 });
  }, { IMG, FORMULA });
  await rest(600);
  await use("notes-preview", 300);
  ok("a link in a note cannot be a script", await page.locator(".library-page a").evaluateAll((list) => list.every((a) => /^(https?|mailto):/.test(a.href))));

  const skip = /^(open|close-tab|reopen-tab|next-tab|previous-tab|home|theme-.*|full-screen|zen|library-(restore|import-folio)|panel-.*|play-(look|surprise|galaxy|bricks|gravity|melody|sounds).*|scan-(recognise|save).*|reading-(aloud|timer|present|speed|autoscroll|crop|layout.*|tint.*)|tools-(from-images|interleave|repair|booklet|bates|reverse|gray|compress))$/;
  let broken = [];
  for (const { id } of all.filter(({ id }) => !skip.test(id))) await use(id).catch((error) => broken.push(`${id}: ${String(error).slice(0, 120)}`));
  ok("every command can be used", !broken.length, broken);
  await clean("tools, windows and studies show it as text");

  await hostile();
  for (const [panel, kinds] of [["annotations", ["Save as Markdown", "Save as a table (CSV)", "Save as a web page (HTML)"]], ["search", ["Save the results as a table (CSV)"]]]) for (const kind of kinds) {
    await page.evaluate((name) => folio.openPanel(name), panel);
    if (panel === "search") { await page.locator(".panel-search input[type=search]").fill("cmd"); await rest(400); }
    await rest(150);
    await page.locator(`.panel-${panel} button[aria-label*="xport"]`).first().click();
    await page.locator("#menu button", { hasText: kind }).click();
    await rest(150);
  }
  const attached = page.evaluate(() => { folio.runCommand("tools-attachments"); });
  await attached;
  await page.locator("dialog[open] .tools-files button").first().waitFor();
  for (const button of await page.locator("dialog[open] .tools-files button").all()) { await button.click(); await rest(100); }
  await page.keyboard.press("Escape");
  await clean("exports are made without running anything");

  /* What was saved */
  const files = [];
  for (const download of downloads) {
    const name = download.suggestedFilename(), bytes = readFileSync(await download.path());
    files.push([name, bytes]);
    if (name.endsWith(".zip")) for (const [inner, data] of Object.entries(unzipSync(bytes))) files.push([inner, Buffer.from(data), true]);
  }
  const names = files.map(([name]) => name), of = (end) => files.filter(([name]) => name.endsWith(end));
  ok("text, tables, web pages and notes were saved", [".html", ".md", ".csv", ".txt", ".pdf", ".json", ".zip"].every((end) => of(end).length), names);
  ok("no name leads out of its folder or hides its ending", names.every((name) => !/(^|[\\/])\.\.([\\/]|$)|^[\\/]|[\u202a-\u202e\u2066-\u2069]/.test(name)), names);
  for (const [name, bytes] of of(".html").filter(([, bytes]) => /<html/i.test(bytes.toString()))) {
    const strange = await page.evaluate((source) => { const made = new DOMParser().parseFromString(source, "text/html"); return [...made.querySelectorAll("*")].filter((e) => !/^(html|head|meta|title|style|body|h1|h2|h3|h4|p|em|strong|small|article|section|ul|ol|li|br|blockquote|main|header|footer|div|span|a|mark|table|thead|tbody|tr|td|th)$/.test(e.localName) || [...e.attributes].some((a) => /^on/.test(a.name) || /javascript:/i.test(a.value))).map((e) => e.outerHTML.slice(0, 120)); }, bytes.toString());
    ok(`${name}: only plain elements`, !strange.length, strange);
  }
  for (const [name, bytes] of of(".csv")) {
    const cells = []; let cell = "", quoted = false;
    for (const c of bytes.toString().replace(/^\ufeff/, "")) if (c === '"') quoted = !quoted; else if (!quoted && /[,;\n\r]/.test(c)) { cells.push(cell); cell = ""; } else cell += c;
    const run = cells.filter((text) => /^[=+\-@\t]/.test(text) && !/^[-+]?[\d.,\s]+$/.test(text));
    ok(`${name}: no cell is a formula`, cells.length > 3 && !run.length, run);
  }
  for (const [name, bytes] of of(".md")) { const found = /(?<!\\)<(?=[a-z!/?])|!\[/i.exec(bytes.toString()); ok(`${name}: no HTML and no remote pictures`, !found, bytes.toString().slice(found?.index ?? 0, (found?.index ?? 0) + 80)); }

  /* Too much of everything */
  await page.setInputFiles("#file", [join(folder, "many.pdf")]);
  await page.locator(".toast", { hasText: "pages. That is more" }).waitFor({ timeout: 8000 }).then(() => ok("a file that claims a hundred million pages is refused", true), () => ok("a file that claims a hundred million pages is refused", false));
  await page.setInputFiles("#file", [join(folder, "long.pdf")]);
  await page.waitForFunction(() => folio.app.doc?.name === "long.pdf");
  const size = await page.evaluate(async () => { const canvas = await folio.renderPage(folio.app.doc, 1, { width: 2000 }); return [canvas.width, canvas.height]; });
  ok("a very long page is drawn within limits", Math.max(...size) <= 16384, size);

  /* A backup from a stranger */
  const wrong = [5, "x", null, { a: { b: null } }, [null, 3, { id: {} }], true, "constructor", "__proto__"];
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("max:")).map((key) => key.slice(4)));
  const prefKeys = [...new Set([...keys, "theme", "keys", "pins", "ribbon", "recent-commands", "session", "restoring", "default-zoom", "dock-left", "dock-right", "open-left", "open-right", "markup-looks", "study-searches", "study-section", "study-length", "study-near", "library-sort", "notes-active", "reading-tint", "reading-tint-custom", "reading-reader", "reading-goal", "play-levels", "play-volume", "scan-colours", "automate-rules", "automate-macros"])];
  const record = { id: "evil", name: { toString: 5 }, tags: [{}, IMG], collections: "x", read: { length: 1e9 }, info: null };
  const doc = await page.evaluate((name) => folio.app.tabs.find((t) => t.doc.name === name).doc.id, NAME);
  for (const [round, value] of wrong.entries()) {
    const backup = { app: "folio-max", version: 1, prefs: Object.fromEntries(prefKeys.map((key, i) => [key, wrong[(round + i) % wrong.length]])), spaces: {
      docs: [[doc, { marks: [{ page: 1, title: IMG }, 5], annotations: [{ id: "a", page: 1, type: "constructor" }, { id: "b", page: 1, type: "image", rect: [0, 0, 9, 9], image: "https://evil.example/x.png" }, { id: "c", page: 1, type: "highlight", rects: [[0, 0, 9, 9]], text: {}, color: "url(https://evil.example)" }], data: { study: value, scan: value, tools: value, reading: value }, hash: "page=1&zoom=1e9", scale: value }], ["__proto__", { page: 1 }]],
      library: [["evil", record], [`evil${round}`, value], ["constructor", record]], notes: [["n", { id: `n${round}`, title: IMG, text: `${IMG}\n[x](javascript:pwned=1)`, doc: "../..", docName: ".." }], ["m", value]],
      covers: [["evil", "https://evil.example/cover.png"], ["evil2", 'data:image/png;base64,AAAA" onerror="pwned=1']], reading: [["2026-01-01", { docs: { __proto__: { seconds: 5, pages: value }, constructor: { seconds: 5, pages: [1] } }, hours: value }]],
      "reading-meta": [["awards", { constructor: 1 }], ["commands", value], ["themes", value]], "library-lists": [["collections", [IMG, value]], ["workspaces", [{ id: "w", name: IMG, tabs: [{ id: "evil", name: value }] }]]],
      files: [["evil", { token: "x" }]], copies: [["evil", value]], index: [[doc, { version: 1, pages: ["planted"] }]], scan: [[doc, value], ["evil", { version: 1, pages: { 1: value } }]],
      "study-cards": [[`c${round}`, value], ["cx", { id: "cx", front: {}, back: value, docName: value, due: "x" }]], play: [["worm", value], ["guess", value], ["typing", value], ["bricks", value], ["wordsearch", value]], markup: [["signatures", value]], "automate-log": [["x", value]] } };
    await page.evaluate(async (text) => { for (const key of Object.keys(localStorage)) localStorage.removeItem(key); const [file] = [new File([text.replaceAll('"PROTO"', '"__proto__"')], "backup.json")]; folio.emit("open-other", [file]); }, JSON.stringify(backup));
    await page.waitForFunction(() => [...document.querySelectorAll(".toast")].some((node) => /^(Added|Everything)/.test(node.textContent)), null, { timeout: 6000 }).catch(() => ok(`backup ${round} was read`, false));
    await clean(`hostile backup ${round + 1}: nothing runs`);
    await page.evaluate(() => folio.flush());
    await page.reload();
    const started = await page.waitForSelector("html[data-ready=true]", { timeout: 6000 }).then(() => true, () => false);
    ok(`hostile backup ${round + 1}: the app still starts`, started && await page.evaluate(() => typeof folio === "object" && document.querySelectorAll("#ribbon-tabs button").length > 3));
    if (!started) break;
    await watch();
    if (round % 3 === 0) {
      await open(path);
      for (const id of ["notes", "study", "search", "annotations", "bookmarks"]) { await page.evaluate((name) => folio.openPanel(name), id); await rest(120); }
      for (const id of ["settings", "shortcuts", "library-stats", "library-details", "study-review", "markup-sign", "palette"]) await use(id, 100);
      await page.evaluate(() => folio.showTab(null));
      await rest(150);
      await clean(`hostile backup ${round + 1}: the app can be used`);
    }
  }
  ok("no request left the page", !requests.length, requests);
  ok("no window opened by itself", !windows.length && !boxes.length, [...windows, ...boxes]);
  const serious = errors.filter((text) => !/^(Canvas2D: Multiple readback|\[\.WebGL|Warning: |renderView: )/.test(text));
  ok("no errors on the page", !serious.length, [...new Set(serious)].slice(0, 12));
} catch (error) { failed++; console.error(error); } finally { await close(); }
console.log(failed ? `${failed} failed` : "All good");
process.exit(failed ? 1 : 0);
