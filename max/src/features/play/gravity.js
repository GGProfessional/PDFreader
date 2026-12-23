/* The words of the page fall down. Every word is a stiff rod with round bumps; rods push each other apart. */
import { app, clamp, el } from "../../core/api.js";
import { blip, button, ease, fullCanvas, gameLayer, inkOf, loop, pagePicture, paperColor, reduced, soundButton, wordBoxes } from "./util.js";

export async function open() {
  const { doc, view } = app, n = view.page;
  let floating = false;
  const float = button("No gravity", () => { floating = !floating; float.setAttribute("aria-pressed", floating); if (floating) for (const word of words) push(word, (Math.random() - 0.5) * 3, -Math.random() * 3); release(0.4); });
  const layer = gameLayer({ title: "Gravity", className: "play-gravity", controls: [button("Shake", () => shake()), float, button("Put the words back", () => putBack()), soundButton()], onKey(e) {
    if (e.target.closest?.("button")) return;
    if (e.key === "s" || e.key === "S" || e.key === " ") { e.preventDefault(); shake(); }
    if (e.key === "g" || e.key === "G") float.click();
    if (e.key === "r" || e.key === "R" || e.key === "Enter") putBack();
  }, help: "Click the page to let its words fall. Pick them up and throw them." });
  let words = [], fell = false, time = 0, home = null, grabbed = null, ink = null, blank = null;
  const canvas = fullCanvas(layer), pen = canvas.getContext("2d");
  const size = (await doc.pdf.getPage(n)).getViewport({ scale: 1 });
  const height = canvas.h * 0.86, width = Math.min(canvas.w * 0.8, height * (size.width / size.height));
  const sheet = { x: 0, y: 0, w: width, h: width * (size.height / size.width) };
  const place = () => { const x = (canvas.w - sheet.w) / 2, y = Math.max(8, (canvas.h - sheet.h) * 0.35), dx = x - sheet.x, dy = y - sheet.y; sheet.x = x; sheet.y = y; for (const word of words) if (!word.free) { word.a.x += dx; word.b.x += dx; word.a.y += dy; word.b.y += dy; stop(word); } for (const word of words) { word.home.x += dx; word.home.y += dy; } };
  const stop = (word) => { for (const p of [word.a, word.b]) { p.px = p.x; p.py = p.y; } };
  place();
  const [boxes, picture] = await Promise.all([wordBoxes(doc, n, sheet.w), pagePicture(doc, n, sheet.w * canvas.k)]);
  if (layer.closed) return;
  ink = inkOf(picture);
  blank = picture; // the page without its words
  const wipe = blank.getContext("2d"), k = picture.width / sheet.w;
  words = boxes.words.slice(0, 900).map((box) => {
    const r = Math.max(2, box.h * 0.36), y = box.y + box.h * 0.55 + sheet.y, x = box.x + sheet.x, long = Math.max(0.5, box.w - 2 * r);
    const at = (px) => ({ x: px, y, px, py: y });
    const middle = { x: x + box.w / 2, y };
    return { box, r, long, a: at(middle.x - long / 2), b: at(middle.x + long / 2), home: { x: middle.x - long / 2, y }, bumps: Math.max(1, Math.min(9, Math.ceil(long / (r * 1.7)) + 1)), free: false };
  });
  for (const { box } of words) box.fill = paperColor(picture, box, k);
  const lift = (word) => { if (word.free) return; word.free = true; stop(word); wipe.fillStyle = word.box.fill; wipe.fillRect(word.box.x * k - 1, word.box.y * k - 1, word.box.w * k + 2, word.box.h * k + 2); };
  function push(word, x, y) { word.a.px -= x; word.b.px -= x * (0.6 + Math.random() * 0.8); word.a.py -= y; word.b.py -= y * (0.6 + Math.random() * 0.8); }
  function release(seconds = 1.3) {
    home = null;
    if (fell) return;
    fell = true;
    time = 0;
    for (const word of words) word.delay = reduced() ? 0 : (1 - word.box.y / sheet.h) * seconds + Math.random() * seconds * 0.5;
    blip(48, 0.5, 0.07, "keys");
  }
  function shake() { release(0.2); for (const word of words) if (word.free) push(word, (Math.random() - 0.5) * 16, -Math.random() * 15); blip(40, 0.3, 0.09, "bass"); }
  function putBack() {
    if (!fell) return;
    home = 0;
    grabbed = null;
    for (const word of words) word.start = [word.a.x, word.a.y, word.b.x, word.b.y];
    blip(72, 0.5, 0.05);
  }

  /* One step of the physics, 120 times a second */
  const cell = 26;
  function step(dt) {
    const g = floating ? 0 : 1500, h2 = dt * dt, W = canvas.w, H = canvas.h - 2;
    for (const word of words) {
      if (!word.free) { if (fell && time > word.delay) lift(word); else continue; }
      const drag = floating ? 0.9995 : 0.998;
      for (const p of [word.a, word.b]) { const vx = clamp((p.x - p.px) * drag, -22, 22), vy = clamp((p.y - p.py) * drag, -22, 22); p.px = p.x; p.py = p.y; p.x += vx; p.y += vy + g * h2; }
    }
    if (grabbed) { // the held point follows the pointer, the rest swings along
      const { word, t, x, y } = grabbed, wa = 1 - t, wb = t, m = wa * wa + wb * wb;
      const dx = (x - (word.a.x * wa + word.b.x * wb)) * 0.35, dy = (y - (word.a.y * wa + word.b.y * wb)) * 0.35;
      word.a.x += (dx * wa) / m; word.a.y += (dy * wa) / m; word.b.x += (dx * wb) / m; word.b.y += (dy * wb) / m;
    }
    const bumps = [];
    const grid = new Map();
    for (const word of words) if (word.free) for (let i = 0; i < word.bumps; i++) { const t = word.bumps === 1 ? 0.5 : i / (word.bumps - 1); bumps.push({ word, t, x: 0, y: 0 }); }
    for (let round = 0; round < 3; round++) {
      for (const word of words) if (word.free) {
        const { a, b } = word, dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 0.01, s = ((d - word.long) / d) * 0.5;
        a.x += dx * s; a.y += dy * s; b.x -= dx * s; b.y -= dy * s;
      }
      if (round === 0) { grid.clear(); bumps.forEach((bump) => { bump.x = bump.word.a.x + (bump.word.b.x - bump.word.a.x) * bump.t; bump.y = bump.word.a.y + (bump.word.b.y - bump.word.a.y) * bump.t; const key = Math.floor(bump.x / cell) * 4096 + Math.floor(bump.y / cell); const list = grid.get(key); if (list) list.push(bump); else grid.set(key, [bump]); }); }
      const move = ({ word, t }, x, y) => { const wa = 1 - t, wb = t, m = wa * wa + wb * wb; word.a.x += (x * wa) / m; word.a.y += (y * wa) / m; word.b.x += (x * wb) / m; word.b.y += (y * wb) / m; };
      const now = (bump) => { bump.x = bump.word.a.x + (bump.word.b.x - bump.word.a.x) * bump.t; bump.y = bump.word.a.y + (bump.word.b.y - bump.word.a.y) * bump.t; };
      for (const one of bumps) {
        now(one);
        const cx = Math.floor(one.x / cell), cy = Math.floor(one.y / cell);
        for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (const other of grid.get(gx * 4096 + gy) ?? []) {
          if (other.word === one.word || other.word.id < one.word.id) continue;
          const dx = other.x - one.x, dy = other.y - one.y, reach = one.word.r + other.word.r, d2 = dx * dx + dy * dy;
          if (d2 >= reach * reach || d2 === 0) continue;
          const d = Math.sqrt(d2), share = ((reach - d) / d) * 0.32;
          move(one, -dx * share, -dy * share);
          move(other, dx * share, dy * share);
        }
      }
      for (const bump of bumps) {
        now(bump);
        const { r } = bump.word;
        if (bump.y > H - r) { move(bump, 0, H - r - bump.y); if (round === 2) { const p = bump.t < 0.5 ? bump.word.a : bump.word.b; p.px += (p.x - p.px) * 0.3; } } // rubs on the floor
        if (bump.y < r) move(bump, 0, r - bump.y);
        if (bump.x < r) move(bump, r - bump.x, 0);
        if (bump.x > W - r) move(bump, W - r - bump.x, 0);
      }
    }
  }
  words.forEach((word, i) => { word.id = i; });

  const at = (e) => { const box = canvas.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
  const under = ([x, y]) => {
    let best = null, near = 14;
    for (const word of words) { if (!word.free) continue; const { a, b } = word, dx = b.x - a.x, dy = b.y - a.y, t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y) - word.r; if (d < near) { near = d; best = { word, t, x, y }; } }
    return best;
  };
  layer.listen(canvas, "pointerdown", (e) => { const point = at(e); grabbed = under(point); if (grabbed) canvas.setPointerCapture(e.pointerId); else release(); });
  layer.listen(canvas, "pointermove", (e) => { const [x, y] = at(e); if (grabbed) Object.assign(grabbed, { x, y }); else canvas.style.cursor = !fell ? "pointer" : under([x, y]) ? "grab" : ""; });
  for (const name of ["pointerup", "pointercancel"]) layer.listen(canvas, name, () => { grabbed = null; });
  layer.listen(window, "resize", place);
  let left = 0;
  layer.stop(loop((dt) => {
    time += dt;
    if (home !== null) {
      home = Math.min(1, home + dt / (reduced() ? 0.01 : 0.95));
      const e = ease(home);
      for (const word of words) {
        const goal = [word.home.x, word.home.y, word.home.x + word.long, word.home.y];
        // turn around the middle instead of shrinking through it
        const [ax, ay, bx, by] = word.start, from = Math.atan2(by - ay, bx - ax), angle = from * (1 - e), mx = ((ax + bx) / 2) * (1 - e) + ((goal[0] + goal[2]) / 2) * e, my = ((ay + by) / 2) * (1 - e) + goal[1] * e;
        const cx = (Math.cos(angle) * word.long) / 2, cy = (Math.sin(angle) * word.long) / 2;
        word.a.x = mx - cx; word.a.y = my - cy; word.b.x = mx + cx; word.b.y = my + cy;
        stop(word);
      }
      if (home >= 1) { home = null; fell = false; for (const word of words) word.free = false; }
    } else if (fell) {
      left = Math.min(left + dt, 1 / 24);
      const steps = words.length > 500 ? 1 / 75 : 1 / 100;
      const started = performance.now();
      while (left >= steps && performance.now() - started < 12) { step(steps); left -= steps; }
    }
    pen.setTransform(canvas.k, 0, 0, canvas.k, 0, 0);
    pen.clearRect(0, 0, canvas.w, canvas.h);
    pen.save();
    pen.shadowColor = "rgb(0 0 0 / .3)";
    pen.shadowBlur = 22;
    pen.fillStyle = "#fff";
    pen.fillRect(sheet.x, sheet.y, sheet.w, sheet.h);
    pen.restore();
    pen.drawImage(blank, sheet.x, sheet.y, sheet.w, sheet.h);
    for (const word of words) {
      if (!word.free) { if (home === null && fell) continue; if (!blank.wiped) continue; }
      const { a, b, box } = word, angle = Math.atan2(b.y - a.y, b.x - a.x), c = Math.cos(angle) * canvas.k, s = Math.sin(angle) * canvas.k;
      pen.setTransform(c, s, -s, c, ((a.x + b.x) / 2) * canvas.k, ((a.y + b.y) / 2) * canvas.k);
      if (grabbed?.word === word) { pen.globalAlpha = 0.25; pen.fillStyle = "#ffe45c"; pen.fillRect(-box.w / 2 - 3, -box.h / 2 - 3, box.w + 6, box.h + 6); pen.globalAlpha = 1; }
      pen.drawImage(ink, box.x * k, box.y * k, box.w * k, box.h * k, -box.w / 2, -box.h * 0.55, box.w, box.h);
    }
    pen.setTransform(1, 0, 0, 1, 0, 0);
    if (fell) blank.wiped = true;
  }));
  if (!words.length) layer.root.append(el("p", { className: "play-help", textContent: "This page has no words that could fall." }));
  layer.node.gravity = { release, shake, putBack, state: () => ({ words: words.length, free: words.filter((word) => word.free).length, lowest: Math.max(...words.map((word) => word.a.y)), height: canvas.h, broken: words.some((word) => !Number.isFinite(word.a.x + word.b.y)), stretched: Math.max(...words.map((word) => Math.abs(Math.hypot(word.b.x - word.a.x, word.b.y - word.a.y) - word.long))) }) };
}
