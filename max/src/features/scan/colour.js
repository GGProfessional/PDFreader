/* The colour picker: a loupe follows the pointer, a click takes the colour of the page. */
import { clearSelection, copyText, el, hidePop, prefs, setTool, showPop, tool } from "../../core/api.js";

const GRID = 11, CELL = 11;
const small = el("canvas", { width: GRID, height: GRID }), read = small.getContext("2d", { willReadFrequently: true });
const loupe = el("canvas", { width: GRID * CELL, height: GRID * CELL }), pen = loupe.getContext("2d");
const code = el("b"), chip = el("i");
const glass = el("div", { className: "scan-loupe", "aria-hidden": "true" }, loupe, el("span", {}, chip, code));
pen.imageSmoothingEnabled = false;

const hex = ([r, g, b]) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
/** Copies the picture around the pointer from the page as it is drawn, before any tint of the reader. */
function look(x, y, page) {
  read.fillStyle = "#fff";
  read.fillRect(0, 0, GRID, GRID);
  for (const canvas of page.div.querySelectorAll(".canvasWrapper canvas")) { // a sharper picture of the visible part comes last
    const box = canvas.getBoundingClientRect();
    if (!canvas.width || !box.width || x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
    const k = canvas.width / box.width;
    read.drawImage(canvas, Math.floor((x - box.left) * k) - (GRID - 1) / 2, Math.floor((y - box.top) * k) - (GRID - 1) / 2, GRID, GRID, 0, 0, GRID, GRID);
  }
  return [...read.getImageData((GRID - 1) / 2, (GRID - 1) / 2, 1, 1).data].slice(0, 3);
}
function follow(point, e) {
  const value = hex(look(e.clientX, e.clientY, point.pageView));
  pen.imageSmoothingEnabled = false;
  pen.drawImage(small, 0, 0, GRID, GRID, 0, 0, loupe.width, loupe.height);
  pen.strokeStyle = "#000"; pen.strokeRect((GRID - 1) / 2 * CELL - 0.5, (GRID - 1) / 2 * CELL - 0.5, CELL + 1, CELL + 1);
  pen.strokeStyle = "#fff"; pen.strokeRect((GRID - 1) / 2 * CELL + 0.5, (GRID - 1) / 2 * CELL + 0.5, CELL - 1, CELL - 1);
  code.textContent = value;
  chip.style.background = value;
  if (!glass.isConnected) document.body.append(glass);
  glass.style.left = `${e.clientX + 150 > innerWidth ? e.clientX - 145 : e.clientX + 20}px`;
  glass.style.top = `${e.clientY + 195 > innerHeight ? e.clientY - 165 : e.clientY + 20}px`;
}
function hsl([r, g, b]) {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return `hsl(${Math.round(h * 60)}, ${Math.round((d ? d / (1 - Math.abs(2 * l - 1)) : 0) * 100)}%, ${Math.round(l * 100)}%)`;
}
function show(rgb, at) {
  const value = hex(rgb);
  const recent = [value, ...prefs.get("scan-colours", []).filter((c) => c !== value && /^#[0-9A-F]{6}$/.test(c))].slice(0, 9);
  prefs.set("scan-colours", recent);
  const copy = (text) => el("button", { title: `Copy ${text}`, textContent: text, onclick: () => { hidePop(); copyText(text, `${text} copied`); } });
  showPop(at, [el("i", { className: "scan-chip", style: { background: value } }), copy(value), copy(`rgb(${rgb.join(", ")})`), copy(hsl(rgb)),
    recent.length > 1 && el("span", { className: "scan-recent", role: "group", "aria-label": "Last colours" }, ...recent.slice(1).map((c) => el("button", { className: "icon", title: `Copy ${c}`, "aria-label": `Copy ${c}`, onclick: () => { hidePop(); copyText(c, `${c} copied`); } }, el("i", { style: { background: c } }))))].filter(Boolean), "scan");
}
tool({
  id: "scan-colour", cursor: "crosshair", hover: follow, move: follow,
  down(point, e) { hidePop(); follow(point, e); },
  up(point, e) { show(look(e.clientX, e.clientY, point.pageView), new DOMRect(e.clientX - 1, e.clientY - 1, 2, 2)); },
  start() { clearSelection(); document.getElementById("views").addEventListener("pointerleave", leave); },
  stop() { glass.remove(); document.getElementById("views").removeEventListener("pointerleave", leave); },
});
function leave() { glass.remove(); }
export const start = () => setTool("scan-colour");
