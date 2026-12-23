/* Turns words with places into rows and columns, shows them for correction, and copies or saves them. */
import { app, copyText, dialog, el, saveFile, toast, working } from "../../core/api.js";
import { inside, joinWords, linesOf, renderRegion, uprightOf, wordsOf } from "./geometry.js";
import { recordOf, wordsFrom } from "./record.js";
import { toCsv, toTsv, toXlsx } from "./spreadsheet.js";

/** Words of a line that stand together: [{ x0, x1, words }]. A gap wider than a letter starts a new piece. */
function pieces(line) {
  const out = [];
  for (const word of line.words) {
    const last = out.at(-1), height = word.y1 - word.y0;
    if (last && word.x0 - last.x1 < height * 0.7) { last.words.push(word); last.x1 = Math.max(last.x1, word.x1); } else out.push({ x0: word.x0, x1: word.x1, words: [word] });
  }
  return out;
}
const middleOf = (piece) => (piece.x0 + piece.x1) / 2;
/**
 * Where the columns end: the places that every line leaves free. If there is no such place between two columns, one line may cross it
 * (a heading above several columns), but only where at least two lines have something on both sides.
 */
function cutsOf(lines, height) {
  const edges = [...new Set(lines.flatMap((line) => line.pieces.flatMap((p) => [p.x0, p.x1])))].sort((a, b) => a - b);
  const allowed = Math.max(Math.floor(lines.length * 0.12), lines.length > 3 ? 1 : 0), groups = [];
  let group = null;
  for (let i = 0; i < edges.length - 1; i++) {
    const from = edges[i], to = edges[i + 1], middle = (from + to) / 2;
    const covered = lines.filter((line) => line.pieces.some((p) => p.x0 < middle && p.x1 > middle)).length;
    if (covered > allowed) { group = null; continue; }
    if (!group) groups.push(group = []);
    const last = group.at(-1);
    if (last?.covered === covered) last.to = to; else group.push({ from, to, covered });
  }
  const wide = (gap) => gap.to - gap.from > height * 0.35;
  return groups.flatMap((parts) => {
    const free = parts.filter((gap) => !gap.covered && wide(gap));
    if (free.length) return free;
    const crossed = parts.filter((gap) => gap.covered && wide(gap) && lines.filter((line) => line.pieces.some((p) => p.x1 <= gap.from + 0.01) && line.pieces.some((p) => p.x0 >= gap.to - 0.01)).length > 1);
    return crossed.sort((a, b) => a.covered - b.covered || b.to - b.from - a.to + a.from).slice(0, 1);
  }).map((gap) => (gap.from + gap.to) / 2);
}
/** Rows and columns: [["cell", ...], ...]. */
export function tableOf(words) {
  const lines = linesOf(words).map((line) => ({ ...line, pieces: pieces(line) }));
  if (!lines.length) return [];
  const full = lines.filter((line) => line.pieces.length > 1);
  const height = words.reduce((sum, w) => sum + w.y1 - w.y0, 0) / words.length, cuts = cutsOf(full.length ? full : lines, height);
  const column = (x) => cuts.filter((cut) => x > cut).length;
  const rows = lines.map((line) => {
    const cells = Array.from({ length: cuts.length + 1 }, () => []);
    for (const piece of line.pieces) {
      let at = column(piece.x0 + 0.01);
      piece.words.forEach((word, i) => {
        // A heading above several columns stays whole. Only a clear gap, as between two numbers, divides a piece.
        if (i && column(middleOf(word)) > at && word.x0 - piece.words[i - 1].x1 > height * 0.5) at = column(middleOf(word));
        cells[at].push(word);
      });
    }
    return cells.map(joinWords);
  });
  const used = rows[0].map((_, c) => rows.some((row) => row[c]));
  return rows.map((row) => row.filter((_, c) => used[c]));
}
/** The words of the most table-like part of a page: the longest run of lines whose pieces stand below each other. */
export function guess(words) {
  const lines = linesOf(words).map((line) => ({ ...line, pieces: pieces(line) }));
  let best = [], run = [];
  const score = (list) => list.reduce((n, line) => n + line.pieces.length - 1, 0);
  const close = () => {
    while (run.at(-1)?.pieces.length === 1 && run.at(-1).loose) run.pop();
    const full = run.filter((line) => line.pieces.length > 1), counts = full.flatMap((line) => line.pieces.map((p) => p.words.length));
    // Two columns of ordinary text are no table: they have long pieces on every line.
    const prose = full.every((line) => line.pieces.length === 2) && counts.reduce((a, b) => a + b, 0) / counts.length > 4 && counts.filter((n) => n < 3).length < counts.length * 0.3;
    if (full.length >= 3 && !prose && score(run) > score(best)) best = run;
    run = [];
  };
  const near = (line, other, height) => line.pieces.some((p) => other.pieces.some((q, i) => i > 0 && (Math.abs(p.x0 - q.x0) < height || Math.abs(p.x1 - q.x1) < height || Math.abs(middleOf(p) - middleOf(q)) < height / 2)));
  for (const line of lines) {
    const last = run.at(-1), height = line.y1 - line.y0, far = last && line.y0 - last.y1 > height * 3.5;
    if (line.pieces.length < 2) {
      // A row with one filled cell, or the second line of a cell, belongs to the table if it is no wider than a column.
      const [left, right] = [Math.min(...run.flatMap((l) => l.pieces.map((p) => p.x0))), Math.max(...run.flatMap((l) => l.pieces.map((p) => p.x1)))], [only] = line.pieces;
      if (!last || last.loose || far || line.y0 - last.y1 > height * 1.6 || only.x1 - only.x0 > (right - left) * 0.5 || only.x0 < left - height) close(); else run.push(Object.assign(line, { loose: true }));
      continue;
    }
    if (last && (far || !run.slice(-6).some((other) => near(line, other, height)))) close();
    run.push(line);
  }
  close();
  return best.flatMap((line) => line.words);
}

