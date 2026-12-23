/* Plays how the pages were marked up, one annotation after the other, in the order in which they were made. */
import { $, app, clamp, el, emit, icon, iconButton, on, setTool, toast } from "../../core/api.js";
import { goodAnnotation } from "./versions.js";
import { boxOf, grow, show } from "./paint.js";

let now = null; // the running replay
const still = matchMedia("(prefers-reduced-motion: reduce)");
const lengthOf = (points) => points.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0);
/** How long an annotation takes to appear, in seconds. */
function timeOf(a) {
  if (a.strokes) return clamp(a.strokes.reduce((sum, stroke) => sum + lengthOf(stroke) / 420 + 0.06, 0), 0.3, 4);
  if (a.rects) return clamp(a.rects.reduce((sum, [x1, , x2]) => sum + Math.abs(x2 - x1), 0) / 620, 0.3, 2);
  if (a.points) return clamp(lengthOf(a.points) / 400, 0.35, 1.6);
  if (a.type === "text") return clamp((a.text?.length ?? 0) / 28, 0.4, 3);
  return 0.45;
}
/** The first part of a line, k of its length. */
function cut(points, k) {
  let left = lengthOf(points) * k;
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]], length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length >= left) { const t = length ? left / length : 1; out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, q[2]]); break; }
    left -= length;
    out.push(q);
  }
  return out;
}
/** An annotation when it is partly made; k runs from 0 to 1. */
export function partOf(a, k) {
  if (k >= 1) return a;
  if (a.strokes) {
    let left = a.strokes.reduce((sum, stroke) => sum + stroke.length, 0) * k;
    const strokes = [];
    for (const stroke of a.strokes) { if (left <= 0) break; strokes.push(stroke.slice(0, Math.max(1, Math.ceil(left)))); left -= stroke.length; }
    return { ...a, strokes: strokes.length ? strokes : [a.strokes[0].slice(0, 1)] };
  }
  if (a.rects) {
    let left = a.rects.reduce((sum, [x1, , x2]) => sum + Math.abs(x2 - x1), 0) * k;
    const rects = [];
    for (const [x1, y1, x2, y2] of a.rects) { if (left <= 0) break; rects.push([x1, y1, Math.min(x2, x1 + left), y2]); left -= Math.abs(x2 - x1); }
    return { ...a, rects: rects.length ? rects : [[...a.rects[0].slice(0, 2), a.rects[0][0] + 0.1, a.rects[0][3]]] };
  }
  if (a.points) return { ...a, points: cut(a.points, k), type: a.type === "measure" ? "line" : a.type, closed: false };
  if (a.type === "text") return { ...a, text: (a.text ?? "").slice(0, Math.ceil((a.text?.length ?? 0) * k)) };
  if (["rect", "ellipse"].includes(a.type)) { const [x1, y1, x2, y2] = a.rect; return { ...a, rect: [x1, y2 - (y2 - y1) * k, x1 + (x2 - x1) * k, y2] }; }
  return { ...a, opacity: (a.opacity ?? 1) * k };
}

