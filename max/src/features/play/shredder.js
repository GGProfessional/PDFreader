/* The page runs through a shredder. Only a picture is shredded. */
import { app, clamp, prefs } from "../../core/api.js";
import { button, fullCanvas, gameLayer, pagePicture, reduced, soundButton } from "./util.js";
import { crunch } from "./sound.js";

export async function open() {
  const { doc, view } = app;
  let page = view.page, picture = null, through = 0, running = false, back = false, strips = [], shake = 0, tick = 0;
  const go = button("Shred it", () => { if (running || !picture) return; layer.help(""); layer.wake(); if (through >= 1) { back = true; running = true; for (const strip of strips) strip.from = { ...strip }; joined = 0; } else running = true; });
  const other = button("Next page", () => load((page % doc.pages) + 1));
  const layer = gameLayer({ title: "Shredder", className: "play-shred", controls: [go, other, soundButton()], help: "Press Enter to shred this page. It is only for show: your file stays as it is.", onKey(e) { if ((e.key === "Enter" || e.key === " ") && !e.target.closest?.("button")) { e.preventDefault(); go.click(); } } });
  const canvas = fullCanvas(layer), pen = canvas.getContext("2d");
  const COUNT = 34;
  let joined = 0;
  async function load(n) {
    page = n;
    const made = await pagePicture(doc, n, 1000);
    if (layer.closed || page !== n) return;
    picture = made;
    through = 0; running = false; back = false;
    strips = Array.from({ length: COUNT }, (_, i) => ({ x: 0, y: 0, a: 0, vx: 0, vy: 0, va: 0, sway: i * 1.7 + Math.sin(i * 5) * 3, free: false, rest: false }));
    go.textContent = "Shred it";
    go.disabled = false;
    layer.wake();
  }
  /* The shadow of a strip is drawn once and then only copied. */
  const shade = document.createElement("canvas");
  let shadeKey = "";
  const shadow = (w, h) => { const key = `${w.toFixed(1)} ${h.toFixed(1)}`; if (key === shadeKey) return; shadeKey = key; shade.width = Math.ceil(w + 12); shade.height = Math.ceil(h + 12); const ink = shade.getContext("2d"); ink.shadowColor = "rgb(0 0 0 / .3)"; ink.shadowBlur = 5; ink.fillStyle = "#fff"; ink.fillRect(6, 6, w, h); };
  let frames = 0;
  layer.loop((dt, time) => {
    frames++;
    const { w, h, k } = canvas;
    pen.setTransform(k, 0, 0, k, 0, 0);
    pen.clearRect(0, 0, w, h);
    if (!picture) return false;
    const mouth = h * 0.47, tall = Math.min(h * 0.43, (w * 0.7 * picture.height) / picture.width), wide = (tall * picture.width) / picture.height, left = (w - wide) / 2, one = wide / COUNT;
    if (running && !back) {
      through = Math.min(1, through + (reduced() ? 1 : dt / 3.6));
      shake = through < 1 ? 1.3 : 0;
      tick -= dt;
      if (tick < 0 && through < 1) { tick = 0.045; if (prefs.get("play-game-sound", true)) crunch(0.7); }
      if (through >= 1) { running = false; go.textContent = "Put it together again"; for (const strip of strips) if (!strip.free) Object.assign(strip, { free: true, x: 0, y: 0, a: 0, vx: (Math.random() - 0.5) * 90, vy: Math.random() * 60, va: (Math.random() - 0.5) * 1.6 }); }
    }
    if (running && back) {
      joined = Math.min(1, joined + (reduced() ? 1 : dt / 1.1));
      const e = 1 - (1 - joined) ** 3;
      for (const strip of strips) for (const key of ["x", "y", "a"]) strip[key] = strip.from[key] * (1 - e);
      if (joined >= 1) { back = false; running = false; through = 0; for (const strip of strips) Object.assign(strip, { free: false, rest: false, down: false, x: 0, y: 0, a: 0 }); go.textContent = "Shred it"; }
    }
    /* Strips below the machine */
    const out = tall * through;
    if (through >= 1) shadow(one * 0.92, tall);
    if (through > 0) for (let i = 0; i < COUNT; i++) {
      const strip = strips[i], sx = (i * picture.width) / COUNT, sw = picture.width / COUNT;
      if (strip.free) {
        if (!back) {
          const floor = h - mouth - 14 - (i % 7) * 5;
          if (!strip.rest) { strip.vy += 520 * dt; if (!strip.down) strip.vx += Math.sin(time * 5 + strip.sway) * 60 * dt; strip.x += strip.vx * dt; strip.y += strip.vy * dt; strip.a += strip.va * dt; }
          const reach = Math.max(8, Math.abs(Math.cos(strip.a)) * tall * 0.5), lowest = strip.y + tall / 2 + reach;
          if (lowest > floor) { strip.down = true; strip.y -= lowest - floor; strip.vy *= -0.12; strip.va *= 0.9; const lean = Math.sign(strip.va || 1) * (Math.PI / 2 - 0.06 * (i % 5)); strip.a += (lean - strip.a) * Math.min(1, dt * 3.2); strip.vx *= 0.94; if (Math.abs(lean - strip.a) < 0.01 && Math.abs(strip.vx) < 1) strip.rest = true; }
        }
        pen.save();
        pen.translate(left + (i + 0.5) * one + strip.x, mouth + 12 + tall / 2 + strip.y);
        pen.rotate(strip.a);
        pen.drawImage(shade, -one * 0.46 - 6, -tall / 2 - 6);
        pen.drawImage(picture, sx, 0, sw, picture.height, -one * 0.46, -tall / 2, one * 0.92, tall);
        pen.restore();
        continue;
      }
      const slices = Math.max(1, Math.ceil(out / 12));
      for (let s = 0; s < slices; s++) { // each strip hangs and curls a little
        const from = (s / slices) * out, part = out / slices, deep = from / tall, curl = Math.sin(time * 2.4 + strip.sway + deep * 3) * deep * deep * 16;
        pen.drawImage(picture, sx, ((tall - out + from) / tall) * picture.height, sw, (part / tall) * picture.height + 1, left + i * one + curl + (one * 0.08) / 2, mouth + 12 + from, one * (0.92 - 0.25 * Math.abs(Math.sin(deep * 4 + strip.sway)) * deep), part + 0.6);
      }
    }
    /* The paper above */
    const dx = (Math.random() - 0.5) * shake;
    if (through < 1) { pen.save(); pen.shadowColor = "rgb(0 0 0 / .3)"; pen.shadowBlur = 18; pen.drawImage(picture, 0, 0, picture.width, picture.height * (1 - through), left + dx, mouth - tall + out - 4, wide, tall * (1 - through)); pen.restore(); }
    /* The machine */
    const mw = Math.max(wide + 90, 300), mx = (w - mw) / 2 + dx;
    pen.fillStyle = "#2a2b2e";
    pen.beginPath(); pen.roundRect(mx, mouth - 12, mw, 46, 10); pen.fill();
    pen.fillStyle = "#3a3c40";
    pen.beginPath(); pen.roundRect(mx, mouth - 12, mw, 15, [10, 10, 3, 3]); pen.fill();
    pen.fillStyle = "#0d0d0e";
    pen.beginPath(); pen.roundRect(left - 14 + dx, mouth - 7, wide + 28, 5, 2.5); pen.fill();
    pen.fillStyle = running && !back ? "#ff5b4a" : "#4cd07d";
    pen.beginPath(); pen.arc(mx + mw - 20, mouth + 18, 4, 0, 7); pen.fill();
    pen.fillStyle = "#8b8d92";
    pen.font = "600 11px 'Hanken Grotesk', sans-serif";
    pen.fillText("PAGE " + page, mx + 16, mouth + 22);
    return running || (through >= 1 && strips.some((strip) => !strip.rest));
  });
  layer.node.shredder = { state: () => ({ through: clamp(through, 0, 1), running, frames, free: strips.filter((strip) => strip.free).length, rests: strips.every((strip) => strip.rest) }) };
  await load(page);
}
