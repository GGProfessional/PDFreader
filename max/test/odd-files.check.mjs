// Opens awkward PDFs in a browser and uses the main features on each. All the files are made here.
// Usage: node test/odd-files.check.mjs [--dir dist] [--port 5414] [--only text] [--part 1/2]
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { PDFDocument, PDFHexString, StandardFonts } from "@cantoo/pdf-lib";
import { browse } from "./browser.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
if (!process.argv.includes("--part") && !process.argv.includes("--only")) { // three browsers side by side, each with its share
  const run = (n) => new Promise((done) => spawn(process.execPath, [...process.argv.slice(1), "--part", `${n}/3`, "--port", String(Number(option("--port", "5414")) + n - 1)].filter((word, i, all) => !(word === "--port" && i < all.length - 2) && !(all[i - 1] === "--port" && i < all.length - 1)), { stdio: "inherit" }).on("exit", done));
  process.exit((await Promise.all([1, 2, 3].map(run))).some(Boolean) ? 1 : 0);
}
const only = option("--only", ""), [part, parts] = option("--part", "1/1").split("/").map(Number);
const folder = mkdtempSync(join(tmpdir(), "folio-odd-"));
const file = (name, data) => { const path = join(folder, name); mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, data); return path; };
const must = (value, message) => { if (!value) throw new Error(message); };

