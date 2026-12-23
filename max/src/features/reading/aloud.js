/* Reading aloud with the voices of this computer. The word that is spoken is marked on the page. */
import { $, app, clamp, clearSelection, currentSelection, el, emit, iconButton, layer, on, openMenu, prefs, rangeRects, repaint, toast } from "../../core/api.js";
import { pageBlocks, sentences } from "./text.js";

const speech = window.speechSynthesis;
/** Only voices that work on this computer: others would send the text to a server. */
async function localVoices() {
  if (!speech) return [];
  const list = () => speech.getVoices().filter((voice) => voice.localService);
  if (!speech.getVoices().length) await new Promise((done) => { speech.addEventListener("voiceschanged", done, { once: true }); setTimeout(done, 1200); });
  return list();
}
let now = null; // { doc, view, page, queue, at, state, ... }

/** The rectangles of letters, given as a list of [item, offset], on a page that is on screen. */
function rectsOf(page, letters) {
  // Text pieces that follow each other make one range. Arabic runs backwards, and columns can jump.
  const runs = [];
  for (const [item, offset] of letters) {
    const run = runs.at(-1);
    if (!run || Math.min(Math.abs(item - run.low[0]), Math.abs(item - run.high[0])) > 3) { runs.push({ low: [item, offset], high: [item, offset] }); continue; }
    if (item < run.low[0] || (item === run.low[0] && offset < run.low[1])) run.low = [item, offset];
    if (item > run.high[0] || (item === run.high[0] && offset > run.high[1])) run.high = [item, offset];
  }
  return runs.flatMap(({ low, high }) => rangeOf(page, low, high));
}
function rangeOf(page, from, to) {
  const highlighter = now.view.pageView(page).textLayer?.highlighter;
  const divs = highlighter?.textDivs;
  if (!divs || !from || !to) return [];
  const find = (div, offset) => { // search matches can split the text of a piece into several nodes
    const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
    let node = null;
    for (let next; (next = walker.nextNode());) { node = next; if (offset <= node.length) return [node, offset]; offset -= node.length; }
    return node && [node, node.length];
  };
  const a = divs[from[0]] && find(divs[from[0]], from[1]), b = divs[to[0]] && find(divs[to[0]], to[1] + 1);
  if (!a || !b) return [];
  const range = document.createRange();
  range.setStart(...a);
  range.setEnd(...b);
  return rangeRects(range, now.view).find((part) => part.page === page)?.rects ?? [];
}
layer({ id: "reading-voice", order: -1, paint({ view, page, viewport, root }) {
  if (!now?.marks || view !== now.view || page !== now.page) return;
  for (const [kind, rects] of Object.entries(now.marks)) for (const [x1, y1, x2, y2] of rects) {
    const a = viewport.convertToViewportPoint(x1, y1), b = viewport.convertToViewportPoint(x2, y2);
    root.append(el("i", { className: `rd-said-${kind}`, style: { left: `${(Math.min(a[0], b[0]) / viewport.width) * 100}%`, top: `${(Math.min(a[1], b[1]) / viewport.height) * 100}%`, width: `${(Math.abs(a[0] - b[0]) / viewport.width) * 100}%`, height: `${(Math.abs(a[1] - b[1]) / viewport.height) * 100}%` } }));
  }
} });

