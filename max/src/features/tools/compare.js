/* Two PDFs side by side, with the differences marked. */
import { app, clamp, debounce, el, formBox, iconButton, loadPdf, overlay, plural, renderPage, toast, working } from "../../core/api.js";
import { diff, pair } from "./diff.js";
import { blobBytes, breathe, openForEdit, pickPdfs } from "./engine.js";

/** The words of a page with their boxes, in points from the top left: [{ word, box: [x, y, w, h] }] */
async function wordsOf(pdf, n) {
  const page = await pdf.getPage(n), port = page.getViewport({ scale: 1 }), { items } = await page.getTextContent();
  const pen = (wordsOf.pen ??= el("canvas").getContext("2d"));
  const words = [];
  let open = false; // a word can go on in the next piece
  for (const item of items) {
    if (item.str === undefined) continue;
    const m = item.transform, size = Math.hypot(m[2], m[3]) || 1, along = Math.hypot(m[0], m[1]) || 1;
    pen.font = "20px sans-serif";
    const all = pen.measureText(item.str).width || 1;
    for (const match of item.str.matchAll(/\S+/g)) {
      const from = (pen.measureText(item.str.slice(0, match.index)).width / all) * item.width, to = (pen.measureText(item.str.slice(0, match.index + match[0].length)).width / all) * item.width;
      const ux = m[0] / along, uy = m[1] / along, corner = (d, up) => port.convertToViewportPoint(m[4] + ux * d - uy * up, m[5] + uy * d + ux * up);
      const points = [corner(from, -size * 0.22), corner(to, -size * 0.22), corner(from, size * 0.8), corner(to, size * 0.8)], xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
      const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
      if (open && match.index === 0 && words.length && Math.abs(words.at(-1).box[1] - box[1]) < size / 2 && box[0] - (words.at(-1).box[0] + words.at(-1).box[2]) < size * 0.15) { const last = words.at(-1); last.word += match[0]; last.box[2] = box[0] + box[2] - last.box[0]; } else words.push({ word: match[0], box });
    }
    open = !item.hasEOL && !/\s$/.test(item.str) && item.str !== "";
  }
  return words;
}
/** Compares two PDF.js documents: [{ a, b, gone: [boxes], added: [boxes], same }] per pair of pages. */
export async function compareText(one, two, step = () => {}, signal = null) {
  const read = async (pdf, from) => { const pages = []; for (let n = 1; n <= pdf.numPages; n++) { pages.push(await wordsOf(pdf, n)); if (n % 20 === 0) { step(from + (n / pdf.numPages) * 0.45, "Reading…"); await breathe(); signal?.throwIfAborted(); } } return pages; };
  const a = await read(one, 0), b = await read(two, 0.45);
  const plain = (pages) => pages.map((words) => words.map((w) => w.word));
  const wa = plain(a), wb = plain(b);
  return pair(wa, wb).map(([i, j]) => {
    if (i === null) return { a: null, b: j + 1, gone: [], added: b[j].map((w) => w.box), changes: 1 };
    if (j === null) return { a: i + 1, b: null, gone: a[i].map((w) => w.box), added: [], changes: 1 };
    const steps = diff(wa[i], wb[j]) ?? [["gone", 0, wa[i].length, 0, 0], ["new", 0, 0, 0, wb[j].length]];
    const gone = [], added = [];
    let changes = 0, before = "same";
    for (const [type, a0, a1, b0, b1] of steps) { if (type !== "same" && before === "same") changes++; before = type; if (type === "gone") gone.push(...a[i].slice(a0, a1).map((w) => w.box)); if (type === "new") added.push(...b[j].slice(b0, b1).map((w) => w.box)); }
    return { a: i + 1, b: j + 1, gone, added, changes };
  });
}
/** The dots that differ between two pictures of a page: { canvas, share }. */
export function comparePixels(one, two) {
  const width = Math.max(one.width, two.width), height = Math.max(one.height, two.height);
  const data = [one, two].map((source) => { const canvas = el("canvas", { width, height }), pen = canvas.getContext("2d", { willReadFrequently: true }); pen.fillStyle = "#fff"; pen.fillRect(0, 0, width, height); pen.drawImage(source, 0, 0); return pen.getImageData(0, 0, width, height); });
  const canvas = el("canvas", { width, height }), out = new ImageData(width, height), [a, b] = data.map((d) => d.data), o = out.data;
  let count = 0;
  const gray = (d, i) => d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
  for (let i = 0; i < o.length; i += 4) {
    const ga = gray(a, i), gb = gray(b, i), far = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    o[i + 3] = 255;
    if (far > 40) { count++; const lighter = gb > ga; o[i] = lighter ? 220 : 0; o[i + 1] = lighter ? 40 : 110; o[i + 2] = lighter ? 40 : 220; } else o[i] = o[i + 1] = o[i + 2] = 205 + ((ga + gb) / 2) * 0.196;
  }
  canvas.getContext("2d").putImageData(out, 0, 0);
  return { canvas, share: count / (width * height) };
}

