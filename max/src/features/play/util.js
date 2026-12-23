/* Shared by the games. */
import { app, clamp, el, emit, iconButton, on, overlay, prefs, renderPage, toast } from "../../core/api.js";

export const hash = (text) => { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
/** A random number generator that always gives the same numbers for the same seed. */
export const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
export const shuffle = (list, random = Math.random) => { const out = [...list]; for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; } return out; };
export const theme = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Calls fn(seconds since the last frame, seconds in total) for every frame until the returned function is called.
    When fn returns false nothing moves any more: no frames are asked for until stop.wake() is called. */
export function loop(fn) {
  let id = 0, last = 0, total = 0, running = true;
  const tick = (now) => {
    id = 0;
    if (!running) return;
    const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 1 / 60;
    last = now;
    total += dt;
    if (fn(dt, total) === false && !id) last = 0; else wake();
  };
  const wake = () => { if (running && !id) id = requestAnimationFrame(tick); };
  const stop = () => { running = false; cancelAnimationFrame(id); id = 0; };
  stop.wake = wake;
  wake();
  return stop;
}
/** False if the person went to another document while a game was still getting ready. */
export const stillHere = (doc) => app.doc === doc;

/** A full-window game: an overlay with controls in its header. It closes when another tab or document comes to the front.
    Everything given to layer.stop(fn) is called when it closes; layer.loop(fn) is a loop() that ends with it, layer.wake() starts sleeping loops again. */
export function gameLayer({ title, className = "", controls = [], onKey, help }) {
  const stops = [], loops = [], { tab, doc } = app;
  const layer = overlay({ title, className: `play ${className}`, onKey, onClose: () => { layer.closed = true; stops.forEach((stop) => stop()); emit("play-close"); } });
  layer.stop = (fn) => stops.push(fn);
  layer.loop = (fn) => { const stop = loop(fn); loops.push(stop); stops.push(stop); };
  layer.wake = () => { for (const { wake } of loops) wake(); };
  stops.push(on("tab-change", (now) => { if (now.tab !== tab) layer.close(); }), on("doc-close", (gone) => { if (gone.doc === doc) layer.close(); }));
  layer.listen = (target, name, fn, options) => { target.addEventListener(name, fn, options); stops.push(() => target.removeEventListener(name, fn, options)); };
  layer.bar = el("div", { className: "play-bar" }, ...controls);
  layer.node.querySelector("header > .icon").before(layer.bar);
  let hint = null;
  /** Shows a line of help at the bottom for some seconds, or takes it away. */
  layer.help = (text, className = "") => { hint?.remove(); hint = text ? el("p", { className: `play-help ${className}`, textContent: text }) : null; if (hint) layer.root.append(hint); };
  layer.help(help);
  return layer;
}
export const button = (label, onclick, props = {}) => el("button", { className: "button", type: "button", textContent: label, onclick: (e) => { onclick(e); if (!props.keep) e.currentTarget?.closest(".overlay")?.querySelector(".overlay-root")?.focus({ preventScroll: true }); }, title: props.title });
export const soundButton = () => {
  const node = iconButton("play-sound", "Sounds in games", () => { prefs.set("play-game-sound", !prefs.get("play-game-sound", true)); show(); });
  const show = () => node.setAttribute("aria-pressed", prefs.get("play-game-sound", true));
  show();
  return node;
};
export const blip = async (...args) => { if (prefs.get("play-game-sound", true)) (await import("./sound.js")).blip(...args); };

/** A canvas that fills its parent and stays sharp. onResize(width, height) in CSS pixels. */
export function fullCanvas(layer, onResize) {
  const canvas = el("canvas", { className: "play-canvas" });
  layer.root.prepend(canvas);
  const size = () => {
    const k = Math.min(devicePixelRatio || 1, 2);
    canvas.w = layer.root.clientWidth;
    canvas.h = layer.root.clientHeight;
    canvas.width = Math.round(canvas.w * k);
    canvas.height = Math.round(canvas.h * k);
    canvas.k = k;
    onResize?.(canvas.w, canvas.h);
    layer.wake(); // a canvas is empty after its size has changed
  };
  const watch = new ResizeObserver(size);
  watch.observe(layer.root);
  layer.stop(() => watch.disconnect());
  size();
  return canvas;
}

