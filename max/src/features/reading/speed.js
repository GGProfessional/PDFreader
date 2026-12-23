/* Speed reader: one word at a time in one place, so the eyes do not have to move. */
import { app, clamp, el, iconButton, overlay, prefs } from "../../core/api.js";
import { pageBlocks } from "./text.js";

/** The letter the eye should rest on, a little left of the middle. */
const focusAt = (word) => { const letters = word.replace(/[^\p{L}\p{N}]+$/u, "").length; return letters < 2 ? 0 : letters < 6 ? 1 : letters < 10 ? 2 : letters < 14 ? 3 : 4; };

export function open() {
  const { doc, view } = app;
  const words = []; // { text, page, sentence, wait }
  let at = 0, playing = false, timer = 0, nextPage = view.page, loading = null, sentence = 0, closed = false;
  const [left, focus, right] = [el("span"), el("b"), el("span")];
  const word = el("div", { className: "rd-word", "aria-live": "off" }, left, focus, right), context = el("p", { className: "rd-context note" }), info = el("output", { className: "note" });
  const speed = el("input", { type: "range", min: 100, max: 1200, step: 10, "aria-label": "Words a minute" }), rate = el("output");
  speed.value = prefs.get("reading-speed-wpm", 320);
  speed.oninput = () => { prefs.set("reading-speed-wpm", Number(speed.value)); rate.textContent = `${speed.value} words a minute`; };
  const play = iconButton("rd-play", "Start (Space)", () => toggle(), { className: "icon rd-big" });
  const layer = overlay({ title: "Speed reader", className: "rd-speed", onKey, onClose() { closed = true; clearTimeout(timer); const page = words[at]?.page; if (page && !view.closed && page !== view.page) view.goTo(page); } });
  layer.root.append(el("div", { className: "rd-speed-box" }, word, context,
    el("div", { className: "row" }, iconButton("back", "Sentence back (←)", () => sentenceStep(-1)), play, iconButton("forward", "Sentence forward (→)", () => sentenceStep(1))),
    el("label", { className: "row" }, speed, rate), info));

  function loadMore() {
    if (nextPage > doc.pages) return Promise.resolve(false);
    return (loading ??= (async () => {
      const page = nextPage++;
      const blocks = await pageBlocks(doc, page).catch(() => []);
      for (const block of blocks) {
        const parts = block.text.split(/\s+|(?<=[—–])(?=\S)/).filter(Boolean);
        parts.forEach((text, i) => {
          const ends = /[.!?…]["”’)\]]*$/.test(text), last = i === parts.length - 1;
          words.push({ text, page, sentence, wait: (last ? 2.4 : ends ? 2.1 : /[,;:—–]["”’)]*$/.test(text) ? 1.5 : 1) * (text.length > 11 ? 1.35 : text.length > 8 ? 1.15 : 1) });
          if (ends || last) sentence++;
        });
      }
      return true;
    })().finally(() => { loading = null; }));
  }
  async function need(count) { while (words.length < count && nextPage <= doc.pages) await loadMore(); }
  function show() {
    const now = words[at];
    if (!now) { left.textContent = right.textContent = ""; focus.textContent = "–"; info.textContent = "No text was found from here on."; return; }
    const cut = focusAt(now.text);
    left.textContent = now.text.slice(0, cut);
    focus.textContent = now.text.slice(cut, cut + 1);
    right.textContent = now.text.slice(cut + 1);
    info.textContent = `Page ${now.page} of ${doc.pages}`;
    // The whole sentence is shown while it stands still.
    const near = playing ? [] : words.slice(Math.max(0, at - 80), at + 80).filter((w) => w.sentence === now.sentence);
    context.replaceChildren(...near.flatMap((w) => [w === now ? el("mark", { textContent: w.text }) : w.text, " "]));
  }
  async function tick() {
    if (!playing || closed) return;
    if (at + 60 > words.length) need(at + 200);
    timer = setTimeout(async () => {
      if (at + 1 >= words.length) await need(at + 2);
      if (closed || !playing) return;
      if (at + 1 >= words.length) return toggle(false);
      at++;
      show();
      tick();
    }, (60000 / Number(speed.value)) * (words[at]?.wait ?? 1));
  }
  function toggle(on = !playing) {
    playing = on && words.length > 0;
    clearTimeout(timer);
    play.replaceChildren(iconButton(playing ? "rd-pause" : "rd-play", "", null).firstChild);
    play.title = playing ? "Pause (Space)" : "Start (Space)";
    play.setAttribute("aria-label", play.title);
    layer.root.classList.toggle("playing", playing);
    show();
    if (playing) tick();
  }
  async function sentenceStep(by) {
    const now = words[at]?.sentence ?? 0;
    if (by > 0) { await need(at + 200); const i = words.findIndex((w) => w.sentence > now); if (i >= 0) at = i; } else {
      const first = words.findIndex((w) => w.sentence === now);
      at = at - first > 2 ? first : Math.max(0, words.findIndex((w) => w.sentence === words[Math.max(0, first - 1)].sentence));
    }
    show();
  }
  function onKey(e) {
    if (e.ctrlKey || e.altKey || e.key === "Escape") return false;
    const setSpeed = (by) => { speed.value = clamp(Number(speed.value) + by, 100, 1200); speed.oninput(); };
    if (e.key === " " && e.target.closest("button")) { if (e.target.closest("button") === play || !layer.root.contains(e.target)) return; }
    if (e.target === speed && /^Arrow(Left|Right)/.test(e.key)) return;
    const act = { " ": () => toggle(), ArrowLeft: () => sentenceStep(-1), ArrowRight: () => sentenceStep(1), ArrowUp: () => setSpeed(20), ArrowDown: () => setSpeed(-20) }[e.key];
    if (act) { e.preventDefault(); act(); }
  }
  speed.oninput();
  need(200).then(() => { if (!closed) show(); });
}