async function sentencesOf(doc, page) {
  const blocks = await pageBlocks(doc, page);
  return blocks.flatMap((block) => sentences(block.text).map(({ start, end }) => ({ page, text: block.text.slice(start, end), from: block.from?.slice(start, end) ?? null })));
}
function mark(piece, start = null, length = 0) {
  if (!now) return;
  const { from } = piece;
  const word = start === null || !from ? [] : rectsOf(piece.page, from.slice(start, start + length));
  if (start === null || !now.marks) now.marks = { sentence: from ? rectsOf(piece.page, from.filter((_, i) => piece.text[i].trim())) : [], word: [] };
  now.marks.word = word;
  repaint("reading-voice", now.doc);
  const rect = word[0] ?? now.marks.sentence[0];
  if (!rect || !prefs.get("reading-voice-follow", true)) return;
  const box = now.view.screenRect(piece.page, rect), stage = now.view.box.getBoundingClientRect();
  if (box.bottom > stage.bottom - 90 || box.top < stage.top + 10) now.view.box.scrollBy({ top: box.top - stage.top - stage.height * 0.3, behavior: "smooth" });
}
async function speak() {
  const session = now;
  if (!session || session.paused) return;
  while (session.at >= session.queue.length) { // the next page
    if (session.page >= session.doc.pages) { const silent = !session.line; stop(); return toast(silent ? "There is no text to read from here on. If this is a scan, text recognition can read it." : "That was the end of the file."); }
    session.page++;
    session.queue = await sentencesOf(session.doc, session.page).catch(() => []);
    session.at = 0;
    if (now !== session) return;
    if (session.queue.length) session.view.goTo(session.page, null, { remember: false });
  }
  const piece = session.queue[session.at];
  session.page = piece.page;
  const line = new SpeechSynthesisUtterance(piece.text);
  line.voice = session.voice;
  line.lang = session.voice.lang;
  line.rate = prefs.get("reading-voice-rate", 1);
  const mine = (session.turn = {});
  const current = () => now === session && session.turn === mine;
  line.onstart = () => { if (current()) mark(piece); };
  line.onboundary = (e) => { if (current() && e.name !== "sentence") mark(piece, e.charIndex, e.charLength || (/^\S+/.exec(piece.text.slice(e.charIndex))?.[0].length ?? 1)); };
  line.onend = () => { if (!current()) return; session.at++; speak(); };
  line.onerror = (e) => { if (!current() || ["canceled", "interrupted"].includes(e.error)) return; stop(); toast("The voice stopped working. Try another one."); };
  session.line = line; // some browsers forget a line that nothing points to
  mark(piece);
  speech.speak(line);
}
function again() { now.turn = null; speech.cancel(); setTimeout(speak, 30); }
function step(by) { if (!now) return; now.at = clamp(now.at + by, 0, now.queue.length); now.paused = false; now.draw(); again(); }
function pause() { if (!now) return; now.paused = !now.paused; now.draw(); if (now.paused) { now.turn = null; speech.cancel(); } else speak(); } // starts the sentence again: pause() of some voices never comes back
export function stop() {
  if (!now) return;
  const { bar, state, doc, sleep } = now;
  clearTimeout(sleep);
  now = null;
  speech.cancel();
  bar.remove();
  state.voice = false;
  repaint("reading-voice", doc);
  emit("state-change");
}
export async function toggle(state) {
  if (now && isShown()) return stop();
  stop(); // it was waiting in another tab
  const selection = currentSelection(), { doc, view } = app;
  const voices = await localVoices();
  if (!voices.length) return toast("No voice was found on this computer. In Windows, add one in Settings > Time & language > Speech.", { ms: 7000 });
  const wanted = prefs.get("reading-voice-name", "");
  const language = navigator.language.slice(0, 2);
  const voice = voices.find((v) => v.name === wanted) ?? voices.find((v) => v.default) ?? voices.find((v) => v.lang.startsWith(language)) ?? voices[0];
  if (now || view.closed) return;
  const session = { doc, view, state, voice, page: view.page, queue: [], at: 0, paused: false, marks: null, sleep: 0 };
  if (selection?.doc === doc) {
    // Start at the selected text: find its first characters among the sentences of the page.
    session.page = selection.page;
    session.queue = await sentencesOf(doc, session.page).catch(() => []);
    const squeeze = (text) => text.replace(/\s+/g, "").toLowerCase(), start = squeeze(selection.text).slice(0, 24);
    let all = "";
    const starts = session.queue.map((piece) => { const at = all.length; all += squeeze(piece.text); return at; });
    const at = all.indexOf(start);
    if (at >= 0) session.at = Math.max(0, starts.findLastIndex((s) => s <= at));
    clearSelection();
  } else { session.queue = await sentencesOf(doc, session.page).catch(() => []); }
  if (now || view.closed || !app.tabs.includes(view.tab)) return;

  const rate = el("output", { title: "Speed" }), play = iconButton("rd-pause", "Pause", pause);
  const changeRate = (by) => { const value = clamp(Math.round((prefs.get("reading-voice-rate", 1) + by) * 10) / 10, 0.5, 3); prefs.set("reading-voice-rate", value); session.draw(); if (!session.paused) again(); };
  const name = el("button", { className: "rd-voice-name", title: "Voice", onclick: () => openMenu(name, voices.map((v) => [`${v.name} (${v.lang})`, () => { session.voice = v; prefs.set("reading-voice-name", v.name); session.draw(); if (!session.paused) again(); }, "", v === session.voice])) });
  const sleep = iconButton("rd-focus", "Sleep timer", () => openMenu(sleep, [["Stop after 5 minutes", 5], ["Stop after 15 minutes", 15], ["Stop after 30 minutes", 30], ["Stop after an hour", 60], ["No sleep timer", 0]].map(([label, minutes]) => [label, () => { clearTimeout(session.sleep); session.minutes = minutes; if (minutes) session.sleep = setTimeout(() => { if (now === session) { stop(); toast("Stopped reading aloud, as you asked."); } }, minutes * 60000); session.draw(); }, "", (session.minutes ?? 0) === minutes])));
  session.draw = () => {
    rate.textContent = `${prefs.get("reading-voice-rate", 1).toFixed(1)}×`;
    name.textContent = session.voice.name.replace(/^Microsoft\s+/, "").split(" - ")[0];
    play.replaceChildren(iconButton(session.paused ? "rd-play" : "rd-pause", "", null).firstChild);
    play.title = session.paused ? "Go on" : "Pause";
    play.setAttribute("aria-label", play.title);
    sleep.setAttribute("aria-pressed", !!session.minutes);
  };
  session.bar = el("div", { className: "rd-bar", role: "toolbar", "aria-label": "Read aloud" }, iconButton("back", "Sentence back", () => step(-1)), play, iconButton("forward", "Sentence forward", () => step(1)), iconButton("minus", "Slower", () => changeRate(-0.1)), rate, iconButton("plus", "Faster", () => changeRate(0.1)), name, sleep, iconButton("close", "Stop reading", stop));
  $("float").append(session.bar);
  now = session;
  session.draw();
  follow();
  speak();
}
/** Is the document that is read on screen? */
const isShown = () => app.tab === now.view.tab || app.split === now.view.tab;
/** Reading waits while another tab or the library is shown, and ends when its tab is closed. */
function follow() {
  if (!now) return;
  if (now.view.closed || !app.tabs.includes(now.view.tab)) return stop();
  const shown = isShown();
  if (!shown && !now.paused) pause();
  now.bar.hidden = !shown;
  now.state.voice = shown;
  emit("state-change");
}
on("doc-close", ({ doc }) => { if (now?.doc === doc) stop(); });
on("tabs-change", follow);
on("text-render", ({ tab, page }) => { if (now?.view === tab.view && page === now.page && now.queue[now.at] && !now.marks?.sentence.length) mark(now.queue[now.at]); });
addEventListener("pagehide", () => speech?.cancel());