/** The words of a page and where they are, in CSS pixels of a picture that is `width` wide: { width, height, words: [{ text, x, y, w, h }] } */
export async function wordBoxes(doc, n, width) {
  const page = await doc.pdf.getPage(n);
  const base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: width / base.width });
  const { items, styles } = await page.getTextContent();
  const pen = el("canvas").getContext("2d");
  const words = [];
  const m = viewport.transform;
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [a, b, c, d, e, f] = item.transform;
    const at = [m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]];
    const along = [m[0] * a + m[2] * b, m[1] * a + m[3] * b], up = [m[0] * c + m[2] * d, m[1] * c + m[3] * d];
    const size = Math.hypot(...up), length = item.width * viewport.scale, k = Math.hypot(...along) || 1;
    if (size < 2 || length < 1) continue;
    const dir = [along[0] / k, along[1] / k];
    pen.font = `20px ${styles[item.fontName]?.fontFamily ?? "sans-serif"}`;
    const total = pen.measureText(item.str).width || 1;
    for (const match of item.str.matchAll(/\S+/g)) {
      const from = (pen.measureText(item.str.slice(0, match.index)).width / total) * length, long = (pen.measureText(match[0]).width / total) * length;
      const corners = [[from, -size * 0.24], [from + long, size * 0.86]].map(([s, u]) => [at[0] + dir[0] * s + dir[1] * u, at[1] + dir[1] * s - dir[0] * u]);
      const x = Math.min(corners[0][0], corners[1][0]), y = Math.min(corners[0][1], corners[1][1]);
      words.push({ text: match[0], x, y, w: Math.abs(corners[0][0] - corners[1][0]), h: Math.abs(corners[0][1] - corners[1][1]) });
    }
  }
  return { width: viewport.width, height: viewport.height, words: words.filter((word) => word.w > 1.5 && word.h > 1.5 && word.x > -5 && word.y > -5 && word.x + word.w < viewport.width + 5 && word.y + word.h < viewport.height + 5) };
}

/** Turns a drawn page into its ink alone: white becomes see-through, colours stay. */
export function inkOf(canvas) {
  const out = el("canvas", { width: canvas.width, height: canvas.height });
  const source = canvas.getContext("2d", { willReadFrequently: true }), pen = out.getContext("2d");
  const image = source.getImageData(0, 0, canvas.width, canvas.height), { data } = image;
  const whole = new Uint32Array(data.buffer);
  for (let i = 0; i < data.length; i += 4) {
    if (whole[i >> 2] === 0xffffffff) { whole[i >> 2] = 0; continue; } // most of a page is white
    const alpha = 255 - Math.min(data[i], data[i + 1], data[i + 2]);
    if (alpha) for (let k = 0; k < 3; k++) data[i + k] = 255 - ((255 - data[i + k]) * 255) / alpha;
    data[i + 3] = alpha;
  }
  pen.putImageData(image, 0, 0);
  return out;
}
/** The colour of the paper around a word: the most frequent colour in its box. */
export function paperColor(canvas, { x, y, w, h }, k) {
  const left = clamp(Math.floor(x * k), 0, canvas.width - 1), top = clamp(Math.floor(y * k), 0, canvas.height - 1);
  const { data } = canvas.getContext("2d").getImageData(left, top, clamp(Math.ceil(w * k), 1, canvas.width - left), clamp(Math.ceil(h * k), 1, canvas.height - top));
  const count = new Map();
  let best = "255,255,255", most = 0;
  for (let i = 0; i < data.length; i += 8) { const key = `${data[i]},${data[i + 1]},${data[i + 2]}`, n = (count.get(key) ?? 0) + 1; count.set(key, n); if (n > most) { most = n; best = key; } }
  return `rgb(${best})`;
}
/** Draws a page as a normal canvas on white. */
export async function pagePicture(doc, n, width) {
  const canvas = await renderPage(doc, n, { width: Math.round(width) });
  const copy = el("canvas", { width: canvas.width, height: canvas.height });
  const pen = copy.getContext("2d", { willReadFrequently: true });
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, copy.width, copy.height);
  pen.drawImage(canvas, 0, 0);
  return copy;
}

