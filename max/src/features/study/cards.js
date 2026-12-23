/* Flashcards with spaced repetition (the SM-2 method): a card comes back just before you would forget it. */
import { app, db, el, emit, emptyNote, formBox, iconButton, openMenu, overlay, pickFiles, plural, reopen, saveFile, showTab, toast, uid, working } from "../../core/api.js";
import { clozeOf, failed } from "./client.js";
import { toCsv } from "./common.js";

const SPACE = "study-cards";
const MINUTE = 60e3, DAY = 864e5;
const cards = new Map();
const ready = db.all(SPACE).then((rows) => rows.forEach(([id, card]) => cards.set(id, card)), console.error);
const listeners = new Set();
const changed = () => { for (const fn of listeners) fn(); };
const put = (card) => { cards.set(card.id, card); changed(); return db.set(SPACE, card.id, card).catch((error) => { console.error(error); toast("The flashcard could not be saved. The disk may be full."); }); };
const remove = (card) => { cards.delete(card.id); changed(); return db.delete(SPACE, card.id); };
const endOfDay = () => new Date().setHours(23, 59, 59, 999);
const isDue = (card, by = endOfDay()) => card.due <= by;

/** Works out when a card comes back. grade: 1 again, 2 hard, 3 good, 4 easy. */
export function schedule(card, grade, now = Date.now()) {
  let { interval = 0, ease = 2.5, reps = 0, lapses = 0 } = card;
  if (grade === 1) return { ...card, interval: 0, ease: Math.max(1.3, ease - 0.2), reps: 0, lapses: lapses + (reps ? 1 : 0), due: now + MINUTE, seen: now };
  if (grade === 2 && !reps) return { ...card, interval: 0, ease, reps: 0, lapses, due: now + 10 * MINUTE, seen: now };
  ease = Math.max(1.3, ease + { 2: -0.15, 3: 0, 4: 0.15 }[grade]);
  if (!reps) interval = grade === 4 ? 4 : 1;
  else interval = Math.max(interval + 1, Math.round(interval * { 2: 1.2, 3: ease, 4: ease * 1.3 }[grade]));
  interval = Math.min(interval, 3650);
  return { ...card, interval, ease, reps: reps + 1, lapses, due: now + interval * DAY, seen: now };
}
const waitText = (ms) => (ms < 60 * MINUTE ? `${Math.max(1, Math.round(ms / MINUTE))} min` : ms < 60 * DAY ? plural(Math.round(ms / DAY), "day") : ms < 700 * DAY ? plural(Math.round(ms / (30.4 * DAY)), "month") : plural(Math.round(ms / (365 * DAY)), "year"));

const short = (value, max = 5000) => (typeof value === "string" ? value.trim().slice(0, max) : "");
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
  const next = { ...card, front: short(made.front), back: short(made.back) };
  await put(next);
  return next;
}
export async function fromSelection({ text, doc, page }) {
  const gap = await clozeOf(null, text).catch(() => null);
  const card = await editCard(make({ front: gap?.front ?? "", back: gap ? gap.back : text, doc, page }), "New flashcard");
  if (card) toast("Flashcard added");
}
/** Makes a card from every highlight that has none yet: its comment and text, or a sentence with a gap. */
async function fromHighlights(doc) {
  await ready;
  const used = new Set([...cards.values()].map((card) => card.source).filter(Boolean));
  const marks = doc.saved.annotations.filter((a) => ["highlight", "underline", "squiggle"].includes(a.type) && a.text?.trim().length > 7 && !used.has(a.id));
  const made = [];
  for (const mark of marks) {
    let front = mark.comment?.trim(), back = mark.text;
    if (!front) { const gap = await clozeOf(doc, mark.text).catch(() => null); if (!gap) continue; ({ front, back } = gap); }
    made.push(make({ front, back, doc, page: mark.page, source: mark.id }));
  }
  for (const card of made) await put(card);
  toast(made.length ? `${plural(made.length, "flashcard")} made from your highlights` : doc.saved.annotations.length ? "Every highlight has a flashcard already." : "Highlight some text first. Each highlight can become a flashcard.", made.length ? { undo: () => made.forEach(remove) } : {});
}

/* ---- Practice */
export async function review(docId = null) {
  await ready;
  const all = [...cards.values()].filter((card) => (docId ? card.docId === docId : true));
  let queue = all.filter((card) => isDue(card)).sort((a, b) => a.due - b.due);
  if (!all.length) return toast("There are no flashcards yet. Select text and choose “Make a flashcard”.");
  let ahead = false;
  if (!queue.length) { ahead = true; queue = all.sort((a, b) => a.due - b.due).slice(0, 20); }
  const total = queue.length;
  let done = 0, right = 0, open = false;
  const history = [];
  const place = el("div", { className: "study-review" });
  const layer = overlay({ title: ahead ? "Nothing is due. Practising ahead" : "Flashcards", className: "study-overlay", onClose: changed, onKey: (e) => {
    const { key } = e;
    if ((key === " " || key === "Enter") && !open && queue.length) { e.preventDefault(); turn(); }
    else if (open && /^[1-4]$/.test(key)) { e.preventDefault(); grade(Number(key)); }
    else if (key.toLowerCase() === "z" && history.length) back();
  } });
  layer.root.append(place);
  const turn = () => { open = true; draw(); };
  const back = () => { const { old, was } = history.pop(); queue = queue.filter((card) => card.id !== old.id); put(old); queue.unshift(old); ({ done, right } = was); open = true; draw(); };
  const grade = (n) => {
    const card = queue.shift();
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
    if (!open) place.querySelector(".study-turn").focus();
  }
  draw();
}
async function openSource(card) {
  const tab = app.tabs.find((t) => t.doc.id === card.docId);
  if (tab) { showTab(tab); tab.view.goTo(card.page); } else if (!(await reopen(card.docId, { page: card.page }))) toast("The file of this card has been moved or deleted.");
}

