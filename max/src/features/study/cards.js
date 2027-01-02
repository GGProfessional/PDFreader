/* Flashcards with spaced repetition (the SM-2 method): a card comes back just before you would forget it. */
import { app, db, el, emit, emptyNote, formBox, iconButton, on, openMenu, overlay, pickFiles, plural, reopen, saveFile, showTab, toast, uid, working } from "../../core/api.js";
import { clozeOf, failed } from "./client.js";
import { toCsv } from "./common.js";

const SPACE = "study-cards";
const MINUTE = 60e3, DAY = 864e5;
const short = (value, max = 5000) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const cards = new Map();
const listeners = new Set();
const changed = () => { for (const fn of listeners) fn(); };
const finite = (value, fallback, low = 0, high = 9e15) => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback);
/** A stored card may come from a backup that someone else made, so nothing in it is taken on trust. */
function checked(id, card) {
  const front = short(card?.front), back = short(card?.back);
  if (!front || !back || typeof id !== "string") return null;
  return { id, front, back, docId: typeof card.docId === "string" ? card.docId : null, docName: short(card.docName, 300) || "Imported", page: Number.isInteger(card.page) && card.page > 0 ? card.page : null, source: typeof card.source === "string" ? card.source : null,
    created: finite(card.created, Date.now()), due: finite(card.due, Date.now()), interval: finite(card.interval, 0, 0, 3650), ease: finite(card.ease, 2.5, 1.3, 10), reps: finite(card.reps, 0), lapses: finite(card.lapses, 0), ...(Number.isFinite(card.seen) ? { seen: card.seen } : {}) };
}
let writes = 0;
async function load() {
  let rows, before;
  do { before = writes; rows = await db.all(SPACE); } while (before !== writes); // a card was saved meanwhile: read again
  cards.clear();
  for (const [id, row] of rows) { const card = checked(id, row); if (card) cards.set(id, card); }
}
let ready = load().catch(console.error);
// A backup was restored: what is in memory is old now.
on("restored", () => { ready = load().catch(console.error).then(changed); });
const put = (card) => { writes++; cards.set(card.id, card); changed(); return db.set(SPACE, card.id, card).catch((error) => { console.error(error); toast("The flashcard could not be saved. The disk may be full."); }); };
const remove = (card) => { writes++; cards.delete(card.id); changed(); return db.delete(SPACE, card.id); };
const endOfDay = () => new Date().setHours(23, 59, 59, 999);
const deckOf = (card) => card.docId ?? card.docName;
const isDue = (card, by = endOfDay()) => card.due <= by;

/** Works out when a card comes back. grade: 1 again, 2 hard, 3 good, 4 easy. The card is not changed. */
export function schedule(card, grade, now = Date.now()) {
  let { interval = 0, ease = 2.5, reps = 0, lapses = 0 } = card;
  if (grade === 1) return { ...card, interval: 0, ease: Math.max(1.3, ease - 0.2), reps: 0, lapses: lapses + (reps ? 1 : 0), due: now + MINUTE, seen: now };
  if (grade === 2 && !reps) return { ...card, interval: 0, ease, reps: 0, lapses, due: now + 10 * MINUTE, seen: now };
  if (reps && now < card.due - DAY / 2) { // practised early: only the days that really passed count, so the date can move but not jump
    const passed = Math.max(0, interval - (card.due - now) / DAY);
    const next = Math.round(passed * { 2: 1.2, 3: ease, 4: ease * 1.3 }[grade]);
    return next * DAY + now > card.due ? { ...card, interval: Math.min(3650, Math.max(interval, next)), due: now + Math.min(3650, next) * DAY, seen: now } : { ...card, seen: now };
  }
  ease = Math.max(1.3, ease + { 2: -0.15, 3: 0, 4: 0.15 }[grade]);
  if (!reps) interval = grade === 4 ? 4 : 1;
  else interval = Math.max(interval + grade - 1, Math.round(interval * { 2: 1.2, 3: ease, 4: ease * 1.3 }[grade])); // hard < good < easy, also for short times
  interval = Math.min(interval, 3650);
  return { ...card, interval, ease, reps: reps + 1, lapses, due: now + interval * DAY, seen: now };
}
const waitText = (ms) => (ms < 60 * MINUTE ? `${Math.max(1, Math.round(ms / MINUTE))} min` : ms < 60 * DAY ? plural(Math.round(ms / DAY), "day") : ms < 700 * DAY ? plural(Math.round(ms / (30.4 * DAY)), "month") : plural(Math.round(ms / (365 * DAY)), "year"));