/** The words of the whole document, most frequent first: [["harbour", 41], ...]. Lower case, letters only. */
export function vocabulary(doc, { min = 4, max = 12, pages = 400 } = {}) {
  if (doc.playWords?.done === doc.index.done && doc.playWords.min === min && doc.playWords.max === max) return doc.playWords.list;
  const count = new Map(), names = new Map();
  for (const raw of doc.index.pages.slice(0, pages)) {
    if (!raw) continue;
    for (const [word] of raw.normalize("NFKC").matchAll(/[\p{L}]+/gu)) {
      const plain = word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      if (plain.length < min || plain.length > max || !/^[a-z]+$/.test(plain) || STOP.has(plain)) continue;
      count.set(plain, (count.get(plain) ?? 0) + 1);
      if (!names.has(plain)) names.set(plain, word);
    }
  }
  const list = [...count].sort((a, b) => b[1] - a[1]);
  doc.playWords = { done: doc.index.done, min, max, list };
  return list;
}
const STOP = new Set("this that with from have were which their there been they them then than when what will would could should about into over also such some more most other these those only very where while after before because between being each both same your here just like does must upon many much well even shall said".split(" "));
/** Sentences of the document that are nice to show or type: [{ text, page }] */
export function sentences(doc, { min = 40, max = 180, limit = 4000 } = {}) {
  const out = [];
  doc.index.pages.forEach((raw, i) => {
    if (!raw || out.length >= limit) return;
    const text = raw.normalize("NFKC").replace(/(\p{L})-\n(\p{Ll})/gu, "$1$2").replace(/\s+/g, " ").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—‐‑]/g, "-");
    for (const [sentence] of text.matchAll(/[\p{Lu}"'][^.!?]{10,400}[.!?]["']?(?=\s|$)/gu)) {
      const clean = sentence.trim();
      if (clean.length >= min && clean.length <= max && (clean.match(/\p{L}/gu)?.length ?? 0) > clean.length * 0.65) out.push({ text: clean, page: i + 1 });
    }
  });
  return out;
}
/** Waits until enough text is known. Says so and returns false if the document has none. */
export async function needText(enough, doc = app.doc) {
  if (!enough(doc)) await Promise.race([doc.index.ready, new Promise((done) => setTimeout(done, 6000))]);
  if (!stillHere(doc)) return false;
  if (enough(doc)) return true;
  toast("There is not enough text in this file for that. A scan needs text recognition first.");
  return false;
}

/* ---- WebGL */
export function makeProgram(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  const at = {};
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(program, i); at[name.replace("[0]", "")] = gl.getUniformLocation(program, name); }
  return { program, at };
}
export function openGl(canvas, options) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: "high-performance", ...options });
  if (!gl) toast("This needs 3D graphics, which are not available here.");
  return gl;
}
/** Closes a 3D window when the graphics card takes its memory back (after sleep, or when a driver restarts). */
export function closeWhenLost(layer, canvas) {
  layer.listen(canvas, "webglcontextlost", () => { layer.close(); toast("The 3D graphics stopped. Open it again to go on."); });
}
export const perspective = (fov, aspect, near, far) => { const f = 1 / Math.tan(fov / 2); return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]; };
export const multiply = (a, b) => { const out = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return out; };
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => { const n = Math.hypot(...a) || 1; return a.map((v) => v / n); };
/** The view matrix of a camera at `eye` with these three directions. */
export const cameraMatrix = (eye, right, up, forward) => [right[0], up[0], -forward[0], 0, right[1], up[1], -forward[1], 0, right[2], up[2], -forward[2], 0, -dot(right, eye), -dot(up, eye), dot(forward, eye), 1];
