/* The notes panel: the notebook, the notes of the open document, search, preview, export. */
import { app, clamp, copyText, debounce, el, flush, icon, iconButton, isOpen, on, openMenu, openPanel, prefs, saveFile, toast, formBox } from "../../core/api.js";
import { addNote, backlinks, bringBack, linkTo, noteChanged, noteName, notes, notesLoaded, notesOf, oneLineEnd, removeNote } from "./notes-data.js";
import { markdown, setCheck } from "./markdown.js";
import { openDocument, records, nameOf } from "./records.js";
import { dayKey } from "./tracker.js";

const state = { scope: "book", preview: prefs.get("notes-preview", false), query: null }; // scope: "book" | "doc" (the open PDF) | "other" (a PDF that cannot be opened: state.other)
const picked = new Map(Object.entries(prefs.get("notes-active", {}))); // scope key -> id of the note that is open
const views = new Map(); // where the cursor was in each note
const scopeDoc = () => (state.scope === "other" ? state.other : state.scope === "doc" && app.doc ? app.doc.id : null);
let shown = null; // the note that is in the text box
const scopeKey = () => scopeDoc() ?? "book";
const inScope = () => notesOf(scopeDoc());
const current = () => { const list = inScope(); return list.find((note) => note.id === picked.get(scopeKey())) ?? list[0] ?? null; };
const wordsIn = (text) => text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
const longDate = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

const area = el("textarea", { className: "library-text", "aria-label": "Your note", placeholder: "Write here while you read. **Bold**, # headings, - lists and - [ ] checkboxes work." });
const page = el("div", { className: "library-page", tabIndex: 0, "aria-label": "Note preview" });
const tabs = el("div", { className: "library-note-tabs", role: "tablist", "aria-label": "Notes" });
const seg = el("div", { className: "seg" });
const tools = el("div", { className: "library-format", role: "toolbar", "aria-label": "Format" });
const status = el("span", { role: "status" }), words = el("span");
const links = el("div", { className: "library-links" });
const search = el("input", { type: "search", placeholder: "Search all notes", "aria-label": "Search all notes", hidden: true });
const results = el("div", { className: "library-results", hidden: true });
const empty = el("div", { className: "library-none", hidden: true });
let mounted = false;

export async function mountNotes(root) {
  await notesLoaded;
  const format = (label, title, action, name) => el("button", { type: "button", className: `icon${name ? "" : " text"}`, title, "aria-label": title, onclick: action }, name ? icon(name) : label);
  tools.append(format("B", "Bold (Ctrl+B)", () => wrap("**")), format(el("i", { textContent: "I", style: { fontStyle: "italic" } }), "Italic (Ctrl+I)", () => wrap("*")), format("H", "Heading", () => prefix("## ")),
    format("", "List", () => prefix("- "), "list"), format("", "Checkbox", () => prefix("- [ ] "), "library-check"), format("”", "Quote", () => prefix("> ")), format("</>", "Code", () => wrap("`")),
    format("", "Table", () => insert("\n| A | B |\n| --- | --- |\n|  |  |\n"), "library-table"), format("", "Link to this page (Alt+L)", () => insertPlace(), "library-link"));
  root.append(el("div", { className: "library-notes" },
    el("div", { className: "library-notes-head" }, seg, el("span", { className: "library-gap" }), iconButton("search", "Search all notes", () => setSearch(state.query === null ? "" : null)), iconButton("plus", "New note", (e) => newMenu(e.currentTarget)), iconButton("more", "More for this note", (e) => moreMenu(e.currentTarget))),
    search, results, tabs, tools, empty, area, page, links, el("footer", {}, words, status)));
  mounted = true;
  area.oninput = edited;
  area.onblur = remember;
  area.onkeydown = keys;
  search.oninput = () => { state.query = search.value; drawResults(); };
  search.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); setSearch(null); } };
  draw();
}
export function showNotes() { if (mounted) draw(); }

