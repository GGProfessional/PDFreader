/* How the things on a board look. The same code draws on the screen, in a PNG, in a PDF and (through SvgPen) in an SVG file. */
import { clamp, el } from "../../core/api.js";

const FACE = '"Hanken Grotesk", system-ui, sans-serif';
export const PAD = 14, FOOT = 26, LINE = 1.35;
const ruler = el("canvas").getContext("2d");
const fontOf = (size, weight = 450) => `${weight} ${size}px ${FACE}`;
export const themeNow = () => { const style = getComputedStyle(document.documentElement); return Object.fromEntries(["desk", "bar", "ink", "mute", "line", "accent", "on-accent"].map((key) => [key, style.getPropertyValue(`--${key}`).trim()])); };
export const PRINT = { desk: "#ffffff", bar: "#ffffff", ink: "#1c1b18", mute: "#66645d", line: "#c9c7bf", accent: "#1c1b18", "on-accent": "#ffffff" };
const onColor = (color) => { const [r, g, b] = [1, 3, 5].map((i) => (parseInt(color.slice(i, i + 2), 16) / 255) ** 2.2); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22 ? "#1c1b18" : "#ffffff"; };

/* ---- Text */
const widths = new Map(); // font -> word -> width
function widthOf(font, word) {
  let known = widths.get(font);
  if (!known) widths.set(font, known = new Map());
  let width = known.get(word);
  if (width === undefined) { if (known.size > 30000) known.clear(); ruler.font = font; known.set(word, width = ruler.measureText(word).width); }
  return width;
}
function wrap(text, font, room) {
  const lines = [], space = widthOf(font, " ");
  for (const paragraph of text.split("\n")) {
    let line = "", used = 0;
    for (let word of paragraph.replaceAll("\t", "  ").split(" ")) {
      let width = widthOf(font, word);
      if (line && used + space + width > room) { lines.push(line); line = ""; used = 0; }
      while (width > room && word.length > 1) { // a word that is wider than the card
        let n = Math.max(1, Math.floor((word.length * room) / width));
        ruler.font = font;
        while (n > 1 && ruler.measureText(word.slice(0, n)).width > room) n--;
        lines.push(word.slice(0, n));
        word = word.slice(n);
        ruler.font = font;
        width = ruler.measureText(word).width;
      }
      used += (line ? space : 0) + width;
      line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines;
}
const shortened = new Map();
function shorten(text, font, room) {
  const key = `${font}|${Math.round(room)}|${text}`;
  let made = shortened.get(key);
  if (made === undefined) {
    ruler.font = font;
    made = text;
    if (ruler.measureText(text).width > room) { let low = 0, high = text.length; while (low < high) { const mid = (low + high + 1) >> 1; if (ruler.measureText(`${text.slice(0, mid)}…`).width <= room) low = mid; else high = mid - 1; } made = low ? `${text.slice(0, low)}…` : ""; }
    if (shortened.size > 3000) shortened.clear();
    shortened.set(key, made);
  }
  return made;
}
const left = (item) => (item.type === "quote" ? PAD + 6 : item.type === "text" ? 4 : PAD);
const weightOf = (item) => (item.type === "text" ? 600 : 450);
const layouts = new WeakMap(); // items never change in place, so this never gets old
function layoutOf(item) {
  let made = layouts.get(item);
  if (!made) { const font = fontOf(item.size, weightOf(item)); layouts.set(item, made = { font, high: item.size * LINE, lines: item.text ? wrap(item.text, font, Math.max(10, item.w - left(item) - (item.type === "text" ? 4 : PAD))) : [] }); }
  return made;
}
/** A changed copy that still has the same words in the same width needs no new line breaks. */
export function keepLayout(from, to) { if (from.text === to.text && from.w === to.w && from.size === to.size && from.type === to.type && layouts.has(from)) layouts.set(to, layouts.get(from)); return to; }
export const footOf = (item) => (item.src && item.type !== "text" ? FOOT : 0);
export const pictureHeight = (item) => item.w * item.ratio;
/** The height that a text or a picture must have, or 0 where the person chooses it. */
export function autoHeight(item) {
  if (item.type === "text") return Math.max(1, layoutOf(item).lines.length) * item.size * LINE + 8;
  if (item.type === "image") { const { lines, high } = layoutOf(item); return pictureHeight(item) + (lines.length ? lines.length * high + 16 : 0) + footOf(item); }
  return 0;
}
/** The height at which all text of a card can be seen. */
export const fullHeight = (item) => layoutOf(item).lines.length * item.size * LINE + PAD * 2 + footOf(item);
export const sourceName = ({ name, page }) => `${name.replace(/\.pdf$/i, "")}, p. ${page}`;

/* ---- Arrows */
/** The curve between two ends, each a rectangle or a point: [x1, y1, cx1, cy1, cx2, cy2, x2, y2]. */
export function curve(a, b) {
  const aw = a.w ?? 0, ah = a.h ?? 0, bw = b.w ?? 0, bh = b.h ?? 0;
  const ax = a.x + aw / 2, ay = a.y + ah / 2, bx = b.x + bw / 2, by = b.y + bh / 2;
  if (!aw && !bw) return [ax, ay, ax + (bx - ax) / 3, ay + (by - ay) / 3, bx - (bx - ax) / 3, by - (by - ay) / 3, bx, by];
  const flat = Math.max(b.x - a.x - aw, a.x - b.x - bw) >= Math.max(b.y - a.y - ah, a.y - b.y - bh);
  const sx = flat ? Math.sign(bx - ax) || 1 : 0, sy = flat ? 0 : Math.sign(by - ay) || 1, gap = 5;
  const x1 = ax + (aw ? sx * (aw / 2 + gap) : 0), y1 = ay + (ah ? sy * (ah / 2 + gap) : 0), x2 = bx - (bw ? sx * (bw / 2 + gap) : 0), y2 = by - (bh ? sy * (bh / 2 + gap) : 0);
  const pull = clamp(Math.hypot(x2 - x1, y2 - y1) * 0.4, 10, 220);
  return [x1, y1, x1 + (aw ? sx * pull : 0), y1 + (ah ? sy * pull : 0), x2 - (bw ? sx * pull : 0), y2 - (bh ? sy * pull : 0), x2, y2];
}
export const along = ([x1, y1, a, b, c, d, x2, y2], t) => { const u = 1 - t; return [u * u * u * x1 + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * x2, u * u * u * y1 + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * y2]; };

/* ---- Painting */
export const titleSize = (z) => clamp(13 / z, 20, 90);
function lineOfText(g, text, x, y, size, z) {
  if (size * z >= 3.2) g.fillText(text, x, y); else if (text) { g.globalAlpha *= 0.45; g.fillRect(x, y - size * 0.55, widthOf(g.font, text), size * 0.45); g.globalAlpha /= 0.45; } // too small to read: a bar is quicker
}
function paragraph(g, item, x, top, bottom, z, limit) {
  const { font, high, lines } = layoutOf(item), room = Math.max(0, Math.floor((bottom - top + 2) / high));
  g.font = font;
  g.textBaseline = "alphabetic";
  for (let i = 0; i < Math.min(lines.length, room); i++) lineOfText(g, i === room - 1 && lines.length > room ? shorten(`${lines[i]} …`, font, limit) : lines[i], x, top + (i + 0.76) * high, item.size, z);
}
const box = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)); };
/**
 * Draws one thing. r is where it is now (it can be on its way), theme the colours, env: { z: zoom, image(id, width) => picture or null, rect(id) }.
 */