/* ---- Files, written by hand: objects are strings or [dictionary, data] for a stream; the first one is the catalog */
const A4 = "/MediaBox [0 0 595 842]", HELV = "<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> >> >>";
let ids = 0;
const newId = () => (++ids).toString(16).padStart(32, "0");
function raw(objects, { id = newId(), trailer = "", shift = 0, version = "1.7" } = {}) {
  const pieces = [Buffer.from(`%PDF-${version}\n%\xe2\xe3\xcf\xd3\n`, "latin1")], places = [];
  let at = pieces[0].length;
  const put = (data) => { const piece = Buffer.isBuffer(data) ? data : Buffer.from(data, "latin1"); pieces.push(piece); at += piece.length; };
  objects.forEach((object, i) => {
    places.push(at);
    put(`${i + 1} 0 obj\n`);
    if (Array.isArray(object)) { const data = Buffer.isBuffer(object[1]) ? object[1] : Buffer.from(object[1], "latin1"); put(`<< ${object[0]} /Length ${data.length} >>\nstream\n`); put(data); put("\nendstream"); } else put(object);
    put("\nendobj\n");
  });
  const start = at;
  put(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((n) => `${String(n + shift).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${id ? `/ID [<${id}> <${id}>]` : ""} ${trailer} >>\nstartxref\n${start + shift}\n%%EOF\n`);
  return Buffer.concat(pieces);
}
/** One page. page: what stands in the page object, content: its drawing, more: further objects from number 5 on. */
const one = ({ page = A4, content = words(), resources = HELV, catalog = "", more = [], stream = "", ...rest } = {}) => raw([`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", `<< /Type /Page /Parent 2 0 R ${page} /Resources ${resources} /Contents 4 0 R >>`, [stream, content], ...more], rest);
const LINES = ["The lantern stood on the harbour wall all night.", "Nobody in the village knew who had carried it there.", "In the morning the captain wrote a letter about the lantern."];
const words = (x = 60, y = 760, size = 14, lines = LINES, before = "") => `BT ${before} /F1 ${size} Tf ${lines.map((line, i) => `1 0 0 1 ${x} ${y - i * size * 1.6} Tm (${line.replace(/[()\\]/g, "\\$&")}) Tj`).join("\n")} ET`;
const lib = async (make, options) => { const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.Helvetica); const text = (page, x = 60, y = 760, size = 14, lines = LINES) => lines.forEach((line, i) => page.drawText(line, { x, y: y - i * size * 1.6, size, font })); await make(pdf, text, font); pdf.context.trailerInfo.ID = pdf.context.obj([newId(), newId()].map((id) => PDFHexString.of(id))); return Buffer.from(await pdf.save(options)); };
const hex = (text) => [...Buffer.from(text, "utf16le").swap16()].map((b) => b.toString(16).padStart(2, "0")).join("");
/** A font for Chinese or Japanese that is not in the file, only its name and a known character map. */
const asian = (name, map, order, lines) => one({ resources: `<< /Font << /F1 << /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /${map} /DescendantFonts [5 0 R] >> >> >>`, more: [`<< /Type /Font /Subtype /CIDFontType0 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (${order}) /Supplement 4 >> /DW 1000 /FontDescriptor 6 0 R >>`, `<< /Type /FontDescriptor /FontName /${name} /Flags 6 /FontBBox [0 -120 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>`], content: `BT /F1 20 Tf ${lines.map((line, i) => `1 0 0 1 60 ${740 - i * 34} Tm <${line}> Tj`).join("\n")} ET` });
/** Text in any script: a real font of this computer is not needed, the letters only carry their meaning (ToUnicode). */
const meaning = (lines) => {
  const letters = [...new Set(lines.flat())], code = (letter) => (letters.indexOf(letter) + 65).toString(16).padStart(2, "0");
  const map = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <00> <ff> endcodespacerange ${letters.length} beginbfchar ${letters.map((letter) => `<${code(letter)}> <${hex(letter)}>`).join("\n")} endbfchar endcmap end end`;
  return one({ resources: "<< /Font << /F1 << /Type /Font /Subtype /TrueType /BaseFont /Helvetica /FirstChar 65 /LastChar 160 /Widths [" + Array(96).fill(600).join(" ") + "] /ToUnicode 5 0 R >> >> >>", more: [["", map]], content: `BT /F1 18 Tf ${lines.map((line, i) => `1 0 0 1 60 ${740 - i * 30} Tm <${line.map(code).join("")}> Tj`).join("\n")} ET` });
};
const picture = (dictionary, data, more = []) => one({ resources: `<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> /XObject << /I 5 0 R >> >>`, content: `${words()} q 300 0 0 300 60 300 cm /I Do Q`, more: [[`/Type /XObject /Subtype /Image /Width 64 /Height 64 ${dictionary}`, data], ...more] });
const JP2 = Buffer.from("AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAQAAAAEAAAwcHAAAAAAAPY29scgEAAAAAABAAAAGranAyY/9P/1EALwAAAAAAQAAAAEAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAUEBAAB/1wAE0BASEhQSEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAABJAAB/5PPtBQM1gTDv9+AKAlAjc2I34AoCUCNzYjB84UACB4e6X/H2ggACBnCTcfaCAAIGcJNwfOGABcq4TPGm8faEgAXKuEzGDFSaOfH2hIAFyrhMxgxUmjnwfOLACFt8Y6/dbMHFGEgx9ogACFt8Y6/dbMR2iH47KkwsH/H2iAAIW3xjr91sxHaIfjsqTCwf8HzjwA18j+pyVYqUjnst/wFgPvPwFw18j/jilsGkcIAAAAKLLEC0+XmCxty8s/AXDXyP+OKWwaRwgAAAAossQLT5eYLG3LywfOLAF76xT+a+MuAGEhLx9osAF76xT+b9BvgDCP5CESA0dhH/gqI/3/H2iwAXvrFP5v0G+AMI/kIRIDR2Ef+Coj/f//Z", "base64");
/** 64 x 64 dots, the left half black, as JBIG2 (the fax coding of it, which can be written by hand). */
function jbig2() {
  const bits = `001${"00110101"}${"000001101010"}1` + "111".repeat(63), rows = Buffer.from((bits + "0".repeat((8 - (bits.length % 8)) % 8)).match(/.{8}/g).map((b) => parseInt(b, 2)));
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const segment = (n, type, data) => Buffer.concat([u32(n), Buffer.from([type, 0, 1]), u32(data.length), data]);
  return Buffer.concat([segment(0, 48, Buffer.concat([u32(64), u32(64), u32(0), u32(0), Buffer.from([0, 0, 0])])), segment(1, 38, Buffer.concat([u32(64), u32(64), u32(0), u32(0), Buffer.from([0]), Buffer.from([1]), rows]))]);
}
const outline = (count, loop) => { // every entry lies inside the one before
  const more = [`<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 1 >>`];
  for (let i = 0; i < count; i++) more.push(`<< /Title (Level ${i + 1}) /Parent ${5 + i} 0 R /Dest [3 0 R /Fit] ${i < count - 1 ? `/First ${7 + i} 0 R /Last ${7 + i} 0 R /Count 1` : loop ? "/First 6 0 R /Last 6 0 R /Next 6 0 R" : ""} >>`);
  return one({ catalog: "/Outlines 5 0 R", more });
};
const boxed = (page, x, y) => one({ page, content: words(x, y) });
const xfa = (dynamic) => {
  const template = `<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1" layout="tb" locale="en_US"><pageSet><pageArea name="Page1" id="Page1"><contentArea x="0.25in" y="0.25in" w="8in" h="10.5in"/><medium stock="letter" short="8.5in" long="11in"/></pageArea></pageSet><subform w="8in" h="10.5in" name="body"><draw x="0.5in" y="0.5in" w="6in" h="0.4in"><font typeface="Helvetica" size="14pt"/><value><text>The lantern form of the harbour office.</text></value></draw><field name="who" x="0.5in" y="1.2in" w="4in" h="0.4in"><ui><textEdit/></ui><font typeface="Helvetica" size="12pt"/><value><text>Ada</text></value></field></subform></subform></template>`;
  const packet = `<?xml version="1.0" encoding="UTF-8"?><xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><config xmlns="http://www.xfa.org/schema/xci/3.1/"><present><pdf><interactive>1</interactive></pdf></present></config>${template}<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data><form1><who>Ada</who></form1></xfa:data></xfa:datasets></xdp:xdp>`;
  return one({ page: `/MediaBox [0 0 612 792] ${dynamic ? "" : "/Annots [6 0 R]"}`, content: words(60, 700, 14, dynamic ? ["Please wait... If this message is not replaced, your viewer cannot show this form."] : LINES), catalog: `/AcroForm << /Fields [${dynamic ? "" : "6 0 R"}] /XFA 5 0 R /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 7 0 R >> >> >> ${dynamic ? "/NeedsRendering true" : ""}`, more: [["", packet], "<< /Type /Annot /Subtype /Widget /FT /Tx /T (who) /V (Ada) /Rect [60 500 300 524] /F 4 /P 3 0 R /DA (/Helv 12 Tf 0 g) >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"] });
};
const sums = one({ page: `${A4} /Annots [5 0 R 6 0 R 7 0 R]`, catalog: "/AcroForm << /Fields [5 0 R 6 0 R 7 0 R] /CO [7 0 R] /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 8 0 R >> >> /NeedAppearances true >>", more: [
  ...["a", "b"].map((name, i) => `<< /Type /Annot /Subtype /Widget /FT /Tx /T (${name}) /V (${i + 2}) /Rect [60 ${600 - i * 40} 200 ${624 - i * 40}] /F 4 /P 3 0 R /DA (/Helv 12 Tf 0 g) >>`),
  "<< /Type /Annot /Subtype /Widget /FT /Tx /T (sum) /V (5) /Rect [60 500 200 524] /F 4 /P 3 0 R /DA (/Helv 12 Tf 0 g) /AA << /C << /S /JavaScript /JS (AFSimple_Calculate\\(\"SUM\", new Array\\(\"a\", \"b\"\\)\\);) >> >> >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"] });
const comments = (count) => one({ page: `${A4} /Annots [${Array.from({ length: count }, (_, i) => `${5 + i} 0 R`).join(" ")}]`, more: Array.from({ length: count }, (_, i) => { const x = 20 + (i % 60) * 9, y = 20 + Math.floor(i / 60) * 12; return `<< /Type /Annot /Subtype /${i % 3 ? "Square" : "Highlight"} /Rect [${x} ${y} ${x + 7} ${y + 9}] /QuadPoints [${x} ${y + 9} ${x + 7} ${y + 9} ${x} ${y} ${x + 7} ${y}] /C [1 0.8 0.2] /F 4 /Contents (Remark ${i}) /P 3 0 R >>`; }) });
const layered = one({ content: `${words()} /OC /Hidden BDC ${words(60, 500, 14, ["This secret line belongs to a hidden layer."])} EMC /OC /Shown BDC 0.8 0 0 rg 60 200 200 100 re f EMC`, resources: `<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> /Properties << /Hidden 5 0 R /Shown 6 0 R >> >>`, catalog: "/OCProperties << /OCGs [5 0 R 6 0 R] /D << /Order [5 0 R 6 0 R] /ON [6 0 R] /OFF [5 0 R] >> >>", more: ["<< /Type /OCG /Name (Hidden) >>", "<< /Type /OCG /Name (Shown) >>"] });
const many = (count) => { // light pages, so that the file is made quickly; the text says which page it is
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${Array.from({ length: count }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${count} /MediaBox [0 0 595 842] /Resources 3 0 R >>`, HELV];
  for (let i = 1; i <= count; i++) objects.push(`<< /Type /Page /Parent 2 0 R /Contents ${3 + i * 2} 0 R >>`, ["", words(60, 760, 14, [`Page number ${i} of the long book.`, ...LINES])]);
  return raw(objects);
};
const normal = one();
const locked = (options) => lib((pdf, text) => { text(pdf.addPage([595, 842])); pdf.encrypt(options); }, { useObjectStreams: false });

/*
 * [name, bytes, what to expect]
 *   refuse: the message that has to appear · find: a word that has to be found (false: there is no text) · bare: nothing is drawn on the page
 *   form: its pages are not in the file (XFA) · lost: pages that are too damaged to come along in a copy
 *   password: [[text, "wrong" | "open"], ...]   then: a further check in the page
 */
const repairs = /^Warning: (Indexing all PDF objects|indexObjects: Found|checkLastPage)/; // what PDF.js says about a file that it repairs
const cases = [
  ["empty file.pdf", "", { refuse: /empty/ }],
  ["not a pdf.pdf", "Dear reader, this is only a letter.\n".repeat(50), { refuse: /not a PDF/ }],
  ["zeros.pdf", Buffer.alloc(40000), { refuse: /not a PDF/ }],
  ["only the start.pdf", many(60).subarray(0, 300), { refuse: /damaged/ }],
  ["no pages.pdf", raw(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [] /Count 0 >>"]), { refuse: /no pages|damaged/ }],
  ["cut off.pdf", (() => { const all = many(60); return all.subarray(0, all.length * 0.6); })(), { refuse: /damaged or incomplete/ }],
  ["cut off but readable.pdf", (() => { const all = many(60); return Buffer.concat([Buffer.from("%PDF-1.7\ntrailer\n<< /Root 1 0 R /Size 124 >>\n"), all.subarray(9, all.length * 0.6)]); })(), { count: 41, lost: 1 }],
  ["wrong xref.pdf", one({ shift: 37 }), {}],
  ["no xref.pdf", Buffer.from(normal.toString("latin1").replace(/xref\n0[\s\S]*?trailer/, "trailer").replace(/startxref\n\d+/, "startxref\n0"), "latin1"), {}],
  ["empty streams.pdf", one({ content: "" }), { find: false, bare: true }],
  ["empty packed stream.pdf", one({ content: "", stream: "/Filter /FlateDecode" }), { find: false, bare: true }],
  ["damaged packed stream.pdf", one({ content: deflateSync(Buffer.from(words())).subarray(0, 60), stream: "/Filter /FlateDecode" }), { any: true }],
  ["no contents.pdf", raw(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", `<< /Type /Page /Parent 2 0 R ${A4} >>`]), { find: false, bare: true }],
  ["huge page.pdf", one({ page: "/MediaBox [0 0 14400 14400]", content: words(600, 13000, 300) }), {}],
  ["tiny page.pdf", one({ page: "/MediaBox [0 0 20 20]", content: words(1, 15, 1, ["lantern wall"]) }), {}],
  ["thin page.pdf", one({ page: "/MediaBox [0 0 4000 30]", content: words(5, 10, 14) }), {}],
  ["negative origin.pdf", boxed("/MediaBox [-300 -400 295 442]", -240, 360), {}],
  ["offset origin.pdf", boxed("/MediaBox [1000 2000 1595 2842]", 1060, 2760), {}],
  ["crop box.pdf", boxed("/MediaBox [0 0 800 1000] /CropBox [100 100 600 900]", 130, 800), {}],
  ["swapped box.pdf", boxed("/MediaBox [595 842 0 0]", 60, 760), {}],
  ["empty box.pdf", boxed("/MediaBox [0 0 0 0]", 60, 700), {}],
  ["turned 90.pdf", boxed(`${A4} /Rotate 90`, 60, 760), {}],
  ["turned 180 offset.pdf", boxed("/MediaBox [100 100 695 942] /Rotate 180", 160, 860), {}],
  ["turned 270 cropped.pdf", boxed("/MediaBox [0 0 800 1000] /CropBox [100 100 600 900] /Rotate -90", 130, 800), {}],
  ["odd turn.pdf", boxed(`${A4} /Rotate 45`, 60, 760), {}],
  ["user unit.pdf", boxed(`${A4} /UserUnit 3`, 60, 760), {}],
  ["5000 pages.pdf", many(5000), { find: "long book", count: 5000 }],
  ["locked.pdf", await locked({ userPassword: "ключ 1", ownerPassword: "boss" }), { password: [["nope", "wrong"], ["", "wrong"], ["ключ 1", "open"]] }],
  ["owner only.pdf", await locked({ userPassword: "", ownerPassword: "boss", permissions: { copying: false, modifying: false, printing: false } }), {}],
  ["standard fonts.pdf", await (async () => { const pdf = await PDFDocument.create(), page = pdf.addPage([595, 842]); let y = 780; for (const name of Object.values(StandardFonts)) { const font = await pdf.embedFont(name), sign = /Symbol|Zapf/.test(name); page.drawText(sign ? (name === "Symbol" ? "αβγ" : "✁✂") : `lantern ${name}`, { x: 60, y, size: 16, font }); y -= 34; } return Buffer.from(await pdf.save()); })(), {}],
  ["Japanese.pdf", asian("HeiseiMin-W3", "UniJIS-UCS2-H", "Japan1", [hex("港の灯台は静かだった。"), hex("ランタンは壁の上にあった。")]), { find: "灯台" }],
  ["Japanese ShiftJIS.pdf", asian("Ryumin-Light", "90ms-RKSJ-H", "Japan1", ["93fa967b8cea82cc95b68fcd"]), { find: "日本語" }],
  ["Chinese.pdf", asian("STSong-Light", "GB-EUC-H", "GB1", ["d6d0b9fab5c4b5c6cbfe"]), { find: "中国" }],
  ["Arabic and Hebrew.pdf", meaning([[..."مرحبا بالعالم"].reverse(), [..."שלום עולם"].reverse(), [..."lantern 12"]]), { find: "שלום" }],
  ["ligatures.pdf", meaning([["o", "ffi", "c", "e", " ", "ﬁ", "r", "e", " ", "l", "a", "n", "t", "e", "r", "n"], [..."the ", "ﬂ", ..."oor is wet"]]), { find: "office fire" }],
  ["soft hyphens.pdf", meaning([[..."a lan\u00adtern was car\u00ad"], [..."ried away"]]), { find: "lantern" }],
  ["invisible text.pdf", one({ content: words(60, 760, 14, LINES, "3 Tr") }), { bare: true }],
  ["no text.pdf", one({ content: "0.2 0.4 0.8 rg 100 100 300 400 re f" }), { find: false }],
  ["deep contents.pdf", outline(400), { outline: true }],
  ["looping contents.pdf", outline(5, true), { outline: true }],
  ["3000 comments.pdf", comments(3000), {}],
  ["XFA with fields.pdf", xfa(false), {}],
  ["XFA only.pdf", xfa(true), { form: true }],
  ["calculations.pdf", sums, {}],
  ["layers.pdf", layered, {}],
  ["JPEG 2000.pdf", picture("/Filter /JPXDecode", JP2), { red: true }],
  ["JBIG2.pdf", picture("/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode", jbig2()), { black: true }],
  ["broken picture.pdf", picture("/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", Buffer.from("this is no picture")), {}],
  ["%41 #1 & 'odd' ünï 漢字 ‮fdp.‬ 100%.PDF", one(), {}],
  ["no ending", one(), {}],
  ["letter.docx", "PK\u0003\u0004 something else", { refuse: /not a PDF/ }],
  ["strange lock.pdf", Buffer.from((await locked({ userPassword: "a", ownerPassword: "b" })).toString("latin1").replace("/Filter /Standard", "/Filter /MyLocker"), "latin1"), { refuse: /locked in a way/ }],
].filter(([name], i) => name.includes(only) && i % parts === part - 1);

const { page, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5414")) });
await page.evaluate(() => { window.print = () => { window.printed = [...document.querySelectorAll("#print-area img")].map((img) => [img.naturalWidth, img.naturalHeight]); setTimeout(() => dispatchEvent(new Event("afterprint"))); }; });
let failed = 0, step = "";
const dialog = page.locator("dialog[open]").last();
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const at = async (name, job) => { step = name; const started = Date.now(); const made = await job(); if (process.argv.includes("--times") && Date.now() - started > 700) console.log(`       ${name}: ${Date.now() - started} ms`); return made; };
/** Waits until no file is being opened. */
const calm = async () => { await page.waitForTimeout(60); await page.waitForFunction(() => !document.body.classList.contains("busy")); };
async function reset() {
  await page.evaluate(() => document.querySelectorAll("dialog").forEach((node) => node.close()));
  await calm().catch(() => {});
  await page.evaluate(async () => { document.querySelectorAll("dialog").forEach((node) => node.close()); document.querySelectorAll(".overlay header button").forEach((node) => node.click()); document.querySelectorAll(".toast").forEach((node) => node.remove()); while (folio.app.tabs.length) await folio.closeTab(folio.app.tabs[0]); });
}
async function check(name, job) {
  errors.length = 0;
  const started = Date.now();
  let note = null;
  try { note = await job(); const bad = errors.filter((text) => !repairs.test(text)); must(!bad.length, `errors on the page: ${bad.join(" | ").slice(0, 300)}`); console.log(`ok   ${name} (${note ? `${note}, ` : ""}${Date.now() - started} ms)`); } catch (error) {
    failed++;
    console.log(`FAIL ${name}, ${step}: ${error.message.split("\n").slice(0, 3).join(" | ")}${errors.length ? ` [${errors.join(" | ").slice(0, 400)}]` : ""}`);
    await page.screenshot({ path: join(folder, `failed ${failed}.png`) }).catch(() => {});
  }
  await reset();
}
const toastText = () => page.evaluate(() => [...document.querySelectorAll("#toasts .toast span")].map((node) => node.textContent).join(" / "));

/** Uses the main features on the open document. */
async function drive({ find = "lantern", bare = false, outline: contents = false, red = false, black = false, any = false, count = null, form = false, lost = 0 }) {
  const text = find !== false;
  await at("opening", () => page.waitForFunction(() => folio.app.doc?.openTime, null, { timeout: 12_000 }));
  if (count) must(await page.evaluate(() => folio.app.doc.pages) === count, "number of pages");
  await at("reading the text", () => page.waitForFunction(() => folio.app.doc.index.complete, null, { timeout: 25_000 }));
  const ink = () => page.evaluate(async () => { const c = await folio.renderPage(folio.app.doc, 1, { width: 300 }), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let dark = 0, red = 0, black = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] + d[i + 1] + d[i + 2] < 660) dark++; if (d[i] > 150 && d[i + 1] < 60) red++; if (d[i] < 40) black++; } return { dark, red, black, all: d.length / 4 }; });
  const seen = await at("drawing", ink);
  if (!any) must(bare ? seen.dark === 0 : seen.dark > 0, `drawing: ${JSON.stringify(seen)}`);
  if (red) must(seen.red > 2000, `the picture is missing: ${JSON.stringify(seen)}`);
  if (black) must(seen.black > 2000, `the picture is missing: ${JSON.stringify(seen)}`);
  const hits = await at("searching", async () => { await page.evaluate((query) => folio.openFind(query), find || "lantern"); await page.waitForFunction((query) => folio.found.query === query, find || "lantern"); return page.evaluate(() => folio.found.hits.length); });
  if (!any) must(text ? hits > 0 : hits === 0, `${hits} matches; text: ${JSON.stringify(await page.evaluate(() => folio.app.doc.index.pages[0]))}`);
  if (hits) await at("showing the match", () => page.waitForSelector(".view-box[data-slot=full] :is(.textLayer, .xfaLayer) .highlight.selected", { state: "attached" }));
  await page.evaluate(() => folio.closeFind());
  let picked = null;
  if (hits && !form) {
    picked = await at("selecting and highlighting", async () => {
      await page.waitForFunction(() => document.querySelector('.view-box[data-slot=full] .page[data-page-number="1"] .textLayer span'));
      await page.evaluate(() => { const span = [...document.querySelectorAll('.view-box[data-slot=full] .page[data-page-number="1"] .textLayer span')].find((node) => node.textContent.trim().length > 3); getSelection().selectAllChildren(span); });
      const now = await page.evaluate(async () => { const s = folio.currentSelection(); if (!s) return null; const { x, y, width, height } = s.box, text = s.text; await folio.runCommand("markup-highlight"); return { text, box: [x, y, x + width, y + height], marks: folio.app.doc.saved.annotations.length }; });
      must(now, "nothing could be selected");
      must(now.marks === 1, "no highlight was made");
      const made = await page.waitForFunction(() => { const node = document.querySelector(".view-box[data-slot=full] .layer-markup-below > *, .view-box[data-slot=full] [data-layer^=markup] svg > *"); const box = node?.getBoundingClientRect(); return box?.width ? [box.left, box.top, box.right, box.bottom] : null; }).then((handle) => handle.jsonValue());
      must(made.every((n, i) => Math.abs(n - now.box[i]) < 6), `the highlight is at ${made.map(Math.round)}, the text at ${now.box.map(Math.round)}`);
      return now;
    });
  }
  await at("page pictures", async () => { await page.evaluate(() => folio.openPanel("pages")); await page.waitForSelector(".thumb canvas"); });
  await at("contents", async () => { await page.evaluate(() => folio.openPanel("outline")); await page.waitForSelector(contents ? ".panel-outline .item" : ".panel-outline .item, .panel-outline .empty"); });
  await at("summary", async () => { await run("study-summary"); await page.waitForFunction((want) => { const box = document.querySelector(".study-in-summary"); return want ? box?.querySelector(".study-summary li") : /No text/.test(box?.textContent) || box?.querySelector(".study-summary li"); }, text && !any); });
  await at("reader view", async () => {
    await run("reading-reader");
    await page.waitForFunction(() => document.querySelector(".rd-reader section :is(p, h2, h3)"));
    const shown = await page.evaluate(() => document.querySelector(".rd-reader .rd-column").textContent);
    if (!any) must(text ? !shown.includes("No text on this page") : shown.includes("No text on this page"), `it shows ${JSON.stringify(shown.slice(0, 100))}`);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".rd-reader", { state: "detached" });
  });
  await at("organiser", async () => {
    await run("tools-organise");
    await page.waitForSelector(".tools-page canvas");
    const size = await page.evaluate(() => { const box = document.querySelector(".tools-page .sheet").getBoundingClientRect(); return [box.width, box.height]; });
    must(size[0] > 0 && size[1] > 0, `the page is ${size} large`);
    await page.locator(".tools-organise header button").last().click();
    await page.waitForSelector(".tools-organise", { state: "detached" });
  });
  await at("printing", async () => {
    await page.evaluate(() => { window.printed = null; });
    await run("print");
    await dialog.getByText(/^Current/).click();
    await dialog.locator("footer .primary").click();
    const sizes = await page.waitForFunction(() => window.printed).then((handle) => handle.jsonValue());
    must(sizes.length === 1 && Math.min(...sizes[0]) > 0, `printed ${JSON.stringify(sizes)}`);
  });
  await at("saving a copy", async () => {
    const id = await page.evaluate(() => folio.app.doc.id);
    const [item] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), run("save-copy")]);
    must(/\S\.pdf$/i.test(item.suggestedFilename()), `it is called ${item.suggestedFilename()}`);
    const path = join(folder, `copy ${++copies}.pdf`);
    await item.saveAs(path);
    const secret = await page.evaluate(() => folio.app.doc.password);
    const before = await page.evaluate(() => folio.app.doc.pages);
    if (form) return;
    await page.setInputFiles("#file", path);
    if (secret) { await dialog.locator("input").fill(secret); await dialog.locator("footer .primary").click(); }
    if (picked) {
      await page.waitForFunction((old) => folio.app.doc.id !== old && folio.app.doc.openTime, id, { timeout: 15_000 });
      const copy = await page.evaluate(async () => { const { doc } = folio.app; const found = (await (await doc.pdf.getPage(1)).getAnnotations()).filter((a) => a.subtype === "Highlight"); return { pages: doc.pages, marks: doc.saved.annotations.length, found: found.length }; });
      must(copy.pages >= before - lost && copy.marks === 0 && copy.found >= 1, `the copy: ${JSON.stringify(copy)}`);
    } else await calm();
  });
  if (form) await at("a tool that cannot work", async () => { await run("tools-reverse"); await page.waitForFunction(() => /interactive form/.test(document.querySelector("#toasts").textContent)); await page.evaluate(() => document.querySelector("#toasts").replaceChildren()); errors.length = 0; });
  must(!(await toastText()).match(/did not work|could not/), await toastText());
  return hits ? `${hits} matches` : "";
}
let copies = 0;

for (const [name, data, expect] of cases) await check(name, async () => {
  const path = file(name, data);
  if (expect.refuse) {
    await page.setInputFiles("#file", path);
    const said = await at("the message", async () => { await page.waitForSelector("#toasts .toast"); return toastText(); });
    must(expect.refuse.test(said), `it says ${said}`);
    must(await page.evaluate(() => !folio.app.tabs.length && !document.body.classList.contains("busy") && document.body.dataset.state !== "open"), "something was opened");
    errors.length = 0; // the reason is also written to the console
    return said;
  }
  if (/[%\u202e]/.test(name)) await page.setInputFiles("#file", { name, mimeType: "", buffer: data }); else await page.setInputFiles("#file", path); // Playwright cannot find such a path
  for (const [i, [word, result]] of (expect.password ?? []).entries()) await at(`password ${i + 1}`, async () => {
    await dialog.locator("input").fill(word);
    await dialog.locator("footer .primary").click();
    if (result === "wrong") await page.locator("dialog p", { hasText: "did not work" }).waitFor();
  });
  return drive(expect);
});

const opened = (...paths) => page.setInputFiles("#file", paths);
const tabs = (n) => page.waitForFunction((want) => folio.app.tabs.length === want && folio.app.tabs.every((tab) => tab.doc.openTime), n);
const texts = () => page.evaluate(async () => { const out = []; for (const { doc } of folio.app.tabs) out.push((await folio.pageText(doc, 1)).trim().split("\n")[0]); return out.sort(); });
if (part === 1 && "same names and numbers".includes(only)) {
  await check("cancelling the password", async () => {
    await opened(file("cancelled.pdf", await locked({ userPassword: "a", ownerPassword: "b" })));
    await dialog.locator("footer button", { hasText: "Cancel" }).click();
    await page.waitForFunction(() => !document.body.classList.contains("busy"));
    must(!(await toastText()) && !(await page.evaluate(() => folio.app.tabs.length)), "it does not end quietly");
  });
  const page1 = (line, id) => one({ content: words(60, 760, 14, [line]), id });
  await check("two files with the same name", async () => { await opened(file("a/same.pdf", page1("First file", undefined)), file("b/same.pdf", page1("Other file", undefined))); await tabs(2); must(String(await texts()) === "First file,Other file", String(await texts())); });
  for (const [title, id] of [["same", "aa".repeat(16)], ["missing", null]]) await check(`two files with the ${title} ID`, async () => {
    const pad = `%${"x".repeat(1200)}\n`; // PDF.js makes an ID from the first 1024 bytes if there is none
    const make = (line) => Buffer.from(page1(line, id).toString("latin1").replace("\n", `\n${pad}`), "latin1");
    const a = file(`c ${title}/one.pdf`, make("First file")), b = file(`c ${title}/two.pdf`, make("Other file"));
    await opened(a, b); await tabs(2);
    must(String(await texts()) === "First file,Other file", String(await texts()));
    await page.evaluate(() => { const { doc } = folio.app.tabs.find((tab) => tab.doc.name === "two.pdf"); doc.saved.data.odd = "two"; doc.changed(); });
    const ids = await page.evaluate(() => Object.fromEntries(folio.app.tabs.map(({ doc }) => [doc.name, doc.id])));
    await reset();
    for (const [path, want] of [[b, "two"], [a, undefined]]) { // each finds its own notes and text again, in any order
      await opened(path); await page.waitForFunction((name) => folio.app.doc?.name === name && folio.app.doc.openTime, path.split("/").at(-1));
      const now = await page.evaluate(() => ({ id: folio.app.doc.id, name: folio.app.doc.name, odd: folio.app.doc.saved.data.odd }));
      must(now.id === ids[now.name] && now.odd === want, `${now.name}: ${JSON.stringify(now)}`);
    }
  });
  await check("the same file twice", async () => {
    const path = file("d/again.pdf", normal), copy = file("e/again copy.pdf", normal);
    await opened(path, path); await page.waitForFunction(() => folio.app.doc?.openTime && !document.body.classList.contains("busy"));
    await opened(copy); await page.waitForTimeout(300); await page.waitForFunction(() => !document.body.classList.contains("busy"));
    must(await page.evaluate(() => folio.app.tabs.length) === 1, "it was opened twice");
  });
}
await close();
console.log(failed ? `${failed} failed. Screenshots: ${folder}` : "All odd files behave.");
process.exit(failed ? 1 : 0);
