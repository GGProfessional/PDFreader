/* All sounds are calculated here; there are no sound files. */
import { prefs } from "../../core/api.js";
import { hash, rng } from "./util.js";

let context = null, master = null, resting = 0, until = 0;
/** Without this the sound card would stay in use for ever after the first tone. */
const rest = () => { resting = 0; if (playing.size || music || context.currentTime < until + 1.5) resting = setTimeout(rest, 1500); else context.suspend(); };
const lasts = (ctx, end) => { if (ctx === context) until = Math.max(until, end); };
/** The sound output, started when it is first needed. */
export function audio() {
  if (!context) {
    context = new AudioContext();
    master = context.createGain();
    master.gain.value = prefs.get("play-volume", 0.6);
    const soft = context.createDynamicsCompressor();
    master.connect(soft).connect(context.destination);
  }
  if (context.state === "suspended") context.resume();
  resting ||= setTimeout(rest, 1500);
  return { context, master };
}
export const setVolume = (value) => { prefs.set("play-volume", value); if (master) master.gain.setTargetAtTime(value, context.currentTime, 0.05); };

/* ---- Noises: a loop of some seconds is calculated once, with its end faded into its beginning */
const lowpass = (cut, rate) => { const k = 1 - Math.exp((-2 * Math.PI * cut) / rate); let y = 0; return (x) => (y += k * (x - y)); };
const highpass = (cut, rate) => { const low = lowpass(cut, rate); return (x) => x - low(x); };
const band = (from, to, rate) => { const high = highpass(from, rate), low = lowpass(to, rate); return (x) => low(high(x)); };
/** A decaying tone or click added to the samples at `at`. */
function ping(data, at, rate, { hertz, decay, level, slide = 1 }) {
  let phase = 0, f = hertz;
  const n = Math.min(data.length - at, Math.floor(decay * 6 * rate));
  for (let i = 0; i < n; i++) { phase += (2 * Math.PI * f) / rate; f *= slide; data[at + i] += Math.sin(phase) * level * Math.exp(-i / (decay * rate)) * Math.min(1, i / 20); }
}
const MAKERS = {
  rain(data, rate, random) {
    const hiss = band(900, 7000, rate), body = band(150, 900, rate);
    for (let i = 0; i < data.length; i++) { const white = random() * 2 - 1; data[i] = hiss(white) * 0.16 + body(white) * 0.10; }
    for (let i = 0; i < (data.length / rate) * 55; i++) ping(data, Math.floor(random() * data.length), rate, { hertz: 900 + random() * 3200, decay: 0.003 + random() * 0.006, level: 0.02 + random() ** 4 * 0.12, slide: 1.0002 });
  },
  brown(data, rate, random) { let y = 0; for (let i = 0; i < data.length; i++) { y = (y + (random() * 2 - 1) * 0.035) / 1.004; data[i] = y * 0.45; } },
  fire(data, rate, random) {
    const low = band(40, 260, rate), air = band(500, 2500, rate), flutter = lowpass(2.5, rate);
    for (let i = 0; i < data.length; i++) { const white = random() * 2 - 1, move = 0.65 + flutter(random() * 2 - 1) * 26; data[i] = low(white) * 0.5 * move + air(white) * 0.03 * move; }
    for (let t = 0; t < data.length;) {
      t += Math.floor(-Math.log(1 - random()) * rate * 0.11);
      const loud = random() ** 5, n = Math.floor(rate * (0.002 + loud * 0.012));
      for (let i = 0; i < n && t + i < data.length; i++) data[t + i] += (random() * 2 - 1) * (0.05 + loud * 0.5) * (1 - i / n) ** 2;
    }
  },
  waves(data, rate, random, side) {
    const deep = lowpass(420, rate), wash = band(500, 5200, rate), seconds = data.length / rate;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate, white = random() * 2 - 1;
      const swell = (phase, periods) => { const p = ((t / seconds) * periods + phase + side * 0.02) % 1; return p < 0.38 ? (p / 0.38) ** 2 : ((1 - p) / 0.62) ** 1.6; };
      const a = swell(0, 2), b = swell(0.42, 2);
      data[i] = deep(white) * (0.16 + 0.75 * a + 0.4 * b) + wash(white) * (0.012 + 0.22 * a ** 2 + 0.1 * b ** 2);
    }
  },
  wind(data, rate, random, side) {
    let y1 = 0, y2 = 0;
    const seconds = data.length / rate;
    for (let i = 0; i < data.length; i++) {
      const p = (i / rate / seconds) * 2 * Math.PI, gust = 0.5 + 0.28 * Math.sin(p + side * 0.4) + 0.22 * Math.sin(3 * p + 1);
      const f = 2 * Math.sin((Math.PI * (240 + 420 * gust)) / rate), white = random() * 2 - 1; // a narrow filter that follows the gusts
      y1 += f * (white * 0.5 - y2 - 0.16 * y1);
      y2 += f * y1;
      data[i] = y1 * 0.45 * (0.25 + gust);
    }
  },
  crickets(data, rate, random) {
    for (const [hertz, period, level, start] of [[4300, 0.92, 0.12, 0.1], [4750, 1.31, 0.08, 0.5], [3900, 1.74, 0.05, 0.9]]) {
      for (let t = start; t < data.length / rate - 0.5; t += period * (0.94 + random() * 0.12)) for (let k = 0; k < 3; k++) {
        const at = Math.floor((t + k * 0.055) * rate), n = Math.floor(rate * 0.036);
        for (let i = 0; i < n; i++) data[at + i] += Math.sin((2 * Math.PI * hertz * i) / rate) * level * Math.sin((Math.PI * i) / n) ** 2;
      }
    }
    const air = band(200, 900, rate);
    for (let i = 0; i < data.length; i++) data[i] += air(random() * 2 - 1) * 0.012;
  },
};
export const NOISES = [["rain", "Rain"], ["brown", "Deep noise"], ["fire", "Fireplace"], ["waves", "Waves"], ["wind", "Wind"], ["crickets", "Crickets"]];
export function makeNoise(target, name) {
  const rate = target.sampleRate, length = Math.floor(rate * (name === "waves" || name === "wind" ? 18 : 11)), fade = Math.floor(rate * 1);
  const buffer = target.createBuffer(2, length, rate);
  for (const side of [0, 1]) {
    const long = new Float32Array(length + fade);
    MAKERS[name](long, rate, rng(hash(name) + side * 77), side);
    const data = buffer.getChannelData(side);
    data.set(long.subarray(0, length));
    if (name !== "crickets") for (let i = 0; i < fade; i++) { const k = i / fade; data[i] = long[i] * Math.sin((k * Math.PI) / 2) + long[length + i] * Math.cos((k * Math.PI) / 2); }
  }
  return buffer;
}
const playing = new Map();
/** Sets how loud a sound is, 0 to 1. 0 stops it. */
export function setNoise(name, level) {
  const now = playing.get(name);
  if (level <= 0) {
    if (!now) return;
    playing.delete(name);
    now.gain.gain.setTargetAtTime(0, context.currentTime, 0.15);
    now.source.stop(context.currentTime + 0.8);
    lasts(context, context.currentTime + 0.8);
    return;
  }
  const { context: ctx, master: out } = audio();
  if (now) return now.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.08);
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  source.buffer = makeNoise(ctx, name);
  source.loop = true;
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.setTargetAtTime(level, ctx.currentTime, 0.4);
  source.connect(gain).connect(out);
  source.start();
  playing.set(name, { source, gain });
}

