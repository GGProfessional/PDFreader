/* Two-key shortcuts and Vim keys. Loaded only when one of them is on. */
import { $, app, clamp, el, emit, findStep, found, getCommand, on, openFind, openPalette, runCommand, statusItem, toast } from "../../core/api.js";
import { keyOfEvent } from "../../core/commands.js";
import { glide, nudge } from "./motion.js";
import { chordList, keysBelongElsewhere } from "./util.js";

const modes = { vim: false, chords: false };
const sign = statusItem({ id: "control-vim", side: "left", title: "Vim keys are on. Click for the list.", run: () => runCommand("control-vim-help") });
export function setModes(next) {
  Object.assign(modes, next);
  forget();
  endChord();
}
const draw = (text = vim.count + vim.wait) => { sign.textContent = modes.vim ? `Vim${text ? ` · ${text}` : ""}` : ""; };

/* ---- Two keys, one after the other */
let chord = null; // { key, event, rows, timer, hint }
function endChord() { clearTimeout(chord?.timer); chord?.hint.remove(); chord = null; }
function startChord(key, event) {
  const rows = chordList().filter(([first, , id]) => first === key && getCommand(id));
  if (!modes.chords || !rows.length) return false;
  const hint = el("div", { className: "control-hint", role: "status" }, el("strong", { textContent: `${key} then` }), ...rows.map(([, second, id]) => el("span", {}, el("kbd", { textContent: second }), getCommand(id).title)));
  chord = { key, event, rows, hint, timer: setTimeout(() => { const { event: first } = chord; endChord(); again(first); }, 1100) };
  $("float").append(hint);
  return true;
}
/** Gives a key that was held back to the rest of the app. */
let replaying = false;
function again(e) {
  replaying = true;
  const target = e.target.isConnected ? e.target : document.body;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, code: e.code, shiftKey: e.shiftKey, bubbles: true, cancelable: true }));
  replaying = false;
}

/* ---- Vim keys */
const vim = { count: "", wait: "" }; // wait: "g", "m" or "'", which need one more key
function forget() { vim.count = vim.wait = ""; draw(); }
const LINE = 56;
const scroll = (dx, dy, repeat) => (repeat ? nudge : glide)(app.view.box, dx, dy, 60);
const marks = () => { const { data } = app.doc.saved; const own = data.control; return own && typeof own === "object" && own.marks && typeof own.marks === "object" ? own.marks : {}; };
function setMark(name) {
  const { view, doc } = app;
  view.viewer.update();
  const { pageNumber, left, top } = view.location ?? { pageNumber: view.page, left: 0, top: 0 };
  doc.saved.data.control = { ...doc.saved.data.control, marks: { ...marks(), [name]: { page: pageNumber, x: left, y: top } } };
  doc.changed("data");
  toast(`Mark ${name} set on page ${pageNumber}`, { ms: 1400 });
}
function goMark(name) {
  if (name === "'" || name === "`") return runCommand("go-back");
  const { view, doc } = app, place = Object.hasOwn(marks(), name) ? marks()[name] : null;
  if (!place || !Number.isInteger(place.page) || place.page < 1 || place.page > doc.pages || !Number.isFinite(place.x) || !Number.isFinite(place.y)) return toast(`There is no mark ${name}.`, { ms: 1400 });
  view.remember();
  view.viewer.scrollPageIntoView({ pageNumber: place.page, destArray: [null, { name: "XYZ" }, place.x, place.y, null], allowNegativeOffset: true });
}
const sideways = () => app.view.box.scrollWidth > app.view.box.clientWidth + 2;
const goPage = (n) => app.view.goTo(clamp(n, 1, app.doc.pages));
const turn = (by) => app.view.goTo(clamp(app.view.page + by, 1, app.doc.pages), null, { remember: false });
const half = () => app.view.box.clientHeight / 2;
const VIM = {
  j: (n, r) => scroll(0, LINE * (n || 1), r), k: (n, r) => scroll(0, -LINE * (n || 1), r),
  h: (n, r) => (sideways() ? scroll(-LINE * (n || 1), 0, r) : turn(-(n || 1))), l: (n, r) => (sideways() ? scroll(LINE * (n || 1), 0, r) : turn(n || 1)),
  J: (n) => turn(n || 1), K: (n) => turn(-(n || 1)), G: (n) => goPage(n || app.doc.pages),
  "Ctrl+D": (n) => scroll(0, half() * (n || 1)), "Ctrl+U": (n) => scroll(0, -half() * (n || 1)),
  n: (n) => search(n || 1), N: (n) => search(-(n || 1)), "/": () => startSearch(), ":": () => openPalette(),
};
function search(by) {
  if (!found.hits.length) return startSearch();
  findStep(by % found.hits.length);
}
function startSearch() {
  openFind("");
  draw("search");
}
$("find").addEventListener("keydown", (e) => { // Enter goes back to the pages with the matches still shown, so that n and N work
  if (!modes.vim || e.key !== "Enter" || e.shiftKey || !(e.target instanceof HTMLInputElement)) return;
  e.preventDefault();
  e.stopPropagation();
  app.view?.focus();
}, true);
$("find").addEventListener("focusout", () => draw());
on("tab-change", () => { endChord(); forget(); });

function vimKey(e) {
  const key = e.ctrlKey || e.metaKey ? keyOfEvent(e) : e.key;
  if (e.altKey) return false;
  if (vim.wait) {
    const { wait } = vim, n = Number(vim.count);
    if (key.length !== 1) { forget(); return key === "Escape"; }
    forget();
    if (wait === "g") {
      if (key === "g") goPage(n || 1);
      else { const row = modes.chords && chordList().find(([a, b, id]) => a === "G" && b === keyOfEvent(e) && getCommand(id)); if (row) runCommand(row[2]); }
    } else if (/^[a-z]$/i.test(key) || (wait !== "m" && /^['`]$/.test(key))) (wait === "m" ? setMark : goMark)(key);
    return true;
  }
  if (key === "Escape" && vim.count) { forget(); return true; }
  if (/^[1-9]$/.test(key) || (key === "0" && vim.count)) { vim.count = (vim.count + key).slice(0, 5); draw(); return true; }
  if (["g", "m", "'", "`"].includes(key)) { vim.wait = key; draw(); return true; }
  if (!Object.hasOwn(VIM, key)) { if (vim.count) forget(); return false; }
  const n = Number(vim.count);
  forget();
  VIM[key](n, e.repeat);
  return true;
}

addEventListener("keydown", (e) => {
  if (replaying || (!modes.vim && !modes.chords)) return;
  if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
  if (keysBelongElsewhere(e)) { if (chord) endChord(); return; }
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (chord) {
    const { rows, event } = chord, row = rows.find(([, second]) => second === keyOfEvent(e));
    if (e.repeat) return stop();
    endChord();
    if (row || e.key === "Escape") { stop(); if (row) runCommand(row[2]); return; }
    again(event); // no such pair: both keys do what they always do
    if (keysBelongElsewhere({ target: document.activeElement })) return e.stopImmediatePropagation(); // the first key opened a field: the second is typed into it
  }
  if (modes.vim && vimKey(e)) return stop();
  if (!e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && startChord(keyOfEvent(e), e)) stop();
}, true);
emit("state-change");