export function startReplay(scope) {
  stopReplay();
  const { doc, view } = app;
  const all = doc.saved.annotations.filter(goodAnnotation), here = all.filter((a) => a.page === view.page);
  scope ??= here.length ? "page" : "all";
  const items = (scope === "page" ? here : all).map((a, i) => [a, i]).sort(([a, i], [b, j]) => (a.created ?? 0) - (b.created ?? 0) || i - j).map(([a]) => a);
  if (!items.length) return toast(all.length ? "Nothing is marked on this page." : "Nothing is marked in this PDF yet.");
  setTool(null);
  emit("timemachine-replay");
  let start = 0;
  const steps = items.map((a) => { const step = { a, start, time: timeOf(a) }; start += step.time + 0.18; return step; });
  const run = (now = { doc, view, items, steps, scope, total: start, at: 0, speed: 1, playing: true, done: -1, shown: null, frame: 0, last: performance.now(), place: view.page });

  /* The bar with the controls */
  const play = iconButton("timemachine-play", "Pause", () => (run.playing ? pause() : go()), { type: "button" });
  const slider = el("input", { type: "range", min: 0, max: 1000, step: 1, value: 0, "aria-label": "Place in the replay" });
  slider.oninput = () => { pause(); run.at = (slider.value / 1000) * run.total; frame(); };
  const text = el("output", { "aria-live": "off" });
  const speed = el("select", { "aria-label": "Speed" }, ...[0.5, 1, 2, 4, 8].map((n) => el("option", { value: n, textContent: `${n}×`, selected: n === 1 })));
  // A long history plays faster from the start, so that it takes about a minute.
  const lively = [1, 2, 4, 8].find((n) => run.total / n <= 60) ?? 8;
  speed.value = String((run.speed = lively));
  speed.onchange = () => { run.speed = Number(speed.value); };
  const seg = el("div", { className: "seg", role: "group", "aria-label": "What to replay" }, ...[["page", "This page"], ["all", "Whole PDF"]].map(([id, label]) => el("button", { type: "button", "aria-pressed": id === scope, disabled: id === "page" && !here.length && scope !== "page", textContent: label, onclick: () => { if (id !== now?.scope) startReplay(id); } })));
  run.bar = el("div", { id: "timemachine-replay", role: "group", "aria-label": "Replay" }, play, slider, text, speed, seg, iconButton("close", "End the replay (Esc)", stopReplay, { type: "button" }));
  run.bar.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); stopReplay(); view.focus(); } };
  $("float").append(run.bar);

  const label = (what) => { play.title = what; play.setAttribute("aria-label", what); play.replaceChildren(icon(what === "Pause" ? "timemachine-pause" : "timemachine-play")); };
  function pause() { run.playing = false; label("Play"); }
  function go() { if (run.at >= run.total) { run.at = 0; } run.playing = true; run.last = performance.now(); label("Pause"); cancelAnimationFrame(run.frame); run.frame = requestAnimationFrame(tick); }
  /** Paints the replay as it is at run.at. */
  function frame() {
    const done = steps.findLastIndex((step) => step.start + step.time <= run.at), step = steps[done + 1], going = step && step.start <= run.at ? step : null;
    if (done !== run.done) {
      // Only the page that changed is painted while it plays. After a jump, everything is.
      const page = done === run.done + 1 ? steps[done].a.page : null;
      run.done = done;
      show({ doc, items: items.slice(0, done + 1) }, page);
    }
    const target = going ?? (done < 0 ? steps[0] : null);
    if (target && run.shown !== target) { run.shown = target; follow(view, target.a); }
    grow(going ? partOf(going.a, still.matches ? 1 : (run.at - going.start) / going.time) : null);
    slider.value = String(Math.round((run.at / run.total) * 1000));
    text.textContent = `${Math.min(items.length, done + 1 + (going ? 1 : 0))} of ${items.length}`;
    slider.setAttribute("aria-valuetext", `${text.textContent} annotations`);
  }
  function tick(time) {
    if (now !== run || !run.playing) return;
    run.at = Math.min(run.total, run.at + (Math.max(0, time - run.last) / 1000) * run.speed);
    run.last = time;
    frame();
    if (run.at >= run.total) return pause();
    run.frame = requestAnimationFrame(tick);
  }
  show({ doc, items: [] });
  frame();
  go();
  play.focus({ preventScroll: true });
}
/** Goes to an annotation if it is not in view. */
function follow(view, a) {
  const [x1, y1, x2, y2] = boxOf(a), stage = view.box.getBoundingClientRect();
  if (view.pageView(a.page).div.querySelector(".canvasWrapper")) {
    const at = view.screenRect(a.page, [x1, y1, x2, y2]);
    if (at.top >= stage.top && at.bottom <= stage.bottom - 70) return;
  }
  view.goTo(a.page, { x: x1, y: y2 }, { remember: false });
}
export function stopReplay() {
  if (!now) return;
  cancelAnimationFrame(now.frame);
  now.bar.remove();
  now = null;
  show(null);
}
export const replaying = () => (now ? { at: now.at, total: now.total, done: now.done + 1, of: now.items.length, playing: now.playing } : null);
on("escape", stopReplay);
on("tab-change", stopReplay);
on("doc-close", ({ doc }) => { if (doc === now?.doc) stopReplay(); });
on("tool-change", (id) => { if (id) stopReplay(); });
on("saved-change", ({ doc, what }) => { if (doc === now?.doc && what === "annotations") { stopReplay(); } });
on("rotation-change", ({ tab }) => { if (tab.view === now?.view) stopReplay(); });
