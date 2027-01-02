/* One list with the references of every PDF in the library, and of imported works. */
import { app, confirmBox, el, emit, iconButton, on, openMenu, overlay, pickFiles, plural, prefs, reopen, saveFile, showTab, toast, working } from "../../core/api.js";
import { capitalsBox, capitalsNow, copyRich, exportAs, FILES, shown, styleNow, styleSelect } from "./common.js";
import { addEntry, addItems, everything, removeEntry, saveEntry } from "./data.js";
import { editItem } from "./edit.js";
import { byAuthor, byTitle, byYear, inText, isNumbered, plain, reference, withLetters } from "./styles.js";

const SORTS = [["author", "Author", byAuthor], ["year", "Newest first", byYear], ["title", "Title", byTitle], ["added", "Recently added", null]];
const FIRST = 250;
const fold = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
let current = null;

export async function openBibliography() {
  if (current) return current.reload();
  let entries = [], all = false, order = [];
  const left = new Set(prefs.get("cite-left-out", [])); // entries that are not selected
  const layer = overlay({ title: "Bibliography", className: "cite-list", onClose: () => { current = null; off(); } });
  const off = on("cite-change", () => { if (!busy) load(); });
  let busy = false;
  const filter = el("input", { type: "search", placeholder: "Filter", "aria-label": "Filter the list", oninput: () => { all = false; draw(); } });
  const sort = el("select", { "aria-label": "Sort by", onchange: () => { prefs.set("cite-sort", sort.value); draw(); } }, ...SORTS.map(([id, label]) => el("option", { value: id, textContent: label, selected: id === prefs.get("cite-sort", "author") })));
  const every = el("input", { type: "checkbox", "aria-label": "Select everything shown", onchange: () => { for (const { id } of visible) every.checked ? left.delete(id) : left.add(id); keep(); draw(); } });
  const count = el("span", { role: "status" }), list = el("ol", { className: "cite-rows" });
  const button = (label, action, props = {}) => el("button", { className: "button", textContent: label, onclick: action, ...props });
  const copy = button("Copy", async () => { const chosen = selected(); if (chosen.length) { await copyRich(chosen.map(({ text }) => text)); toast(`${plural(chosen.length, "reference")} copied`); } else toast("Select a reference first."); }, { className: "button primary" });
  const save = button("Save as…", () => openMenu(save, [["Text (.txt)", () => give("txt")], ...FILES.map(([id, label]) => [label, () => give(id)])]));
  const add = button("Add…", () => openMenu(add, [["Import .bib or .ris files", chooseFiles], ["Type a reference", typeOne]]));
  layer.root.append(el("div", { className: "cite-bar" }, filter, el("label", {}, "Style ", styleSelect(() => draw())), el("label", {}, "Sort by ", sort), el("i"), add, save, copy), el("div", { className: "cite-bar cite-under" }, el("label", { className: "cite-check" }, every, count), capitalsBox(() => draw())), list);
  let visible = [];
  const keep = () => prefs.set("cite-left-out", [...left].slice(-5000));
  /* What is selected, in the order of the list. In numbered styles the selected ones are numbered, without gaps. */
  const selected = () => order.filter(({ entry }) => !left.has(entry.id) && visible.includes(entry));
  function give(kind) {
    const chosen = selected();
    if (!chosen.length) return toast("Select a reference first.");
    if (kind === "txt") saveFile(chosen.map(({ text }) => plain(text)).join("\r\n\r\n"), "Bibliography.txt", "text/plain"); else exportAs(kind, chosen.map(({ entry }) => entry.item), "Bibliography");
  }
  function draw() {
    const style = styleNow(), capitals = capitalsNow(), words = fold(filter.value).split(/\s+/).filter(Boolean);
    const how = SORTS.find(([id]) => id === sort.value)[2];
    const sorted = [...entries].sort(how ? (a, b) => how(a.item, b.item) : (a, b) => b.added - a.added);
    visible = words.length ? sorted.filter((entry) => { const text = (entry.search ??= fold(`${plain(reference(entry.item, "chicago"))} ${(entry.item.authors ?? []).map((name) => name.literal ?? `${name.given} ${name.family}`).join(" ")} ${entry.name}`)); return words.every((word) => text.includes(word)); }) : sorted;
    const chosen = visible.filter(({ id }) => !left.has(id)), items = new Map();
    withLetters(chosen.map((entry) => entry.item), style).forEach((item, i) => items.set(chosen[i], item));
    let number = 0;
    order = visible.map((entry) => {
      const inside = items.has(entry), text = reference(items.get(entry) ?? entry.item, style, { capitals });
      return { entry, number: inside ? ++number : 0, text: inside && isNumbered(style) ? `${style === "ieee" ? `[${number}]` : `${number}.`} ${text}` : text, item: items.get(entry) ?? entry.item };
    });
    count.textContent = `${chosen.length} of ${plural(visible.length, "reference")} selected`;
    every.checked = visible.length > 0 && chosen.length === visible.length;
    every.indeterminate = chosen.length > 0 && chosen.length < visible.length;
    const rows = order.slice(0, all ? undefined : FIRST).map((row) => line(row, style));
    if (order.length > rows.length) rows.push(el("li", {}, button(`Show all ${order.length.toLocaleString("en")}`, () => { all = true; draw(); })));
    if (!entries.length) rows.push(el("li", { className: "empty" }, el("strong", { textContent: "Nothing here yet" }), el("p", { textContent: "Every PDF you open gets a reference here. You can also import a .bib or .ris file from Zotero, Mendeley or a library website." }), button("Import a file", chooseFiles)));
    else if (!visible.length) rows.push(el("li", { className: "empty", textContent: "Nothing matches the filter." }));
    list.replaceChildren(...rows);
  }
  function line({ entry, text, item, number }, style) {
    const box = el("input", { type: "checkbox", checked: !left.has(entry.id), "aria-label": `Select ${entry.item.title ?? "this reference"}`, onchange: () => { box.checked ? left.delete(entry.id) : left.add(entry.id); keep(); const at = [...list.querySelectorAll(".cite-row > input")].indexOf(box); draw(); list.querySelectorAll(".cite-row > input")[at]?.focus(); } });
    const notes = [entry.kind === "pdf" ? entry.name : "No PDF", !entry.checked && "details not checked"].filter(Boolean).join(", ");
    return el("li", { className: `cite-row${left.has(entry.id) ? " out" : ""}` }, box, el("div", {}, el("p", {}, ...shown(text)), el("small", { textContent: notes })),
      iconButton("copy", "Copy for the text", async () => { await copyRich([inText(item, style, { number: number || 1 })]); toast(`Copied: ${plain(inText(item, style, { number: number || 1 }))}`); }),
      iconButton("pen", "Change the details", () => change(entry)),
      entry.kind === "pdf" ? iconButton("open", "Open the PDF", () => openPdf(entry)) : iconButton("trash", "Remove from the list", () => remove(entry)));
  }
  async function openPdf(entry) {
    const open = app.docs.get(entry.id), tab = open ? open.tabs[0] : await reopen(entry.id);
    if (!tab) return toast("This file cannot be found any more. Open it again from its folder.");
    if (open) showTab(tab);
    layer.close();
  }
  async function change(entry) {
    const saved = await editItem(entry.item, { title: "Change the details", name: entry.item.title?.slice(0, 60) || "reference", note: entry.checked ? "" : "These details were guessed. Please check them, then press Save." });
    if (!saved) return;
    busy = true;
    try { await saveEntry(entry, saved.item); } finally { busy = false; }
    delete entry.search;
    draw();
  }
  async function remove(entry) {
    await removeEntry(entry);
    entries = entries.filter((other) => other !== entry);
    draw();
    toast("Reference removed", { undo: async () => { const back = await addEntry(entry.item); entries.push(back); if (current) draw(); } });
  }
  async function typeOne() { const saved = await editItem({ type: "book", authors: [], editors: [] }, { title: "New reference" }); if (saved?.changed) { entries.push(await addEntry(saved.item)); draw(); } }
  async function chooseFiles() { const files = await pickFiles(".bib,.bibtex,.ris", true); if (files.length) { await importFiles(files); await load(); } }
  async function load() { entries = await everything(); draw(); }
  current = { reload: load };
  count.textContent = "Reading the library…";
  await load();
  filter.focus();
}

