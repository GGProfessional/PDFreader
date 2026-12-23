/* A word cloud: the more often a word is used, the larger it is. Click a word to find it. */
import { app, el, emptyNote, on, overlay, saveFile, toast } from "../../core/api.js";
import { engine, failed, prepare } from "./client.js";
import { searchFor } from "./common.js";

const FAMILY = '"Hanken Grotesk", system-ui, sans-serif';
export async function openCloud() {
  const { doc } = app;
  const layer = overlay({ title: `Word cloud of ${doc.baseName}`, className: "study-overlay", onClose: () => stop?.() });
  let stop = null;
  const box = el("div", { className: "study-cloud" }, el("p", { className: "note", textContent: "Reading the file…" }));
  layer.root.append(box);
  let words;
  try { await prepare(doc); words = await engine(doc, "terms", { count: 90, single: true }); await document.fonts.load(`600 40px ${FAMILY}`); } catch (error) { layer.close(); return failed(error); }
  if (words.length < 3) return box.replaceChildren(emptyNote("Not enough text", "This file has too few words for a cloud."));

  const canvas = el("canvas", { role: "img", "aria-label": `Word cloud. Most used: ${words.slice(0, 8).map((w) => w.text).join(", ")}` });
  const buttons = el("div", { className: "study-cloud-words" });
  const holder = el("div", { className: "study-cloud-box" }, canvas, buttons);
  box.replaceChildren(holder, el("div", { className: "row study-bar" }, el("button", { className: "button", textContent: "Save as a picture", onclick: () => canvas.toBlob((blob) => { saveFile(blob, `${doc.baseName} word cloud.png`); toast("Picture made"); }) }), el("small", { textContent: "Click a word to find it in the file." })));
  const draw = () => {
    const width = holder.clientWidth, height = holder.clientHeight, ratio = Math.min(3, (devicePixelRatio || 1) * 1.5);
    if (!width || !height) return;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const g = canvas.getContext("2d");
    g.scale(ratio, ratio);
    const style = getComputedStyle(document.documentElement);
    const [desk, ink, mute, accent] = ["--desk", "--ink", "--mute", "--accent"].map((name) => style.getPropertyValue(name).trim());
    g.fillStyle = desk;
    g.fillRect(0, 0, width, height);
    g.textBaseline = "alphabetic";
    const most = words[0].count, least = words.at(-1).count;
    const placed = [];
    const large = Math.min(height / 4.2, width / 8), small = Math.max(11, large / 7);
    buttons.replaceChildren();
    for (const [i, { text, count }] of words.entries()) {
      let size = small + (large - small) * Math.pow((Math.sqrt(count) - Math.sqrt(least)) / (Math.sqrt(most) - Math.sqrt(least) || 1), 1.15) * (most === least ? 0.4 : 1);
      if (most - least < most * 0.3) size = small + (large - small) * Math.pow(1 - i / words.length, 1.6) * 0.8; // nearly equal counts: go by the order
      g.font = `600 ${size}px ${FAMILY}`;
      const w = g.measureText(text).width, up = size * 0.74, down = /[gjpqy]/.test(text) ? size * 0.2 : size * 0.03;
      const h = up + down;
      for (let t = 0; t < 2600; t++) { // out along a spiral, until there is room
        const angle = t * 0.21, r = t * 0.0011 * Math.min(width, height) * 0.6;
        const x = width / 2 + Math.cos(angle) * r * (width / height) - w / 2, y = height / 2 + Math.sin(angle) * r - h / 2;
        if (x < 8 || y < 8 || x + w > width - 8 || y + h > height - 8) continue;
        if (placed.some((b) => x < b.x + b.w + 6 && x + w + 6 > b.x && y < b.y + b.h + 4 && y + h + 4 > b.y)) continue;
        placed.push({ x, y, w, h });
        const box2 = { x, y, w, h };
        g.fillStyle = i % 5 === 3 ? mute : ink;
        if (i === 0) { g.fillStyle = accent; g.fillRect(x - 5, y - 4, w + 10, h + 8); g.fillStyle = style.getPropertyValue("--on-accent"); }
        g.fillText(text, x, y + up);
        buttons.append(el("button", { "aria-label": `${text}, ${count} times`, title: `${text}: ${count.toLocaleString("en")} times`, style: { left: `${box2.x - 3}px`, top: `${box2.y - 2}px`, width: `${w + 6}px`, height: `${h + 4}px` }, onclick: () => { layer.close(); searchFor(text); } }));
        break;
      }
    }
  };
  draw();
  const watch = new ResizeObserver(draw);
  watch.observe(holder);
  const quiet = on("theme-change", draw);
  stop = () => { watch.disconnect(); quiet(); };
}
