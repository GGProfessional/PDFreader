/* A concept map: terms that stand in the same sentences are joined. Drag a term to move it, click it to find it. */
import { app, el, emptyNote, on, overlay } from "../../core/api.js";
import { engine, failed, prepare } from "./client.js";
import { searchFor } from "./common.js";

export async function openMap() {
  const { doc } = app;
  let frame = 0;
  const layer = overlay({ title: `Concept map of ${doc.baseName}`, className: "study-overlay", onClose: () => { cancelAnimationFrame(frame); watch?.disconnect(); quiet?.(); } });
  const root = el("div", { className: "study-map" }, el("p", { className: "note", textContent: "Reading the file…" }));
  let watch = null, quiet = null, data;
  layer.root.append(root);
  try { await prepare(doc); data = await engine(doc, "graph"); } catch (error) { layer.close(); return failed(error); }
  if (data.nodes.length < 3 || !data.edges.length) return root.replaceChildren(emptyNote("Not enough text", "This file has too few terms that belong together."));

  const canvas = el("canvas", { role: "img", "aria-label": "Map of terms. The same links are listed beside it." });
  const holder = el("div", { className: "study-map-box" }, canvas);
  const name = (i) => data.nodes[i].text;
  const find = (text) => { layer.close(); searchFor(text); };
  root.replaceChildren(holder, el("aside", {}, el("h3", { textContent: "Strongest links" }), el("p", { className: "note", textContent: "Terms that often share a sentence. Click one to find it, or drag it in the map to move it." }), el("ul", {}, ...data.edges.slice(0, 40).map((edge) => el("li", {}, el("button", { textContent: name(edge.a), onclick: () => find(name(edge.a)) }), " and ", el("button", { textContent: name(edge.b), onclick: () => find(name(edge.b)) }), el("small", { textContent: ` ${edge.n}×` }))))));

  const g = canvas.getContext("2d");
  const most = Math.max(...data.nodes.map((n) => n.count));
  const nodes = data.nodes.map((node, i) => { const angle = i * 2.4, r = 30 * Math.sqrt(i + 1); return { ...node, x: Math.cos(angle) * r, y: Math.sin(angle) * r, vx: 0, vy: 0, size: 12 + 9 * Math.sqrt(node.count / most) }; });
  const links = data.edges.map((edge) => ({ ...edge, a: nodes[edge.a], b: nodes[edge.b] }));
  let width = 0, height = 0, room = 100, heat = 1, held = null, over = null, moved = false, from = [0, 0], grip = [0, 0];
  const near = (node) => new Set(links.flatMap((l) => (l.a === node ? [l.b] : l.b === node ? [l.a] : [])));
  const measure = () => { for (const node of nodes) { g.font = `600 ${node.size}px "Hanken Grotesk", system-ui, sans-serif`; node.w = g.measureText(node.text).width / 2 + 9; node.h = node.size * 0.62 + 5; } };
  const inside = (node) => {
    const mx = Math.max(10, width / 2 - node.w - 8), my = Math.max(10, height / 2 - node.h - 8);
    node.x = Math.max(-mx, Math.min(mx, node.x)); node.y = Math.max(-my, Math.min(my, node.y));
  };
  function step() {
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      const dx = b.x - a.x || 0.1, dy = b.y - a.y || 0.1, d2 = dx * dx + dy * dy + 40, push = ((room * room * 0.55) / d2) * heat;
      const d = Math.sqrt(d2);
      a.vx -= (dx / d) * push; a.vy -= (dy / d) * push; b.vx += (dx / d) * push; b.vy += (dy / d) * push;
      const ox = a.w + b.w + 6 - Math.abs(dx), oy = a.h + b.h + 5 - Math.abs(dy); // labels must not cover each other
      if (ox > 0 && oy > 0) { if (ox < oy) { a.x -= (Math.sign(dx) * ox) / 4; b.x += (Math.sign(dx) * ox) / 4; } else { a.y -= (Math.sign(dy) * oy) / 4; b.y += (Math.sign(dy) * oy) / 4; } }
    }
    for (const { a, b, value } of links) { const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, pull = (d - room * 0.9) * 0.045 * (0.4 + value) * heat; a.vx += (dx / d) * pull; a.vy += (dy / d) * pull; b.vx -= (dx / d) * pull; b.vy -= (dy / d) * pull; }
    for (const node of nodes) {
      if (node === held || node.fixed) { node.vx = node.vy = 0; inside(node); continue; }
      node.vx -= node.x * 0.012 * heat; node.vy -= node.y * 0.012 * heat * (width / Math.max(height, 1));
      node.x += (node.vx *= 0.72); node.y += (node.vy *= 0.72);
      inside(node);
    }
    heat = Math.max(held ? 0.35 : 0, heat * 0.985);
  }
  function draw() {
    const style = getComputedStyle(document.documentElement), colour = (key) => style.getPropertyValue(`--${key}`).trim();
    const ratio = devicePixelRatio || 1;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
    g.translate(width / 2, height / 2);
    const focus = held ?? over, friends = focus && near(focus);
    for (const { a, b, value } of links) {
      const on = focus && (a === focus || b === focus);
      g.globalAlpha = focus ? (on ? 1 : 0.15) : 0.75;
      g.strokeStyle = on ? colour("accent") : colour("mute");
      g.lineWidth = 0.8 + value * 4;
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    }
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const node of nodes) {
      g.globalAlpha = !focus || node === focus || friends.has(node) ? 1 : 0.3;
      g.fillStyle = node === focus ? colour("accent") : colour("bar");
      g.strokeStyle = node === focus || friends?.has(node) ? colour("accent") : colour("line");
      g.lineWidth = 1.5;
      g.beginPath(); g.roundRect(node.x - node.w, node.y - node.h, node.w * 2, node.h * 2, 7); g.fill(); g.stroke();
      g.fillStyle = node === focus ? colour("on-accent") : colour("ink");
      g.font = `600 ${node.size}px "Hanken Grotesk", system-ui, sans-serif`;
      g.fillText(node.text, node.x, node.y + 1);
    }
    g.globalAlpha = 1;
  }
  const loop = () => { frame = 0; step(); draw(); if (heat > 0.02 || held) wake(); };
  const wake = () => { frame ||= requestAnimationFrame(loop); };
  const size = () => {
    width = holder.clientWidth; height = holder.clientHeight;
    room = Math.max(60, Math.min(190, Math.sqrt((width * height) / nodes.length) * 0.8));
    const ratio = devicePixelRatio || 1;
    canvas.width = width * ratio; canvas.height = height * ratio;
    measure();
    draw();
  };
  size();
  for (let i = 0; i < 260; i++) step(); // mostly settled before it is seen
  draw();
  watch = new ResizeObserver(() => { size(); heat = Math.max(heat, 0.2); wake(); });
  watch.observe(holder);
  quiet = on("theme-change", draw);
  const at = (e) => { const box = canvas.getBoundingClientRect(); return [e.clientX - box.left - width / 2, e.clientY - box.top - height / 2]; };
  const hit = ([x, y]) => nodes.findLast((n) => Math.abs(n.x - x) < n.w && Math.abs(n.y - y) < n.h) ?? null;
  canvas.onpointerdown = (e) => { if (e.button) return; const p = at(e); held = hit(p); moved = false; from = p; if (held) grip = [held.x - p[0], held.y - p[1]]; if (held) canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = (e) => {
    const p = at(e);
    if (held) { if (moved || Math.hypot(p[0] - from[0], p[1] - from[1]) > 4) { moved = true; canvas.style.cursor = "grabbing"; held.x = p[0] + grip[0]; held.y = p[1] + grip[1]; inside(held); heat = Math.max(heat, 0.35); wake(); } return; }
    const now = hit(p);
    if (now !== over) { over = now; canvas.style.cursor = now ? "pointer" : ""; draw(); }
  };
  canvas.onpointerup = () => { const node = held; held = null; if (!node) return; if (!moved) return find(node.text); node.fixed = true; canvas.style.cursor = "pointer"; wake(); }; // it stays where it was put
  canvas.onpointercancel = () => { held = null; wake(); };
  canvas.onpointerleave = () => { if (!held && over) { over = null; draw(); } };
}
