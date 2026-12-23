/* Things that follow the pointer: ruler, line focus, magnifier. And scrolling by itself. */
import { $, app, clamp, el, emit, getSetting, iconButton, on, overlayOpen, prefs, renderPage, ScrollMode, toast } from "../../core/api.js";

const stage = $("stage"), float = $("float");
let last = null;
const follow = new Set();
stage.addEventListener("pointermove", (e) => { last = e; for (const fn of follow) fn(e); }, { passive: true });

/* ---- Ruler and line focus */
let ruler = null;
function moveRuler(e = last) {
  if (!ruler) return;
  const box = stage.getBoundingClientRect(), height = getSetting("reading-ruler-height");
  const y = clamp((e?.clientY ?? box.top + box.height / 2) - box.top - height / 2, 0, box.height - height);
  ruler.style.setProperty("--y", `${y}px`);
  ruler.style.setProperty("--h", `${height}px`);
}
export function setRuler(kind) {
  ruler?.remove();
  ruler = null;
  follow.delete(moveRuler);
  if (!kind) return;
  ruler = el("div", { className: `rd-ruler rd-ruler-${kind}`, "aria-hidden": "true" });
  float.append(ruler);
  follow.add(moveRuler);
  moveRuler();
}
on("pref-change", ({ key }) => { if (key === "reading-ruler-height") moveRuler(); });

/* ---- Magnifier: the page is drawn once at a high scale, and the glass shows a part of it */
let glass = null;
const sharp = new Map(); // "doc page rotation scale" -> canvas or promise
function picture(view, page, scale) {
  const rotation = view.viewer.pagesRotation, key = `${view.doc.id} ${page} ${rotation} ${scale}`;
  if (!sharp.has(key)) {
    sharp.set(key, null);
    renderPage(view.doc, page, { scale, rotation }).then((canvas) => { sharp.set(key, canvas); if (sharp.size > 3) sharp.delete(sharp.keys().next().value); moveGlass(); }, () => sharp.delete(key));
  }
  return sharp.get(key);
}
function moveGlass(e = last) {
  if (!glass || !e) return;
  const view = e.target.closest?.(".view-box")?.view ?? app.view, point = view?.pointAt(e);
  glass.hidden = !point;
  stage.classList.toggle("rd-has-glass", !!point);
  if (!point) return;
  const box = stage.getBoundingClientRect(), size = 230, ratio = devicePixelRatio || 1, power = getSetting("reading-loupe-power");
  glass.style.left = `${e.clientX - box.left - size / 2}px`;
  glass.style.top = `${e.clientY - box.top - size / 2}px`;
  const canvas = glass.firstChild, context = canvas.getContext("2d");
  canvas.width = canvas.height = size * ratio;
  const { viewport, div } = point.pageView;
  const [vx, vy] = viewport.convertToViewportPoint(point.x, point.y);
  const fx = vx / viewport.width, fy = vy / viewport.height;
  const wanted = viewport.scale * power * ratio;
  const pixels = Math.max(viewport.width, viewport.height) / viewport.scale;
  const scale = Math.min(Math.round(wanted * 2) / 2 || 0.5, 7000 / pixels);
  const source = picture(view, point.page, scale) ?? div.querySelector(".canvasWrapper canvas");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (!source) return;
  const width = viewport.width * power * ratio, height = viewport.height * power * ratio;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, canvas.width / 2 - fx * width, canvas.height / 2 - fy * height, width, height);
}
export function setLoupe(on) {
  glass?.remove();
  glass = null;
  follow.delete(moveGlass);
  stage.classList.remove("rd-has-glass");
  if (!on) return sharp.clear();
  glass = el("div", { className: "rd-glass", hidden: true, "aria-hidden": "true" }, el("canvas"));
  float.append(glass);
  follow.add(moveGlass);
  moveGlass();
}
stage.addEventListener("pointerleave", () => { if (glass) glass.hidden = true; });
// The page can move below a pointer that rests.
let moved = 0;
for (const name of ["view-move", "tab-change", "page-render"]) on(name, () => { if (glass && last && !moved) moved = requestAnimationFrame(() => { moved = 0; if (!glass || glass.hidden && !stage.matches(":hover")) return; const { clientX, clientY } = last; moveGlass({ clientX, clientY, target: document.elementFromPoint(clientX, clientY) ?? stage }); }); });

/* ---- Auto-scroll */
let auto = null;
const speedText = () => `${prefs.get("reading-auto-speed", 30)}`;
function changeSpeed(by) { prefs.set("reading-auto-speed", clamp(prefs.get("reading-auto-speed", 30) + by, 5, 400)); if (auto) auto.label.textContent = speedText(); }
export function toggleAuto(state) {
  if (auto) { stopAuto(); return; }
  const label = el("output", { textContent: speedText(), title: "Pixels a second" });
  const pause = iconButton("rd-pause", "Pause (Space)", () => { auto.paused = !auto.paused; draw(); });
  const draw = () => { pause.title = auto.paused ? "Go on (Space)" : "Pause (Space)"; pause.setAttribute("aria-label", pause.title); pause.setAttribute("aria-pressed", auto.paused); };
  const bar = el("div", { className: "rd-bar", role: "toolbar", "aria-label": "Auto-scroll" }, pause, iconButton("minus", "Slower (−)", () => changeSpeed(-5)), label, iconButton("plus", "Faster (+)", () => changeSpeed(5)), iconButton("close", "Stop (Esc)", stopAuto));
  float.append(bar);
  auto = { bar, label, state, paused: false, draw, rest: 0, rested: 0, tab: app.tab, time: performance.now() };
  state.auto = true;
  const tick = (now) => {
    if (!auto) return;
    const { view } = app;
    if (view && !auto.paused && !document.hidden && !overlayOpen()) {
      auto.rest += (Math.min(200, now - auto.time) / 1000) * prefs.get("reading-auto-speed", 30);
      const whole = Math.trunc(auto.rest);
      if (whole) {
        auto.rest -= whole;
        const { box } = view, sideways = view.viewer.scrollMode === 1, before = sideways ? box.scrollLeft : box.scrollTop;
        sideways ? box.scrollBy(whole, 0) : box.scrollBy(0, whole);
        if ((sideways ? box.scrollLeft : box.scrollTop) === before) { // the end of the file, or of the page that is shown alone
          if (view.viewer.scrollMode !== ScrollMode.PAGE || view.page >= view.doc.pages) { stopAuto(); toast("That is the end of the file."); return; }
          auto.rested += whole;
          if (auto.rested >= Math.min(box.clientHeight, view.pageView(view.page).div.offsetHeight)) { auto.rested = 0; view.goTo(view.page + 1, null, { remember: false }); }
        } else auto.rested = 0;
      }
    }
    auto.time = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function stopAuto() {
  if (!auto) return;
  auto.bar.remove();
  auto.state.auto = false;
  auto = null;
  emit("state-change");
}
addEventListener("keydown", (e) => {
  if (!auto || e.ctrlKey || e.altKey || document.querySelector("dialog[open], .overlay") || e.target.closest?.("input, textarea, select, [contenteditable=true]")) return;
  const act = { " ": () => { auto.paused = !auto.paused; auto.draw(); }, "+": () => changeSpeed(5), "=": () => changeSpeed(5), "-": () => changeSpeed(-5), Escape: stopAuto }[e.key];
  if (!act || (e.key === " " && e.target.closest?.("button") && e.target.matches(":focus-visible"))) return;
  e.preventDefault();
  e.stopPropagation();
  act();
}, true);
on("tabs-change", () => { if (auto && app.tab !== auto.tab) stopAuto(); });
