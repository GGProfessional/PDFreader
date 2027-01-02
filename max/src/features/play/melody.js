/* The page as music: letters choose the notes, the length of a word its rhythm, full stops the chords. */
import { app, el, pageText } from "../../core/api.js";
import { button, fullCanvas, gameLayer, hash, reduced, theme } from "./util.js";
import { audio, note } from "./sound.js";

const SCALES = [[0, 2, 4, 7, 9], [0, 3, 5, 7, 10], [0, 2, 5, 7, 9], [0, 2, 3, 7, 8]];
/** Turns text into notes: [{ word, at, length, pitch, chord? }], times in beats. */
export function compose(text) {
  const words = text.normalize("NFKC").match(/[\p{L}\p{N}'’-]+[.,;:!?]*/gu)?.slice(0, 900) ?? [];
  const seed = hash(text.slice(0, 3000)), scale = SCALES[seed % SCALES.length], key = 57 + ((seed >>> 5) % 8);
  const notes = [];
  let at = 0, step = 5;
  words.forEach((word, i) => {
    const plain = word.replace(/[.,;:!?]+$/, "").toLowerCase(), value = hash(plain);
    step = Math.max(0, Math.min(12, step + (value % 7) - 3 + (step > 9 ? -1 : step < 3 ? 1 : 0))); // small steps sing, wide jumps do not
    const length = plain.length <= 3 ? 0.5 : plain.length <= 7 ? 1 : 1.5, ends = /[.!?]$/.test(word), pause = /[,;:]$/.test(word);
    notes.push({ word, at, length: ends ? length + 1 : length, pitch: key + scale[step % scale.length] + 12 * Math.floor(step / scale.length), chord: i === 0 || ends || notes.length % 8 === 0 ? [key - 12, key - 12 + scale[(value >>> 3) % 3 + 1], key - 12 + scale[4]] : null });
    at += length + (ends ? 1.5 : pause ? 0.5 : 0);
  });
  return { notes, beats: at, tempo: 100 + (seed % 40) };
}
export async function open() {
  const { doc, view } = app;
  let page = view.page, song, playing = false, begun = 0, next = 0, shown = -1;
  const play = button("Play", () => (playing ? pause() : resume()));
  const layer = gameLayer({ title: "Page melody", className: "play-melody", controls: [play, button("From the start", () => { if (song) { stop(); position = 0; resume(); } }), button("Next page", () => load((page % doc.pages) + 1, true))], help: "Letters choose the notes, long words last longer, and every full stop plays a chord. Space is play and pause.", onKey(e) { if (e.key === " " && !e.target.closest?.("button")) { e.preventDefault(); play.click(); } } });
  const word = el("strong", { "aria-live": "off" }), place = el("small");
  layer.root.append(el("div", { className: "play-melody-word" }, word, place));
  const canvas = fullCanvas(layer), pen = canvas.getContext("2d");
  let out = null, position = 0; // in beats
  const beat = () => 60 / song.tempo;
  async function load(n, start = false) {
    stop();
    page = n;
    const text = await pageText(doc, n);
    if (layer.closed || page !== n) return;
    song = compose(text);
    position = 0;
    next = 0;
    shown = -1;
    word.textContent = song.notes.length ? "" : "This page has no words to play.";
    place.textContent = `Page ${n} of ${doc.pages}`;
    play.disabled = !song.notes.length;
    layer.wake();
    if (start && song.notes.length) resume();
  }
  const now = () => (playing ? (audio().context.currentTime - begun) / beat() : position);
  function resume() {
    if (!song?.notes.length || layer.closed) return;
    const { context, master } = audio();
    out = context.createGain();
    out.connect(master);
    playing = true;
    if (position >= song.beats) position = 0;
    begun = context.currentTime + 0.12 - position * beat();
    next = song.notes.findIndex((item) => item.at >= position);
    if (next < 0) next = song.notes.length;
    play.textContent = "Pause";
    layer.wake();
  }
  function stop() { if (!out) return; const old = out; out = null; old.gain.setTargetAtTime(0, audio().context.currentTime, 0.05); setTimeout(() => old.disconnect(), 400); playing = false; play.textContent = "Play"; }
  function pause() { position = now(); stop(); }
  layer.stop(stop);
  const colors = { bar: theme("mute"), now: theme("accent"), line: theme("line") };
  // A timer plans the notes, so that the music goes on evenly when drawing is slow.
  const timer = setInterval(() => {
    if (!playing) return;
    const { context } = audio();
    while (next < song.notes.length && begun + song.notes[next].at * beat() < context.currentTime + 0.5) {
      const item = song.notes[next++], at = Math.max(context.currentTime, begun + item.at * beat());
      note(context, out, at, item.pitch, item.length * beat() * 1.5 + 0.2, 0.13, "bell");
      item.chord?.forEach((pitch, i) => note(context, out, at + i * 0.03, pitch, beat() * 3.5, 0.06));
    }
    if (now() > song.beats + 1) { stop(); position = 0; shown = -1; word.textContent = "The end"; }
  }, 100);
  layer.stop(() => clearInterval(timer));
  await load(page);
  if (layer.closed) return;
  let frames = 0;
  layer.loop(() => {
    frames++;
    const t = now(), { w, h, k } = canvas, scale = 74, x0 = w * 0.34;
    pen.setTransform(k, 0, 0, k, 0, 0);
    pen.clearRect(0, 0, w, h);
    if (!song.notes.length) return false;
    const low = 55, high = 92, y = (pitch) => h * 0.88 - ((pitch - low) / (high - low)) * h * 0.5;
    pen.fillStyle = colors.line;
    pen.fillRect(x0, h * 0.34, 2, h * 0.58);
    let at = -1;
    for (let i = 0; i < song.notes.length; i++) {
      const item = song.notes[i];
      if (item.at <= t) at = i;
      const x = x0 + (item.at - t) * scale;
      if (x > w + 40) break;
      if (x < -200) continue;
      const on = t >= item.at && t < item.at + item.length, wide = item.length * scale - 7;
      pen.globalAlpha = item.at < t && !on ? 0.35 : 1;
      pen.fillStyle = on ? colors.now : colors.bar;
      const lift = on && !reduced() ? Math.sin(Math.min(1, (t - item.at) * 4) * Math.PI) * 5 : 0;
      pen.beginPath(); pen.roundRect(x, y(item.pitch) - 9 - lift, wide, 18, 9); pen.fill();
      if (item.chord) for (const pitch of item.chord) { pen.globalAlpha *= 0.55; pen.beginPath(); pen.roundRect(x, y(pitch + 12) - 4, scale * 2, 8, 4); pen.fill(); }
    }
    pen.globalAlpha = 1;
    if (at !== shown && playing) { shown = at; if (at >= 0) word.textContent = song.notes[at].word; }
    return playing;
  });
  layer.node.melody = { state: () => ({ playing, page, frames, notes: song.notes.length, at: now() }) };
  resume();
}