export function paintItem(g, item, r, theme, env) {
  if (item.type === "arrow") return paintArrow(g, item, theme, env);
  const { x, y, w, h } = r, { z } = env, { type, color } = item;
  if (type === "frame") {
    box(g, x, y, w, h, 10);
    g.fillStyle = color ?? theme.ink;
    g.globalAlpha = color ? 0.16 : 0.035;
    g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = color ?? theme.mute;
    g.lineWidth = Math.max(1.5, 1 / z);
    g.stroke();
    const size = titleSize(z);
    g.fillStyle = theme.ink;
    g.font = fontOf(size, 650);
    g.textBaseline = "alphabetic";
    g.fillText(shorten(item.text || "Frame", g.font, Math.max(w, size * 4)), x + 2, y - size * 0.45);
    return;
  }
  if (type === "draw") {
    g.strokeStyle = g.fillStyle = color ?? theme.ink;
    g.lineWidth = item.size;
    g.lineCap = g.lineJoin = "round";
    const p = item.points;
    g.beginPath();
    const px = (i) => x + p[i][0] * w, py = (i) => y + p[i][1] * h;
    g.moveTo(px(0), py(0));
    if (p.length < 3) g.lineTo(px(p.length - 1) + 0.01, py(p.length - 1));
    else { for (let i = 1; i < p.length - 1; i++) g.quadraticCurveTo(px(i), py(i), (px(i) + px(i + 1)) / 2, (py(i) + py(i + 1)) / 2); g.lineTo(px(p.length - 1), py(p.length - 1)); }
    g.stroke();
    return;
  }
  if (type === "text") { g.fillStyle = color ?? theme.ink; return paragraph(g, item, x + 4, y + 4, y + h, z, w - 8); }
  // Cards: a soft edge below, then the paper
  if (z > 0.15) { g.fillStyle = "#000000"; g.globalAlpha = 0.13; box(g, x + 1, y + 3, w, h, 8); g.fill(); g.globalAlpha = 1; }
  const paper = type === "card" ? color ?? theme.bar : theme.bar, ink = type === "card" && color ? onColor(color) : theme.ink;
  g.fillStyle = paper;
  box(g, x, y, w, h, 8);
  g.fill();
  if (type !== "card" || !color) { g.strokeStyle = theme.line; g.lineWidth = Math.max(1, 0.7 / z); g.stroke(); }
  const foot = footOf(item);
  if (type === "image") {
    const high = pictureHeight(item), picture = env.image(item.image, w);
    if (picture) g.drawImage(picture, x + 1, y + 1, w - 2, high - 2); else { g.fillStyle = theme.mute; g.globalAlpha = 0.18; g.fillRect(x + 1, y + 1, w - 2, high - 2); g.globalAlpha = 1; }
    if (color) { g.fillStyle = color; g.fillRect(x, y + high - 4, w, 4); }
    g.fillStyle = ink;
    if (item.text) paragraph(g, item, x + PAD, y + high + 8, y + h - foot, z, w - PAD * 2);
  } else {
    if (type === "quote") { g.fillStyle = color ?? theme.mute; box(g, x + 7, y + 10, 5, h - 20, 2.5); g.fill(); }
    g.fillStyle = ink;
    paragraph(g, item, x + left(item), y + PAD, y + h - foot - (foot ? 4 : PAD - 4), z, w - left(item) - PAD);
  }
  if (foot && z > 0.12) {
    g.font = fontOf(12, 600);
    g.textBaseline = "alphabetic";
    g.fillStyle = type === "card" && color ? ink : theme.mute;
    lineOfText(g, shorten(sourceName(item.src), g.font, w - left(item) - PAD - 14), x + left(item), y + h - 9, 12, z);
    if (12 * z > 6) { const ax = x + w - PAD - 8, ay = y + h - 17; g.strokeStyle = g.fillStyle; g.lineWidth = 1.4; g.beginPath(); g.moveTo(ax, ay + 8); g.lineTo(ax + 8, ay); g.moveTo(ax + 2, ay); g.lineTo(ax + 8, ay); g.lineTo(ax + 8, ay + 6); g.stroke(); }
  }
}
const endOf = (item, end, env) => (end.id ? env.rect(end.id) : env.point ? env.point(item, end) : end);
export function curveOf(item, env) { const a = endOf(item, item.from, env), b = endOf(item, item.to, env); return a && b ? curve(a, b) : null; }
function paintArrow(g, item, theme, env) {
  const c = curveOf(item, env);
  if (!c) return;
  const width = item.size > 10 ? 2.5 : item.size;
  g.strokeStyle = g.fillStyle = item.color ?? theme.ink;
  g.lineWidth = Math.max(width, 0.8 / env.z);
  g.lineCap = g.lineJoin = "round";
  g.beginPath();
  g.moveTo(c[0], c[1]);
  g.bezierCurveTo(...c.slice(2));
  g.stroke();
  const [bx, by] = along(c, 0.93), angle = Math.atan2(c[7] - by, c[6] - bx), size = 8 + width * 2.4;
  g.beginPath();
  g.moveTo(c[6], c[7]);
  for (const turn of [2.7, -2.7]) g.lineTo(c[6] + Math.cos(angle + turn) * size, c[7] + Math.sin(angle + turn) * size);
  g.closePath();
  g.fill();
  g.stroke();
  if (item.text) {
    const [x, y] = along(c, 0.5);
    g.font = fontOf(14, 600);
    const text = shorten(item.text.replace(/\s+/g, " "), g.font, 240), w = widthOf(g.font, text) + 14;
    g.fillStyle = theme.desk;
    box(g, x - w / 2, y - 12, w, 24, 6);
    g.fill();
    g.fillStyle = theme.ink;
    g.textBaseline = "alphabetic";
    lineOfText(g, text, x - w / 2 + 7, y + 5, 14, env.z);
  }
}
/** The room that a thing takes up, with its title or its bend. */
export function outerRect(item, env, z = 1) {
  if (item.type === "arrow") { const c = curveOf(item, env); if (!c) return null; const xs = [c[0], c[2], c[4], c[6]], ys = [c[1], c[3], c[5], c[7]], more = item.text ? 60 : 14; return { x: Math.min(...xs) - more, y: Math.min(...ys) - more, w: Math.max(...xs) - Math.min(...xs) + more * 2, h: Math.max(...ys) - Math.min(...ys) + more * 2 }; }
  const r = env.rect(item.id);
  if (item.type === "frame") { const top = titleSize(z) * 1.5; return { x: r.x, y: r.y - top, w: r.w, h: r.h + top }; }
  const edge = item.type === "draw" ? item.size / 2 + 1 : 3;
  return { x: r.x - edge, y: r.y - edge, w: r.w + edge * 2, h: r.h + edge * 2 };
}

