/* A picture made from the document alone: the same document always gives the same picture, and every other one a different one. */
import { app, copyImage, el, saveFile } from "../../core/api.js";
import { button, gameLayer, hash, needText, reduced, rng, vocabulary } from "./util.js";

const SIZE = 1800;
/** At most n things of a list, evenly from its start to its end. */
const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));
export async function draw(doc, canvas, { labels = true } = {}) {
  const pen = canvas.getContext("2d"), pages = doc.index.pages.map((page) => page ?? ""), whole = hash(pages.join("|").slice(0, 200000)), random = rng(whole);
  canvas.width = canvas.height = SIZE;
  const base = whole % 360, tone = (shift, light, alpha = 1) => `hsl(${(base + shift) % 360} 78% ${light}% / ${alpha})`;
  const c = SIZE / 2;
  const ground = pen.createRadialGradient(c, c, 0, c, c, SIZE * 0.72);
  ground.addColorStop(0, `hsl(${base} 34% 15%)`);
  ground.addColorStop(1, `hsl(${(base + 30) % 360} 42% 6%)`);
  pen.fillStyle = ground;
  pen.fillRect(0, 0, SIZE, SIZE);
  const words = vocabulary(doc, { min: 5, max: 14 }).slice(0, 12), longest = Math.max(1, ...pages.map((page) => page.length));
  /* The ring: one ray for every part of the text, as long as the part is dense, coloured by its words. */
  const rays = 720, inner = 430;
  const text = pages.join(" ").replace(/\s+/g, " "), step = Math.max(1, text.length / rays);
  pen.lineCap = "round";
  for (let i = 0; i < rays; i++) {
    const part = text.slice(Math.floor(i * step), Math.floor(i * step) + Math.min(400, Math.ceil(step))), h = hash(part), vowels = (part.match(/[aeiou]/gi)?.length ?? 0) / (part.length || 1), marks = (part.match(/[.,;:!?]/g)?.length ?? 0) / (part.length || 1);
    const a = (i / rays) * Math.PI * 2 - Math.PI / 2, length = 24 + Math.min(1, vowels * 1.5) * 150 + (h % 90) + marks * 900;
    pen.strokeStyle = tone(((h >>> 4) % 5) * 26, 54 + (h % 18), 0.88);
    pen.lineWidth = 2.6;
    pen.beginPath();
    pen.moveTo(c + Math.cos(a) * inner, c + Math.sin(a) * inner);
    pen.lineTo(c + Math.cos(a) * (inner + length), c + Math.sin(a) * (inner + length));
    pen.stroke();
  }
  /* Inside: the frequent words, tied to every place where they stand. */
  const found = words.map(([word], w) => {
    const a = (w / words.length) * Math.PI * 2 + (random() - 0.5) * 0.16, r = 140 + (w % 3) * 82;
    return { word, x: c + Math.cos(a) * r, y: c + Math.sin(a) * r, shift: w * 29, places: spread(doc.index.search(word, { limit: 20000 }), 70).map((hit) => (hit.page - 1 + hit.start / Math.max(1, pages[hit.page - 1].length)) / pages.length) };
  });
  pen.globalCompositeOperation = "screen";
  for (const { x, y, shift, places } of found) for (const place of places) {
    const a = place * Math.PI * 2 - Math.PI / 2, ex = c + Math.cos(a) * (inner - 10), ey = c + Math.sin(a) * (inner - 10);
    pen.strokeStyle = tone(shift, 62, 0.2);
    pen.lineWidth = 1.6;
    pen.beginPath(); pen.moveTo(x, y); pen.quadraticCurveTo(c + (x - c) * 0.2, c + (y - c) * 0.2, ex, ey); pen.stroke();
    pen.fillStyle = tone(shift, 74, 0.9);
    pen.beginPath(); pen.arc(ex, ey, 3.2, 0, 7); pen.fill();
  }
  pen.globalCompositeOperation = "source-over";
  words.forEach(([, count], w) => { const { x, y, shift } = found[w]; const r = 7 + Math.sqrt(count / words[0][1]) * 19; pen.fillStyle = tone(shift, 66); pen.beginPath(); pen.arc(x, y, r, 0, 7); pen.fill(); });
  /* Outside: a thin ring with one bar for every page. */
  const shown = Math.min(pages.length, 400);
  for (let i = 0; i < shown; i++) { const page = pages[Math.floor((i / shown) * pages.length)], a = (i / shown) * Math.PI * 2 - Math.PI / 2, gap = (Math.PI * 2) / shown; pen.strokeStyle = tone(20, 88, 0.25 + 0.7 * (page.length / longest)); pen.lineWidth = 9; pen.lineCap = "butt"; pen.beginPath(); pen.arc(c, c, 812, a + gap * 0.12, a + gap * 0.88); pen.stroke(); }
  if (labels) {
    pen.textAlign = "center";
    pen.fillStyle = tone(0, 92);
    pen.font = "600 25px 'Hanken Grotesk', sans-serif";
    for (const { word, x, y, shift } of found) { pen.fillStyle = tone(shift, 90); pen.fillText(word, x, y - 34); }
    pen.fillStyle = tone(0, 92);
    pen.font = "650 34px 'Hanken Grotesk', sans-serif";
    pen.textAlign = "left";
    pen.fillText(doc.baseName.length > 44 ? `${doc.baseName.slice(0, 43)}…` : doc.baseName, 48, 72);
    pen.textAlign = "right";
    pen.font = "500 28px 'Hanken Grotesk', sans-serif";
    pen.fillText(`${whole.toString(16).padStart(8, "0")}`, SIZE - 48, 72);
  }
  return canvas;
}
export async function open() {
  const { doc } = app;
  if (!(await needText((d) => d.index.pages.some((page) => page?.length > 80)))) return;
  let labels = true;
  const canvas = el("canvas", { className: "play-dna-picture", role: "img", "aria-label": `A round picture made from the text of ${doc.name}` });
  const words = button("Words", async () => { labels = !labels; words.setAttribute("aria-pressed", labels); await draw(doc, canvas, { labels }); });
  words.setAttribute("aria-pressed", true);
  const layer = gameLayer({ title: "Document DNA", className: "play-dna", controls: [words, button("Copy", () => copyImage(canvas)), button("Save as a picture", () => canvas.toBlob((blob) => saveFile(blob, `${doc.baseName} DNA.png`)))] });
  layer.root.append(el("div", { className: "play-dna-body" }, canvas, el("p", { className: "note", textContent: "The rays are the text from start to end, clockwise. The dots are its most frequent words, tied to every place where they stand. The outer ring has a bar for each page." })));
  await document.fonts.ready;
  await draw(doc, canvas, { labels });
  if (!reduced()) canvas.animate([{ transform: "rotate(-14deg) scale(.86)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 900, easing: "cubic-bezier(.2,.8,.2,1)" });
}
