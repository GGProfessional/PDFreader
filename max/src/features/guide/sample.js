/* The sample PDF: six pages, drawn here with pdf-lib when they are needed. Everything on them can be tried out: text, links, headings, a table, drawings, a QR code and a form. */
import { app, getCommand, openBytes, openFile, pdfLib } from "../../core/api.js";

export const NAME = "Folio Max sample.pdf";
const ID = "666f6c696f206d61782073616d706c65", EDITION = "01"; // one more after every change, so that nothing remembered from an older one is used
const W = 595.28, H = 841.89, LEFT = 56, RIGHT = W - 56, WIDE = RIGHT - LEFT, MM = 72 / 25.4;
const QR = "fe4cbf3fc14fa4906ebf3a6bb74ee665dba8685aec16b2d507faaaaafe0194cc00d321173b32d9a672fbf82e10e900668cb9288c5fd4c5c8e5679ba70ea5e91dea2232d75eac6ee09688a7992a8ef0ba8bbf25e1b85852c1e0679fdaf85b92c2f90dc8bef2dcfd805bafc4bfa5b02bd0423ed11ba2c7cfcdd47c6de2e96a8c6b05579f10fec04efd0"; // "Well spotted! This code is on page 5 of the sample PDF."
const SIZES = [["A0", 841, 1189], ["A1", 594, 841], ["A2", 420, 594], ["A3", 297, 420], ["A4", 210, 297], ["A5", 148, 210], ["A6", 105, 148]];
const keyName = (key) => key.replace("ArrowRight", "Right").replace("ArrowLeft", "Left").replace("Space", "Space bar");
const keyOf = (id) => { const key = [getCommand(id)?.keys ?? []].flat()[0]; return key ? keyName(key) : null; };

let opening = null;
/** Opens the sample, or goes to its tab. */
export const openSample = () => (opening ??= (async () => {
  const known = [...app.docs.values()].find(({ id }) => id.startsWith(ID));
  return known ? openFile(known.source) : openBytes(await makeSample(), NAME);
})().finally(() => { opening = null; }));

