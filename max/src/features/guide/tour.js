/* The welcome: a small invitation that comes once, and a tour of six steps that points at the real places in the window. */
import { $, app, clamp, el, getCommand, iconButton, keysOf, on, prefs, runCommand } from "../../core/api.js";

export function invite() {
  if (document.querySelector(".guide-invite")) return;
  prefs.set("guide-invited", true); // even when it is ignored, it does not come back
  const button = (text, id, main) => el("button", { type: "button", className: `button${main ? " primary" : ""}`, textContent: text, onclick: () => { node.remove(); runCommand(id); } });
  const node = el("aside", { className: "guide-invite", "aria-label": "Welcome" }, iconButton("close", "No, thank you", () => node.remove()), el("strong", { textContent: "New here?" }), el("p", { textContent: "Take six short steps, or play with a sample first." }), el("div", { className: "row" }, button("Take the tour", "guide-tour", true), button("Open the sample PDF", "guide-sample")));
  $("work").append(node);
  const off = on("command", ({ id }) => { if (id === "guide-tour" || id === "guide-sample") { node.remove(); off(); } });
}

const key = (id, words) => { const name = getCommand(id) && keysOf(getCommand(id))[0]; return name ? words.replace("{key}", name) : ""; };
const STEPS = [
  { at: [".library-open", "#tab-add"], title: "Open a PDF", text: () => "Drop files anywhere in this window, or click here. The library remembers each one and the page where you left it." },
  { at: ["#ribbon-tabs"], title: "The tools, in groups", text: () => "Read, mark up, change files, study and play. Right-click a tool to pin it, or to change its shortcut." },
  { at: ["#rail"], title: "Panels at the side", text: () => (app.tab ? "Pages, contents, bookmarks, your highlights, search and notes. Click once to open one, and again to close it." : "Search and notes are always here. With a PDF open, its pages, contents, bookmarks and your highlights join them.") },
  { at: ["#palette-open"], title: "The quickest way to anything", text: () => `Type a few letters to find a command, a page or a file. ${key("palette", "{key} opens it from anywhere.")}` },
  { title: "Make it yours", text: () => `There are twelve themes. ${key("theme-next", "Press {key} at any time for the next one.")}`, buttons: [["Show the next theme", "theme-next"]] },
  { title: "Try it out", text: () => "The sample PDF has text, a table, a drawing, links and a form. Nothing you do to it can break anything.", buttons: [["Open the sample PDF", "guide-sample", true], ["Everything it can do", "guide-browse", true]] },
];
let running = null;
export function startTour() {
  running?.();
  const before = document.activeElement;
  let at = 0;
  const ring = el("div", { className: "guide-ring", "aria-hidden": "true" });
  const title = el("strong", { id: "guide-step-title" }), text = el("p"), more = el("div", { className: "row" }), steps = el("small");
  const back = el("button", { type: "button", className: "button", textContent: "Back", onclick: () => go(at - 1) }), next = el("button", { type: "button", className: "button primary", onclick: () => go(at + 1) });
  const card = el("div", { className: "guide-step", role: "dialog", "aria-labelledby": "guide-step-title" }, iconButton("close", "End the tour (Esc)", () => end()), el("div", { "aria-live": "polite" }, title, text), more, el("footer", {}, steps, back, next));
  const watch = new ResizeObserver(() => put());
  // Doing something large ends the tour; the panels, Ctrl+K and the themes may be tried on the way.
  const stops = [on("command", ({ id, quiet }) => { if (!quiet && !id.startsWith("theme-")) end(false); }), on("tab-change", () => put()), on("escape", () => end())];
  function end(refocus = true) {
    if (!running) return;
    running = null;
    watch.disconnect();
    stops.forEach((stop) => stop());
    ring.remove();
    card.remove();
    if (refocus && before?.isConnected) before.focus({ preventScroll: true });
  }
  function target() { for (const query of STEPS[at].at ?? []) { const box = document.querySelector(query)?.getBoundingClientRect(); if (box?.width && box.height) return box; } return null; }
  function put() {
    const box = target(), { offsetWidth: w, offsetHeight: h } = card;
    ring.classList.toggle("none", !box);
    if (!box) { Object.assign(card.style, { left: `${(innerWidth - w) / 2}px`, top: `${(innerHeight - h) / 2}px` }); Object.assign(ring.style, { left: "50%", top: "50%", width: "0px", height: "0px" }); return; }
    const top = Math.max(0, box.top - 4), bottom = Math.min(innerHeight, box.bottom + 4);
    Object.assign(ring.style, { left: `${box.left - 4}px`, top: `${top}px`, width: `${box.width + 8}px`, height: `${bottom - top}px` });
    const under = bottom + 12 + h < innerHeight - 8, tall = box.height > innerHeight / 2;
    const left = tall ? box.right + 18 : clamp(box.left, 12, innerWidth - w - 12);
    Object.assign(card.style, { left: `${left}px`, top: `${tall ? clamp(box.top + 24, 12, innerHeight - h - 12) : under ? bottom + 12 : Math.max(12, top - h - 12)}px` });
  }
  function go(n) {
    if (n >= STEPS.length) return end();
    at = clamp(n, 0, STEPS.length - 1);
    const step = STEPS[at];
    title.textContent = step.title;
    text.textContent = step.text();
    more.replaceChildren(...(step.buttons ?? []).map(([label, id, leave]) => el("button", { type: "button", className: "button", textContent: label, onclick: () => { if (leave) end(false); runCommand(id); } })));
    more.hidden = !step.buttons;
    steps.textContent = `${at + 1} of ${STEPS.length}`;
    back.hidden = !at;
    next.textContent = at === STEPS.length - 1 ? "Done" : "Next";
    put();
    next.focus({ preventScroll: true });
  }
  card.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return end(); }
    if (step) { e.preventDefault(); e.stopPropagation(); if (at + step >= 0 && at + step < STEPS.length) go(at + step); }
  };
  running = end;
  document.body.append(ring, card);
  watch.observe(document.body);
  watch.observe(card);
  go(0);
}
