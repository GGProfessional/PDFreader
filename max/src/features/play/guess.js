/* Guess a word of the document in six tries. */
import { app, db, el, emit } from "../../core/api.js";
import { blip, button, gameLayer, needText, soundButton, stillHere, vocabulary } from "./util.js";

const TRIES = 6;
/** Judges a guess letter by letter: "here", "there" (elsewhere in the word) or "no". */
export function judge(guess, word) {
  const out = new Array(word.length).fill("no"), left = {};
  for (let i = 0; i < word.length; i++) if (guess[i] === word[i]) out[i] = "here"; else left[word[i]] = (left[word[i]] ?? 0) + 1;
  for (let i = 0; i < word.length; i++) if (out[i] === "no" && left[guess[i]]) { out[i] = "there"; left[guess[i]]--; }
  return out;
}
export async function open() {
  const { doc, view } = app;
  const candidates = (d) => vocabulary(d, { min: 5, max: 7 });
  if (!(await needText((d) => candidates(d).length >= 3))) return;
  const results = (await db.get("play", "guess")) ?? { played: 0, won: 0, streak: 0 };
  if (!stillHere(doc)) return;
  const score = el("span", { className: "play-count" }), board = el("div", { className: "play-guess-board", "aria-live": "polite" }), keys = el("div", { className: "play-keys" }), end = el("div", { className: "play-type-end" });
  const lead = el("p", { className: "note" });
  let word = "", guess = "", row = 0, done = false;
  const layer = gameLayer({ title: "Guess the word", className: "play-guess", controls: [score, button("New word", () => start()), soundButton()], onKey(e) {
    if (e.ctrlKey || e.altKey) return;
    if (/^[a-z]$/i.test(e.key)) type(e.key.toLowerCase());
    if (e.key === "Backspace") type("back");
    if (e.key === "Enter" && !e.target.closest?.("button")) { e.preventDefault(); done ? start() : type("enter"); }
  } });
  layer.root.append(el("div", { className: "play-guess-body" }, lead, el("p", { className: "play-legend" }, el("span", {}, el("i", { className: "here" }), "right place"), el("span", {}, el("i", { className: "there" }), "in the word, but elsewhere"), el("span", {}, el("i", { className: "no" }), "not in the word")), board, end, keys));
  const cell = (r, i) => board.children[r].children[i];
  function start() {
    const list = candidates(doc).slice(0, 400);
    let next;
    do next = list[Math.floor(Math.random() * list.length)][0]; while (next === word && list.length > 1);
    word = next; guess = ""; row = 0; done = false;
    board.replaceChildren(...Array.from({ length: TRIES }, () => el("div", {}, ...Array.from({ length: word.length }, () => el("span")))));
    end.replaceChildren();
    lead.textContent = `A word with ${word.length} letters from this file. You have ${TRIES} tries: type a word and press Enter.`;
    keys.replaceChildren(...["qwertyuiop", "asdfghjkl", "zxcvbnm"].map((letters, i) => el("div", {}, i === 2 && el("button", { textContent: "Enter", onclick: () => type("enter") }), ...[...letters].map((letter) => el("button", { textContent: letter.toUpperCase(), "aria-label": letter, dataset: { letter }, onclick: () => type(letter) })), i === 2 && el("button", { textContent: "Delete", onclick: () => type("back") }))));
    show();
    layer.root.focus();
  }
  const show = () => { score.textContent = results.played ? `${results.won} of ${results.played} guessed, ${results.streak} in a row` : ""; };
  function type(key) {
    if (done) return;
    if (key === "back") guess = guess.slice(0, -1);
    else if (key === "enter") return guess.length === word.length ? enter() : void (end.textContent = `The word has ${word.length} letters.`);
    else if (guess.length < word.length) guess += key;
    end.textContent = "";
    for (let i = 0; i < word.length; i++) { cell(row, i).textContent = (guess[i] ?? "").toUpperCase(); cell(row, i).classList.toggle("full", !!guess[i]); }
  }
  function enter() {
    const marks = judge(guess, word), rank = { no: 0, there: 1, here: 2 };
    marks.forEach((mark, i) => {
      const node = cell(row, i), key = keys.querySelector(`[data-letter="${guess[i]}"]`);
      node.style.setProperty("--wait", `${i * 0.09}s`);
      node.classList.add(mark);
      node.setAttribute("aria-label", `${guess[i]}: ${{ here: "right place", there: "other place", no: "not in the word" }[mark]}`);
      if (key && rank[mark] >= (rank[key.dataset.mark] ?? -1)) key.dataset.mark = mark;
    });
    const won = guess === word;
    blip(won ? 84 : 60 + marks.filter((m) => m === "here").length * 3, 0.25, 0.06);
    row++;
    guess = "";
    if (!won && row < TRIES) return;
    done = true;
    results.played++;
    results.won += won ? 1 : 0;
    results.streak = won ? results.streak + 1 : 0;
    db.set("play", "guess", results);
    show();
    const hit = doc.index.search(word, { limit: 1 })[0], around = hit && doc.index.context(hit);
    end.replaceChildren(el("strong", { textContent: won ? `Right, in ${row} ${row === 1 ? "try" : "tries"}` : `It was “${word}”` }), around ? el("p", {}, around.before, el("mark", { textContent: around.match }), around.after) : "", el("div", { className: "row" }, button("New word (Enter)", () => start()), hit ? button(`Go to page ${hit.page}`, () => { layer.close(); view.goTo(hit.page); }) : ""));
    if (won) emit("celebrate", {});
  }
  layer.node.guess = { word: () => word, state: () => ({ row, done, ...results }) };
  start();
}