/** The words in an area, recognised first if the page is a picture. */
async function wordsIn({ doc, page, viewport, box }) {
  const known = recordOf(doc)?.pages[page.pageNumber];
  if (known?.words.length) { const words = wordsFrom(page, known, viewport, box); if (words.length) return words; }
  const words = inside(await wordsOf(page, viewport), box);
  if (words.length) return words;
  const { read, withWorkers } = await import("./ocr.js");
  let found = [];
  const done = await working("Recognizing text…", async (step, signal) => {
    await withWorkers(1, signal, async (lane) => {
      const scale = Math.min(300 / 72, 4200 / Math.max(box.x1 - box.x0, box.y1 - box.y0));
      found = (await read(lane, await renderRegion(page, viewport, box, scale), { scale, flat: true, mode: "6" })).words.map(([text, x0, x1, base, size]) => ({ text, x0, x1, y0: base - size * 0.8, y1: base + size * 0.22 }));
    });
    return true;
  });
  return done ? found : null;
}
export async function grab(area) {
  const words = await wordsIn(area);
  if (!words) return;
  const rows = tableOf(words);
  if (!rows.length) return toast("There is no text in this part of the page.");
  return show(rows, `${area.doc.baseName}, page ${area.page.pageNumber}`);
}
export async function findTable() {
  const { doc, view } = app;
  const page = await doc.pdf.getPage(view.page), viewport = uprightOf(page, view.viewer.pagesRotation);
  const words = await wordsIn({ doc, page, viewport, box: { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height } });
  if (!words) return;
  const rows = tableOf(guess(words));
  if (rows.length < 3) return toast("No table was found on this page. Use “Table” and drag a rectangle over it.");
  return show(rows, `${doc.baseName}, page ${view.page}`);
}
function show(rows, name) {
  const body = el("tbody");
  const cell = (text) => { const node = el("td", { role: "textbox", spellcheck: false, textContent: text }); node.setAttribute("contenteditable", "plaintext-only"); return node; };
  const count = el("p", { className: "note" });
  const read = () => [...body.rows].map((row) => [...row.cells].filter((c) => c.tagName === "TD").map((c) => c.textContent.replace(/\s+/g, " ").trim()));
  const draw = (list) => {
    const columns = Math.max(...list.map((row) => row.length));
    body.replaceChildren(el("tr", {}, el("th"), ...Array.from({ length: columns }, (_, c) => el("th", { scope: "col" }, el("button", { type: "button", title: `Remove column ${c + 1}`, "aria-label": `Remove column ${c + 1}`, textContent: "×", onclick: () => { if (columns > 1) draw(read().slice(1).map((row) => row.filter((_, i) => i !== c))); } })))),
      ...list.map((row, r) => el("tr", {}, el("th", { scope: "row" }, el("button", { type: "button", title: `Remove row ${r + 1}`, "aria-label": `Remove row ${r + 1}`, textContent: "×", onclick: () => { if (list.length > 1) draw(read().slice(1).filter((_, i) => i !== r)); } })), ...Array.from({ length: columns }, (_, c) => cell(row[c] ?? "")))));
    count.textContent = `${list.length} rows, ${columns} columns. Click a cell to correct it.`;
  };
  draw(rows);
  const now = () => read().slice(1);
  return dialog({
    title: "Table", wide: true, className: "scan-table-window", body: [count, el("div", { className: "scan-table" }, el("table", {}, body))],
    actions: [
      ["Save as CSV", () => { saveFile(toCsv(now()), `${name}.csv`, "text/csv"); }],
      ["Save for Excel", async () => { saveFile(await toXlsx(now()), `${name}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"); }],
      ["Copy", async () => { await copyText(toTsv(now()), "Copied. Paste it into a spreadsheet."); return true; }, { primary: true }],
    ],
  });
}
