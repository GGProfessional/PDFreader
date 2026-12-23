/* Moves the pages: one glide for each view, stopped as soon as something else scrolls it. */
import { calm } from "./util.js";

const running = new Map(); // box -> { stop }
const rest = new WeakMap(); // parts of a pixel that are still to be scrolled
export const moving = (box) => running.has(box);
export function halt(box) { for (const [key, job] of running) if (!box || key === box) { job.stopped = true; running.delete(key); } }

/** Scrolls by any amount at once; parts of a pixel are kept for the next call. */
export function nudge(box, dx, dy) {
  const left = rest.get(box) ?? [0, 0], x = dx + left[0], y = dy + left[1];
  rest.set(box, [x - Math.trunc(x), y - Math.trunc(y)]);
  if (Math.trunc(x) || Math.trunc(y)) box.scrollBy(Math.trunc(x), Math.trunc(y));
}
function run(box, job, step) {
  halt(box);
  running.set(box, job);
  Object.assign(job, { x: box.scrollLeft, y: box.scrollTop });
  let time = performance.now(), setX = job.x, setY = job.y;
  const tick = (now) => {
    if (job.stopped) return;
    if (!box.isConnected || Math.abs(box.scrollLeft - setX) > 3 || Math.abs(box.scrollTop - setY) > 3) return halt(box); // something else scrolled, or the zoom changed
    const more = step(job, Math.min(50, Math.max(1, now - time)));
    time = now;
    box.scrollTo(job.x, job.y);
    setX = box.scrollLeft;
    setY = box.scrollTop;
    const stuck = Math.abs(setX - job.x) > 1.5 && Math.abs(setY - job.y) > 1.5;
    if (!more || stuck) return halt(box);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const limit = (n, max) => Math.min(Math.max(0, max), Math.max(0, n));
/** Glides to a place further on. Calls add up. ms: how slowly it settles. */
export function glide(box, dx, dy, ms = 90) {
  const now = running.get(box), old = now?.kind === "glide" ? now : null;
  const tx = limit((old?.tx ?? box.scrollLeft) + dx, box.scrollWidth - box.clientWidth), ty = limit((old?.ty ?? box.scrollTop) + dy, box.scrollHeight - box.clientHeight);
  if (calm()) return box.scrollTo(tx, ty);
  if (old) return void Object.assign(old, { tx, ty, ms });
  run(box, { kind: "glide", tx, ty, ms }, (job, dt) => {
    const k = 1 - Math.exp(-dt / job.ms);
    job.x += (job.tx - job.x) * k;
    job.y += (job.ty - job.y) * k;
    if (Math.abs(job.tx - job.x) > 0.6 || Math.abs(job.ty - job.y) > 0.6) return true;
    job.x = job.tx;
    job.y = job.ty;
    return false;
  });
}
/** Lets go of the page at a speed (pixels a millisecond). */
export function fling(box, vx, vy) {
  if (calm() || Math.hypot(vx, vy) < 0.08) return;
  run(box, { kind: "fling", vx, vy }, (job, dt) => {
    const slower = Math.exp(-dt / 340);
    job.x = limit(job.x + job.vx * dt, box.scrollWidth - box.clientWidth);
    job.y = limit(job.y + job.vy * dt, box.scrollHeight - box.clientHeight);
    job.vx *= slower;
    job.vy *= slower;
    return Math.hypot(job.vx, job.vy) > 0.02;
  });
}