function remember() { if (shown && !area.hidden) views.set(shown.id, [area.selectionStart, area.selectionEnd, area.scrollTop]); }
const keepPicked = debounce(() => prefs.set("notes-active", Object.fromEntries([...picked].slice(-200))), 400);
export function openNote(note, { focus = true } = {}) {
  remember();
  const foreign = note.doc && note.doc !== app.doc?.id;
  if (foreign && !(state.scope === "other" && state.other === note.doc)) { showForeign(note); return; }
  state.scope = foreign ? "other" : note.doc ? "doc" : "book";
  picked.set(scopeKey(), note.id);
  keepPicked();
  state.query = null;
  draw();
  if (focus && !state.preview) area.focus({ preventScroll: true });
}
/** A note of a document that is not open: open the document first. If that is not possible, the note can still be read and changed. */
async function showForeign(note) {
  const tab = await openDocument(note.doc);
  if (tab && app.doc?.id === note.doc) state.scope = "doc"; else { state.scope = "other"; state.other = note.doc; }
  picked.set(note.doc, note.id);
  keepPicked();
  state.query = null;
  await openPanel("notes");
  draw();
}
function setScope(scope) { remember(); state.scope = scope; state.query = null; draw(); }
function setSearch(query) { state.query = query; draw(); if (query !== null) { search.focus(); search.select(); } }

function draw() {
  if (!mounted) return;
  if (state.scope === "doc" && !app.doc) state.scope = "book";
  if (state.scope === "other" && state.other === app.doc?.id) state.scope = "doc";
  if (state.scope === "other" && !notesOf(state.other).length) state.scope = "book";
  const note = current(), searching = state.query !== null;
  seg.replaceChildren(...[["book", "Notebook"], ["doc", "This PDF"]].map(([scope, label]) => el("button", { type: "button", "aria-pressed": state.scope === scope && !searching, disabled: scope === "doc" && !app.doc, textContent: scope === "doc" && app.doc && notesOf(app.doc.id).length ? `${label} (${notesOf(app.doc.id).length})` : label, onclick: () => setScope(scope) })), ...(state.scope === "other" && note && !searching ? [el("button", { type: "button", className: "library-other", "aria-pressed": true, title: `Notes about ${docName(note)}`, textContent: docName(note) })] : []));
  search.hidden = results.hidden = !searching;
  if (searching) { if (search.value !== state.query) search.value = state.query; drawResults(); }
  const list = searching ? [] : inScope();
  tabs.hidden = !list.length;
  tabs.replaceChildren(...list.map((item) => {
    const on = item === note;
    const node = el("button", { type: "button", role: "tab", "aria-selected": on, tabIndex: on ? 0 : -1, title: noteName(item) }, el("span", { textContent: noteName(item) }));
    node.onclick = () => (on ? moreMenu(node) : openNote(item));
    node.onkeydown = (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      openNote(list.at((list.indexOf(item) + step) % list.length), { focus: false });
      tabs.querySelector("[aria-selected=true]")?.focus();
    };
    if (on) node.append(icon("down"));
    return node;
  }));
  tabs.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  const show = !!note && !searching;
  empty.hidden = show || searching;
  empty.replaceChildren(el("strong", { textContent: state.scope === "doc" ? "No notes about this PDF yet" : "Your notebook is empty" }), el("p", { textContent: state.scope === "doc" ? "Notes you write here belong to this PDF. Select text on a page to add it." : "These notes stay the same whichever PDF is open." }), el("button", { type: "button", className: "button primary", textContent: "Write a note", onclick: () => create() }));
  tools.hidden = !show || state.preview;
  area.hidden = !show || state.preview;
  page.hidden = !show || !state.preview;
  shown = show ? note : null;
  if (show) {
    note.text = oneLineEnd(note.text);
    if (area.value !== note.text) { area.value = note.text; const [a, b, top] = views.get(note.id) ?? [note.text.length, note.text.length, 0]; area.setSelectionRange(a, b); area.scrollTop = top; }
    if (state.preview) drawPreview(note);
  }
  drawLinks(note, searching);
  drawFoot(note);
}
const MOST_LINES = 30_000;
let drawn = [null, ""]; // the note and the text that the preview shows
function drawPreview(note) {
  if (drawn[0] === note && drawn[1] === note.text) return;
  const top = drawn[0] === note ? page.scrollTop : 0;
  drawn = [note, note.text];
  let start = note.text, end = -1;
  for (let n = 0; n < MOST_LINES && (n === 0 || end >= 0); n++) end = note.text.indexOf("\n", end + 1);
  if (end >= 0) start = note.text.slice(0, end);
  page.replaceChildren(...(note.text.trim() ? markdown(start, { onPlace: (id, n) => openDocument(id, n), onCheck: (line, value) => { note.text = setCheck(note.text, line, value); drawn = [note, note.text]; noteChanged(note); } }) : [el("p", { className: "note", textContent: "This note is empty." })]));
  if (end >= 0) page.append(el("p", { className: "note", textContent: `This note is very long. The preview shows its first ${MOST_LINES.toLocaleString("en")} lines.` }));
  page.scrollTop = top;
}
function drawFoot(note) {
  words.textContent = note && state.query === null ? `${wordsIn(note.text).toLocaleString("en")} words` : "";
}
on("notes-saved", (ok) => { status.textContent = ok ? "" : "Not saved: the disk may be full"; status.classList.toggle("error", !ok); });
function drawLinks(note, searching) {
  const list = app.doc && state.scope === "doc" && !searching ? backlinks(app.doc.id) : [];
  links.hidden = !list.length;
  links.replaceChildren(el("h3", { textContent: "Other notes that link to this PDF" }), ...list.map((item) => el("button", { type: "button", textContent: `${noteName(item)}${item.doc ? `, in ${docName(item)}` : ""}`, onclick: () => openNote(item) })));
}
const docName = (note) => { const record = records.get(note.doc); return record ? nameOf(record) : note.docName.replace(/\.pdf$/i, "") || "a PDF"; };
function drawResults() {
  const query = (state.query ?? "").trim().toLowerCase(), found = [];
  for (const note of [...notes.values()].sort((a, b) => b.modified - a.modified)) {
    const name = noteName(note), at = note.text.toLowerCase().indexOf(query);
    if (query && at < 0 && !name.toLowerCase().includes(query)) continue;
    found.push([note, name, query ? at : -1]);
  }
  results.replaceChildren(...found.slice(0, 200).map(([note, name, at]) => {
    const from = Math.max(0, at - 30), flat = (text) => text.replace(/\s+/g, " ");
    const snippet = at < 0 ? [flat(note.text.slice(0, 90))] : [(from ? "…" : "") + flat(note.text.slice(from, at)), el("mark", { textContent: note.text.slice(at, at + query.length) }), flat(note.text.slice(at + query.length, at + query.length + 60))];
    return el("button", { type: "button", onclick: () => openNote(note) }, el("b", { textContent: name }), el("small", { textContent: `${note.doc ? docName(note) : "Notebook"}, ${new Date(note.modified).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` }), el("p", {}, ...snippet));
  }), ...(found.length ? [] : [el("p", { className: "note", textContent: query ? "No note contains that." : "There are no notes yet." })]));
}

