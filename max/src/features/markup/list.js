/* The Annotations panel, and the export of annotations. */
import { $, app, clearSelection, confirmBox, copyText, el, emptyNote, iconButton, isOpen, on, openMenu, plural, saveFile, toast } from "../../core/api.js";
import { bounds, byId, live, remove, safeColor, showLive, summary, TYPES } from "./model.js";

let root = null, list, count, limit = 200;
const filter = { text: "", type: "", color: "", tag: "" };
const select = (label, key) => { const node = el("select", { "aria-label": label }); node.onchange = () => { filter[key] = node.value; limit = 200; draw(); }; return node; };
const byType = select("Kind", "type"), byColor = select("Color", "color"), byTag = select("Tag", "tag"), search = el("input", { type: "search", placeholder: "Filter by text or comment", "aria-label": "Filter by text or comment" });
search.oninput = () => { filter.text = search.value; limit = 200; draw(); };

export function mount(node) {
  root = node;
  count = el("small");
  const more = iconButton("more", "Export or delete", () => exportMenu(more));
  list = el("div", { className: "markup-list" });
  root.append(el("div", { className: "markup-filter" }, search, byType, byColor, byTag, el("div", { className: "row", style: { justifyContent: "space-between" } }, count, more)), list);
  on("saved-change", ({ doc, what }) => { if (doc === app.doc && what === "annotations" && isOpen("annotations")) draw(); });
}
const options = (node, all, entries, now) => { node.replaceChildren(el("option", { value: "", textContent: all }), ...entries.map(([value, label]) => el("option", { value, textContent: label, selected: value === now }))); node.hidden = entries.length < 2 && !now; };
const COLOR_WORDS = { "#ffe45c": "Yellow", "#8fe388": "Green", "#8ecbff": "Blue", "#ff9ec4": "Pink", "#ffb057": "Orange", "#c9a4ff": "Purple", "#e5383b": "Red", "#1d1d1b": "Black", "#ffffff": "White", "#000000": "Black" };
const readingOrder = (a, b) => a.page - b.page || bounds(b)[3] - bounds(a)[3] || bounds(a)[0] - bounds(b)[0];
function matching(doc) {
  const text = filter.text.trim().toLowerCase();
  return doc.saved.annotations.filter((a) => (!filter.type || a.type === filter.type) && (!filter.color || a.color === filter.color) && (!filter.tag || a.tags?.includes(filter.tag))
    && (!text || `${summary(doc, a)} ${a.comment ?? ""} ${(a.tags ?? []).join(" ")} ${TYPES[a.type]}`.toLowerCase().includes(text))).sort(readingOrder);
}
export function draw() {
  const { doc } = app;
  if (!root || !doc) return;
  const all = doc.saved.annotations, unique = (values) => [...new Set(values)];
  const tags = unique(all.flatMap((a) => a.tags ?? [])).sort(), colors = unique(all.filter((a) => COLOR_WORDS[a.color] || a.color).map((a) => a.color)), types = unique(all.map((a) => a.type));
  if (!types.includes(filter.type)) filter.type = ""; if (!colors.includes(filter.color)) filter.color = ""; if (!tags.includes(filter.tag)) filter.tag = "";
  options(byType, "Every kind", types.map((type) => [type, TYPES[type] ?? type]), filter.type);
  options(byColor, "Every color", colors.map((color) => [color, COLOR_WORDS[color] ?? color]), filter.color);
  options(byTag, "Every tag", tags.map((tag) => [tag, `#${tag}`]), filter.tag);
  root.firstChild.hidden = !all.length;
  const shown = matching(doc), nodes = [];
  count.textContent = shown.length === all.length ? plural(all.length, "annotation") : `${shown.length} of ${plural(all.length, "annotation")}`;
  let page = 0;
  for (const a of shown.slice(0, limit)) {
    if (a.page !== page) { page = a.page; nodes.push(el("h3", { textContent: `Page ${page}` })); }
    const text = summary(doc, a);
    nodes.push(el("div", { className: "item" }, el("button", { className: "go", onclick: () => go(a.id) }, a.color ? el("i", { style: { background: safeColor(a.color) } }) : el("i"), el("b", { textContent: TYPES[a.type] ?? a.type }), text && el("p", { textContent: text }), a.comment && el("p", { className: text ? "said" : "", textContent: a.comment }), a.tags?.length > 0 && el("div", { className: "markup-tags" }, ...a.tags.map((tag) => el("span", { textContent: `#${tag}` })))),
      iconButton("trash", `Delete this ${(TYPES[a.type] ?? "annotation").toLowerCase()}`, () => remove(doc, [byId(doc, a.id)]))));
  }
  if (shown.length > limit) nodes.push(el("button", { className: "button", textContent: `Show ${plural(Math.min(200, shown.length - limit), "more", "more")}`, onclick: () => { limit += 200; draw(); } }));
  if (!shown.length) nodes.push(all.length ? emptyNote("Nothing fits", "No annotation matches this filter.") : emptyNote("No annotations yet", "Select text to highlight it, or choose a pen, shape or note under “Mark up”."));
  list.replaceChildren(...nodes);
}
/** Goes to an annotation and selects it. */
async function go(id) {
  const { doc, view } = app, a = byId(doc, id);
  if (!a) return;
  clearSelection();
  const box = bounds(a), { scrollLeft } = view.box;
  view.goTo(a.page, { x: box[0], y: box[3] });
  const { select } = await import("./editor.js");
  const settle = async () => { for (let i = 0; i < 40 && !view.pageView(a.page).div.querySelector(".canvasWrapper"); i++) await new Promise((done) => setTimeout(done, 50)); };
  await settle();
  const sideways = view.box.scrollLeft, stage = view.box.getBoundingClientRect(), here = view.screenRect(a.page, box), shift = sideways - scrollLeft;
  if (here.left + shift > stage.left && here.right + shift < stage.right) view.box.scrollLeft = scrollLeft; // no need to move sideways
  setTimeout(() => { if (app.view === view && byId(doc, id)) { live.selected = new Set([id]); showLive(doc, []); select([id]); } }, 60);
}

