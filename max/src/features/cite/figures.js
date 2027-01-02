/* Figures and tables: finds their captions, cuts out their pictures, and lists them. */
import { app, copyImage, el, emptyNote, iconButton, overlay, renderPage, toast, working } from "../../core/api.js";
import { bodyLines, pageLines } from "./lines.js";

const NUMBER = "(?:\\d{1,3}(?:[.-]\\d{1,3}){0,2}|[A-Z]{1,2}[.-]?\\d{1,3}(?:\\.\\d{1,3})?|[IVXL]{1,7})";
const KINDS = [["figure", "fig(?:ure|s|\\.)?|figures|abbildung|abb\\."], ["table", "tab(?:le|s|\\.|elle)?|tables"], ["scheme", "scheme|schema"], ["chart", "chart"], ["plate", "plate"], ["algorithm", "algorithm"], ["box", "box"]];
const WORDS = KINDS.map(([, words]) => words).join("|");
const CAPTION = new RegExp(`^\\s*(?:supplementary\\s+|extended data\\s+)?(${WORDS})\\s*(S?${NUMBER})(?=$|[\\s.:,;|)–—-])\\s*([.:|–—-]*)\\s*(.*)$`, "i");
export const MENTION = new RegExp(`(?<![\\p{L}\\d])(${WORDS})\\s*(S?${NUMBER})(?:\\s?\\(?[a-z]\\)?(?![\\p{L}\\d]))?`, "giu");
const kindOf = (word) => KINDS.find(([, words]) => new RegExp(`^(?:${words})$`, "i").test(word))?.[0] ?? "figure";
export const keyOf = (word, number) => `${kindOf(word)} ${number.toUpperCase()}`;
const known = new WeakMap();
/** Resolves with [{ key, kind, number, name, text, page, line }], one for each figure and table, in the order of the pages. */
export function figuresOf(doc) {
  if (!known.has(doc) || known.get(doc).index !== doc.index.pages) known.set(doc, { index: doc.index.pages, made: find(doc) });
  return known.get(doc).made;
}
async function find(doc) {
  await doc.index.ready;
  const best = new Map();
  const quick = new RegExp(`^[^\\S\\n]*(?:supplementary\\s+|extended data\\s+)?(?:${WORDS})\\s*S?${NUMBER}`, "im");
  for (let i = 0, until = performance.now() + 12; i < doc.index.pages.length; i++) {
    if (performance.now() > until) { await new Promise((next) => setTimeout(next)); until = performance.now() + 12; }
    if (!quick.test(doc.index.pages[i])) continue;
    const { lines } = await pageLines(doc, i + 1);
    lines.forEach((line, at) => {
      const match = CAPTION.exec(line.text);
      if (!match || !/^\p{Lu}/u.test(match[1])) return;
      const [, word, number, mark, rest] = match;
      if (/\.{4,}|(?:\. ){3,}|\s\d{1,4}$/.test(rest) && lines.filter((other) => CAPTION.test(other.text)).length > 4) return; // a list of figures
      const before = lines[at - 1], close = before && before.column === line.column && before.y - line.y < line.size * 1.7 && Math.abs(before.size - line.size) < 0.6;
      let fit = mark ? 4 : !rest ? 3 : /^\p{Lu}/u.test(rest) ? 2 : -4; // "Figure 3 shows ..." is a sentence
      if (/^(?:shows?|is|are|and|in|of|for|to|gives?|presents?|illustrates?|depicts?|we|the)\b/.test(rest)) fit -= 4;
      if (close) fit -= 1;
      if (/[,;)]/.test(mark) || /^[,;)]/.test(rest)) fit -= 5;
      if (fit < 1) return;
      const key = keyOf(word, number), old = best.get(key);
      if (old && old.fit >= fit) return;
      let text = rest;
      for (let k = at + 1, last = line; k < lines.length && k < at + 12 && lines[k].column === line.column && last.y - lines[k].y < line.size * 1.75 && Math.abs(lines[k].size - line.size) < 0.6 && !CAPTION.test(lines[k].text); last = lines[k++]) { text = /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(lines[k].text) ? text.slice(0, -1) + lines[k].text : /\p{L}-$/u.test(text) ? text + lines[k].text : `${text} ${lines[k].text}`; line.last = lines[k]; lines[k].caption = true; }
      const kind = kindOf(word);
      best.set(key, { key, kind, number, name: `${kind[0].toUpperCase()}${kind.slice(1)} ${number}`, text: text.trim().slice(0, 400), page: i + 1, line, fit });
    });
  }
  return [...best.values()].sort((a, b) => a.page - b.page || a.line.column - b.line.column || b.line.y - a.line.y);
}

