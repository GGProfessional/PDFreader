/* The panel: a slider through the earlier versions, what is different now, and buttons that bring things back. */
import { app, confirmBox, debounce, el, emit, emptyNote, iconButton, isOpen, on, openMenu, plural, runCommand, setTool, toast } from "../../core/api.js";
import { keeperOf, noteKeeper, notesNow } from "./store.js";
import { compare, goodAnnotation, goodMark, goodNote, read, sameThing } from "./versions.js";
import { show as preview } from "./paint.js";
import { replaying, startReplay, stopReplay } from "./replay.js";

const NAMES = { highlight: "Highlight", underline: "Underline", strike: "Strikethrough", squiggle: "Squiggle", ink: "Pen", marker: "Marker", rect: "Rectangle", ellipse: "Ellipse", line: "Line", arrow: "Arrow", poly: "Polygon", measure: "Distance", area: "Area", text: "Text box", note: "Sticky note", stamp: "Stamp", image: "Picture", signature: "Signature", cover: "Cover", redact: "Marked for removal" };
const ROWS = 200; // more lines than this in one list help nobody
const state = { what: "doc", at: null, chosen: new Set(), marks: true, current: [], notes: [] }; // at: a version, or null for now
let root = null, parts = null;

export function when(t) {
  const date = new Date(t), day = new Date().setHours(0, 0, 0, 0), time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (t >= day) return `Today, ${time}`;
  if (t >= day - 864e5) return `Yesterday, ${time}`;
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })}, ${time}`;
}
const keeper = () => (state.what === "notes" ? noteKeeper() : app.doc ? keeperOf(app.doc) : null);
/** All versions but the last one if nothing has changed since: that one is "now". */
function versions() {
  const { book } = keeper(), last = book.snaps.at(-1);
  if (!last) return [];
  const { items, rest } = read(book, last), then = compare(items, state.current);
  const same = !then.gone.length && !then.added.length && !then.changed.length && (state.what === "notes" || (sameThing(rest?.marks, app.doc.saved.marks) && sameThing(rest?.data, app.doc.saved.data ?? {})));
  return same ? book.snaps.slice(0, -1) : book.snaps;
}
async function takeCurrent() { state.current = state.what === "notes" ? (await notesNow()).map((note) => Object.freeze({ ...note })) : (app.doc?.saved.annotations ?? []).map((a) => Object.freeze({ ...a })); }

export function mount(node) {
  root = node;
  root.classList.add("timemachine-panel");
  root.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.at) { e.stopPropagation(); toNow(); } });
}
export async function show() {
  if (!app.doc) state.what = "notes";
  await refresh();
}
export function hide() { state.at = null; if (!replaying()) preview(null); }
/** Reads what is there now and draws the panel again. */
async function refresh() {
  if (!root || !isOpen("timemachine")) return;
  if (state.what === "doc" && !app.doc) state.what = "notes";
  const one = keeper(), doc = app.doc;
  await one.lane;
  await takeCurrent();
  if (state.what === "doc" && doc !== app.doc) return;
  state.list = versions();
  if (state.at && !state.list.includes(state.at)) state.at = state.list.find((snap) => snap.t === state.at.t) ?? null;
  build();
}
const refreshSoon = debounce(refresh, 60);

function build() {
  const { list } = state;
  const seg = el("div", { className: "seg", role: "group", "aria-label": "Versions of" }, ...[["doc", "This PDF"], ["notes", "Notes"]].map(([id, label]) => el("button", { type: "button", "aria-pressed": state.what === id, disabled: id === "doc" && !app.doc, textContent: label, onclick: () => { state.what = id; state.at = null; preview(null); refresh(); } })));
  const head = el("div", { className: "timemachine-head" }, seg, iconButton("more", "More", (e) => more(e.currentTarget)));
  parts = null;
  if (!list.length) {
    preview(null);
    const text = state.what === "notes" ? "Versions of your notes appear here a few minutes after you change them." : "When you mark something, earlier versions appear here: every few minutes while you work, and when you close the file.";
    root.replaceChildren(head, emptyNote("No earlier versions yet", text, state.what === "doc" && state.current.length > 0 && el("button", { type: "button", textContent: "Replay how this was marked up", onclick: () => startReplay() })));
    return;
  }
  const high = Math.max(1, ...list.map((snap) => snap.a.length), state.current.length);
  const bars = el("div", { className: "timemachine-bars", "aria-hidden": "true" }, ...[...list.map((snap) => snap.a.length), state.current.length].map((n) => el("i", { style: { height: `${Math.max(6, (n / high) * 100)}%` } })));
  const slider = el("input", { type: "range", min: 0, max: list.length, step: 1, "aria-label": "Version", style: { "--count": list.length + 1 } });
  let waiting = 0;
  slider.oninput = () => { waiting ||= requestAnimationFrame(() => { waiting = 0; state.at = list[slider.value] ?? null; draw(); }); };
  bars.onpointerdown = (e) => { const i = [...bars.children].findIndex((bar) => e.clientX <= bar.getBoundingClientRect().right); state.at = list[i < 0 ? list.length : i] ?? null; draw(); slider.focus(); };
  const step = (by) => { const i = (state.at ? list.indexOf(state.at) : list.length) + by; if (i < 0 || i > list.length) return; state.at = list[i] ?? null; draw(); };
  parts = {
    bars, slider, title: el("strong", { "aria-live": "polite" }), count: el("small"),
    older: iconButton("left", "Older version", () => step(-1), { type: "button" }), newer: iconButton("right", "Newer version", () => step(1), { type: "button" }), now: el("button", { type: "button", className: "button", textContent: "Now", onclick: toNow }),
    body: el("div", { className: "timemachine-body" }), foot: el("div", { className: "timemachine-foot" }),
  };
  root.replaceChildren(head, el("div", { className: "timemachine-time" }, el("div", { className: "timemachine-title" }, parts.title, parts.count), bars, slider, el("div", { className: "row" }, parts.older, parts.newer, el("span"), parts.now)), parts.body, parts.foot);
  draw();
}
function toNow() { state.at = null; if (parts) draw(); }

function draw() {
  const { list, at } = state, i = at ? list.indexOf(at) : list.length;
  parts.slider.value = String(i);
  parts.title.textContent = at ? when(at.t) : "Now";
  parts.slider.setAttribute("aria-valuetext", parts.title.textContent);
  parts.count.textContent = at ? `Version ${i + 1} of ${list.length}` : plural(list.length, "earlier version");
  [...parts.bars.children].forEach((bar, k) => bar.classList.toggle("on", k === i));
  parts.older.disabled = i === 0;
  parts.newer.disabled = parts.now.disabled = !at;
  state.chosen.clear();
  if (state.what === "notes") drawNotes(); else drawDoc();
}
const group = (title, hint, rows, count = rows.length) => rows.length > 0 && el("section", {}, el("h3", { textContent: `${title} (${count.toLocaleString("en")})` }), hint && el("p", { className: "note", textContent: hint }), ...rows, count > rows.length && el("p", { className: "note", textContent: `And ${(count - rows.length).toLocaleString("en")} more.` }));

/* ---- Annotations and bookmarks */
function versionOf(snap) {
  const { items, rest } = read(keeper().book, snap);
  return { annotations: items.filter(goodAnnotation), marks: Array.isArray(rest?.marks) ? rest.marks.filter(goodMark) : [], data: rest?.data && typeof rest.data === "object" && !Array.isArray(rest.data) ? rest.data : {} };
}
function drawDoc() {
  const { doc } = app, { at } = state;
  if (!at) {
    if (!replaying()) preview(null);
    parts.body.replaceChildren(el("p", { className: "note", textContent: "Drag the slider to the left to see the pages as they were. Nothing changes until you bring something back." }));
    parts.foot.replaceChildren(el("button", { type: "button", className: "button", disabled: !state.current.length, textContent: "Replay how this was marked up", onclick: () => startReplay() }));
    return;
  }
  stopReplay();
  setTool(null);
  const then = versionOf(at), diff = compare(then.annotations, state.current), marks = compare(then.marks, doc.saved.marks);
  preview({ doc, items: then.annotations, frames: state.marks ? new Map([...diff.gone.map((a) => [a.id, "gone"]), ...diff.changed.map(([a]) => [a.id, "changed"])]) : null, ghosts: state.marks ? diff.added.filter(goodAnnotation) : [] });
  const nothing = !diff.gone.length && !diff.changed.length && !diff.added.length && !marks.gone.length && !marks.changed.length && !marks.added.length;
  const checks = [];
  const row = (key, a, name, choose = true) => {
    const box = choose && el("input", { type: "checkbox", "aria-label": `Choose ${name}` });
    if (box) { box.onchange = () => { if (box.checked) state.chosen.add(key); else state.chosen.delete(key); foot(); }; checks.push(box); }
    return el("div", { className: "item" }, box, el("button", { type: "button", className: "go", onclick: () => goTo(a) }, a.color && el("i", { style: { background: a.color } }), el("span", { textContent: name }), el("small", { textContent: `p. ${a.page}` })));
  };
  const nameOf = (a) => { const text = (a.text || a.comment || "").replace(/\s+/g, " ").trim(); return `${NAMES[a.type] ?? "Annotation"}${text ? `: ${text.length > 90 ? `${text.slice(0, 90)}…` : text}` : ""}`; };
  const rows = (list, make) => list.slice(0, ROWS).map(make);
  const show = el("input", { type: "checkbox", checked: state.marks, onchange: () => { state.marks = show.checked; draw(); parts.body.querySelector(".timemachine-check input")?.focus(); } });
  parts.body.replaceChildren(...[
    el("p", { textContent: `${plural(then.annotations.length, "annotation")} and ${plural(then.marks.length, "bookmark")} then.${nothing ? " They are the same now." : ""}` }),
    !nothing && el("label", { className: "timemachine-check" }, show, "Point out the differences on the pages"),
    group("Not there any more", state.marks && diff.gone.length > 0 && "In a blue frame on the pages.", [...rows(diff.gone, (a) => row(a.id, a, nameOf(a))), ...rows(marks.gone, (m) => row(`mark ${m.id}`, m, `Bookmark: ${m.title}`))], diff.gone.length + marks.gone.length),
    group("Changed since", state.marks && diff.changed.length > 0 && "In a dashed frame, as they were then.", [...rows(diff.changed, ([a]) => row(a.id, a, nameOf(a))), ...rows(marks.changed, ([m]) => row(`mark ${m.id}`, m, `Bookmark: ${m.title}`))], diff.changed.length + marks.changed.length),
    group("Added since", state.marks && diff.added.length > 0 && "Faint on the pages.", [...rows(diff.added, (a) => row(a.id, a, nameOf(a), false)), ...rows(marks.added, (m) => row(m.id, m, `Bookmark: ${m.title}`, false))], diff.added.length + marks.added.length),
  ].filter(Boolean));
  function foot() {
    const some = state.chosen.size;
    parts.foot.replaceChildren(...[
      checks.length > 0 && el("button", { type: "button", className: `button${some ? " primary" : ""}`, disabled: !some, textContent: some ? `Bring back ${some} chosen` : "Bring back what you choose", onclick: () => bringBack(then, state.chosen) }),
      checks.length > 0 && el("button", { type: "button", className: "button", textContent: some === checks.length ? "Choose none" : "Choose all", onclick: () => { const on = some !== checks.length; for (const box of checks) if (box.checked !== on) box.click(); } }),
      el("button", { type: "button", className: "button", disabled: nothing && sameThing(then.data, doc.saved.data ?? {}), title: "Annotations, bookmarks and everything else become as they were. You can undo this.", textContent: "Go back to this version", onclick: () => bringBack(then, null) }),
    ].filter(Boolean));
  }
  foot();
}
function goTo(a) {
  const points = a.strokes ? a.strokes.flat() : a.points ?? (a.rects ?? (a.rect ? [a.rect] : [])).map((r) => [r[0], r[3]]);
  app.view.goTo(a.page, points.length ? { x: Math.min(...points.slice(0, 5000).map((p) => p[0])), y: Math.max(...points.slice(0, 5000).map((p) => p[1])) } : null);
}
/** chosen: a set of ids, or null for everything, which also takes away what was added since. */
async function bringBack(then, chosen) {
  const { doc } = app, { saved } = doc, label = chosen ? `bring back ${plural(chosen.size, "thing")}` : `go back to ${when(state.at.t)}`;
  await keeperOf(doc).now(); // so that "now" is a version as well
  const old = { annotations: saved.annotations, marks: saved.marks, data: saved.data ?? {} };
  const merge = (now, was, prefix = "") => {
    if (!chosen) return structuredClone(was);
    const next = [...now];
    for (const [place, item] of was.entries()) {
      if (!chosen.has(prefix + item.id)) continue;
      const i = next.findIndex((other) => other.id === item.id);
      if (i >= 0) next[i] = structuredClone(item); else next.splice(Math.min(place, next.length), 0, structuredClone(item));
    }
    return next;
  };
  const next = { annotations: merge(old.annotations, then.annotations).filter((a) => a.page <= doc.pages), marks: merge(old.marks, then.marks, "mark "), data: chosen ? old.data : structuredClone(then.data) };
  const put = (values) => () => {
    for (const key of ["annotations", "marks", "data"]) if (saved[key] !== values[key]) { saved[key] = values[key]; doc.changed(key); }
  };
  state.at = null;
  preview(null);
  doc.history.do(label, put(next), put(old));
  toast(chosen ? `Brought back ${plural(chosen.size, "thing")}.` : "Everything is as it was then.", { undo: () => runCommand("undo") });
}

/* ---- Notes */
const nameOfNote = (note) => note.title || note.text.split("\n").map((line) => line.replace(/^[\s#>*+-]+/, "").trim()).find(Boolean)?.slice(0, 60) || "New note";
/** The old text, with the part that is different now marked. */
function marked(then, now) {
  let a = 0, b = 0;
  const max = Math.min(then.length, now.length);
  while (a < max && then[a] === now[a]) a++;
  while (b < max - a && then.at(-1 - b) === now.at(-1 - b)) b++;
  return el("p", { className: "timemachine-text" }, then.slice(0, a), el("mark", { textContent: then.slice(a, then.length - b) }), then.slice(then.length - b));
}
function drawNotes() {
  preview(null);
  parts.foot.replaceChildren();
  const { at } = state;
  if (!at) return parts.body.replaceChildren(el("p", { className: "note", textContent: "Drag the slider to the left to see earlier versions of your notes." }));
  const then = read(keeper().book, at).items.filter(goodNote), text = ({ title, text: words }) => ({ title: title || "", text: words });
  const diff = compare(then.map((n) => ({ id: n.id, ...text(n) })), state.current.map((n) => ({ id: n.id, ...text(n) }))), full = new Map(then.map((n) => [n.id, n]));
  const row = (note, now) => el("details", {}, el("summary", {}, el("span", { textContent: nameOfNote(note) }), el("small", { textContent: now ? "Changed since" : "Deleted since" })),
    el("small", { textContent: note.doc ? `Notes of ${typeof note.docName === "string" && note.docName ? note.docName : "a PDF"}` : "Notebook" }), now ? marked(note.text, now.text) : el("p", { className: "timemachine-text", textContent: note.text }),
    el("button", { type: "button", className: "button", textContent: now ? "Bring back this version" : "Bring back this note", onclick: () => bringBackNote(note, now) }));
  const rows = [...diff.changed.map(([n, now]) => row(full.get(n.id), now)), ...diff.gone.map((n) => row(full.get(n.id), null))];
  parts.body.replaceChildren(...[el("p", { textContent: `${plural(then.length, "note")} then.${rows.length ? "" : " None of them has changed since."}` }), ...rows, diff.added.length > 0 && el("p", { className: "note", textContent: `${plural(diff.added.length, "note")} written since.` })].filter(Boolean));
  if (rows.length === 1) rows[0].open = true;
}
async function bringBackNote(note, now) {
  if (note.doc !== null && typeof note.doc !== "string") note = { ...note, doc: null };
  await noteKeeper().now();
  // The library owns the notes, so it is asked to put this one back.
  const send = (one) => { const job = { note: { id: one.id, title: String(one.title ?? ""), text: one.text, doc: one.doc ?? note.doc ?? null, docName: String(note.docName ?? ""), created: Number(note.created) || Date.now() }, done: false }; emit("note-restore", job); return job.done; };
  if (!send(note)) return toast("The note could not be brought back.");
  toast(`“${nameOfNote(note)}” is back.`, now ? { undo: () => send({ ...note, title: now.title, text: now.text }) } : {});
  state.at = null;
}

/* ---- More */
function more(from) {
  const notes = state.what === "notes", one = keeper();
  openMenu(from, [
    ["Make a version now", async () => { const before = one.book.snaps.length; await one.now(); toast(one.book.snaps.length > before ? "Kept as a version." : "Nothing has changed since the last version."); refresh(); }],
    !notes && ["Replay how this was marked up", () => runCommand("timemachine-replay")], null,
    [notes ? "Delete all versions of the notes…" : "Delete all versions of this PDF…", async () => { if (!(await confirmBox("Delete the earlier versions?", `${plural(state.list?.length ?? 0, "earlier version")} of ${notes ? "your notes" : "what you marked in this PDF"} will be gone. What is there now stays.`, "Delete", true))) return; state.at = null; preview(null); await one.forget(); refresh(); }],
  ]);
}
on("saved-change", ({ doc, what }) => { if (doc === app.doc && what !== "position" && state.what === "doc") refreshSoon(); });
on("notes-change", () => { if (state.what === "notes") setTimeout(refreshSoon, 450); });
on("timemachine-change", refreshSoon);
on("timemachine-replay", () => { state.at = null; if (parts?.bars.isConnected) { draw(); } });
on("tool-change", (id) => { if (id && state.at) toNow(); });
on("escape", () => { if (state.at) toNow(); });
on("tab-change", ({ tab, before }) => { if (tab?.doc === before?.doc) return; state.at = null; if (!replaying()) preview(null); if (tab) state.what = "doc"; refreshSoon(); });
