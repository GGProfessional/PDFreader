/* A race against yourself on sentences from the document. */
import { app, db, el, emit } from "../../core/api.js";
import { button, gameLayer, needText, sentences, shuffle, soundButton, stillHere, blip } from "./util.js";

export async function open() {
  const { doc, view } = app;
  const usable = (d) => sentences(d, { min: 35, max: 190 }).filter(({ text }) => /^[\p{L}\p{N}\p{P}\p{S} ]+$/u.test(text));
  if (!(await needText((d) => usable(d).length > 0))) return;
  const results = (await db.get("play", "typing")) ?? { best: 0, accuracy: 0, races: 0, recent: [] };
  if (!stillHere(doc)) return;
  const input = el("input", { className: "play-type-input", "aria-label": "Type the text here", placeholder: "Start typing. The clock starts with your first letter.", autocomplete: "off", autocapitalize: "off", spellcheck: false });
  const text = el("p", { className: "play-type-text" }), source = el("button", { className: "play-link" });
  const you = el("i", { className: "you" }), ghost = el("i", { className: "ghost" });
  const speed = el("b"), exact = el("b"), clock = el("b"), end = el("div", { className: "play-type-end", hidden: true });
  const stat = (node, label) => el("div", {}, node, el("small", { textContent: label }));
  const layer = gameLayer({ title: "Typing race", className: "play-typing", controls: [button("New text", () => start(), { keep: true }), soundButton()], help: results.races ? "" : "Type the text above as fast as you can. Red letters are wrong: go back and correct them." });
  layer.root.append(el("div", { className: "play-type" }, el("div", { className: "play-track", "aria-hidden": "true" }, ghost, you), text, input, el("div", { className: "play-stats" }, stat(speed, "words a minute"), stat(exact, "correct"), stat(clock, "seconds")), end, source));
  let goal = "", letters = [], began = 0, done = false, wrong = 0, typed = 0, page = 1, before = "";
  let deck = [], shown = 0;
  function start() {
    goal = "";
    while (goal.length < 170) {
      if (!deck.length) deck = shuffle(usable(doc));
      const next = deck.pop();
      if (!goal) page = next.page;
      if (goal && goal.length + next.text.length > 330) break;
      goal += (goal ? " " : "") + next.text;
      if (deck.length === 0) break;
    }
    letters = [...goal].map((letter) => el("span", { textContent: letter }));
    // Words stay whole at the ends of lines.
    const parts = [];
    let word = el("span", { className: "word" });
    letters.forEach((node) => { if (node.textContent === " ") { parts.push(word, node); word = el("span", { className: "word" }); } else word.append(node); });
    text.replaceChildren(...parts, word);
    letters[0].className = "now";
    shown = 0;
    Object.assign(input, { value: "", disabled: false });
    began = 0; done = false; wrong = 0; typed = 0; before = "";
    end.hidden = true;
    source.textContent = `From page ${page}. Show it in the file`;
    show(0);
    input.focus();
  }
  source.onclick = () => { layer.close(); view.goTo(page); };
  const seconds = () => (began ? (performance.now() - began) / 1000 : 0);
  const wpm = () => (seconds() > 0.5 ? (correct() / 5 / seconds()) * 60 : 0);
  const correct = () => { let n = 0; for (let i = 0; i < before.length; i++) if (before[i] === goal[i]) n++; return n; };
  const accuracy = () => (typed ? Math.max(0, Math.round(((typed - wrong) / typed) * 100)) : 100);
  function show(time) {
    speed.textContent = Math.round(wpm());
    exact.textContent = `${accuracy()}%`;
    clock.textContent = time.toFixed(1);
    you.style.setProperty("--at", before.length / goal.length);
    ghost.style.setProperty("--at", Math.min(1, ((results.best * 5) / 60) * time / goal.length));
    ghost.hidden = !results.best;
  }
  input.oninput = () => {
    if (done) return;
    const value = [...input.value].slice(0, goal.length).join("");
    if (value.length - before.length > 12) { input.value = before; return; } // no pasting
    if (!began && value) began = performance.now();
    if (value.length > before.length) { for (let i = before.length; i < value.length; i++) { typed++; if (value[i] !== goal[i]) { wrong++; blip(45, 0.08, 0.05, "keys"); } else blip(76 + (i % 3) * 2, 0.03, 0.02); } }
    const last = before;
    before = value;
    let same = 0;
    while (same < value.length && same < last.length && value[same] === last[same]) same++;
    const until = Math.min(letters.length - 1, Math.max(shown, value.length)); // only the letters that changed
    for (let i = Math.max(0, same - 1); i <= until; i++) letters[i].className = i < value.length ? (value[i] === goal[i] ? "good" : "bad") : i === value.length ? "now" : "";
    shown = value.length;
    if (value.length < goal.length) end.hidden = true;
    if (value.length >= goal.length && correct() >= goal.length * 0.9) finish(); else if (value.length >= goal.length) { end.hidden = false; end.textContent = "Correct the red letters to finish."; }
  };
  input.onpaste = (e) => e.preventDefault();
  function finish() {
    const result = { wpm: Math.round(wpm()), accuracy: accuracy() };
    show(seconds());
    done = true;
    input.disabled = true;
    const record = result.wpm > results.best && result.accuracy >= 85;
    results.races++;
    results.recent = [...results.recent, result.wpm].slice(-20);
    if (record) { results.best = result.wpm; results.accuracy = result.accuracy; if (results.races > 1) emit("celebrate", { text: `New best: ${result.wpm} words a minute` }); }
    db.set("play", "typing", results);
    end.hidden = false;
    const again = button("Race again", () => start(), { keep: true });
    end.replaceChildren(el("strong", { textContent: record ? `New best: ${result.wpm} words a minute` : `${result.wpm} words a minute` }), el("p", { textContent: `${result.accuracy}% correct${record ? "" : `. Your best is ${results.best}`}${results.recent.length > 2 ? `. On average ${Math.round(results.recent.reduce((sum, n) => sum + n, 0) / results.recent.length)} in the last ${results.recent.length} races` : ""}.` }), again);
    again.focus();
  }
  const ticking = setInterval(() => { if (began && !done) show(seconds()); }, 100); // the ghost glides between two steps by itself
  layer.stop(() => clearInterval(ticking));
  layer.listen(text, "click", () => input.focus());
  layer.node.typing = { goal: () => goal, state: () => ({ done, ...results }) };
  start();
}
