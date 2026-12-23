/* Confetti, and what the secret keys do. */
import { el, on, toast } from "../../core/api.js";
import { loop, reduced, theme } from "./util.js";

let canvas = null, bits = [], stop = null;
const end = () => { if (!stop) return; stop(); stop = null; bits = []; canvas.remove(); canvas = null; };
for (const name of ["play-close", "tab-change"]) on(name, end);
/** Throws confetti over the whole window, with a message if there is a text. */
export function confetti(text) {
  if (text) toast(text);
  if (reduced()) return;
  if (!canvas) { canvas = el("canvas", { className: "play-confetti", "aria-hidden": "true" }); document.body.append(canvas); }
  const k = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
  canvas.width = W * k;
  canvas.height = H * k;
  const colors = [theme("accent"), "#ff5d5d", "#4cc38a", "#4c9dff", "#c77dff", "#ffb84c"];
  for (const side of [0, 1]) for (let i = 0; i < 90; i++) {
    const angle = -Math.PI / 2 + (side ? -1 : 1) * (0.15 + Math.random() * 0.65), speed = (0.75 + Math.random() * 0.75) * H * 1.15;
    bits.push({ x: side ? W + 5 : -5, y: H * 0.85, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, w: 6 + Math.random() * 6, h: 9 + Math.random() * 8, a: Math.random() * 6, va: (Math.random() - 0.5) * 12, f: Math.random() * 6, vf: 5 + Math.random() * 9, c: colors[i % colors.length], round: i % 5 === 0 });
  }
  if (stop) return;
  const pen = canvas.getContext("2d");
  stop = loop((dt) => {
    pen.setTransform(k, 0, 0, k, 0, 0);
    pen.clearRect(0, 0, innerWidth, innerHeight);
    for (const bit of bits) {
      bit.vx *= Math.exp(-1.7 * dt);
      bit.vy = bit.vy * Math.exp(-1.7 * dt) + 640 * dt;
      bit.x += (bit.vx + Math.sin(bit.f * 0.6) * 34) * dt;
      bit.y += bit.vy * dt;
      bit.a += bit.va * dt;
      bit.f += bit.vf * dt;
      pen.save();
      pen.translate(bit.x, bit.y);
      pen.rotate(bit.a);
      pen.scale(1, Math.cos(bit.f));
      pen.fillStyle = bit.c;
      if (bit.round) { pen.beginPath(); pen.arc(0, 0, bit.w / 2, 0, 7); pen.fill(); } else pen.fillRect(-bit.w / 2, -bit.h / 2, bit.w, bit.h);
      pen.restore();
    }
    bits = bits.filter((bit) => bit.y < innerHeight + 30);
    if (!bits.length) end();
  });
}
export function secret() {
  confetti("You know the old code. Extra lives for everyone.");
  import("./worm.js").then((worm) => worm.party());
  if (reduced()) return;
  const node = document.getElementById("app");
  node.animate([{ transform: "rotate(0) scale(1)" }, { transform: "rotate(180deg) scale(.55)", offset: 0.5 }, { transform: "rotate(360deg) scale(1)" }], { duration: 1500, easing: "cubic-bezier(.6,0,.3,1)" });
}
