/* In the status bar: the reading time that is left, and the focus timer. */
import { app, emit, formBox, getSetting, on, openMenu, outlineOf, prefs, statusItem, toast } from "../../core/api.js";

/* ---- Time left. The reading speed is learned from how long each page is on screen. */
const words = new WeakMap(); // doc -> words before each page, with the total at the end
function wordsOf(doc) {
  if (!words.has(doc)) { let sum = 0; words.set(doc, [0, ...doc.index.pages.map((page) => (sum += page?.match(/\S+/g)?.length ?? 0))]); }
  return words.get(doc);
}
const chapters = new WeakMap(); // doc -> first pages of the chapters
async function chaptersOf(doc) {
  if (chapters.has(doc)) return;
  chapters.set(doc, []);
  const starts = [];
  for (const item of (await outlineOf(doc)).slice(0, 400)) {
    try {
      const dest = typeof item.dest === "string" ? await doc.pdf.getDestination(item.dest) : item.dest;
      if (item.page) starts.push(item.page); else if (dest?.[0]) starts.push(typeof dest[0] === "object" ? (await doc.pdf.getPageIndex(dest[0])) + 1 : dest[0] + 1);
    } catch { /* a broken entry */ }
  }
  chapters.set(doc, [...new Set(starts)].sort((a, b) => a - b));
  show();
}
const speed = () => getSetting("reading-wpm-fixed") || prefs.get("reading-wpm", 230);
const span = (count) => { const minutes = Math.round(count / speed()); return minutes < 1 ? "under 1 min" : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`; };
const left = statusItem({ id: "time-left", title: "Reading time left at your speed. Click to change the speed.", run: async () => {
  const made = await formBox({ title: "Your reading speed", submit: "Save", fields: [{ name: "speed", label: "Words a minute", type: "number", min: 0, max: 1500, value: getSetting("reading-wpm-fixed") || 0, hint: `0 measures it while you read. Now it is about ${Math.round(speed())}.` }], check: (v) => (v.speed ?? 0) > 1500 && "Enter a number up to 1500." });
  if (made) prefs.set("reading-wpm-fixed", Math.max(0, made.speed ?? 0));
  show();
} });
function show() {
  const { doc, view } = app;
  left.textContent = "";
  if (!doc || !doc.index.complete || !getSetting("reading-time-left")) return;
  const sums = wordsOf(doc), total = sums.at(-1);
  if (total < 50) return;
  const from = sums[view.page - 1], starts = chapters.get(doc) ?? [];
  const end = starts.find((page) => page > view.page);
  left.textContent = `${end && starts.length > 1 ? `${span(sums[end - 1] - from)} left in this chapter, ` : ""}${span(total - from)} left in the file`;
}
let since = 0, was = null;
function measure() {
  const time = (Date.now() - since) / 60000;
  if (was && !was.doc.closed && was.doc.index.complete && app.tab?.doc === was.doc && Math.abs(app.view.page - was.page) === 1 && !document.hidden) {
    const sums = wordsOf(was.doc), count = sums[was.page] - sums[was.page - 1], rate = count / time;
    // Leafing through and coffee breaks do not count.
    if (count > 60 && rate > 70 && rate < 900) prefs.set("reading-wpm", Math.round(prefs.get("reading-wpm", 230) * 0.85 + rate * 0.15));
  }
  since = Date.now();
  was = app.tab && { doc: app.doc, page: app.view.page };
}
for (const name of ["page-change", "tab-change"]) on(name, () => { measure(); show(); });
on("index-ready", ({ doc }) => { words.delete(doc); chaptersOf(doc); show(); });
on("pref-change", ({ key }) => { if (/^reading-(wpm-fixed|time-left)$/.test(key)) show(); });
document.addEventListener("visibilitychange", () => { since = Date.now(); if (document.hidden) was = null; else measure(); });
if (app.doc?.index.complete) chaptersOf(app.doc);
measure();
show();

/* ---- Focus timer */
const node = statusItem({ id: "focus", title: "Focus timer", run: () => timerMenu(node) });
let timer = null; // { kind: "focus" | "break", minutes, end, left (when paused) }
let clock = 0;
const leftOver = () => Math.max(0, timer.left ?? timer.end - Date.now());
function draw() {
  if (!timer) { node.textContent = ""; return; }
  const seconds = Math.ceil(leftOver() / 1000);
  node.textContent = `${timer.kind === "focus" ? "Focus" : "Break"} ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}${timer.left !== undefined ? " (paused)" : ""}`;
}
/** Two soft notes. */
function chime() {
  try {
    const audio = new AudioContext();
    [660, 880].forEach((pitch, i) => {
      const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + i * 0.28;
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0.0001, at);
      volume.gain.exponentialRampToValueAtTime(0.16, at + 0.03);
      volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 1);
    });
    setTimeout(() => audio.close(), 2000);
  } catch { /* no sound on this computer */ }
}
export function startTimer(minutes, kind = "focus") {
  timer = { kind, minutes, end: Date.now() + minutes * 60000 };
  clearInterval(clock);
  clock = setInterval(tick, 500);
  draw();
}
function tick() {
  if (!timer || timer.left !== undefined) return;
  if (leftOver() > 0) return draw();
  const { kind, minutes } = timer;
  chime();
  if (kind === "focus") {
    emit("goal-reached", { kind: "focus", minutes });
    startTimer(minutes >= 50 ? 10 : 5, "break");
    toast(`You read with focus for ${minutes} minutes. Time for a break.`, { ms: 8000 });
  } else { stopTimer(); toast("The break is over.", { action: ["Focus again", () => startTimer(prefs.get("reading-focus-minutes", 25))], ms: 12000 }); }
}
function stopTimer() { timer = null; clearInterval(clock); draw(); }
export function timerMenu(from) {
  const start = (minutes) => { prefs.set("reading-focus-minutes", minutes); startTimer(minutes); };
  openMenu(from, [
    ...(timer ? [timer.left === undefined ? ["Pause", () => { timer.left = leftOver(); draw(); }] : ["Go on", () => { timer.end = Date.now() + timer.left; delete timer.left; draw(); }], ["Stop the timer", stopTimer], null] : []),
    ["Focus for 15 minutes", () => start(15)], ["Focus for 25 minutes", () => start(25)], ["Focus for 50 minutes", () => start(50)],
    ["Another time", async () => { const made = await formBox({ title: "Focus timer", submit: "Start", fields: [{ name: "minutes", label: "Minutes", type: "number", min: 1, max: 240, value: prefs.get("reading-focus-minutes", 25) }], check: (v) => !(v.minutes >= 1 && v.minutes <= 240) && "Enter 1 to 240 minutes." }); if (made) start(made.minutes); }],
  ]);
}