/* ---- SVG: takes the same orders as a canvas and writes them down as elements */
const NS = "http://www.w3.org/2000/svg";
const n = (value) => String(Math.round(value * 100) / 100);
export class SvgPen {
  constructor(root) { this.root = root; this.globalAlpha = 1; this.lineWidth = 1; this.fillStyle = this.strokeStyle = "#000000"; this.font = fontOf(14); this.d = ""; }
  add(tag, attributes, text) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (this.globalAlpha < 0.999) node.setAttribute("opacity", n(this.globalAlpha));
    if (text !== undefined) node.textContent = text;
    this.root.append(node);
  }
  beginPath() { this.d = ""; }
  moveTo(x, y) { this.d += `M${n(x)} ${n(y)}`; }
  lineTo(x, y) { this.d += `L${n(x)} ${n(y)}`; }
  quadraticCurveTo(...p) { this.d += `Q${p.map(n).join(" ")}`; }
  bezierCurveTo(...p) { this.d += `C${p.map(n).join(" ")}`; }
  closePath() { this.d += "Z"; }
  roundRect(x, y, w, h, r) { const a = `A${n(r)} ${n(r)} 0 0 1`; this.d += `M${n(x + r)} ${n(y)}H${n(x + w - r)}${a} ${n(x + w)} ${n(y + r)}V${n(y + h - r)}${a} ${n(x + w - r)} ${n(y + h)}H${n(x + r)}${a} ${n(x)} ${n(y + h - r)}V${n(y + r)}${a} ${n(x + r)} ${n(y)}Z`; }
  fill() { this.add("path", { d: this.d, fill: this.fillStyle }); }
  stroke() { this.add("path", { d: this.d, fill: "none", stroke: this.strokeStyle, "stroke-width": n(this.lineWidth), "stroke-linecap": "round", "stroke-linejoin": "round" }); }
  fillRect(x, y, w, h) { this.add("rect", { x: n(x), y: n(y), width: n(w), height: n(h), fill: this.fillStyle }); }
  fillText(text, x, y) { const [, weight, size] = /^(\d+) ([\d.]+)px/.exec(this.font); this.add("text", { x: n(x), y: n(y), fill: this.fillStyle, "font-size": size, "font-weight": weight, "font-family": "Hanken Grotesk, system-ui, sans-serif", "xml:space": "preserve" }, text); }
  drawImage(picture, x, y, w, h) { this.add("image", { href: picture.href, x: n(x), y: n(y), width: n(w), height: n(h), preserveAspectRatio: "none" }); }
}