/* ---- Export */
const day = (time) => (Number.isFinite(time) ? new Date(time).toISOString().slice(0, 16).replace("T", " ") : "");
const rows = (doc) => [...doc.saved.annotations].filter((a) => a.type !== "redact").sort(readingOrder).map((a) => ({ page: a.page, kind: TYPES[a.type] ?? String(a.type), color: safeColor(a.color, ""), text: summary(doc, a), comment: a.comment ?? "", tags: a.tags ?? [], created: day(a.created) }));
const oneLine = (text) => text.replace(/\s*\n\s*/g, " ");
// Characters that would turn someone else's text into Markdown or HTML
const plain = (text) => text.replace(/([\\`*_[\]<>#|])/g, "\\$1");
export function toMarkdown(doc) {
  const out = [`# Annotations in ${plain(doc.baseName)}`];
  let page = 0;
  for (const row of rows(doc)) {
    if (row.page !== page) { page = row.page; out.push(`## Page ${page}`); }
    const tags = row.tags.map((tag) => ` #${plain(tag.replace(/\s+/g, "-"))}`).join("");
    if (row.kind === "Highlight" && row.text) out.push(`> ${plain(oneLine(row.text))}${row.comment || !tags ? "" : `\n\n${tags.trim()}`}`); else out.push(`**${row.kind}**${row.text ? `: ${plain(oneLine(row.text))}` : ""}${row.comment ? "" : tags}`);
    if (row.comment) out.push(plain(row.comment).replace(/\n/g, "  \n") + tags);
  }
  return `${out.join("\n\n")}\n`;
}
/** Spreadsheets run cells that start with = + - @ as formulas, so those get an apostrophe in front. */
const cell = (value) => { const text = String(value), safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; return /[",;\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
export const toCsv = (doc) => `\ufeff${[["Page", "Kind", "Color", "Text", "Comment", "Tags", "Created"], ...rows(doc).map((r) => [r.page, r.kind, r.color, r.text, r.comment, r.tags.join("; "), r.created])].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
export function toHtml(doc) {
  const page = document.implementation.createHTMLDocument(`Annotations in ${doc.baseName}`), add = (parent, tag, text, style) => { const node = page.createElement(tag); if (text) node.textContent = text; if (style) node.setAttribute("style", style); parent.append(node); return node; };
  const meta = page.createElement("meta");
  meta.setAttribute("charset", "utf-8");
  page.head.prepend(meta);
  add(page.head, "style", "body{font:16px/1.55 system-ui,sans-serif;max-width:46rem;margin:3rem auto;padding:0 1rem;color:#1c1b18}h2{margin-top:2.2rem;font-size:1.1rem}article{border-left:5px solid #ccc;padding:.1rem 0 .1rem .9rem;margin:1rem 0}article p{margin:.3rem 0;white-space:pre-wrap}small{color:#66645d}");
  add(page.body, "h1", doc.baseName);
  let last = 0;
  for (const row of rows(doc)) {
    if (row.page !== last) { last = row.page; add(page.body, "h2", `Page ${last}`); }
    const node = add(page.body, "article", "", row.color ? `border-color:${row.color}` : "");
    add(node, "small", [row.kind, ...row.tags.map((tag) => `#${tag}`)].join(" · "));
    if (row.text) add(node, "p", row.text);
    if (row.comment) add(add(node, "p"), "em", row.comment);
  }
  return `<!DOCTYPE html>\n${page.documentElement.outerHTML}`;
}
export function exportMenu(from) {
  const { doc } = app, name = `${doc.baseName} annotations`;
  if (!doc.saved.annotations.length) return toast("There are no annotations to export.");
  openMenu(from, [
    ["Save as Markdown", () => saveFile(toMarkdown(doc), `${name}.md`, "text/markdown")], ["Save as a table (CSV)", () => saveFile(toCsv(doc), `${name}.csv`, "text/csv")], ["Save as a web page (HTML)", () => saveFile(toHtml(doc), `${name}.html`, "text/html")], ["Copy as Markdown", () => copyText(toMarkdown(doc))], null,
    [root && matching(doc).length < doc.saved.annotations.length && isOpen("annotations") ? "Delete the ones shown…" : "Delete all…", async () => {
      const items = isOpen("annotations") ? matching(doc) : [...doc.saved.annotations];
      if (items.length && await confirmBox("Delete annotations?", `This deletes ${plural(items.length, "annotation")}. You can undo it while the file is open.`, "Delete", true)) remove(doc, items);
    }]]);
}

/** Puts every form field back to what the file says. */
export async function clearForm() {
  const { doc } = app;
  if (!(await confirmBox("Undo what you typed?", "Every form field goes back to what it was in the file.", "Undo it", true))) return;
  const storage = doc.pdf.annotationStorage;
  for (const [key] of [...storage]) storage.remove(key);
  for (const tab of doc.tabs) for (const view of [...tab.view.viewer.getCachedPageViews()]) view.reset();
  for (const tab of doc.tabs) tab.view.viewer.update();
  toast("The form is as it was in the file.");
}