/* ---- Instruments */
const hertz = (note) => 440 * 2 ** ((note - 69) / 12);
export function note(ctx, out, at, pitch, length, level = 0.1, kind = "keys") {
  lasts(ctx, at + length);
  const gain = ctx.createGain(), filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(kind === "bass" ? 420 : kind === "bell" ? 5000 : 1500, at);
  if (kind === "keys") filter.frequency.exponentialRampToValueAtTime(650, at + length);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(level, at + (kind === "bass" ? 0.02 : 0.008));
  gain.gain.exponentialRampToValueAtTime(level * 0.35, at + length * 0.55);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  for (const [ratio, amount, type] of kind === "bass" ? [[1, 1, "triangle"]] : kind === "bell" ? [[1, 0.8, "sine"], [3.01, 0.18, "sine"]] : [[1, 0.75, "triangle"], [1.004, 0.4, "sine"], [2, 0.16, "sine"]]) {
    const tone = ctx.createOscillator(), part = ctx.createGain();
    tone.type = type;
    tone.frequency.value = hertz(pitch) * ratio;
    part.gain.value = amount;
    tone.connect(part).connect(filter);
    tone.start(at);
    tone.stop(at + length + 0.05);
  }
  filter.connect(gain).connect(out);
}
const bursts = new WeakMap();
function burst(ctx) { // half a second of white noise, for drums and paper
  if (!bursts.has(ctx)) { const buffer = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate), data = buffer.getChannelData(0), random = rng(5); for (let i = 0; i < data.length; i++) data[i] = random() * 2 - 1; bursts.set(ctx, buffer); }
  return bursts.get(ctx);
}
function hiss(ctx, out, at, { type = "highpass", from, to = from, length, level, q = 0.7, attack = 0, offset = 0 }) {
  lasts(ctx, at + length);
  const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  source.buffer = burst(ctx);
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(from, at);
  filter.frequency.exponentialRampToValueAtTime(to, at + length);
  if (attack) { gain.gain.setValueAtTime(0.0001, at); gain.gain.exponentialRampToValueAtTime(level, at + attack); } else gain.gain.setValueAtTime(level, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  source.connect(filter).connect(gain).connect(out);
  source.start(at, offset, length + 0.02);
}
function kick(ctx, out, at) {
  const tone = ctx.createOscillator(), gain = ctx.createGain();
  tone.frequency.setValueAtTime(125, at);
  tone.frequency.exponentialRampToValueAtTime(42, at + 0.14);
  gain.gain.setValueAtTime(0.5, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
  tone.connect(gain).connect(out);
  tone.start(at);
  tone.stop(at + 0.32);
}

/* ---- Lo-fi music: the document's text chooses the key, the speed, the chords and the tune */
const PROGRESSIONS = [[[2, "m9"], [7, "9"], [0, "M9"], [9, "m9"]], [[0, "M9"], [9, "m9"], [2, "m9"], [7, "9"]], [[5, "M9"], [4, "m9"], [2, "m9"], [0, "M9"]], [[9, "m9"], [5, "M9"], [0, "M9"], [7, "9"]]];
const CHORDS = { m9: [0, 3, 7, 10, 14], M9: [0, 4, 7, 11, 14], 9: [0, 4, 10, 14] };
const SCALE = [0, 2, 4, 7, 9];
export function makeSong(text) {
  const random = rng(hash(text.slice(0, 20000)));
  const song = { key: Math.floor(random() * 12), beat: 60 / (70 + random() * 14), chords: PROGRESSIONS[Math.floor(random() * PROGRESSIONS.length)], random };
  song.tune = Array.from({ length: 4 }, () => Array.from({ length: 8 }, () => (random() < 0.42 ? Math.floor(random() * 8) : null)));
  return song;
}
export function playBar(ctx, out, at, song, bar) {
  const { key, beat, chords, random, tune } = song, swing = beat * 0.08;
  const [root, kind] = chords[bar % 4], low = 36 + ((key + root) % 12);
  CHORDS[kind].forEach((step, i) => { note(ctx, out, at + i * 0.018, low + 24 + step - (step > 11 ? 12 : 0), beat * 3.8, 0.05); if (bar % 2) note(ctx, out, at + beat * 2.5 + i * 0.012, low + 24 + step - (step > 11 ? 12 : 0), beat * 1.4, 0.026); });
  note(ctx, out, at, low, beat * 1.6, 0.2, "bass");
  note(ctx, out, at + beat * 2.5, low + (random() < 0.4 ? 7 : 0), beat * 1.2, 0.15, "bass");
  if (bar >= 2) { // the drums join after two bars
    for (const b of random() < 0.3 ? [0, 1.75, 2.5] : [0, 2.5]) kick(ctx, out, at + b * beat);
    for (const b of [1, 3]) { hiss(ctx, out, at + b * beat + 0.012, { type: "bandpass", from: 1700, length: 0.17, level: 0.17 }); }
    for (let i = 0; i < 8; i++) hiss(ctx, out, at + i * 0.5 * beat + (i % 2 ? swing : 0), { from: 7500, length: 0.045, level: i % 2 ? 0.022 : 0.04 });
  }
  if (bar >= 4 && bar % 8 !== 7) tune[Math.floor(bar / 2) % 4].forEach((step, i) => { if (step !== null && random() < 0.85) note(ctx, out, at + i * 0.5 * beat + (i % 2 ? swing : 0), 72 + key - 12 * (key > 6) + SCALE[step % 5] + 12 * Math.floor(step / 5) - 12, beat * 1.3, 0.042, "bell"); });
  for (let i = 0; i < 10; i++) hiss(ctx, out, at + random() * beat * 4, { type: "bandpass", from: 1500 + random() * 3500, length: 0.004 + random() * 0.006, level: 0.03 + random() ** 3 * 0.1 }); // crackle
}
let music = null;
/** Starts or changes the music. 0 stops it. text: what the music is made from. */
export function setMusic(level, text = "") {
  if (level <= 0) {
    if (!music) return;
    clearInterval(music.timer);
    const { gain } = music;
    gain.gain.setTargetAtTime(0, context.currentTime, 0.2);
    setTimeout(() => gain.disconnect(), 1500);
    music = null;
    return;
  }
  const { context: ctx, master: out } = audio();
  if (music) return music.gain.gain.setTargetAtTime(level * 1.3, ctx.currentTime, 0.08);
  const gain = ctx.createGain(), warm = ctx.createBiquadFilter();
  warm.type = "lowpass";
  warm.frequency.value = 5200;
  gain.gain.value = level * 1.3;
  gain.connect(warm).connect(out);
  const song = makeSong(text || "folio");
  music = { gain, song, next: ctx.currentTime + 0.1, bar: 0 };
  const plan = () => { while (music && music.next < ctx.currentTime + 1.5) { playBar(ctx, gain, music.next, song, music.bar++); music.next += song.beat * 4; } };
  music.timer = setInterval(plan, 400);
  plan();
}
export const nowPlaying = () => ({ noises: [...playing.keys()], music: !!music });
export function stopAll() { for (const name of [...playing.keys()]) setNoise(name, 0); setMusic(0); }

/* ---- Short sounds */
export function pageTurn(level = 1, game = false) {
  if (game && !prefs.get("play-game-sound", true)) return;
  const { context: ctx, master: out } = audio();
  paper(ctx, out, ctx.currentTime + 0.01, level);
}
/** Paper: it is lifted, sweeps over and lands. Every turn is a little different. */
export function paper(ctx, out, at, level = 1, random = Math.random) {
  const vary = (value) => value * (0.86 + random() * 0.28), offset = () => random() * 0.15;
  hiss(ctx, out, at, { type: "bandpass", from: vary(1500), to: vary(3800), length: 0.15, level: 0.09 * level, q: 0.9, attack: 0.02, offset: offset() });
  hiss(ctx, out, at + 0.09, { type: "bandpass", from: vary(3600), to: vary(1100), length: vary(0.26), level: 0.16 * level, q: 0.6, attack: 0.07, offset: offset() });
  hiss(ctx, out, at + vary(0.3), { type: "lowpass", from: vary(520), to: 180, length: 0.09, level: 0.2 * level, attack: 0.006, offset: offset() });
}
let lastBlip = 0;
/** A short tone for games. pitch as a piano key (69 is A). */
export function blip(pitch = 72, length = 0.12, level = 0.06, kind = "bell") {
  const now = performance.now();
  if (now - lastBlip < 25) return;
  lastBlip = now;
  const { context: ctx, master: out } = audio();
  note(ctx, out, ctx.currentTime + 0.005, pitch, length, level, kind);
}
export function crunch(level = 1) { const { context: ctx, master: out } = audio(); hiss(ctx, out, ctx.currentTime + 0.005, { type: "bandpass", from: 900 + Math.random() * 900, length: 0.05, level: 0.12 * level }); }
