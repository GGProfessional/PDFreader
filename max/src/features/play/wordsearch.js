/* A word search made from the document's own words. */
import { app, clamp, db, el, emit } from "../../core/api.js";
import { blip, button, gameLayer, needText, shuffle, soundButton, stillHere, vocabulary } from "./util.js";

const SIZE = 14, WAYS = [[1, 0], [0, 1], [1, 1], [1, -1], [-1, 0], [0, -1], [-1, -1], [-1, 1]];
/** Hides words in a grid. Returns { grid: [[letter]], words: [{ word, cells: [[x, y]] }] } */
export function makePuzzle(list, count = 12) {
  const grid = Array.from({ length: SIZE }, () => new Array(SIZE).fill("")), words = [];
  for (const word of list) {
    if (words.length >= count) break;
    if (words.some((other) => other.word.includes(word) || word.includes(other.word))) continue;
    for (let tries = 0; tries < 120; tries++) {
      const [dx, dy] = WAYS[Math.floor(Math.random() * WAYS.length)], x = Math.floor(Math.random() * SIZE), y = Math.floor(Math.random() * SIZE);
      const cells = [...word].map((_, i) => [x + dx * i, y + dy * i]);
      if (!cells.every(([a, b], i) => a >= 0 && b >= 0 && a < SIZE && b < SIZE && (!grid[b][a] || grid[b][a] === word[i]))) continue;
      cells.forEach(([a, b], i) => { grid[b][a] = word[i]; });
      words.push({ word, cells });
      break;
    }
  }
  const letters = words.map(({ word }) => word).join("") || "abc";
  for (const row of grid) row.forEach((letter, i) => { if (!letter) row[i] = letters[Math.floor(Math.random() * letters.length)]; });
  return { grid, words };
}