/* ---- In and out */
/** Reads a table with commas, semicolons or tabs, and quoted cells. */
export function parseTable(text) {
  const wanted = /^#separator:(.+)$/im.exec(text.slice(0, 500))?.[1].trim().toLowerCase();
  const body = text.replace(/^\ufeff/, "").replace(/^(?:#.*(?:\r?\n|$))+/, "");
  const first = body.split("\n", 1)[0];
  const mark = { tab: "\t", comma: ",", semicolon: ";", pipe: "|" }[wanted] ?? (wanted?.length === 1 ? wanted : [["\t"], [";"], [","]].map(([m]) => [m, first.split(m).length]).sort((a, b) => b[1] - a[1])[0][0]);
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
  return rows;
}
async function importCards() {
  const [file] = await pickFiles(".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain");
  if (!file) return;
  if (file.size > 20e6) return toast("This file is too large to be a list of flashcards.");
  const rows = parseTable(await file.text()).map((row) => row.map((cell) => cell.replace(/<br\s*\/?>/gi, "\n").trim())).filter((row) => row[0] && row[1]);
  if (rows.length && /^(front|question)$/i.test(rows[0][0])) rows.shift();
  if (!rows.length) return toast("No flashcards were found. The file needs two columns: front and back.");
  const known = new Set([...cards.values()].map((card) => `${card.front}\n${card.back}`));
  const fresh = rows.slice(0, 20000).filter(([front, back]) => !known.has(`${front}\n${back}`));
  const name = file.name.replace(/\.\w+$/, "").slice(0, 80);
  await working("Adding flashcards…", async (step, signal) => { for (const [i, [front, back]] of fresh.entries()) { signal.throwIfAborted(); if (i % 50 === 0) step(i / fresh.length, `${i} of ${fresh.length}`); const card = { ...make({ front, back }), docName: name }; cards.set(card.id, card); if (i % 50 === 49) await db.set(SPACE, card.id, card); else db.set(SPACE, card.id, card); } });
  changed();
  toast(`${plural(fresh.length, "flashcard")} added${rows.length > fresh.length ? `. ${rows.length - fresh.length} were here already` : ""}`);
}
function exportCards(list, kind) {
  if (!list.length) return toast("There are no flashcards to save.");
  if (kind === "csv") return saveFile(toCsv([["Front", "Back", "File", "Page"], ...list.map((c) => [c.front, c.back, c.docName, c.page ?? ""])]), "Flashcards.csv", "text/csv");
  const cell = (text) => (/[\t\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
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
    const decks = [...Map.groupBy(cards.values(), (card) => card.docId ?? card.docName)].map(([key, list]) => ({ key, list, name: list[0].docName.replace(/\.pdf$/i, ""), due: list.filter((card) => isDue(card)).length })).sort((a, b) => b.due - a.due);
    const more = iconButton("more", "Import and export", () => openMenu(more, [["Add cards from a file (CSV, Anki text)", () => importCards().catch(failed)], null, ["Save this file's cards for Anki", () => exportCards(own, "anki")], ["Save this file's cards as a table", () => exportCards(own, "csv")], ["Save all cards for Anki", () => exportCards([...cards.values()], "anki")], ["Save all cards as a table", () => exportCards([...cards.values()], "csv")]]));
    root.replaceChildren(
      el("div", { className: "row study-wrap" }, el("button", { className: "button primary", disabled: !own.length, textContent: due ? `Practise ${plural(due, "card")}` : "Practise ahead", onclick: () => review(doc.id) }), el("button", { className: "button", textContent: "New card", onclick: () => addCard({ doc, page: app.view.page }) }), more),
      el("button", { className: "button", textContent: "Make cards from my highlights", onclick: () => fromHighlights(doc).catch(failed) }),
      own.length ? el("div", { className: "study-list" }, ...own.map((card) => el("div", { className: "item" }, el("button", { className: "go", title: card.back, onclick: () => card.page && app.view.goTo(card.page) }, el("span", {}, card.front, el("br"), el("small", { textContent: card.back.length > 90 ? `${card.back.slice(0, 88)}…` : card.back })), card.page && el("small", { textContent: card.page })),
        iconButton("pen", "Edit this flashcard", () => editCard(card)), iconButton("trash", "Delete this flashcard", () => { remove(card); toast("Flashcard deleted", { undo: () => put(card) }); })))) : emptyNote("No flashcards for this file", "Select text on a page and choose “Make a flashcard”, or make them from your highlights."),
      ...(decks.length > (own.length ? 1 : 0) ? [el("h3", { textContent: "All decks" }), el("div", { className: "study-list" }, ...decks.map((deck) => el("div", { className: "item" }, el("button", { className: "go", onclick: () => startDeck(deck) }, el("span", { textContent: deck.name }), el("small", { textContent: deck.due ? `${deck.due} due of ${deck.list.length}` : `${deck.list.length}` })))))] : []));
  };
  const startDeck = (deck) => (deck.list[0].docId ? review(deck.key) : review(null));
  listeners.add(draw);
  draw();
}
/** The number of due cards, in the status bar. */
export async function showDue(node) {
  await ready;
  const draw = () => { const n = [...cards.values()].filter((card) => isDue(card)).length; node.textContent = n ? `${plural(n, "flashcard")} due` : ""; };
  listeners.add(draw);
  draw();
}
