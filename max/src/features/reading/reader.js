/* Reader view: only the text, set the way the person likes it. */
import { app, clamp, debounce, el, emit, iconButton, on, openMenu, overlay, prefs } from "../../core/api.js";
import { pageBlocks } from "./text.js";

const FONTS = { "Hanken Grotesk": "\"Hanken Grotesk\", sans-serif", Serif: "Georgia, Cambria, \"Times New Roman\", serif", Verdana: "Verdana, \"DejaVu Sans\", sans-serif", "Comic Sans": "\"Comic Sans MS\", \"Comic Neue\", cursive", Typewriter: "Consolas, \"Courier New\", monospace" };
const PAPERS = { Theme: null, White: ["#ffffff", "#1a1a18"], Sepia: ["#f3e4c6", "#3b2a14"], Mint: ["#dcebdc", "#12301a"], Peach: ["#fbe3d0", "#3b2314"], Dark: ["#171716", "#d9d6cd"], Black: ["#000000", "#b9b6ae"] };
const DEFAULTS = { font: "Serif", size: 19, width: 68, line: 1.6, letter: 0, word: 0, paper: "Theme", bionic: false, justify: false };
const PRESETS = { "Comfortable": DEFAULTS, "Easier with dyslexia": { ...DEFAULTS, font: "Verdana", size: 20, width: 58, line: 1.9, letter: 0.05, word: 0.18, paper: "Peach" }, "Dense": { ...DEFAULTS, size: 16, width: 82, line: 1.4 } };
const look = () => ({ ...DEFAULTS, ...prefs.get("reading-reader", {}) });