export async function compare() {
  const { doc } = app, others = [...app.docs.values()].filter((other) => other !== doc);
  const v = await formBox({ title: "Compare two PDFs", submit: "Compare", intro: `The open file, “${doc.name}”, counts as the old one.`, fields: [{ name: "from", label: "Compare with", type: "select", options: [...others.map((other) => [other.id, other.name]), ["", "Another file…"]] }] });
  if (!v) return;
  let other = others.find((item) => item.id === v.from), mine = null;
  if (!other) {
    const [file] = await pickPdfs(false);
    if (!file) return;
    const bytes = await blobBytes(file), { password } = await openForEdit(bytes.slice(), file.name);
    mine = await loadPdf(bytes, password !== undefined ? { password } : {});
    other = { name: file.name, pdf: mine };
  }
  const result = await working("Comparing…", (step, signal) => compareText(doc.pdf, other.pdf, step, signal)).catch((error) => { mine?.destroy(); throw error; });
  if (!result) return mine?.destroy();
  return showComparison(doc, other, result, () => mine?.destroy());
}
function showComparison(one, two, result, onClose) {
  let at = Math.max(0, result.findIndex((item) => item.changes)), mode = "text", run = 0;
  const total = result.reduce((n, item) => n + item.changes, 0);
  const layer = overlay({ title: "Compare", className: "tools-compare", onClose: () => { resize.disconnect(); onClose(); }, onKey: (e) => { const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, PageDown: 1, PageUp: -1 }[e.key]; if (by) { e.preventDefault(); go(at + by); } else if (e.key.toLowerCase() === "n") next(1); else if (e.key.toLowerCase() === "p") next(-1); } });
  const where = el("span", { role: "status" }), info = el("span", { className: "note", role: "status" }), sides = el("div", { className: "tools-sides" });
  const list = el("div", { className: "tools-changes", role: "listbox", "aria-label": "Pages" }, ...result.map((item, i) => el("button", { role: "option", onclick: () => go(i) }, el("span", { textContent: item.a === null ? `New page ${item.b}` : item.b === null ? `Page ${item.a} is gone` : item.a === item.b ? `Page ${item.a}` : `Page ${item.a} → ${item.b}` }), item.changes > 0 && el("b", { textContent: item.changes }))));
  const seg = el("div", { className: "seg" }, ...[["text", "Words"], ["pixels", "Pixels"]].map(([id, label]) => el("button", { textContent: label, "aria-pressed": id === mode, onclick: (e) => { mode = id; for (const node of seg.children) node.setAttribute("aria-pressed", node === e.currentTarget); draw(); } })));
  const next = (by) => { for (let i = at + by; i >= 0 && i < result.length; i += by) if (result[i].changes) return go(i); toast(by > 0 ? "No more changes after this page." : "No changes before this page."); };
  layer.root.append(el("div", { className: "tools-bar" }, seg, iconButton("up", "Previous change (P)", () => next(-1)), iconButton("down", "Next change (N)", () => next(1)), where, info, el("span", { className: "tools-key" }, el("i", { className: "gone" }), "Only in the old file", el("i", { className: "added" }), "Only in the new file")), el("div", { className: "tools-both" }, list, sides));
  const go = (i) => { at = clamp(i, 0, result.length - 1); draw(); };
  async function draw() {
    const now = ++run, item = result[at];
    [...list.children].forEach((node, i) => node.setAttribute("aria-selected", i === at));
    list.children[at].scrollIntoView({ block: "nearest" });
    where.textContent = total ? `${plural(total, "change")} on ${plural(result.filter((other) => other.changes).length, "page")}` : "The words are the same in both files";
    info.textContent = "";
    const width = Math.max(200, Math.floor((sides.clientWidth - 48) / (mode === "pixels" ? 1 : 2))), ratio = Math.min(devicePixelRatio, 2);
    const picture = (source, n, w) => (n ? renderPage(source, n, { width: Math.round(w * ratio) }) : null);
    if (mode === "pixels") {
      if (!item.a || !item.b) { sides.replaceChildren(el("p", { className: "empty", textContent: "This page is only in one of the files." })); return; }
      const w = Math.min(width, 900), [a, b] = await Promise.all([picture(one, item.a, w), picture(two, item.b, w)]);
      if (now !== run) return;
      const { canvas, share } = comparePixels(a, b);
      canvas.style.width = `${w}px`;
      info.textContent = share ? `${share < 0.0001 ? "Less than 0.01" : (share * 100).toFixed(2)}% of this page looks different` : "This page looks the same";
      return sides.replaceChildren(el("figure", {}, el("figcaption", { textContent: "Red was taken away, blue was added" }), canvas));
    }
    const [a, b] = await Promise.all([picture(one, item.a, width), picture(two, item.b, width)]);
    if (now !== run) return;
    const side = async (source, n, canvas, boxes, kind) => {
      if (!canvas) return el("figure", {}, el("figcaption", { textContent: source.name }), el("p", { className: "empty", textContent: "This page is not in this file." }));
      const port = (await source.pdf.getPage(n)).getViewport({ scale: 1 });
      return el("figure", {}, el("figcaption", { textContent: `${source.name}, page ${n}` }), el("div", { className: "sheet", style: { width: `${width}px` } }, canvas, ...boxes.slice(0, 4000).map(([x, y, w, h]) => el("i", { className: kind, style: { left: `${(x / port.width) * 100}%`, top: `${(y / port.height) * 100}%`, width: `${(w / port.width) * 100}%`, height: `${(h / port.height) * 100}%` } }))));
    };
    const made = await Promise.all([side(one, item.a, a, item.gone, "gone"), side(two, item.b, b, item.added, "added")]);
    if (now === run) sides.replaceChildren(...made);
  }
  const resize = new ResizeObserver(debounce(draw, 120));
  resize.observe(sides);
  return layer;
}