function make({ front, back, doc = null, page = null, source = null }) {
  return { id: uid(), front: short(front), back: short(back), docId: doc?.id ?? null, docName: doc?.name ?? "Imported", page: Number.isInteger(page) ? page : null, source, created: Date.now(), due: Date.now(), interval: 0, ease: 2.5, reps: 0, lapses: 0 };
}
/** Adds a card. With both sides given it is saved right away, otherwise the person fills it in. */
export async function addCard({ front = "", back = "", doc = app.doc, page = null } = {}) {
  await ready;
  if (!short(front) || !short(back)) return editCard(make({ front, back, doc, page }), "New flashcard");
  const card = make({ front, back, doc, page });
  await put(card);
  toast("Flashcard added", { undo: () => remove(card) });
  return card;
}
async function editCard(card, title = "Edit flashcard") {
  const made = await formBox({ title, submit: "Save", fields: [{ name: "front", label: "Front (the question)", type: "textarea", rows: 4, value: card.front }, { name: "back", label: "Back (the answer)", type: "textarea", rows: 4, value: card.back }], check: (v) => (!v.front.trim() || !v.back.trim() ? "Fill in both sides." : "") });
  if (!made) return null;
  const next = { ...(cards.get(card.id) ?? card), front: short(made.front), back: short(made.back) };
  await put(next);
  return next;
}
export async function fromSelection({ text, doc, page }) {
  text = text.replace(/(\p{L})- (?!(?:and|or|to|und|oder|bis|et|ou|y|o)\b)(?=\p{Ll})/gu, "$1"); // a word that was split over two lines
  const gap = await clozeOf(doc.index.complete ? doc : null, text, page).catch(() => null);
  const card = await editCard(make({ front: gap && gap.front !== "_____" ? gap.front : "", back: gap ? gap.back : text, doc, page }), "New flashcard");
  if (card) toast("Flashcard added");
}
/** Makes a card from every highlight that has none yet: its comment and text, or a sentence with a gap. */
async function fromHighlights(doc) {
  await ready;
  const used = new Set([...cards.values()].map((card) => card.source).filter(Boolean));
  const all = doc.saved.annotations.filter((a) => ["highlight", "underline", "squiggle"].includes(a.type) && typeof a.text === "string" && a.text.trim());
  const groups = new Set(all.filter((a) => a.group && used.has(a.id)).map((a) => a.group));
  const marks = [];
  for (const a of all.filter((mark) => !used.has(mark.id) && !groups.has(mark.group)).sort((x, y) => x.page - y.page)) { // one that runs over two pages makes one card
    const first = a.group && marks.find((mark) => mark.group === a.group);
    if (first) { if (!first.text.includes(a.text)) first.text = `${first.text} ${a.text}`; } else marks.push({ ...a });
  }
  const made = [];
  let alone = 0;
  for (const mark of marks) {
    let front = mark.comment?.trim(), back = mark.text;
    if (!front) { const gap = await clozeOf(doc, mark.text.replace(/\s+/g, " ").trim(), mark.page).catch(() => null); if (!gap || gap.front === "_____") { alone++; continue; } ({ front, back } = gap); }
    made.push(make({ front, back, doc, page: mark.page, source: mark.id }));
  }
  for (const card of made) await put(card);
  toast(made.length ? `${plural(made.length, "flashcard")} made from your highlights` : alone ? "Your other highlights are single words. Select one and choose “Make a flashcard” to write the question yourself." : all.length ? "Every highlight has a flashcard already." : "Highlight some text first. Each highlight can become a flashcard.", made.length ? { undo: () => made.forEach(remove) } : {});
}