/** Adds the entries of .bib and .ris files. */
export async function importFiles(files) {
  const { readBibtex, readRis } = await import("./formats.js");
  const items = [];
  for (const file of files) {
    if (file.size > 30e6) { toast(`“${file.name}” is too large.`); continue; }
    let text = await file.text();
    if (text.includes("\uFFFD")) text = new TextDecoder("windows-1252").decode(await file.arrayBuffer()); // older programs
    const found = /^\s*TY {1,2}- /m.test(text) && !/^\s*@\w+\s*[{(]/m.test(text) ? readRis(text) : readBibtex(text);
    if (!found.length) toast(`No references were found in “${file.name}”.`);
    items.push(...found);
  }
  if (!items.length) return;
  if (items.length > 2000 && !(await confirmBox("Import these references?", `The file has ${items.length.toLocaleString("en")} references.`, "Import"))) return;
  const result = await working("Importing references", (step, signal) => addItems(items, (part) => { signal.throwIfAborted(); step(part); }));
  if (!result) return toast("The import was stopped. What was added until then stays.");
  toast([result.added && `${plural(result.added, "reference")} added`, result.filled && `details of ${plural(result.filled, "PDF")} filled in`, result.same && `${result.same} already in the list`].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase()));
  emit("cite-change");
}