/** Where the figure stands on its page: [left, bottom, right, top]. The space beside the caption that has no ordinary text. */
export async function areaOf(doc, { page, line, kind }) {
  const { width, height, base, columns } = await pageLines(doc, page), lines = await bodyLines(doc, page);
  const middle = base[0] + width / 2, last = line.last ?? line;
  const wide = columns === 1 || line.right > middle + 20 && line.x < middle - 20;
  const [left, right] = wide ? [base[0], base[0] + width] : line.column ? [middle, base[0] + width] : [base[0], middle];
  const mine = lines.filter((other) => other.x < right - 4 && other.right > left + 4 && other.text !== line.text);
  const long = (other) => other.right - other.x > (right - left) * 0.52 && (other.text.match(/\p{Ll}{2,}/gu)?.length ?? 0) > 5;
  const paragraph = (other) => long(other) && mine.some((next) => next !== other && long(next) && Math.abs(next.y - other.y) < other.size * 2.1 && Math.abs(next.size - other.size) < 0.6);
  const caption = (other) => CAPTION.test(other.text) && /[.:|]/.test(CAPTION.exec(other.text)[3]);
  const walls = mine.filter((other) => paragraph(other) || caption(other) || other.caption || other.size > line.size * 1.3 && other.text.length > 8 && other.x < left + (right - left) * 0.3);
  const above = Math.min(base[1] + height * 0.955, ...walls.filter((other) => other.y > line.y + line.size).map((other) => other.y - other.size * 0.35));
  const below = Math.max(base[1] + height * 0.045, ...walls.filter((other) => other.y < last.y - last.size * 0.5).map((other) => other.y + other.size * 1.1));
  const up = above - (line.y + line.size), down = last.y - below;
  const onTop = kind === "table" || kind === "algorithm" || kind === "box" ? down < 45 && up > down : up > 45 || up >= down; // tables usually have the caption first
  return onTop ? [left, last.y - last.size * 0.5, right, above] : [left, below, right, line.y + line.size * 1.15];
}
/** Cuts an area out of a page, without its empty edges. width: of the picture in pixels */
export async function picture(doc, page, area, width) {
  const k = Math.min(4, width / (area[2] - area[0]));
  const whole = await renderPage(doc, page, { scale: k });
  const paper = (await doc.pdf.getPage(page)).getViewport({ scale: k });
  const a = paper.convertToViewportPoint(area[0], area[1]), b = paper.convertToViewportPoint(area[2], area[3]);
  let x = Math.max(0, Math.floor(Math.min(a[0], b[0]))), y = Math.max(0, Math.floor(Math.min(a[1], b[1])));
  let w = Math.min(whole.width - x, Math.ceil(Math.abs(a[0] - b[0]))), h = Math.min(whole.height - y, Math.ceil(Math.abs(a[1] - b[1])));
  if (!(w > 2 && h > 2)) { x = y = 0; w = whole.width; h = whole.height; }
  const { data } = whole.getContext("2d", { willReadFrequently: true }).getImageData(x, y, w, h);
  const paperColour = [data[0], data[1], data[2]];
  let x1 = w, y1 = h, x2 = 0, y2 = 0;
  for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) { const i = (row * w + col) * 4; if (Math.abs(data[i] - paperColour[0]) + Math.abs(data[i + 1] - paperColour[1]) + Math.abs(data[i + 2] - paperColour[2]) > 40) { if (col < x1) x1 = col; if (col > x2) x2 = col; if (row < y1) y1 = row; if (row > y2) y2 = row; } }
  if (x2 <= x1 || y2 <= y1) { x1 = y1 = 0; x2 = w - 1; y2 = h - 1; }
  const edge = Math.round(6 * k);
  x1 = Math.max(0, x1 - edge); y1 = Math.max(0, y1 - edge); x2 = Math.min(w - 1, x2 + edge); y2 = Math.min(h - 1, y2 + edge);
  const part = el("canvas", { width: x2 - x1 + 1, height: y2 - y1 + 1 });
  part.getContext("2d").drawImage(whole, -x - x1, -y - y1);
  return part;
}
export const pictureOf = async (doc, figure, width) => picture(doc, figure.page, await areaOf(doc, figure), width);