export async function makeSample() {
  const lib = await pdfLib();
  const { PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, rgb } = lib;
  const pdf = await PDFDocument.create();
  const [plain, bold, oblique, serif] = await Promise.all([StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.TimesRoman].map((name) => pdf.embedFont(name)));
  const shade = (hex) => rgb(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
  const ink = shade("#1a1916"), grey = shade("#5f5d56"), line = shade("#d8d5cb"), yellow = shade("#ffe45c"), cream = shade("#f6f4ec"), white = rgb(1, 1, 1), red = shade("#c8402b"), blue = shade("#1f5fa8");
  const pages = Array.from({ length: 6 }, () => pdf.addPage([W, H]));
  const { context } = pdf;
  const place = (n, top) => context.obj([pages[n - 1].ref, "XYZ", 0, top, null]);

  /* ---- Helpers. y counts from the top of the page. */
  const headings = [];
  const maker = (n) => {
    const page = pages[n - 1];
    const text = (words, x, y, { font = plain, size = 11, color = ink } = {}) => { page.drawText(words, { x, y: H - y, font, size, color }); return x + font.widthOfTextAtSize(words, size); };
    const wrap = (words, width, font, size) => { const lines = []; let now = ""; for (const word of words.split(" ")) { const next = now ? `${now} ${word}` : word; if (now && font.widthOfTextAtSize(next, size) > width) { lines.push(now); now = word; } else now = next; } return [...lines, now]; };
    const flow = (words, x, y, width, { font = plain, size = 11, color = ink, leading = size * 1.5 } = {}) => { for (const part of wrap(words, width - 4, font, size)) { text(part, x, y, { font, size, color }); y += leading; } return y; };
    const box = (x, y, width, height, options) => page.drawRectangle({ x, y: H - y - height, width, height, ...options });
    const stroke = (x1, y1, x2, y2, color = ink, thickness = 1, options = {}) => page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness, color, ...options });
    const path = (d, x, y, options) => page.drawSvgPath(d, { x, y: H - y, ...options });
    const mark = (x, y, width, size) => box(x - size * 0.12, y - size * 0.36, width + size * 0.24, size * 0.46, { color: yellow });
    const link = (rect, action) => page.node.addAnnot(context.register(context.obj({ Type: "Annot", Subtype: "Link", Rect: [rect[0], H - rect[1] - rect[3], rect[0] + rect[2], H - rect[1]], Border: [0, 0, 0], ...action })));
    const linked = (words, x, y, action, { font = plain, size = 11 } = {}) => { const end = text(words, x, y, { font, size, color: blue }); stroke(x, y + 2, end, y + 2, blue, 0.6); link([x, y - size, end - x, size * 1.4], action); return end; };
    const title = (words, y = 92) => { mark(LEFT, y, bold.widthOfTextAtSize(words, 30), 30); text(words, LEFT, y, { font: bold, size: 30 }); headings.push([words, n, H - y + 40, []]); return y + 34; };
    const heading = (words, y, x = LEFT) => { text(words, x, y, { font: bold, size: 15 }); headings.at(-1)[3].push([words, n, H - y + 24]); return y + 21; };
    const key = (name, x, y) => { const width = Math.max(22, bold.widthOfTextAtSize(name, 9.5) + 12); page.drawSvgPath(`M4 0H${width - 4}Q${width} 0 ${width} 4V14Q${width} 18 ${width - 4} 18H4Q0 18 0 14V4Q0 0 4 0Z`, { x, y: H - y + 13, color: cream, borderColor: line, borderWidth: 1 }); text(name, x + (width - bold.widthOfTextAtSize(name, 9.5)) / 2, y, { font: bold, size: 9.5 }); return x + width; };
    const foot = () => { stroke(LEFT, H - 48, RIGHT, H - 48, line, 0.8); text("The sample PDF", LEFT, H - 32, { size: 9, color: grey }); const words = `Page ${n} of 6`; text(words, RIGHT - plain.widthOfTextAtSize(words, 9), H - 32, { size: 9, color: grey }); };
    return { page, text, flow, box, stroke, path, mark, link, linked, title, heading, key, foot, wrap };
  };
  const to = (n, top = H) => ({ Dest: place(n, top) });

  /* ---- 1. Cover */
  {
    const { text, flow, box, path, linked, stroke, page } = maker(1);
    box(0, 0, W, 560, { color: yellow });
    text("Try everything", LEFT - 3, 118, { font: bold, size: 58 });
    text("on this one", LEFT - 3, 178, { font: bold, size: 58 });
    flow("Six pages to highlight, draw on, cut up, fill in and play with. Your changes are kept beside the file, so nothing here can break.", LEFT, 216, 330, { size: 13, leading: 19 });
    // Sheets of paper, and a highlighter that has just drawn a line
    const sheet = (x, y, angle, color = white) => page.drawRectangle({ x, y: H - y, width: 190, height: 250, rotate: lib.degrees(angle), color, borderColor: ink, borderWidth: 1.6 });
    sheet(330, 528, -9, cream);
    sheet(304, 532, -3, cream);
    sheet(276, 530, 4);
    const row = (x, y, width, thick = 5, color = ink) => page.drawRectangle({ x, y: H - y, width, height: thick, rotate: lib.degrees(4), color });
    row(284, 314, 96, 11);
    for (const [i, width] of [146, 152, 128, 150, 140, 148, 92].entries()) row(286 - i * 1.4, 344 + i * 21, width, 4, shade("#b9b5a8"));
    row(279, 410, 122, 15, yellow);
    row(281.5, 407, 128, 4, ink);
    path("M0 0 30 -14 74 -104 116 -84 73 6 44 22 8 16Z", 399, 398, { color: ink });
    path("M0 0 30 -14 44 22 8 16Z", 399, 398, { color: shade("#ffd21f"), borderColor: ink, borderWidth: 1.6 });
    path("M92 -98 111 -89 73 -9 54 -18Z", 399, 398, { color: shade("#ffd21f") });
    text("On these pages", LEFT, 604, { font: bold, size: 15 });
    stroke(LEFT, 616, RIGHT, 616, ink, 1.4);
    for (const [i, [words, more, n]] of [["Find your way", "the window and its shortcuts", 2], ["Mark it up", "text and boxes to practice on", 3], ["Why paper is this shape", "an article, for reading and studying", 4], ["Sizes to measure", "a table, a chart, a ruler and a code", 5], ["A form, and what to try next", "fields that you can fill in", 6]].entries()) {
      const y = 640 + i * 29;
      const end = linked(words, LEFT, y, to(n), { font: bold, size: 12 });
      text(more, end + 10, y, { size: 11, color: grey });
      text(String(n), RIGHT - bold.widthOfTextAtSize(String(n), 12), y, { font: bold, size: 12 });
      stroke(LEFT, y + 10, RIGHT, y + 10, line, 0.7);
    }
    headings.push(["Try everything on this one", 1, H, []]);
  }

  /* ---- 2. The window */
  {
    const { text, flow, box, stroke, title, heading, key, foot, page } = maker(2);
    let y = title("Find your way");
    y = flow("This is the window you are looking at. The numbers show the five places that matter.", LEFT, y, WIDE, { size: 12 }) + 6;
    const x = LEFT, top = y, width = WIDE, height = 236;
    box(x, top, width, height, { color: cream, borderColor: ink, borderWidth: 1.4 });
    box(x + 8, top + 7, 14, 14, { color: yellow });
    box(x + 28, top + 7, 96, 17, { color: white });
    text("sample", x + 38, top + 19, { size: 8.5, font: bold });
    box(x + width - 138, top + 6, 130, 15, { color: white, borderColor: line, borderWidth: 0.8 });
    text("Find any command", x + width - 130, top + 17, { size: 8, color: grey });
    box(x + 0.7, top + 24, width - 1.4, 40, { color: white });
    ["Read", "Mark up", "Tools", "Study", "Play"].reduce((at, word, i) => { if (!i) box(at, top + 40, plain.widthOfTextAtSize(word, 8.5), 2.4, { color: yellow }); return text(word, at, top + 36, { size: 8.5, font: i ? plain : bold }) + 14; }, x + 12);
    for (let i = 0; i < 9; i++) { box(x + 12 + i * 44, top + 49, 8, 8, { borderColor: grey, borderWidth: 1 }); box(x + 24 + i * 44, top + 51.500, 22, 3.500, { color: line }); }
    box(x + 0.7, top + 64, 22, height - 65, { color: white });
    for (let i = 0; i < 6; i++) box(x + 7, top + 74 + i * 18, 9, 9, { borderColor: grey, borderWidth: 1 });
    stroke(x, top + 64, x + width, top + 64, line);
    stroke(x + 23, top + 64, x + 23, top + height, line);
    box(x + 150, top + 78, 200, height - 78.7, { color: white, borderColor: line, borderWidth: 1 });
    box(x + 170, top + 96, 90, 9, { color: ink });
    for (let i = 0; i < 9; i++) box(x + 170, top + 118 + i * 12, [160, 152, 160, 146, 158, 160, 120, 154, 98][i], 3.4, { color: i === 3 ? ink : line });
    box(x + 168, top + 149.500, 150, 11, { color: yellow, opacity: 0.6 });
    const spot = (n, cx, cy) => { page.drawCircle({ x: cx, y: H - cy, size: 9.5, color: ink }); text(String(n), cx - 2.9, cy + 3.7, { font: bold, size: 10.5, color: white }); };
    const spots = [[x + 134, top + 15], [x + 215, top + 33], [x + 32, top + 110], [x + 366, top + 155], [x + width - 150, top + 14]];
    spots.forEach(([cx, cy], i) => spot(i + 1, cx, cy));
    y = top + height + 26;
    const places = [["Tabs", "Every open file has one. Drag them into the order you like."], ["Tools", "Five groups. Pin the ones you use most."], ["Panels", "Pages, contents, bookmarks, search, notes and more."], ["The page", "Select text here, and a small bar shows what you can do with it."], ["Find any command", "Type what you want to do. This is the quickest way to everything."]];
    places.forEach(([name, words], i) => { spot(i + 1, LEFT + 9.5, y - 4); const end = text(name, LEFT + 28, y, { font: bold, size: 11 }); text(words, end + 8, y, { size: 11, color: grey }); y += 23; });
    y = heading("Keys worth knowing", y + 22) + 8;
    const keys = [["palette", "Find any command"], ["find", "Search this file"], ["page-go", "Go to a page"], ["fit-width", "Fit to the window"], ["bookmark", "Bookmark this page"], ["go-back", "Back to where you were"], ["zen", "Only the page"], ["reading-dark-pages", "Dark pages"], ["theme-next", "Next theme"], ["shortcuts", "All shortcuts"]].filter(([id]) => keyOf(id));
    keys.forEach(([id, words], i) => { const kx = LEFT + (i % 2) * (WIDE / 2), ky = y + Math.floor(i / 2) * 27; const end = key(keyOf(id), kx, ky); text(words, Math.max(end + 10, kx + 74), ky, { size: 11 }); });
    foot();
  }

  /* ---- 3. Mark up */
  {
    const { text, flow, box, stroke, title, heading, foot, page } = maker(3);
    let y = title("Mark it up");
    y = flow("Everything on this page is here to be drawn on. You can undo each step, and the PDF itself changes only when you save a copy.", LEFT, y, WIDE, { size: 12 }) + 16;
    y = heading("Highlight a line", y);
    y = flow("Select a few words with the mouse. A small bar appears next to them: choose a color, copy the text, look a word up or make a flashcard. The most useful sentence on this page is probably the shortest one.", LEFT, y, WIDE) + 16;
    y = heading("Find the mistake", y);
    y = flow("Strike out what is wrong and leave a note beside it: a week has seven days, a year has thirteen months, and an hour has sixty minutes.", LEFT, y, WIDE) + 16;
    y = heading("Draw something", y) + 2;
    const half = (WIDE - 18) / 2;
    const dashed = (x, top, width, height) => page.drawRectangle({ x, y: H - top - height, width, height, borderColor: grey, borderWidth: 1, borderDashArray: [5, 4] });
    dashed(LEFT, y, half, 150);
    dashed(LEFT + half + 18, y, half, 150);
    text("Join the dots with the pen", LEFT + 12, y + 20, { size: 10, color: grey });
    // A star, as ten numbered dots
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 23 : 54, a = -Math.PI / 2 + (i * Math.PI) / 5, cx = LEFT + half / 2 + r * Math.cos(a), cy = y + 91 + r * Math.sin(a); page.drawCircle({ x: cx, y: H - cy, size: 2.2, color: ink }); text(String(i + 1), cx + 4, cy - 3, { size: 8, color: grey }); }
    text("Point an arrow at the odd one out", LEFT + half + 30, y + 20, { size: 10, color: grey });
    for (let i = 0; i < 8; i++) { const cx = LEFT + half + 62 + (i % 4) * 46, cy = y + 62 + Math.floor(i / 4) * 48; if (i === 6) page.drawRectangle({ x: cx - 13, y: H - cy - 13, width: 26, height: 26, borderColor: ink, borderWidth: 2 }); else page.drawCircle({ x: cx, y: H - cy, size: 14, borderColor: ink, borderWidth: 2 }); }
    y += 180;
    y = heading("Keep a secret", y);
    y = flow("The password for the biscuit tin is marmalade. “Cover” hides it on the page. “Remove” takes it out of the file for good, in a copy: search for the word afterwards and it is gone.", LEFT, y, WIDE) + 16;
    y = heading("Stamp it", y) + 2;
    box(LEFT, y, WIDE, 74, { color: cream });
    text("Room for a stamp, a picture or your signature", LEFT + 14, y + 22, { size: 10, color: grey });
    stroke(LEFT + 14, y + 58, LEFT + 220, y + 58, grey, 0.8);
    foot();
  }

  /* ---- 4. Article */
  {
    const { text, flow, box, stroke, title, foot, linked, page } = maker(4);
    let y = title("Why paper is this shape");
    y = flow("Fold a sheet of A4 in half and you get A5, with the same shape. That is no accident.", LEFT, y, WIDE, { size: 13, font: oblique, color: grey, leading: 19 }) + 14;
    const column = (WIDE - 24) / 2, second = LEFT + column + 24, body = { font: serif, size: 12.6, leading: 17.8 };
    const part = (words, x, at) => { text(words, x, at, { font: bold, size: 12.5 }); headings.at(-1)[3].push([words, 4, H - at + 22]); return at + 18; };
    const top = y;
    const write = (paragraphs, x, at) => { for (const words of paragraphs) at = flow(words, x, at, column, body) + 7; return at + 8; };
    y = part("One clever number", LEFT, top);
    y = write(["The long side of a sheet of A4 is 1.414 times the short side. This number is the square root of two. It is the only ratio that stays the same when a sheet is cut in half across its long side.", "On 25 October 1786 the German scientist Georg Christoph Lichtenberg described this idea in a letter. He had noticed that paper with this ratio could be halved again and again without changing its shape."], LEFT, y);
    y = part("From a letter to a standard", LEFT, y);
    y = write(["It took more than a century before the idea became a rule. In 1922 the German Institute for Standardization (DIN) published DIN 476, written by the engineer Walter Porstmann. It gave the sizes the short names that we still use.", "Other countries followed. In 1975 the International Organization for Standardization (ISO) made it a world standard, ISO 216."], LEFT, y);
    // The figure: each sheet is half of the one before
    const fw = column, fh = fw * Math.SQRT2 * 0.82, k = fh / 1189, fx = second + (fw - 841 * k) / 2;
    let x0 = fx, y0 = top - 8, w = 841 * k, h = fh;
    const tones = ["#ffe45c", "#ffffff", "#f6f4ec", "#ffe45c", "#ffffff", "#f6f4ec", "#ffe45c", "#ffffff"];
    for (let i = 1; i <= 7; i++) {
      const tall = i % 2 === 1; // cut across the long side
      const [pw, ph] = tall ? [w, h / 2] : [w / 2, h];
      page.drawRectangle({ x: x0, y: H - y0 - ph, width: pw, height: ph, color: shade(tones[i - 1]), borderColor: ink, borderWidth: 1.2 });
      const size = Math.max(8, 30 - i * 3.6), name = `A${i}`;
      text(name, x0 + (pw - bold.widthOfTextAtSize(name, size)) / 2, y0 + ph / 2 + size * 0.36, { font: bold, size });
      if (tall) { y0 += ph; h = ph; } else { x0 += pw; w = pw; }
    }
    page.drawRectangle({ x: x0, y: H - y0 - h, width: w, height: h, borderColor: ink, borderWidth: 1.2 });
    y = flow("One sheet of A0, cut in half again and again. Every piece has the same shape as the whole.", second, top - 8 + fh + 16, column, { size: 9.5, color: grey, leading: 13 }) + 14;
    y = part("Weight without scales", second, y);
    y = write(["The largest sheet, A0, has an area of one square meter. Sixteen sheets of A4 cover the same area. Paper of 80 grams per square meter is common in offices, so one sheet of A4 weighs 5 grams, and a letter of four sheets weighs 20 grams.", "The United States and Canada use the Letter size instead. It is 215.9 mm wide and 279.4 mm tall, a little wider and shorter than A4."], second, y);
    box(LEFT, H - 118, WIDE, 48, { color: cream });
    text("More about it", LEFT + 14, H - 98, { font: bold, size: 10.5 });
    linked("en.wikipedia.org/wiki/ISO_216", LEFT + 14, H - 82, { A: { Type: "Action", S: "URI", URI: PDFString.of("https://en.wikipedia.org/wiki/ISO_216") } }, { size: 10.5 });
    const words = "See the sizes on page 5";
    linked(words, RIGHT - 14 - plain.widthOfTextAtSize(words, 10.5), H - 82, to(5), { size: 10.5 });
    stroke(LEFT, H - 118, LEFT, H - 70, yellow, 4);
    foot();
  }

  /* ---- 5. Table, chart, ruler, code */
  {
    const { text, flow, stroke, box, title, heading, foot, page } = maker(5);
    let y = title("Sizes to measure");
    y = flow("Copy this table into a spreadsheet: choose “Copy a table into a spreadsheet” and draw a box around it.", LEFT, y, WIDE, { size: 12 }) + 10;
    const stops = [LEFT + 10, LEFT + 150, LEFT + 250, LEFT + 362, RIGHT - 10];
    const row = (cells, at, font = plain) => cells.forEach((cell, i) => text(cell, i ? stops[i] - font.widthOfTextAtSize(cell, 11) : stops[0], at, { font, size: 11 }));
    box(LEFT, y - 2, WIDE, 24, { color: yellow });
    row(["Size", "Width (mm)", "Height (mm)", "Area (cm²)", "Sheets in one A0"], y + 14, bold);
    y += 22;
    SIZES.forEach(([name, w, h], i) => { row([name, String(w), String(h), ((w * h) / 100).toFixed(1), String(2 ** i)], y + 16); y += 23; stroke(LEFT, y, RIGHT, y, line, 0.8); });
    y = heading("The same in a picture", y + 40) + 4;
    text("Area in square centimeters", LEFT, y, { size: 9.5, color: grey });
    y += 12;
    const most = SIZES[0][1] * SIZES[0][2];
    SIZES.forEach(([name, w, h]) => { const width = ((w * h) / most) * (WIDE - 80); text(name, LEFT, y + 11, { font: bold, size: 10 }); box(LEFT + 28, y, width, 14, { color: yellow, borderColor: ink, borderWidth: 0.8 }); text(((w * h) / 100).toFixed(1), LEFT + 28 + width + 7, y + 11, { size: 10 }); y += 20; });
    const low = y + 40;
    y = heading("Is the ruler right?", low) + 2;
    y = flow("On paper this line is 10 cm long, if you print at 100%. Check it on screen with “Measure a distance”.", LEFT, y, 300) + 16;
    stroke(LEFT, y, LEFT + 100 * MM, y, ink, 1.4);
    for (let i = 0; i <= 100; i++) { const x = LEFT + i * MM; stroke(x, y, x, y + (i % 10 ? (i % 5 ? 4 : 7) : 11), ink, i % 10 ? 0.5 : 1); if (i % 10 === 0) { const words = String(i / 10); text(words, x - plain.widthOfTextAtSize(words, 8.5) / 2, y + 21, { size: 8.5 }); } }
    text("cm", LEFT + 100 * MM + 9, y + 21, { size: 8.5, color: grey });
    // The code
    heading("A code to read", low, RIGHT - 118);
    const bits = [...QR].map((c) => parseInt(c, 16).toString(2).padStart(4, "0")).join(""), size = 118 / 33;
    let d = "";
    for (let r = 0; r < 33; r++) for (let c = 0; c < 33; c++) if (bits[r * 33 + c] === "1") d += `M${(c * size).toFixed(2)} ${(r * size).toFixed(2)}h${(size + 0.03).toFixed(2)}v${(size + 0.03).toFixed(2)}h-${(size + 0.03).toFixed(2)}z`;
    page.drawSvgPath(d, { x: RIGHT - 118, y: H - low - 14, color: ink });
    foot();
  }

  /* ---- 6. Form and suggestions */
  {
    const { page, text, flow, title, heading, foot, box, stroke, key } = maker(6);
    const form = pdf.getForm();
    let y = title("A form to fill in");
    y = flow("Type straight into the fields. “Save a copy” keeps what you wrote in a new PDF.", LEFT, y, WIDE, { size: 12 }) + 12;
    const style = { borderColor: shade("#8b887d"), borderWidth: 1, backgroundColor: cream, textColor: ink, font: plain };
    const label = (words, x, at) => text(words, x, at, { font: bold, size: 10 });
    const half = (WIDE - 18) / 2;
    const field = (name, words, x, at, width, height = 24, more) => { label(words, x, at); const f = form.createTextField(name); more?.(f); f.addToPage(page, { x, y: H - at - 7 - height, width, height, ...style }); f.setFontSize(11); return f; };
    field("name", "Your name", LEFT, y, half);
    field("date", "Date", LEFT + half + 18, y, half);
    y += 52;
    label("I read mostly", LEFT, y);
    const choice = form.createDropdown("reads");
    choice.addOptions(["Books", "Papers and reports", "Manuals", "Sheet music", "Everything"]);
    choice.select("Books");
    choice.addToPage(page, { x: LEFT, y: H - y - 31, width: half, height: 24, ...style });
    choice.setFontSize(11);
    label("Best time to read", LEFT + half + 18, y);
    const radio = form.createRadioGroup("time");
    ["Morning", "Evening", "Night"].reduce((x, word) => { radio.addOptionToPage(word, page, { x, y: H - y - 27, width: 15, height: 15, borderColor: style.borderColor, borderWidth: 1, backgroundColor: cream, textColor: ink }); return text(word, x + 21, y + 23, { size: 11 }) + 14; }, LEFT + half + 18);
    y += 52;
    label("I have tried", LEFT, y);
    ["a highlight", "the 3D book", "the quiz", "a new theme"].reduce((x, word, i) => { form.createCheckBox(`tried${i + 1}`).addToPage(page, { x, y: H - y - 27, width: 15, height: 15, borderColor: style.borderColor, borderWidth: 1, backgroundColor: cream, textColor: ink }); return text(word, x + 21, y + 23, { size: 11 }) + 16; }, LEFT);
    y += 50;
    field("remarks", "Remarks", LEFT, y, WIDE, 50, (f) => f.enableMultiline());
    y += 92;
    stroke(LEFT, y, LEFT + 220, y, grey, 0.9);
    text("Signature", LEFT, y + 13, { size: 9.5, color: grey });
    y = heading("What to try next", y + 50) + 2;
    const ctrl = keyOf("palette");
    if (ctrl) { const end = key(ctrl, LEFT, y + 2); text("then type one of these names:", end + 10, y + 2, { size: 11 }); y += 28; }
    const next = [["reading-reader", "this article is on page 4"], ["reading-aloud", "listen to page 4"], ["study-quiz", "about the paper sizes"], ["study-map", "how the terms belong together"], ["scan-code", "there is one on page 5"], ["tools-organise", "put page 6 first"], ["tools-booklet", "print it and fold it"], ["play-book", "turn these pages by hand"], ["play-gravity", "let the words fall down"], ["guide-browse", "all the rest"]].filter(([id]) => getCommand(id));
    box(LEFT, y - 13, WIDE, Math.ceil(next.length / 2) * 38 + 8, { color: cream });
    next.forEach(([id, words], i) => { const x = LEFT + 14 + (i % 2) * (WIDE / 2), at = y + 6 + Math.floor(i / 2) * 38; text(getCommand(id).title, x, at, { font: bold, size: 11 }); text(words, x, at + 14, { size: 10, color: grey }); });
    foot();
  }
  form(pdf, plain);

  /* ---- Contents, properties */
  const root = context.nextRef(), refs = headings.map(() => context.nextRef());
  headings.forEach(([name, n, top, kids], i) => {
    const below = kids.map(() => context.nextRef());
    kids.forEach(([words, page, at], k) => context.assign(below[k], context.obj({ Title: PDFHexString.fromText(words), Parent: refs[i], Dest: place(page, at), ...(k ? { Prev: below[k - 1] } : {}), ...(k < kids.length - 1 ? { Next: below[k + 1] } : {}) })));
    context.assign(refs[i], context.obj({ Title: PDFHexString.fromText(name), Parent: root, Dest: place(n, top), ...(i ? { Prev: refs[i - 1] } : {}), ...(i < refs.length - 1 ? { Next: refs[i + 1] } : {}), ...(kids.length ? { First: below[0], Last: below.at(-1), Count: kids.length } : {}) }));
  });
  context.assign(root, context.obj({ Type: "Outlines", First: refs[0], Last: refs.at(-1), Count: headings.reduce((n, [, , , kids]) => n + 1 + kids.length, 0) }));
  pdf.catalog.set(PDFName.of("Outlines"), root);
  pdf.setTitle("The sample PDF");
  pdf.setAuthor("Folio Max");
  pdf.setSubject("Six pages to try everything on");
  pdf.setLanguage?.("en");
  const day = new Date(Date.UTC(2026, 0, 1));
  pdf.setCreationDate(day);
  pdf.setModificationDate(day);
  // Always the same number, so that highlights and the place in the library come back when it is opened again.
  context.trailerInfo.ID = context.obj([PDFHexString.of(ID), PDFHexString.of(ID.slice(0, -2) + EDITION)]);
  return pdf.save();
}
const form = (pdf, font) => pdf.getForm().updateFieldAppearances(font);
