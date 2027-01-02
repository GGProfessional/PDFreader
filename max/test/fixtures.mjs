// Makes the PDFs that the tests use. Usage: node test/fixtures.mjs <folder>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from "@cantoo/pdf-lib";

const WORDS = "harbour lantern storm stone wall captain letter river signal winter engine copper market window garden silence compass island thunder ribbon theatre velvet orchard anchor".split(" ");
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const sentence = () => { const words = Array.from({ length: 7 + Math.floor(random() * 9) }, () => WORDS[Math.floor(random() * WORDS.length)]); words[0] = words[0][0].toUpperCase() + words[0].slice(1); return `${words.join(" ")}.`; };
function wrap(font, size, text, width) {
  const lines = [""];
  for (const word of text.split(" ")) { const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word; if (font.widthOfTextAtSize(next, size) > width) lines.push(word); else lines[lines.length - 1] = next; }
  return lines;
}
/** A long report with headings. options: { outline } */
export async function report(pages, title = "The Harbour Report") {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const body = await pdf.embedFont(StandardFonts.TimesRoman), head = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (let n = 1; n <= pages; n++) {
    const page = pdf.addPage([612, 792]);
    page.drawText(n === 1 ? title : `${n}. Chapter about the ${WORDS[n % WORDS.length]}`, { x: 60, y: 715, size: 22, font: head });
    let y = 680;
    while (y > 90) { for (const line of wrap(body, 11.5, Array.from({ length: 5 }, sentence).join(" "), 492)) { if (y < 80) break; page.drawText(line, { x: 60, y, size: 11.5, font: body }); y -= 15; } y -= 10; }
    page.drawText(String(n), { x: 300, y: 40, size: 10, font: body });
  }
  return pdf.save();
}
/** Four pages: text with links and a contents list, a table, a form, a drawing with a rotated page. */
export async function mixed() {
  const pdf = await PDFDocument.create();
  const body = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const one = pdf.addPage([595, 842]);
  one.drawText("Annual Lantern Study", { x: 60, y: 760, size: 26, font: bold });
  const text = ["The World Health Organization (WHO) published the first lantern study in 1987.", "The harbour was quiet before the storm. A lantern moved along the old stone wall.", "Nobody saw who carried it. Contact: lantern@example.com or +44 20 7946 0958.", "In 2019 the study cost $4,500 and the lantern burned for 36 hours (Smith, 2019).", "See doi:10.1000/182 and https://example.com/study for the details.", "The exam-", "ple above is split over two lines."];
  text.forEach((line, i) => one.drawText(line, { x: 60, y: 715 - i * 20, size: 12, font: body }));
  one.drawText("Go to the table on page 2", { x: 60, y: 540, size: 12, font: body, color: rgb(0, 0, 0.8) });
  const two = pdf.addPage([595, 842]);
  two.drawText("Table 1. Lantern sales", { x: 60, y: 760, size: 16, font: bold });
  [["Year", "Country", "Lanterns", "Income"], ["2017", "Norway", "120", "1,440"], ["2018", "Ireland", "340", "4,080"], ["2019", "Wales", "515", "6,180"], ["2020", "Portugal", "90", "1,080"]].forEach((row, r) => row.forEach((cell, c) => two.drawText(cell, { x: 60 + c * 120, y: 720 - r * 24, size: 12, font: r ? body : bold })));
  const three = pdf.addPage([595, 842]);
  three.drawText("Order form", { x: 60, y: 760, size: 16, font: bold });
  const form = pdf.getForm();
  const name = form.createTextField("name"); name.addToPage(three, { x: 60, y: 690, width: 220, height: 24 });
  const agree = form.createCheckBox("agree"); agree.addToPage(three, { x: 60, y: 650, width: 18, height: 18 });
  const four = pdf.addPage([842, 595]);
  four.drawText("Wide page with a drawing", { x: 60, y: 520, size: 16, font: bold });
  four.drawEllipse({ x: 420, y: 260, xScale: 180, yScale: 110, color: rgb(0.9, 0.5, 0.2) });
  four.drawRectangle({ x: 120, y: 160, width: 120, height: 200, color: rgb(0.2, 0.4, 0.8) });
  const link = pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Link", Rect: [60, 535, 210, 555], Border: [0, 0, 0], Dest: [two.ref, PDFName.of("XYZ"), 60, 780, null] }));
  const web = pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Link", Rect: [160, 630, 330, 648], Border: [0, 0, 0], A: { S: "URI", URI: PDFString.of("https://example.com/study") } }));
  one.node.set(PDFName.of("Annots"), pdf.context.obj([link, web]));
  return pdf.save();
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = process.argv[2] ?? "fixtures";
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "mixed.pdf"), await mixed());
  writeFileSync(join(folder, "report-12.pdf"), await report(12));
  writeFileSync(join(folder, "report-1000.pdf"), await report(1000, "The Long Harbour Report"));
}
