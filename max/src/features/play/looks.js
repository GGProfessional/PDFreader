/* Looks: layers above the pages that change how they look. They only cover the pages; the file stays as it is, and clicks go through. */
import { $, app, el, emit, overlayOpen } from "../../core/api.js";
import { loop, reduced, rng } from "./util.js";

let layers = [], stop = null, nap;
const sheet = (name, style = {}) => el("div", { className: `play-look play-look-${name}`, "aria-hidden": "true", style });
/** A canvas over the pages. draw(pen, width, height, dt, time); fps limits how often. */
function moving(name, draw, { fps = 60, scale = 1, blend = "normal" } = {}) {
  const canvas = el("canvas", { className: `play-look play-look-${name}`, "aria-hidden": "true", style: { mixBlendMode: blend } });
  const pen = canvas.getContext("2d");
  let wait = 0, w = 0, h = 0;
  const frame = (dt, time) => {
    wait += dt;
    if (wait < 1 / fps - 0.004) return;
    const stage = $("stage");
    if (w !== stage.clientWidth || h !== stage.clientHeight) { w = stage.clientWidth; h = stage.clientHeight; canvas.width = Math.max(1, w * scale); canvas.height = Math.max(1, h * scale); }
    if (w) draw(pen, canvas.width, canvas.height, wait, time);
    wait = 0;
  };
  canvas.frame = frame;
  return canvas;
}
const invert = () => sheet("invert");

const LOOKS = {
  crt: () => [sheet("crt-tint"), moving("crt-noise", (pen, w, h, dt, time) => { pen.clearRect(0, 0, w, h); const y = ((time * 0.13) % 1.3) * h; const band = pen.createLinearGradient(0, y - h * 0.2, 0, y); band.addColorStop(0, "rgb(255 255 255 / 0)"); band.addColorStop(1, "rgb(255 255 255 / .10)"); pen.fillStyle = band; pen.fillRect(0, y - h * 0.2, w, h * 0.2); }, { fps: 30, scale: 0.25 }), sheet("crt-lines"), sheet("crt-glass")],
  matrix: () => {
    const text = [...(app.doc?.index.pages.slice(Math.max(0, app.view.page - 1), app.view.page + 4).join("") || "FOLIO").replace(/\s+/g, "")];
    const random = rng(4), size = 17;
    let drops = [];
    return [invert(), sheet("matrix-green"), moving("matrix", (pen, w, h, dt) => {
      const columns = Math.ceil(w / size);
      if (drops.length !== columns) { drops = Array.from({ length: columns }, () => ({ y: random() * -h, v: 90 + random() * 260, i: Math.floor(random() * text.length) })); pen.clearRect(0, 0, w, h); }
      pen.globalCompositeOperation = "destination-out";
      pen.fillStyle = `rgb(0 0 0 / ${Math.min(1, dt * 1.7)})`;
      pen.fillRect(0, 0, w, h);
      pen.globalCompositeOperation = "source-over";
      pen.font = `600 ${size - 2}px ui-monospace, Consolas, monospace`;
      drops.forEach((drop, column) => {
        const row = Math.floor(drop.y / size);
        drop.y += drop.v * dt;
        for (let r = row; r < Math.floor(drop.y / size); r++) { const letter = text[drop.i++ % text.length]; pen.fillStyle = "rgb(40 220 90 / .55)"; pen.fillText(letter, column * size, r * size); if (random() < 0.5) { pen.fillStyle = "rgb(200 255 215 / .75)"; pen.fillText(letter, column * size, r * size); } }
        if (drop.y > h + 60) { drop.y = random() * -200; drop.v = 90 + random() * 260; }
      });
    }, { fps: 30, blend: "screen" })];
  },
  vhs: () => {
    const started = Date.now(), random = rng(8);
    return [sheet("vhs-tint"), sheet("vhs-tear"), moving("vhs", (pen, w, h, dt, time) => {
      pen.clearRect(0, 0, w, h);
      for (let i = 0; i < 26; i++) { pen.fillStyle = `rgb(255 255 255 / ${random() * 0.5})`; pen.fillRect(random() * w, h - random() ** 2 * h * 0.12, 10 + random() * 70, 1); }
      if (random() < 0.12) { pen.fillStyle = "rgb(120 120 140 / .35)"; pen.fillRect(0, random() * h, w, 1 + random() * 3); }
      const s = Math.floor((Date.now() - started) / 1000), two = (n) => String(n).padStart(2, "0");
      pen.font = "700 25px ui-monospace, Consolas, monospace";
      for (const [dx, color] of [[-2, "rgb(255 0 80 / .8)"], [2, "rgb(0 220 255 / .8)"], [0, "#fff"]]) {
        pen.fillStyle = color;
        pen.shadowColor = "rgb(0 0 0 / .8)"; pen.shadowBlur = dx ? 0 : 5;
        if (Math.floor(time) % 2 === 0 || reduced()) pen.fillText("PLAY ►", 26 + dx, 46);
        pen.fillText(`SP  ${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`, 26 + dx, h - 30);
      }
      pen.shadowBlur = 0;
    }, { fps: 15 }), sheet("vhs-lines")];
  },
  blueprint: () => [invert(), sheet("blue"), sheet("blue-grid")],
  rainbow: () => [sheet("rainbow")],
  oldbook: () => [sheet("old-paper"), sheet("old-stains"), sheet("old-edge")],
  snow: () => {
    const random = rng(2);
    const flakes = Array.from({ length: 190 }, () => ({ x: random(), y: random(), r: 1.2 + random() ** 3 * 4.5, v: 0.03 + random() * 0.05, s: random() * 6 }));
    return [sheet("snow-cold"), moving("snow", (pen, w, h, dt, time) => {
      pen.clearRect(0, 0, w, h);
      for (const flake of flakes) {
        flake.y += flake.v * (0.6 + flake.r / 4) * dt;
        flake.x += Math.sin(time * 0.7 + flake.s) * 0.012 * dt + 0.004 * dt;
        if (flake.y > 1.02) { flake.y = -0.02; flake.x = random(); }
        const x = ((flake.x % 1) + 1) % 1 * w, y = flake.y * h;
        pen.fillStyle = "rgb(70 110 160 / .20)"; pen.beginPath(); pen.arc(x + 1, y + 1.5, flake.r + 0.8, 0, 7); pen.fill();
        pen.fillStyle = "rgb(255 255 255 / .96)"; pen.beginPath(); pen.arc(x, y, flake.r, 0, 7); pen.fill();
      }
    })];
  },
};
/** Shows one look, or none with null. */
export function showLook(id) {
  stop?.();
  clearTimeout(nap);
  stop = null;
  layers.forEach((node) => node.remove());
  layers = id ? LOOKS[id]() : [];
  $("stage").append(...layers);
  const frames = layers.filter((node) => node.frame);
  if (frames.length) {
    if (reduced()) for (const node of frames) for (let i = 0; i < (id === "matrix" ? 60 : 1); i++) node.frame(0.2, i * 0.2);
    else stop = loop((dt, time) => {
      if (!app.tab || overlayOpen()) { nap = setTimeout(() => stop?.wake(), 400); return false; } // nobody sees it
      for (const node of frames) node.frame(dt, time);
    });
  }
  emit("state-change");
}
