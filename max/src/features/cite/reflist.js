/* The window with the entries of the reference list in a PDF, and the jump to one of them. */
import { app, copyText, el, emptyNote, iconButton, layer as pageLayer, overlay, plural, repaint, working } from "../../core/api.js";
import { referenceLists } from "./references.js";

let flash = null, timer;
pageLayer({ id: "cite-flash", order: -1, paint({ doc, page, viewport, root }) {
  if (flash?.doc !== doc || flash.entry.page !== page) return;
  const { rect } = flash.entry, [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]), [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]), percent = (n, all) => `${(n / all) * 100}%`;
  root.append(el("div", { className: "cite-flash", style: { left: percent(Math.min(x1, x2), viewport.width), top: percent(Math.min(y1, y2), viewport.height), width: percent(Math.abs(x2 - x1), viewport.width), height: percent(Math.abs(y2 - y1), viewport.height) } }));
} });
/** Goes to an entry and marks it for a moment. "Back" returns to the text. */
export function goToEntry(view, entry) {
  view.remember();
  view.goTo(entry.page, { x: entry.x, y: entry.y }, { remember: false });
  clearTimeout(timer);
  flash = { doc: view.doc, entry };
  repaint("cite-flash", view.doc, entry.page);
  timer = setTimeout(() => { flash = null; if (!view.closed) repaint("cite-flash", view.doc); }, 3500);
}
export async function openReferences(doc = app.doc) {
  const lists = await working("Reading the reference list", (step, signal) => Promise.race([referenceLists(doc), new Promise((_, stop) => signal.addEventListener("abort", () => stop(signal.reason)))]));
  if (!lists) return;
  const { view } = app, layer = overlay({ title: "References in this PDF", className: "cite-list" });
  if (!lists.length) return void layer.root.append(emptyNote("No reference list found", "Folio Max looks for a heading such as “References” or “Bibliography” with dated entries below it. Scanned pages need their text recognized first."));
  const entries = lists.flatMap((list) => list.entries), fold = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const rows = entries.map((entry) => {
    const node = el("li", { className: "cite-row" }, el("button", { className: "cite-entry", onclick: () => { layer.close(); goToEntry(view, entry); } }, entry.label && el("b", { textContent: entry.label }), el("span", { textContent: entry.text }), el("small", { textContent: `p. ${entry.page}` })), iconButton("copy", "Copy this reference", () => copyText(entry.text)));
    return { node, text: fold(`${entry.label} ${entry.text}`) };
  });
  const count = el("span", { role: "status", textContent: plural(entries.length, "reference") });
  const filter = el("input", { type: "search", placeholder: "Filter", "aria-label": "Filter the references", oninput: () => { const words = fold(filter.value).split(/\s+/).filter(Boolean); let n = 0; for (const { node, text } of rows) { node.hidden = !words.every((word) => text.includes(word)); n += !node.hidden; } count.textContent = plural(n, "reference"); } });
  layer.root.append(el("div", { className: "cite-bar" }, filter, count, el("i"), el("button", { className: "button", textContent: "Copy all", onclick: () => copyText(entries.map(({ label, text }) => (label ? `[${label}] ${text}` : text)).join("\n\n"), `${plural(entries.length, "reference")} copied`) })), el("ul", { className: "cite-rows" }, ...rows.map(({ node }) => node)));
  filter.focus();
}