/** Bold beginnings of words guide the eye. */
function bionic(text) {
  return text.split(/(\p{L}+)/u).flatMap((part, i) => {
    if (i % 2 === 0) return part;
    const cut = part.length < 4 ? 1 : Math.ceil(part.length * 0.4);
    return [el("b", { textContent: part.slice(0, cut) }), part.slice(cut)];
  });
}
export function open() {
  const { doc, view } = app;
  const start = view.page;
  let current = start, ready = false;
  const column = el("article", { className: "rd-column", lang: doc.lang ?? "" });
  const layer = overlay({ title: doc.baseName, className: "rd-reader", onKey, onClose() { leave(); seen.disconnect(); if (!view.closed && current !== start) view.goTo(current); emit("state-change"); } });
  const { root } = layer, leave = on("tab-change", () => layer.close());
  root.append(column);

  const place = el("output", { className: "note" });
  const change = (values) => { prefs.set("reading-reader", { ...look(), ...values }); apply(); };
  const number = (key, step, low, high) => change({ [key]: Math.round(clamp(look()[key] + step, low, high) * 100) / 100 });
  const dressing = iconButton("settings", "Text settings", () => { box.hidden = !box.hidden; dressing.setAttribute("aria-pressed", !box.hidden); });
  const boldness = iconButton("text", "Bold beginnings of words (B)", () => { change({ bionic: !look().bionic }); drawBox(); });
  layer.node.querySelector("header h2").after(el("div", { className: "row rd-reader-tools" }, place, iconButton("minus", "Smaller text (−)", () => number("size", -1, 11, 44)), iconButton("plus", "Larger text (+)", () => number("size", 1, 11, 44)), boldness, dressing));

  const box = el("div", { className: "rd-look", hidden: true });
  layer.node.append(box);
  function drawBox() {
    const now = look();
    const select = (label, key, options) => { const input = el("select", { onchange: () => change({ [key]: input.value }) }, ...Object.keys(options).map((name) => el("option", { value: name, textContent: name, selected: now[key] === name }))); return el("label", { className: "field" }, el("span", { className: "label", textContent: label }), input); };
    const slider = (label, key, min, max, step) => { const input = el("input", { type: "range", min, max, step }); input.value = now[key]; input.oninput = () => change({ [key]: Number(input.value) }); return el("label", { className: "field range" }, el("span", { className: "label", textContent: label }), input); };
    const tick = (label, key) => { const input = el("input", { type: "checkbox", checked: now[key], onchange: () => change({ [key]: input.checked }) }); return el("label", { className: "field checkbox" }, el("span", { className: "label", textContent: label }), input); };
    const preset = el("button", { className: "button", textContent: "Ready-made settings", onclick: () => openMenu(preset, Object.entries(PRESETS).map(([name, values]) => [name, () => { change(values); drawBox(); }])) });
    box.replaceChildren(preset, select("Font", "font", FONTS), select("Paper", "paper", PAPERS), slider("Text size", "size", 11, 44, 1), slider("Column width", "width", 30, 120, 2), slider("Line height", "line", 1.1, 2.6, 0.05), slider("Letter spacing", "letter", 0, 0.2, 0.01), slider("Word spacing", "word", 0, 0.6, 0.02), tick("Straight right edge", "justify"), tick("Bold beginnings of words", "bionic"));
  }
  let wasBionic = null;
  function apply() {
    const now = look(), paper = PAPERS[now.paper];
    const keep = ready && [...column.children].find((node) => node.getBoundingClientRect().bottom > root.getBoundingClientRect().top + 60);
    const part = keep && (root.getBoundingClientRect().top - keep.getBoundingClientRect().top) / keep.offsetHeight;
    Object.assign(column.style, { fontFamily: FONTS[now.font], fontSize: `${now.size}px`, maxWidth: `${now.width}ch`, lineHeight: now.line, letterSpacing: `${now.letter}em`, wordSpacing: `${now.word}em`, textAlign: now.justify ? "justify" : "" });
    Object.assign(root.style, { background: paper?.[0] ?? "", color: paper?.[1] ?? "" });
    boldness.setAttribute("aria-pressed", now.bionic);
    if (wasBionic !== null && wasBionic !== now.bionic) for (const node of column.querySelectorAll("[data-block]")) node.replaceChildren(...(now.bionic ? bionic(node.textContent) : [node.textContent]));
    wasBionic = now.bionic;
    if (keep) root.scrollTop += keep.getBoundingClientRect().top - root.getBoundingClientRect().top + part * keep.offsetHeight;
  }
  /* A page is filled when it comes near. Until then it has about the height that its text will need. */
  async function fill(section) {
    if (section.filled) return;
    section.filled = true;
    const blocks = await pageBlocks(doc, section.page).catch(() => []);
    const now = look();
    const above = section.getBoundingClientRect().bottom <= root.getBoundingClientRect().top + 2, before = section.offsetHeight;
    section.style.minHeight = "";
    section.replaceChildren(el("small", { className: "rd-page-number", textContent: section.page }), ...(blocks.length ? blocks.map((block) => {
      const text = block.text.replace(/\s+/g, " ").trim();
      return el(block.type === "h1" ? "h2" : block.type === "h2" ? "h3" : "p", { dir: "auto", className: block.type === "li" ? "rd-item" : "", dataset: { block: "" } }, ...(now.bionic ? bionic(text) : [text]));
    }) : [el("p", { className: "note", textContent: "No text on this page. If it is a scan, text recognition can read it." })]));
    if (above) root.scrollTop += section.offsetHeight - before;
  }
  const seen = new IntersectionObserver((entries) => { for (const { target, isIntersecting } of entries) if (isIntersecting) { seen.unobserve(target); fill(target); } }, { root, rootMargin: "1200px 0px" });
  const sections = Array.from({ length: doc.pages }, (_, i) => { const node = el("section", { style: { minHeight: `${Math.max(120, (doc.index.pages[i]?.length ?? 1800) * 0.42)}px` } }); node.page = i + 1; return node; });
  column.append(...sections);
  drawBox();
  apply();
  const track = debounce(() => {
    const top = root.getBoundingClientRect().top + root.clientHeight / 3;
    let low = 0, high = sections.length - 1;
    while (low < high) { const mid = (low + high) >> 1; if (sections[mid].getBoundingClientRect().bottom < top) low = mid + 1; else high = mid; }
    current = low + 1;
    place.textContent = `Page ${current} of ${doc.pages}`;
  }, 60);
  const jump = async (n) => { const section = sections[clamp(n, 1, doc.pages) - 1]; await fill(section); section.scrollIntoView({ block: "start" }); track(); };
  root.addEventListener("scroll", track, { passive: true });
  jump(start).then(() => { ready = true; sections.forEach((section) => { if (!section.filled) seen.observe(section); }); });
  function onKey(e) {
    if (e.key === "Escape" && !box.hidden) { dressing.click(); return true; }
    if (e.ctrlKey || e.altKey || e.target.closest?.("input, select")) return false;
    const act = { "+": () => number("size", 1, 11, 44), "=": () => number("size", 1, 11, 44), "-": () => number("size", -1, 11, 44), b: () => boldness.click(), ArrowRight: () => jump(current + 1), ArrowLeft: () => jump(current - 1), Home: () => jump(1), End: () => jump(doc.pages) }[e.key];
    if (act) { e.preventDefault(); act(); }
    return false;
  }
}