/* Writing */
function edited() {
  const note = shown;
  if (!note || !notes.has(note.id)) return;
  const name = noteName(note);
  note.text = area.value;
  noteChanged(note);
  if (name !== noteName(note)) { const label = tabs.querySelector("[aria-selected=true] span"); if (label) label.textContent = noteName(note); }
  if (note.text.length < 50_000) drawFoot(note); else footSoon(note);
}
const footSoon = debounce((note) => { if (note === shown) drawFoot(note); }, 400);
function insert(text) {
  if (area.hidden) return;
  area.focus();
  if (!document.execCommand("insertText", false, text)) area.setRangeText(text, area.selectionStart, area.selectionEnd, "end"); // the first way keeps Ctrl+Z working
  edited();
}
function wrap(mark) {
  const { selectionStart: a, selectionEnd: b, value } = area;
  const inside = value.slice(a, b);
  if (inside.startsWith(mark) && inside.endsWith(mark) && inside.length >= mark.length * 2) return insert(inside.slice(mark.length, -mark.length));
  insert(mark + inside + mark);
  if (a === b) area.setSelectionRange(a + mark.length, a + mark.length); else area.setSelectionRange(a, b + mark.length * 2);
}
function prefix(mark) {
  const { value } = area, a = value.lastIndexOf("\n", area.selectionStart - 1) + 1, end = value.indexOf("\n", Math.max(a, area.selectionEnd - 1)), b = end < 0 ? value.length : end;
  const lines = value.slice(a, b).split("\n"), off = lines.every((line) => line.startsWith(mark));
  area.setSelectionRange(a, b);
  insert(lines.map((line) => (off ? line.slice(mark.length) : mark + line)).join("\n"));
}
function keys(e) {
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
  const take = (action) => { e.preventDefault(); e.stopPropagation(); action(); };
  if (mod && key === "b") return take(() => wrap("**"));
  if (mod && key === "i") return take(() => wrap("*"));
  if (mod && key === "s") return take(() => flush().then(() => toast("Saved. Notes save by themselves as you type.", { ms: 2000 })));
  if (mod && key === "enter") return take(togglePreview);
  if (e.altKey && key === "l") return take(insertPlace);
  if (e.key !== "Enter" || e.shiftKey || mod || area.selectionStart !== area.selectionEnd) return;
  // Enter goes on with a list; on an empty item it ends the list.
  const start = area.value.lastIndexOf("\n", area.selectionStart - 1) + 1, line = area.value.slice(start, area.selectionStart);
  const match = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?(.*)$/.exec(line);
  if (!match) return;
  if (!match[7].trim()) {
    if (area.value.slice(area.selectionStart).split("\n")[0].trim()) return;
    return take(() => { area.setSelectionRange(start, area.selectionStart); if (!document.execCommand("delete")) area.setRangeText("", start, area.selectionEnd, "end"); edited(); });
  }
  take(() => insert(`\n${match[1]}${match[3] ? Number(match[3]) + 1 + match[4] : match[2]}${match[5]}${match[6] ? "[ ] " : ""}`));
}
export function togglePreview() { remember(); state.preview = !state.preview; prefs.set("notes-preview", state.preview); draw(); if (!state.preview) area.focus({ preventScroll: true }); else page.focus({ preventScroll: true }); }
const escapeName = (text) => text.replace(/[[\]()*_`<>]/g, " ").replace(/\s+/g, " ").trim();
const placeLink = (doc, n) => `[${escapeName(doc.baseName)}, page ${n}](${linkTo(doc.id, n)})`;
export async function insertPlace() {
  if (!app.doc) return toast("Open a PDF first, then link to its page.");
  await openPanel("notes");
  if (!current()) create();
  if (state.preview) togglePreview();
  insert(`${placeLink(app.doc, app.view.page)} `);
}

/* Making and removing */
export function create({ text = "", title = "" } = {}) {
  const doc = scopeDoc(), note = addNote({ text, title, doc, docName: !doc ? "" : doc === app.doc?.id ? app.doc.name : records.get(doc)?.name ?? notesOf(doc)[0]?.docName ?? "" });
  if (state.preview) { state.preview = false; prefs.set("notes-preview", false); }
  openNote(note);
  return note;
}
export async function newNote(text) { await openPanel("notes"); return create({ text }); }
export async function fromTemplate(owner) {
  const { TEMPLATES } = await import("./templates.js");
  await openPanel("notes");
  openMenu(owner instanceof Element ? owner : tabs.hidden ? seg : tabs, TEMPLATES.map(([name, make]) => [name, () => create({ text: make({ title: app.doc ? escapeName(app.doc.baseName) : "", date: longDate() }) })]));
}
export async function daily() {
  await notesLoaded;
  await openPanel("notes");
  const title = dayKey();
  const old = [...notes.values()].find((note) => !note.doc && note.title === title);
  if (old) return openNote(old);
  state.scope = "book";
  create({ title, text: `# ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}\n\n` });
}
export async function searchNotes() { await openPanel("notes"); setSearch(""); }
function newMenu(owner) { openMenu(owner, [["Empty note", () => create()], ["From a template…", () => fromTemplate(owner)], ["Today’s note", daily], app.doc && ["Note with a link to this page", () => create({ text: `${placeLink(app.doc, app.view.page)}\n\n` })]]); }
function moreMenu(owner) {
  const note = current();
  openMenu(owner, [
    note && [state.preview ? "Write" : "Preview", togglePreview, "Ctrl+Enter", state.preview], note && null,
    note && ["Rename", () => rename(note)],
    note && ["Copy", () => copyText(note.text)],
    note && app.doc && !note.doc && ["Move to the notes of this PDF", () => { note.doc = app.doc.id; note.docName = app.doc.name; noteChanged(note); openNote(note); }],
    note?.doc && ["Move to the notebook", () => { note.doc = null; note.docName = ""; noteChanged(note); openNote(note); }],
    note && ["Delete", () => remove(note)], note && null,
    note && ["Save this note as a file", () => saveNote(note)],
    ["Save all notes as files", exportAll], ["Search all notes", searchNotes],
  ].filter((item) => item === null ? !!note : item));
}
async function rename(note) {
  const made = await formBox({ title: "Rename note", submit: "Rename", fields: [{ name: "title", label: "Name", value: noteName(note), hint: "Leave it empty to use the first line." }] });
  if (!made || made.title.trim() === noteName(note)) return; // unchanged: the first line stays the name
  note.title = made.title.trim().slice(0, 100);
  noteChanged(note);
  draw();
}
export function remove(note) {
  removeNote(note);
  draw();
  if (note.text.trim()) toast(`Deleted “${noteName(note).slice(0, 30)}”`, { undo: () => { bringBack(note); openNote(note); } });
}

/* Out */
/** A name that Windows takes for a file or a folder. */
const safeName = (text, fallback) => { const name = [...text.replace(/[\\/:*?"<>|\p{C}]+/gu, " ").replace(/^[\s.]+/, "")].slice(0, 80).join("").replace(/[\s.]+$/, "") || fallback; return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `_${name}` : name; };
const fileName = (note) => safeName(noteName(note), "Note");
function saveNote(note = current()) { if (note?.text.trim()) saveFile(note.text, `${fileName(note)}.md`, "text/markdown"); else toast("This note is empty."); }
export const exportCurrent = async () => { await notesLoaded; saveNote(); };
export async function exportAll() {
  await notesLoaded;
  const full = [...notes.values()].filter((note) => note.text.trim());
  if (!full.length) return toast("There are no notes yet.");
  const { zipSync, strToU8 } = await import("fflate");
  const files = {}, taken = new Set(); // Windows sees no difference between capital and small letters
  for (const note of full) {
    const folder = note.doc ? `${safeName(docName(note), "PDF")}/` : "Notebook/";
    let name = `${folder}${fileName(note)}.md`;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${folder}${fileName(note)} ${i}.md`;
    taken.add(name.toLowerCase());
    files[name] = [strToU8(note.text), { mtime: new Date(clamp(note.modified, 4e11, 4e12)) }];
  }
  saveFile(zipSync(files, { level: 6 }), `Folio Max notes ${dayKey()}.zip`, "application/zip");
}

/* Text sent by other parts of the app: { text, doc, page } */
export async function receive({ text, doc, page: n }) {
  await notesLoaded;
  // Text of a PDF. Saved as a file, a note may be opened by programs that run HTML and fetch pictures, so neither can start here.
  const clean = String(text ?? "").trim().replace(/<(?=[a-z!/?])/gi, "\\<").replace(/!\[/g, "!\\[");
  if (!clean) return;
  const source = typeof doc === "string" ? app.docs.get(doc) ?? (records.has(doc) ? { id: doc, baseName: nameOf(records.get(doc)) } : null) : doc;
  const quote = clean.includes("\n") ? clean : `> ${clean}`; // one paragraph is a quote; longer texts keep their own form
  const piece = `${quote}\n\n${source ? `${placeLink(source, n || 1)}\n\n` : ""}`;
  if (state.scope === "other" || (state.scope === "doc" && source && app.doc?.id !== source.id)) state.scope = "book";
  remember();
  let note = current();
  const made = !note;
  if (made) note = addNote({ doc: scopeDoc(), docName: scopeDoc() ? app.doc.name : "" });
  const old = note.text;
  note.text = old.trim() ? `${old.replace(/\s+$/, "")}\n\n${piece}` : piece;
  noteChanged(note);
  picked.set(scopeKey(), note.id);
  state.query = null;
  views.set(note.id, [note.text.length, note.text.length, 1e9]);
  if (!isOpen("notes")) await openPanel("notes");
  draw();
  if (!area.hidden) area.scrollTop = area.scrollHeight; else page.scrollTop = page.scrollHeight;
  toast(`Added to “${noteName(note).slice(0, 30)}”`, { undo: () => { // what was typed in the meantime stays
    const after = old.trim() ? `${old.replace(/\s+$/, "")}\n\n${piece}` : piece, at = note.text.lastIndexOf(piece);
    if (made && note.text === after) removeNote(note); else if (note.text === after) { note.text = old; noteChanged(note); } else if (at >= 0) { note.text = note.text.slice(0, at) + note.text.slice(at + piece.length); noteChanged(note); }
    draw();
  }, ms: 4000 });
}
on("tab-change", ({ before }) => { if (before) remember(); draw(); });
on("notes-change", () => { if (mounted && isOpen("notes") && document.activeElement !== area) redrawSoon(); });
const redrawSoon = debounce(draw, 20);
export const refresh = () => draw();
