/* Turns words with places into rows and columns, shows them for correction, and copies or saves them. */
import { app, copyText, dialog, el, saveFile, toast, working } from "../../core/api.js";
import { inside, joinWords, linesOf, renderRegion, uprightOf, wordsOf } from "./geometry.js";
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
/** Rows and columns: [["cell", ...], ...]. Columns are where nearly every line leaves the same gap. */
export function tableOf(words) {
  const lines = linesOf(words).map((line) => ({ ...line, pieces: pieces(line) }));
  if (!lines.length) return [];
  const full = lines.filter((line) => line.pieces.length > 1), counted = full.length ? full : lines;
  const edges = [...new Set(counted.flatMap((line) => line.pieces.flatMap((p) => [p.x0, p.x1])))].sort((a, b) => a - b);
  const left = edges[0], right = edges.at(-1), allowed = Math.floor(counted.length * 0.12); // one title across the columns does no harm
  const gaps = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const middle = (edges[i] + edges[i + 1]) / 2;
    const covered = counted.filter((line) => line.pieces.some((p) => p.x0 < middle && p.x1 > middle)).length;
    if (covered > allowed || edges[i] < left || edges[i + 1] > right) continue;
    const last = gaps.at(-1);
    if (last && last.to === edges[i]) { last.to = edges[i + 1]; if (covered < last.covered) Object.assign(last, { covered, at: middle }); } else gaps.push({ from: edges[i], to: edges[i + 1], covered, at: middle });
  }
  const height = words.reduce((sum, w) => sum + w.y1 - w.y0, 0) / words.length;
  const cuts = gaps.filter((gap) => gap.to - gap.from > height * 0.35).map((gap) => (gap.covered ? gap.at : (gap.from + gap.to) / 2));
  const rows = lines.map((line) => {
    const cells = Array.from({ length: cuts.length + 1 }, () => []);
    for (const piece of line.pieces) {
      const across = cuts.filter((cut) => piece.x0 < cut && piece.x1 > cut).length;
      if (across && line.pieces.length === 1) cells[cuts.filter((cut) => piece.x0 >= cut).length].push(...piece.words); // a title stays whole
      else for (const word of piece.words) cells[cuts.filter((cut) => (word.x0 + word.x1) / 2 > cut).length].push(word);
    }
    return cells.map(joinWords);
  });
  const used = rows[0].map((_, c) => rows.some((row) => row[c]));
  return rows.map((row) => row.filter((_, c) => used[c]));
}
/** The words of the most table-like part of a page: the longest run of lines with at least two pieces, evenly set. */
export function guess(words) {
  const lines = linesOf(words).map((line) => ({ ...line, pieces: pieces(line) }));
  let best = [], run = [];
  const score = (list) => list.reduce((n, line) => n + line.pieces.length - 1, 0);
  const close = () => { if (run.length >= 3 && score(run) > score(best)) best = run; run = []; };
  for (const line of lines) {
    const last = run.at(-1), height = line.y1 - line.y0;
    if (line.pieces.length < 2) { close(); continue; }
    const lines_up = !last || line.pieces.some((p) => last.pieces.some((q, i) => i > 0 && (Math.abs(p.x0 - q.x0) < height || Math.abs(p.x1 - q.x1) < height || Math.abs(p.x0 + p.x1 - q.x0 - q.x1) < height)));
    if (last && (line.y0 - last.y1 > height * 3.5 || !lines_up)) close();
    run.push(line);
  }
  close();
  return best.flatMap((line) => line.words);
}

/** The words in an area, recognised first if the page is a picture. */
async function wordsIn({ page, viewport, box }) {
  const words = inside(await wordsOf(page, viewport), box);
  if (words.length) return words;
  const { read, withWorkers } = await import("./ocr.js");
  let found = [];
  const done = await working("Recognising text…", async (step, signal) => {
    await withWorkers(1, signal, async (worker) => {
      const scale = Math.min(300 / 72, 4200 / Math.max(box.x1 - box.x0, box.y1 - box.y0));
      found = (await read(worker, await renderRegion(page, viewport, box, scale), scale)).map(([text, x0, x1, base, size]) => ({ text, x0, x1, y0: base - size * 0.8, y1: base + size * 0.22 }));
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
  const words = await wordsIn({ page, viewport, box: { x0: 0, y0: 0, x1: viewport.width, y1: viewport.height } });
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