/* ---- Practice */
export async function review(key = null) {
  await ready;
  const all = [...cards.values()].filter((card) => (key ? deckOf(card) === key : true));
  let queue = all.filter((card) => isDue(card)).sort((a, b) => a.due - b.due);
  if (!all.length) return toast("There are no flashcards yet. Select text and choose “Make a flashcard”.");
  let ahead = false;
  if (!queue.length) { ahead = true; queue = all.sort((a, b) => a.due - b.due).slice(0, 20); }
  const total = queue.length;
  let done = 0, right = 0, open = false;
  const history = [];
  const place = el("div", { className: "study-review" });
  const layer = overlay({ title: ahead ? "Nothing is due. Practicing ahead" : "Flashcards", className: "study-overlay", onClose: changed, onKey: (e) => {
    const { key } = e;
    const control = e.target.closest?.("button:not(.study-turn)"); // Space and Enter press the control that has the focus
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if ((key === " " || key === "Enter") && !open && queue.length && !control) { e.preventDefault(); turn(); }
    else if (open && /^[1-4]$/.test(key)) { e.preventDefault(); grade(Number(key)); }
    else if (key.toLowerCase() === "z" && history.length) back();
  } });
  layer.root.append(place);
  const turn = () => { open = true; draw(); };
  const back = () => { const { old, was } = history.pop(); queue = queue.filter((card) => card.id !== old.id); put(old); queue.unshift(old); ({ done, right } = was); open = true; draw(); };
  const grade = (n) => {
    let card = queue.shift();
    card = cards.get(card.id) ?? card; // the newest copy, also after a backup was restored
    history.push({ old: card, was: { done, right } });
    const next = schedule(card, n);
    put(next);
    if (next.interval === 0) queue.splice(Math.min(queue.length, n === 1 ? 3 : 8), 0, next); // comes back in this round
    else { done++; if (n > 1) right++; }
    open = false;
    draw();
  };
  function draw() {
    const card = queue[0];
    if (!card) {
      place.replaceChildren(el("h3", { textContent: "Done for now" }), el("p", { textContent: `You went through ${plural(done, "flashcard")}.` }), el("button", { className: "button primary", textContent: "Close", onclick: () => layer.close() }));
      place.querySelector("button").focus();
      emit("celebrate", { text: "Flashcards done" });
      return;
    }
    const grades = [["Again", 1], ["Hard", 2], ["Good", 3], ["Easy", 4]];
    place.replaceChildren(
      el("div", { className: "study-progress" }, el("progress", { max: total, value: done, "aria-label": "Progress" }), el("small", { textContent: `${queue.length} left` })),
      el("article", { className: "study-card" }, el("p", { textContent: card.front }), open && el("hr"), open && el("p", { className: "study-answer", textContent: card.back })),
      open ? el("div", { className: "study-grades" }, ...grades.map(([label, n]) => el("button", { className: "button", "aria-label": `${label}: comes back in ${waitText(schedule(card, n).due - Date.now())}`, onclick: () => grade(n) }, el("strong", { textContent: label }), el("small", { textContent: waitText(schedule(card, n).due - Date.now()) }), el("kbd", { textContent: n }))))
        : el("button", { className: "button primary study-turn", onclick: turn }, "Show the answer ", el("kbd", { textContent: "Space" })),
      el("div", { className: "row study-under" }, el("small", { textContent: `${card.docName.replace(/\.pdf$/i, "")}${card.page ? `, page ${card.page}` : ""}` }),
        card.docId && card.page && el("button", { className: "study-link", textContent: "See it in the file", onclick: () => { layer.close(); openSource(card); } }), history.length > 0 && el("button", { className: "study-link", textContent: "Undo the last one (Z)", onclick: back })));
    place.querySelector(open ? ".study-grades button:nth-child(3)" : ".study-turn").focus();
  }
  draw();
}
async function openSource(card) {
  const tab = app.tabs.find((t) => t.doc.id === card.docId);
  if (tab) { showTab(tab); tab.view.goTo(card.page); } else if (!(await reopen(card.docId, { page: card.page }))) toast("The file of this card has been moved or deleted.");
}