/** The window with all figures and tables. */
export async function openFigures(doc = app.doc) {
  const figures = await working("Looking for figures and tables", (step, signal) => Promise.race([figuresOf(doc), new Promise((_, stop) => signal.addEventListener("abort", () => stop(signal.reason)))]));
  if (!figures) return;
  const layer = overlay({ title: "Figures and tables", className: "cite-figures", onClose: () => watch.disconnect() });
  const { view } = app;
  let queue = Promise.resolve();
  const watch = new IntersectionObserver((seen) => { for (const { target, isIntersecting } of seen) if (isIntersecting) { watch.unobserve(target); queue = queue.then(() => (target.isConnected && !doc.closed ? pictureOf(doc, target.figure, 520 * Math.min(devicePixelRatio, 1.5)).then((canvas) => { canvas.setAttribute("aria-hidden", "true"); target.replaceChildren(canvas); }) : null)).catch((error) => { if (!doc.closed) console.warn("No picture of this figure:", error); }); } }, { root: layer.root, rootMargin: "300px" });
  if (!figures.length) return void layer.root.append(emptyNote("No figures or tables found", "Folio Max looks for lines that begin with words such as “Figure 3” or “Table 2”. Scanned pages need their text recognized first."));
  const kinds = [...new Set(figures.map(({ kind }) => kind))];
  const grid = el("ul", { className: "cite-grid" });
  const show = (kind) => {
    for (const button of tabs.children) button.setAttribute("aria-pressed", button.kind === kind);
    grid.replaceChildren(...figures.filter((figure) => !kind || figure.kind === kind).map((figure) => {
      const frame = el("span", { className: "cite-frame" });
      frame.figure = figure;
      watch.observe(frame);
      return el("li", {}, el("button", { className: "cite-figure", onclick: () => { layer.close(); view.goTo(figure.page, { x: figure.line.x, y: figure.line.y + 200 }); } }, frame, el("span", {}, el("strong", { textContent: figure.name }), ` ${figure.text}`), el("small", { textContent: `Page ${figure.page}` })),
        iconButton("copy", `Copy ${figure.name} as a picture`, async () => { try { await copyImage(await pictureOf(doc, figure, 1600)); } catch (error) { console.warn(error); toast("The picture could not be copied."); } }));
    }));
  };
  const names = { figure: "Figures", table: "Tables", scheme: "Schemes", chart: "Charts", plate: "Plates", algorithm: "Algorithms", box: "Boxes" };
  const tab = (kind, label) => { const node = el("button", { textContent: label, onclick: () => show(kind) }); node.kind = kind; return node; };
  const tabs = el("div", { className: "seg", role: "group", "aria-label": "Show" }, tab(null, `All ${figures.length}`), ...(kinds.length > 1 ? kinds.map((kind) => tab(kind, `${names[kind]} ${figures.filter((figure) => figure.kind === kind).length}`)) : []));
  layer.root.append(el("div", { className: "cite-bar" }, tabs), grid);
  show(null);
}