export async function open() {
  const { doc } = app;
  const fitting = (d) => vocabulary(d, { min: 4, max: 11 });
  if (!(await needText((d) => fitting(d).length >= 6))) return;
  const best = (await db.get("play", "wordsearch")) ?? { time: null };
  if (!stillHere(doc)) return;
  const clock = el("span", { className: "play-count" }), rest = el("small", { "aria-live": "polite" }), list = el("ul", { className: "play-words" }), board = el("div", { className: "play-grid", role: "grid", tabIndex: 0, "aria-label": "Letters. Move with the arrow keys, press Enter at the first and the last letter of a word." });
  const layer = gameLayer({ title: "Word search", className: "play-search", controls: [clock, button("Hint", () => hint()), button("New puzzle", () => start()), soundButton()] });
  const message = el("div", { className: "play-type-end", role: "status" });
  layer.root.append(el("div", { className: "play-search-body" }, board, el("div", {}, el("h3", { textContent: "Find these words" }), rest, list, el("p", { className: "note", textContent: "Drag from the first to the last letter. Words run in every direction, also backwards. With the keyboard: arrow keys, and Enter at both ends." }), message)));
  let puzzle, cells = [], from = null, cursor = [0, 0], began = 0, found = 0, done = false, held = false;
  const node = ([x, y]) => cells[y * SIZE + x];
  function start() {
    const words = fitting(doc), top = words.slice(0, 140).map(([word]) => word);
    puzzle = makePuzzle(shuffle(top).sort((a, b) => Math.sign(b.length - a.length) * (Math.random() < 0.6 ? 1 : 0)));
    cells = puzzle.grid.flatMap((row, y) => row.map((letter, x) => el("span", { role: "gridcell", textContent: letter.toUpperCase(), dataset: { x, y } })));
    board.replaceChildren(...cells);
    list.replaceChildren(...puzzle.words.map(({ word }) => el("li", { textContent: word, dataset: { word } })));
    rest.textContent = `0 of ${puzzle.words.length} found`;
    clock.textContent = "0:00";
    began = performance.now(); found = 0; done = false; hinted = false; from = null; cursor = [0, 0];
    message.replaceChildren();
    board.focus({ preventScroll: true });
  }
  /** The cells of the straight line between two cells, or as near as possible. */
  function line(a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], turn = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), sx = Math.round(Math.cos(turn)), sy = Math.round(Math.sin(turn)), n = Math.max(Math.abs(dx), Math.abs(dy));
    return Array.from({ length: n + 1 }, (_, i) => [a[0] + sx * i, a[1] + sy * i]).filter(([x, y]) => x >= 0 && y >= 0 && x < SIZE && y < SIZE);
  }
  const mark = (to) => { for (const cell of cells) cell.classList.remove("marked"); if (from) for (const at of line(from, to)) node(at).classList.add("marked"); };
  function check(to) {
    if (!from) return;
    const picked = line(from, to), word = picked.map(([x, y]) => puzzle.grid[y][x]).join(""), back = [...word].reverse().join("");
    from = null;
    for (const cell of cells) cell.classList.remove("marked");
    const hit = puzzle.words.find((item) => !item.found && (item.word === word || item.word === back));
    if (!hit) return void (picked.length > 1 && blip(45, 0.12, 0.05, "keys"));
    hit.found = true;
    found++;
    rest.textContent = `${found} of ${puzzle.words.length} found`;
    blip(67 + found * 2, 0.3, 0.06);
    for (const at of picked) { node(at).classList.add("found"); node(at).style.setProperty("--tone", `${(found * 47) % 360}deg`); }
    list.querySelector(`[data-word="${hit.word}"]`).classList.add("found");
    if (found === puzzle.words.length) finish();
  }
  function finish() {
    done = true;
    const time = (performance.now() - began) / 1000, record = !hinted && (best.time === null || time < best.time);
    const first = best.time === null;
    if (record) { best.time = time; db.set("play", "wordsearch", best); }
    message.replaceChildren(el("strong", { textContent: record ? "New best time" : hinted ? "All found, with a hint" : "All found" }), el("p", { textContent: `${format(time)}${best.time !== null && !(record && first) ? `. Your best is ${format(best.time)}.` : "."}` }), button("New puzzle", () => start()));
    emit("celebrate", { text: "You found every word" });
    hinted = false;
  }
  let hinted = false;
  const hint = () => { const hidden = puzzle.words.find((item) => !item.found); if (!hidden) return; hinted = true; const cell = node(hidden.cells[0]); cell.classList.remove("hint"); void cell.offsetWidth; cell.classList.add("hint"); };
  const format = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const cellAt = (e) => { const target = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".play-grid span"); return target ? [Number(target.dataset.x), Number(target.dataset.y)] : null; };
  board.onpointerdown = (e) => { const at = cellAt(e); if (!at || done) return; e.preventDefault(); board.focus({ preventScroll: true }); held = true; from = at; cursor = at; mark(at); board.setPointerCapture(e.pointerId); };
  board.onpointermove = (e) => { if (!held) return; const at = cellAt(e); if (at) { cursor = at; mark(at); } };
  board.onpointerup = () => { if (!held) return; held = false; check(cursor); };
  board.onpointercancel = () => { held = false; from = null; mark(cursor); };
  board.onkeydown = (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) { e.preventDefault(); cursor = [clamp(cursor[0] + step[0], 0, SIZE - 1), clamp(cursor[1] + step[1], 0, SIZE - 1)]; mark(cursor); }
    if ((e.key === "Enter" || e.key === " ") && !done) { e.preventDefault(); if (from) check(cursor); else { from = cursor; mark(cursor); } }
    for (const cell of cells) cell.classList.toggle("cursor", cell === node(cursor));
  };
  const timer = setInterval(() => { if (!done) clock.textContent = format((performance.now() - began) / 1000); }, 250);
  layer.stop(() => clearInterval(timer));
  layer.node.search = { puzzle: () => puzzle, found: () => found };
  start();
}