/* ---- In and out */
/** Reads a table with commas, semicolons or tabs, and quoted cells. Lines such as "#separator:tab" at the top, as Anki writes them, are read as settings. */
export function parseTable(text) {
  let body = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const settings = {};
  for (let line; (line = /^#(separator|html|columns|notetype|deck|if matches|(?:tags|deck|notetype|guid) column|tags)[:=]([^\n]*)(?:\n|$)/i.exec(body));) { settings[line[1].toLowerCase()] = line[2].trim(); body = body.slice(line[0].length); }
  const wanted = settings.separator?.toLowerCase() || (/^sep=(.)\n/.exec(body)?.[1]);
  body = body.replace(/^sep=.\n/, "");
  const first = /^(?:"(?:[^"]|"")*"|[^"\n])*/.exec(body.slice(0, 20000))[0].replace(/"(?:[^"]|"")*"/g, "");
  const mark = { tab: "\t", comma: ",", semicolon: ";", pipe: "|", colon: ":", space: " " }[wanted] ?? (wanted?.length === 1 ? wanted : [["\t"], [";"], [","]].map(([m]) => [m, first.split(m).length]).sort((a, b) => b[1] - a[1])[0][0]);
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) { if (c === '"') { if (body[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && cell === "") quoted = true;
    else if (c === mark) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const skip = Object.entries(settings).filter(([name]) => name.endsWith(" column")).map(([, n]) => Number(n) - 1);
  const list = skip.length ? rows.map((cells) => cells.filter((_, i) => !skip.includes(i))) : rows;
  return Object.assign(list, { html: settings.html === "true", plain: settings.html === "false" });
}
/** The text of a file: UTF-8, UTF-16 with its mark, or else what older Windows programs write. */
export function decode(bytes) {
  const mark = (bytes[0] << 8) | bytes[1];
  if (mark === 0xfffe || mark === 0xfeff) return new TextDecoder(mark === 0xfffe ? "utf-16le" : "utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}
/** Front and back from a row. Only the text is kept: no pictures, sounds or styles. */
function toCard(row, rows) {
  const clean = (value = "") => {
    let text = value;
    if (!rows.plain) text = text.replace(/<br\s*\/?>/gi, "\n");
    if (rows.html) text = new DOMParser().parseFromString(text.replace(/<\/(?:div|p|li)>/gi, "\n"), "text/html").body.textContent; // a parsed document runs nothing and loads nothing
    return text.replace(/\[sound:[^\]]*\]/g, "").replace(/^'(?=[=+\-@])/, "").trim(); // the ' is what saving a table puts before a cell that looks like a formula
  };
  let front = clean(row[0]), back = clean(row[1]);
  const gap = /\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/; // Anki's cards with gaps
  if (gap.test(front)) { const answers = [...front.matchAll(new RegExp(gap, "g"))].map((m) => m[1]); front = front.replace(new RegExp(gap, "g"), "_____"); back = answers.join(", ") + (back ? `\n${back}` : ""); }
  return [front, back, row[2]];
}
export async function importCards() {
  await ready;
  const [file] = await pickFiles(".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain");
  if (!file) return;
  if (file.size > 20e6) return toast("This file is too large to be a list of flashcards.");
  const table = parseTable(decode(new Uint8Array(await file.arrayBuffer())));
  const rows = table.map((row) => toCard(row, table)).filter((row) => row[0] && row[1]);
  const head = rows.length > 0 && /^(front|question|vorderseite|recto|anverso)$/i.test(rows[0][0]) ? table.find((row) => row[0]?.trim()) : null;
  if (head) rows.shift();
  const named = head?.[2] === "File"; // a table that was saved here
  if (!rows.length) return toast("No flashcards were found. The file needs two columns: front and back.");
  const known = new Set([...cards.values()].map((card) => `${card.front}\n${card.back}`));
  const fresh = rows.slice(0, 20000).filter(([front, back]) => { const id = `${short(front)}\n${short(back)}`; return !known.has(id) && known.add(id); });
  const name = file.name.replace(/\.\w+$/, "").slice(0, 80);
  let added = 0;
  await working("Adding flashcards…", async (step, signal) => { for (const [i, [front, back, from]] of fresh.entries()) { signal.throwIfAborted(); if (i % 50 === 0) step(i / fresh.length, `${i} of ${fresh.length}`); const card = { ...make({ front, back }), docName: (named && short(from, 300)) || name || "Imported" }; writes++; cards.set(card.id, card); added++; if (i % 50 === 49) await db.set(SPACE, card.id, card); else db.set(SPACE, card.id, card); } });
  changed();
  toast(`${plural(added, "flashcard")} added${rows.length > 20000 ? " (20,000 is the most at a time)" : ""}${rows.length > fresh.length ? `. ${rows.length - fresh.length} were here already` : ""}`);
}
export async function exportAll(kind) { await ready; exportCards([...cards.values()], kind); }
function exportCards(list, kind) {
  if (!list.length) return toast("There are no flashcards to save.");
  if (kind === "csv") return saveFile(toCsv([["Front", "Back", "File", "Page"], ...list.map((c) => [c.front, c.back, c.docName, c.page ?? ""])]), "Flashcards.csv", "text/csv");
  const cell = (text) => (/[\t\n"]|^#/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  saveFile(`#separator:tab\n#html:false\n#tags column:3\n${list.map((c) => [cell(c.front), cell(c.back), c.docName.replace(/\.pdf$/i, "").replace(/\s+/g, "_").replace(/"/g, "")].join("\t")).join("\n")}\n`, "Flashcards for Anki.txt", "text/plain");
}

/* ---- The flashcards part of the study panel */
export async function section(root) {
  const { doc } = app;
  root.replaceChildren(el("p", { className: "note", textContent: "Loading…" }));
  await ready;
  const draw = () => {
    if (!root.isConnected) return listeners.delete(draw);
    const own = [...cards.values()].filter((card) => card.docId === doc.id).sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.created - b.created);
    const due = own.filter((card) => isDue(card)).length;
    const decks = [...Map.groupBy(cards.values(), deckOf)].map(([key, list]) => ({ key, list, name: list[0].docName.replace(/\.pdf$/i, ""), due: list.filter((card) => isDue(card)).length })).sort((a, b) => b.due - a.due);
    const more = iconButton("more", "Import and export", () => openMenu(more, [["Add cards from a file (CSV, Anki text)", () => importCards().catch(failed)], null, ["Save this file's cards for Anki", () => exportCards(own, "anki")], ["Save this file's cards as a table", () => exportCards(own, "csv")], ["Save all cards for Anki", () => exportCards([...cards.values()], "anki")], ["Save all cards as a table", () => exportCards([...cards.values()], "csv")]]));
    root.replaceChildren(
      el("div", { className: "row study-wrap" }, el("button", { className: "button primary", disabled: !own.length, textContent: due ? `Practice ${plural(due, "card")}` : "Practice ahead", onclick: () => review(doc.id) }), el("button", { className: "button", textContent: "New card", onclick: () => addCard({ doc, page: app.view.page }) }), more),
      el("button", { className: "button", textContent: "Make cards from my highlights", onclick: () => fromHighlights(doc).catch(failed) }),
      own.length ? el("div", { className: "study-list" }, ...own.map((card) => el("div", { className: "item" }, el("button", { className: "go", title: card.back, onclick: () => card.page && app.view.goTo(card.page) }, el("span", {}, card.front, el("br"), el("small", { textContent: card.back.length > 90 ? `${card.back.slice(0, 88)}…` : card.back })), card.page && el("small", { textContent: card.page })),
        iconButton("pen", "Edit this flashcard", () => editCard(card)), iconButton("trash", "Delete this flashcard", () => { remove(card); toast("Flashcard deleted", { undo: () => put(card) }); })))) : emptyNote("No flashcards for this file", "Select text on a page and choose “Make a flashcard”, or make them from your highlights."),
      ...(decks.length > (own.length ? 1 : 0) ? [el("h3", { textContent: "All decks" }), el("div", { className: "study-list" }, ...decks.map((deck) => el("div", { className: "item" }, el("button", { className: "go", "aria-label": `Practice ${deck.name}: ${plural(deck.list.length, "card")}, ${deck.due} due`, onclick: () => review(deck.key) }, el("span", { textContent: deck.name }), el("small", { textContent: deck.due ? `${deck.due} due of ${deck.list.length}` : `${deck.list.length}` })))))] : []));
  };
  listeners.add(draw);
  draw();
}
/** The number of due cards, in the status bar. It also grows while the app stays open: at midnight, for example. */
export async function showDue(node) {
  await ready;
  const draw = () => { const n = [...cards.values()].filter((card) => isDue(card)).length; node.textContent = n ? `${plural(n, "flashcard")} due` : ""; };
  listeners.add(draw);
  setInterval(draw, 5 * MINUTE);
  document.addEventListener("visibilitychange", draw);
  draw();
}
