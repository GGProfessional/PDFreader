/* Presenting: one page fills the screen. The pages around it are drawn before they are needed, so changing pages does not wait. */
import { app, clamp, el, iconButton, on, overlay, renderPage } from "../../core/api.js";

const HELP = [["→ Space", "Next page"], ["←", "Previous page"], ["L", "Laser pointer"], ["S", "Spotlight"], ["P", "Draw"], ["C", "Clear the drawing"], ["B / W", "Black or white screen"], ["G", "All pages"], ["N", "Next page preview"], ["T", "Start the time again"], ["F", "Full screen"], ["1-9, Enter", "Go to a page"], ["Esc", "Leave"]];

export function open() {
  const { doc, view } = app, { rotation = 0 } = { rotation: view.viewer.pagesRotation };
  let page = view.page, stroke = null, mode = "", digits = "", started = Date.now(), closed = false, hideTimer;
  const cache = new Map(), ink = new Map();
  const slide = el("div", { className: "rd-slide" }), draw = el("canvas", { className: "rd-slide-ink" });
  const laser = el("div", { className: "rd-laser", hidden: true }), spot = el("div", { className: "rd-spot", hidden: true }), blank = el("div", { className: "rd-blank", hidden: true });
  const count = el("output"), time = el("output", { title: "Time" }), grid = el("div", { className: "rd-slides", hidden: true }), next = el("div", { className: "rd-next", hidden: true });
  const layer = overlay({ title: "Presentation", className: "rd-present", bare: true, onKey, onClose() {
    closed = true;
    leave();
    clearInterval(clock);
    clearTimeout(hideTimer);
    document.removeEventListener("fullscreenchange", onFull);
    removeEventListener("resize", onResize);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (!view.closed) view.goTo(page);
  } });
  const close = () => layer.close();
  const leave = on("tab-change", close); // a file that was opened from outside
  const tool = (name, icon, label) => iconButton(icon, label, () => setMode(name), { dataset: { mode: name } });
  const bar = el("div", { className: "rd-bar", role: "toolbar", "aria-label": "Presentation" }, iconButton("left", "Previous page (←)", () => go(page - 1)), count, iconButton("right", "Next page (→)", () => go(page + 1)),
    tool("laser", "rd-laser", "Laser pointer (L)"), tool("spot", "rd-spot", "Spotlight (S)"), tool("pen", "pen", "Draw (P)"), iconButton("trash", "Clear the drawing (C)", clear), iconButton("pages", "All pages (G)", overview), iconButton("rd-present", "Next page preview (N)", preview), time, iconButton("keyboard", "Keys (?)", help), iconButton("close", "Leave (Esc)", close));
  const keys = el("dl", { className: "rd-keys", hidden: true }, ...HELP.flatMap(([key, text]) => [el("dt", { textContent: key }), el("dd", { textContent: text })]));
  layer.root.append(slide, spot, laser, blank, next, grid, keys, bar);

  const clock = setInterval(showTime, 1000);
  function showTime() { const s = Math.floor((Date.now() - started) / 1000); time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
  function picture(n) {
    if (n < 1 || n > doc.pages) return null;
    if (!cache.has(n)) { cache.set(n, (async () => {
      const paper = await doc.pdf.getPage(n), size = paper.getViewport({ scale: 1, rotation: (paper.rotate + rotation) % 360 });
      const k = Math.min(innerWidth / size.width, innerHeight / size.height);
      const canvas = await renderPage(doc, n, { scale: k * Math.min(devicePixelRatio || 1, 2), rotation });
      canvas.style.cssText = `width:${Math.round(size.width * k)}px;height:${Math.round(size.height * k)}px`;
      return canvas;
    })()); cache.get(n).catch(() => {}); } // the PDF may close while a page is being drawn
    return cache.get(n);
  }
  async function show() {
    const wanted = page;
    count.textContent = `${page} / ${doc.pages}`;
    const canvas = await picture(page).catch(() => null);
    if (closed || wanted !== page) return;
    if (!canvas) { cache.delete(page); slide.replaceChildren(el("p", { textContent: "This page could not be drawn." })); return; }
    slide.replaceChildren(canvas, draw);
    const box = canvas.getBoundingClientRect();
    Object.assign(draw, { width: box.width, height: box.height });
    Object.assign(draw.style, { width: `${box.width}px`, height: `${box.height}px` });
    redraw();
    if (!next.hidden) fillNext();
    for (const n of [page + 1, page - 1, page + 2]) { await picture(n)?.catch(() => cache.delete(n)); if (closed || wanted !== page) return; }
    for (const n of cache.keys()) if (Math.abs(n - page) > 4) cache.delete(n);
  }
  function go(n) { blank.hidden = grid.hidden = true; stroke = null; page = clamp(n, 1, doc.pages); show(); }

  /* Drawing: kept per page while the presentation runs, in parts of the page size. */
  const redraw = () => {
    const c = draw.getContext("2d");
    c.clearRect(0, 0, draw.width, draw.height);
    Object.assign(c, { lineWidth: 4, lineCap: "round", lineJoin: "round", strokeStyle: "#e5281a" });
    for (const line of ink.get(page) ?? []) { c.beginPath(); line.forEach(([x, y], i) => c[i ? "lineTo" : "moveTo"](x * draw.width, y * draw.height)); if (line.length === 1) c.lineTo(line[0][0] * draw.width + 0.1, line[0][1] * draw.height); c.stroke(); }
  };
  function clear() { ink.delete(page); redraw(); }
  function setMode(name) {
    mode = mode === name ? "" : name;
    layer.root.dataset.mode = mode;
    for (const button of bar.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", button.dataset.mode === mode);
    laser.hidden = mode !== "laser";
    spot.hidden = mode !== "spot";
  }
  const at = (e) => { const box = draw.getBoundingClientRect(); return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height]; };
  layer.root.onpointermove = (e) => {
    layer.root.classList.remove("idle");
    clearTimeout(hideTimer);
    if (!bar.contains(e.target)) hideTimer = setTimeout(() => layer.root.classList.add("idle"), 2200);
    for (const node of [laser, spot]) { node.style.setProperty("--x", `${e.clientX}px`); node.style.setProperty("--y", `${e.clientY}px`); }
    if (stroke) { stroke.push(at(e)); redraw(); }
  };
  slide.onpointerdown = (e) => {
    if (e.button !== 0) return;
    if (mode !== "pen") return go(page + (e.clientX < innerWidth * 0.25 ? -1 : 1));
    slide.setPointerCapture(e.pointerId);
    stroke = [at(e)];
    if (!ink.has(page)) ink.set(page, []);
    ink.get(page).push(stroke);
    redraw();
  };
  slide.onpointerup = slide.onpointercancel = () => { stroke = null; };
  blank.onpointerdown = () => { blank.hidden = true; };
  let wheel = 0;
  layer.root.addEventListener("wheel", (e) => { if (!grid.hidden || Date.now() - wheel < 220) return; wheel = Date.now(); go(page + Math.sign(e.deltaY)); }, { passive: true });

  function setBlank(colour) { const same = !blank.hidden && blank.style.background === colour; blank.hidden = same; blank.style.background = colour; }
  function overview() {
    grid.hidden = !grid.hidden;
    if (grid.hidden) return;
    if (!grid.firstChild) {
      const seen = new IntersectionObserver((entries) => { for (const { target, isIntersecting } of entries) if (isIntersecting) { seen.unobserve(target); renderPage(doc, target.page, { width: 260, rotation }).then((canvas) => target.prepend(canvas), () => {}); } }, { root: grid, rootMargin: "200px" });
      for (let n = 1; n <= doc.pages; n++) { const node = el("button", { "aria-label": `Page ${n}`, onclick: () => { grid.hidden = true; go(n); } }, el("b", { textContent: n })); node.page = n; grid.append(node); seen.observe(node); }
    }
    for (const node of grid.children) node.toggleAttribute("aria-current", node.page === page);
    grid.children[page - 1].scrollIntoView({ block: "center" });
    grid.children[page - 1].focus();
  }
  async function fillNext() { const n = page + 1; next.replaceChildren(el("small", { textContent: n > doc.pages ? "This is the last page" : `Next: page ${n}` })); if (n <= doc.pages) { const canvas = await renderPage(doc, n, { width: 300, rotation }); if (page + 1 === n) next.append(canvas); } }
  function preview() { next.hidden = !next.hidden; if (!next.hidden) fillNext(); }
  function help() { keys.hidden = !keys.hidden; }

  function onKey(e) {
    if (e.ctrlKey || e.altKey) return false;
    if (e.key === "Escape") {
      const open = [grid, keys, blank].find((node) => !node.hidden);
      if (open) open.hidden = true; else if (mode) setMode(mode); else return false;
      return true;
    }
    if (/^\d$/.test(e.key)) { digits += e.key; count.textContent = `Go to ${digits}`; return; }
    if (e.key === "Enter" && digits) { e.preventDefault(); const n = Number(digits); digits = ""; return go(n || page); }
    if (digits) { digits = ""; count.textContent = `${page} / ${doc.pages}`; }
    if (!grid.hidden && /^(Enter| |Tab|Arrow|Page|Home|End)/.test(e.key)) {
      const i = [...grid.children].indexOf(document.activeElement), from = i < 0 ? page - 1 : i;
      const to = { ArrowRight: from + 1, ArrowLeft: from - 1, ArrowDown: from + 5, ArrowUp: from - 5, PageDown: from + 15, PageUp: from - 15, Home: 0, End: doc.pages - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); grid.children[clamp(to, 0, doc.pages - 1)].focus(); }
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && bar.contains(e.target)) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const act = { ArrowRight: () => go(page + 1), ArrowDown: () => go(page + 1), PageDown: () => go(page + 1), " ": () => go(page + (e.shiftKey ? -1 : 1)), Enter: () => go(page + 1), ArrowLeft: () => go(page - 1), ArrowUp: () => go(page - 1), PageUp: () => go(page - 1), Backspace: () => go(page - 1),
      Home: () => go(1), End: () => go(doc.pages), l: () => setMode("laser"), s: () => setMode("spot"), p: () => setMode("pen"), c: clear, b: () => setBlank("black"), w: () => setBlank("white"), g: overview, n: preview, "?": help,
      t: () => { started = Date.now(); showTime(); }, f: () => (document.fullscreenElement ? leaveFull() : enterFull()) }[key];
    if (act) { e.preventDefault(); act(); }
  }
  let staying = false; // leaving full screen with F must not end the presentation
  const leaveFull = () => { staying = true; document.exitFullscreen(); };
  const enterFull = () => document.documentElement.requestFullscreen?.().then(() => { if (closed && document.fullscreenElement) document.exitFullscreen(); }).catch(() => {});
  // After a click on a button the keys turn pages again, instead of pressing that button once more.
  bar.addEventListener("click", (e) => { if (e.detail && grid.hidden && !closed) layer.root.focus({ preventScroll: true }); });
  let was = false;
  function onFull() { if (was && !document.fullscreenElement && !staying) close(); staying = false; was = !!document.fullscreenElement; }
  let resizeTimer;
  function onResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (closed) return; cache.clear(); show(); }, 80); }
  was = !!document.fullscreenElement;
  document.addEventListener("fullscreenchange", onFull);
  addEventListener("resize", onResize);
  enterFull();
  showTime();
  show();
}
