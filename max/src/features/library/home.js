/* The library: the first thing the person sees. */
import { $, app, db, debounce, el, formatSize, icon, iconButton, on, plural, prefs, runCommand, toast } from "../../core/api.js";
import { collectionMenu, documentMenu, newCollection, openWorkspace, organise, remove, saveWorkspace, setFinished, toggleFavorite, workspaceMenu } from "./actions.js";
import { changed, lists, loaded, nameOf, openDocument, progressOf, records, statusOf, tagsInUse } from "./records.js";
import { days, formatTime, secondsOf, streak, today, trackerLoaded } from "./tracker.js";
import { goalRing, renderStats } from "./stats.js";

const state = { section: "all", value: null, query: "", sort: prefs.get("library-sort", "opened"), list: prefs.get("library-list", false), selecting: false, selected: new Set(), last: null };
const SORTS = [["opened", "Last read"], ["added", "Last added"], ["name", "Name"], ["progress", "Progress"], ["time", "Time read"], ["size", "Size"], ["pages", "Pages"]];
const SECTIONS = [["all", "All PDFs", "library-books"], ["reading", "Reading now", "open"], ["unread", "Not started", "clock"], ["finished", "Finished", "check"], ["favorites", "Favorites", "star"]];

const nav = el("nav", { className: "library-nav", "aria-label": "Library sections" }), main = el("div", { className: "library-main" });
$("home-screen").replaceChildren(el("div", { className: "library" }, nav, main));

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
function ago(time) {
  const start = (n) => new Date(n).setHours(0, 0, 0, 0), gone = Math.round((start(Date.now()) - start(time)) / 864e5);
  return gone < 1 ? "today" : gone < 7 ? relative.format(-gone, "day") : gone < 31 ? relative.format(-Math.round(gone / 7), "week") : gone < 365 ? relative.format(-Math.round(gone / 30.4), "month") : relative.format(-Math.round(gone / 365), "year");
}
const timeOf = () => { const times = new Map(); for (const day of days.values()) for (const [id, doc] of Object.entries(day.docs)) times.set(id, (times.get(id) ?? 0) + doc.seconds); return times; };

/* Covers are read when they come near the screen. */
const covers = new Map();
const seer = new IntersectionObserver((entries) => { for (const { target, isIntersecting } of entries) if (isIntersecting) { seer.unobserve(target); showCover(target); } }, { root: $("home-screen"), rootMargin: "400px" });
async function showCover(node) {
  const { id } = node.dataset;
  if (!covers.has(id)) { const cover = await db.get("covers", id).catch(() => null); if (cover) covers.set(id, cover); }
  const cover = covers.get(id);
  if (cover) node.replaceChildren(el("img", { src: cover, alt: "", draggable: false }));
}
function coverOf(record) {
  const node = el("span", { className: "library-cover", dataset: { id: record.id } }, el("span", { className: "library-plain" }, record.locked && icon("library-lock"), el("b", { textContent: nameOf(record) })));
  if (covers.has(record.id)) showCover(node); else seer.observe(node);
  return node;
}
const progress = (record) => el("i", { className: "library-progress", role: "img", "aria-label": `${Math.round(progressOf(record) * 100)}% read` }, el("i", { style: { width: `${progressOf(record) * 100}%` } }));
const placeText = (record) => (record.finished ? "Finished" : statusOf(record) === "unread" ? plural(record.pages, "page") : `Page ${record.page} of ${record.pages}`);

function go(section, value = null) { Object.assign(state, { section, value, selected: new Set(), selecting: false }); draw(); $("home-screen").scrollTop = 0; }
function drawNav() {
  const list = [...records.values()], count = (test) => list.filter(test).length;
  const link = (section, label, name, n, value = null, more) => {
    const button = el("button", { type: "button", "aria-current": state.section === section && state.value === value ? "page" : undefined, onclick: () => go(section, value) }, icon(name), el("span", { textContent: label }), n > 0 && el("small", { textContent: n }));
    if (!more) return button;
    button.oncontextmenu = (e) => { e.preventDefault(); more(button); };
    return el("div", { className: "library-nav-row" }, button, iconButton("more", `Change ${label}`, (e) => more(e.currentTarget)));
  };
  nav.replaceChildren(
    el("div", { className: "library-brand" }, el("i"), el("strong", { textContent: "Folio Max" })),
    ...SECTIONS.map(([id, label, name]) => link(id, label, name, id === "all" ? list.length : id === "favorites" ? count((r) => r.favorite) : count((r) => statusOf(r) === id))),
    el("div", { className: "library-nav-head" }, el("h3", { textContent: "Collections" }), iconButton("plus", "New collection", async () => { const name = await newCollection(); if (name) go("collection", name); })),
    ...lists.collections.map((name) => link("collection", name, "library-folder", count((r) => r.collections.includes(name)), name, (owner) => collectionMenu(owner, name, (next) => (state.section === "collection" && state.value === name ? go(next ? "collection" : "all", next) : draw())))),
    ...(lists.collections.length ? [] : [el("p", { className: "note", textContent: "Group PDFs that belong together." })]),
    ...(tagsInUse().length ? [el("div", { className: "library-nav-head" }, el("h3", { textContent: "Tags" })), el("div", { className: "library-chips" }, ...tagsInUse().map(([tag, n]) => el("button", { type: "button", "aria-pressed": state.section === "tag" && state.value === tag, title: plural(n, "PDF"), textContent: tag, onclick: () => (state.section === "tag" && state.value === tag ? go("all") : go("tag", tag)) })))] : []),
    el("div", { className: "library-nav-head" }, el("h3", { textContent: "More" })),
    link("workspaces", "Workspaces", "library-stack", lists.workspaces.length), link("stats", "Reading statistics", "library-chart", 0),
    el("button", { type: "button", onclick: () => runCommand("panel-notes") }, icon("note"), el("span", { textContent: "Notes" })),
    el("button", { type: "button", onclick: () => runCommand("library-backup") }, icon("save"), el("span", { textContent: "Back up everything" })),
    el("button", { type: "button", onclick: () => runCommand("library-restore") }, icon("undo"), el("span", { textContent: "Restore a backup" })),
    el("button", { type: "button", onclick: () => runCommand("library-import-folio") }, icon("library-import"), el("span", { textContent: "Bring your things from Folio" })));
}
const openButton = (big) => {
  const node = el("button", { type: "button", className: `library-open${big ? " big" : ""}`, onclick: () => runCommand("open") }, el("strong", {}, el("span", { textContent: "Open a PDF" })), el("small", { textContent: big ? "Drop files anywhere in this window, or click to choose them" : "Drop files here, or click to choose" }));
  return node;
};
function todayTile() {
  const days = streak();
  return el("button", { type: "button", className: "library-today-tile", title: "Reading statistics", onclick: () => go("stats") }, goalRing(84), el("span", {}, el("b", { textContent: secondsOf(today()) >= 60 ? `${formatTime(secondsOf(today()))} today` : "No reading yet today" }), el("small", { textContent: days ? `${plural(days, "day")} in a row` : "A minute a day makes a streak" })));
}

function matching() {
  const words = state.query.toLowerCase().split(/\s+/).filter(Boolean), { section, value } = state;
  const list = [...records.values()].filter((record) => (section === "all" || (section === "favorites" ? record.favorite : section === "collection" ? record.collections.includes(value) : section === "tag" ? record.tags.includes(value) : statusOf(record) === section))
    && words.every((word) => (word[0] === "#" ? record.tags.some((tag) => tag.toLowerCase().startsWith(word.slice(1))) : `${record.title} ${record.name} ${record.info.title ?? ""} ${record.info.author ?? ""} ${record.tags.join(" ")} ${record.collections.join(" ")}`.toLowerCase().includes(word))));
  const times = state.sort === "time" ? timeOf() : null;
  const by = { opened: (a, b) => b.opened - a.opened, added: (a, b) => b.added - a.added, name: (a, b) => nameOf(a).localeCompare(nameOf(b), "en", { numeric: true }), progress: (a, b) => progressOf(b) - progressOf(a), time: (a, b) => (times.get(b.id) ?? 0) - (times.get(a.id) ?? 0), size: (a, b) => b.size - a.size, pages: (a, b) => b.pages - a.pages };
  return list.sort(Object.hasOwn(by, state.sort) ? by[state.sort] : by.opened);
}
function pick(record, event, list) {
  const { selected } = state;
  if (event.shiftKey && state.last) {
    const a = list.findIndex((r) => r.id === state.last), b = list.indexOf(record);
    if (a >= 0) for (const other of list.slice(Math.min(a, b), Math.max(a, b) + 1)) selected.add(other.id);
  } else if (!selected.delete(record.id)) selected.add(record.id);
  state.last = record.id;
  state.selecting = selected.size > 0 || state.selecting;
  drawList();
}
function card(record, list) {
  const on = state.selected.has(record.id);
  const open = (e) => (state.selecting || e.ctrlKey || e.metaKey || e.shiftKey ? pick(record, e, list) : openDocument(record.id));
  const node = el("li", { className: `library-card${on ? " picked" : ""}`, oncontextmenu: (e) => { e.preventDefault(); documentMenu({ x: e.clientX, y: e.clientY }, record); } },
    el("button", { type: "button", className: "library-go", title: record.name, "aria-pressed": state.selecting ? on : undefined, onclick: open }, coverOf(record), el("span", { className: "library-title", textContent: nameOf(record) }), el("small", { className: "library-place-text", textContent: placeText(record) }), el("small", { className: "library-when", textContent: `${ago(record.opened)[0].toUpperCase()}${ago(record.opened).slice(1)}` }), state.list && el("small", { className: "library-size", textContent: record.size ? formatSize(record.size) : "" }), progress(record)),
    state.list && el("span", { className: "library-row-tags", textContent: record.tags.join(", ") }),
    iconButton("star", record.favorite ? `Remove ${nameOf(record)} from favorites` : `Add ${nameOf(record)} to favorites`, () => toggleFavorite(record), { className: `icon library-star${record.favorite ? " on" : ""}`, "aria-pressed": record.favorite }),
    iconButton("more", `More for ${nameOf(record)}`, (e) => documentMenu(e.currentTarget, record), { className: "icon library-more" }));
  if (state.selecting) node.prepend(el("i", { className: "library-tick" }, on && icon("check")));
  return node;
}
const MOST = 20;
/** Drawing again replaces the buttons. Whoever works with the keyboard stays where they were. */
function keepingFocus(draw) {
  const at = document.activeElement, home = $("home-screen");
  if (!home.contains(at)) return draw();
  const boxOf = (card) => card?.querySelector(".library-cover")?.dataset.id, card = at.closest(".library-card"), id = boxOf(card), place = card && [...card.querySelectorAll("button")].indexOf(at), text = at.textContent, label = at.getAttribute("aria-label");
  draw();
  if (home.contains(at)) return;
  const next = card ? [...home.querySelectorAll(".library-card")].find((other) => boxOf(other) === id)?.querySelectorAll("button")[place] : at.id ? $(at.id) : [...home.querySelectorAll("button, select")].find((other) => other.textContent === text && other.getAttribute("aria-label") === label);
  next?.focus({ preventScroll: true });
  if (next?.type === "search") next.setSelectionRange(next.value.length, next.value.length);
}
let listBox = null, bulk = null, selectButton = null;
const drawList = () => keepingFocus(paintList);
function paintList() {
  if (!listBox) return;
  const list = matching(), chosen = [...state.selected].map((id) => records.get(id)).filter(Boolean);
  listBox.className = state.list ? "library-rows" : "library-grid";
  const nothing = state.query ? ["Nothing found", "No name, author or tag matches that."] : { favorites: ["No favorites yet", "Use the star on a PDF to keep it here."], reading: ["Nothing in progress", "PDFs you have started appear here."], unread: ["Nothing waiting", "PDFs you have opened but not read appear here."], finished: ["Nothing finished yet", "A PDF moves here when you have read its last page."], collection: ["This collection is empty", "Choose “Tags and collections” in the menu of a PDF to add it."] }[state.section] ?? ["Nothing here", ""];
  listBox.replaceChildren(...(list.length ? list.map((record) => card(record, list)) : [el("li", { className: "empty" }, el("strong", { textContent: nothing[0] }), el("p", { textContent: nothing[1] }))]));
  bulk.hidden = !state.selecting;
  selectButton.setAttribute("aria-pressed", state.selecting);
  if (!state.selecting) return;
  const act = (label, action, danger) => el("button", { type: "button", className: danger ? "button library-danger" : "button", disabled: !chosen.length, textContent: label, onclick: action });
  const end = () => { state.selecting = false; state.selected.clear(); draw(); };
  bulk.replaceChildren(el("b", { textContent: chosen.length ? `${chosen.length} selected` : "Select PDFs" }), el("button", { type: "button", className: "button", textContent: "All", onclick: () => { list.forEach((record) => state.selected.add(record.id)); drawList(); } }),
    act("Open", async () => { if (chosen.length > MOST) return toast(`That is a lot of tabs. Choose up to ${MOST} PDFs to open together.`); end(); await openWorkspace({ tabs: chosen.map(({ id, name }) => ({ id, name })) }); }), act("Favorite", () => { const on = !chosen.every((r) => r.favorite); for (const record of chosen) { record.favorite = on; changed(record); } }),
    act("Tags and collections", () => organise(chosen)), act("Finished", () => setFinished(chosen, !chosen.every((r) => r.finished))), act("Remove", async () => { if (await remove(chosen.map((r) => r.id))) end(); }, true), el("button", { type: "button", className: "button", textContent: "Done", onclick: end }));
}
function drawLibrary() {
  if (!records.size) {
    listBox = null;
    return main.replaceChildren(el("div", { className: "library-welcome" }, openButton(true), el("div", { className: "library-ways" },
      el("button", { type: "button", onclick: () => runCommand("library-import-folio") }, icon("library-import"), el("span", {}, el("b", { textContent: "Bring your things from Folio" }), el("small", { textContent: "Notes, highlights and bookmarks from the simple version" }))),
      el("button", { type: "button", onclick: () => runCommand("library-restore") }, icon("undo"), el("span", {}, el("b", { textContent: "Restore a backup" }), el("small", { textContent: "From this app, on this or another computer" }))),
      el("button", { type: "button", onclick: () => runCommand("guide-browse") }, icon("command"), el("span", {}, el("b", { textContent: "See everything it can do" }), el("small", { textContent: "A list of all features, with a button to try each one" }))))
    , el("p", { className: "note", textContent: "Everything stays on this computer. Nothing is uploaded." })));
  }
  const going = [...records.values()].filter((r) => statusOf(r) === "reading").sort((a, b) => b.opened - a.opened).slice(0, 4);
  const search = el("input", { type: "search", id: "library-search", placeholder: "Search names, authors and #tags", "aria-label": "Search the library", value: state.query, oninput: (e) => { state.query = e.target.value; drawList(); } });
  const sort = el("select", { "aria-label": "Sort by", onchange: (e) => { state.sort = e.target.value; prefs.set("library-sort", state.sort); drawList(); } }, ...SORTS.map(([value, label]) => el("option", { value, textContent: label, selected: value === state.sort })));
  const view = iconButton(state.list ? "library-grid" : "list", state.list ? "Show as pictures" : "Show as a list", () => { state.list = !state.list; prefs.set("library-list", state.list); draw(); });
  listBox = el("ul");
  selectButton = el("button", { type: "button", className: "button", textContent: "Select", onclick: () => { state.selecting = !state.selecting; state.selected.clear(); drawList(); } });
  bulk = el("div", { className: "library-bulk", role: "toolbar", "aria-label": "Selected PDFs", hidden: true });
  const title = state.section === "collection" || state.section === "tag" ? state.value : SECTIONS.find(([id]) => id === state.section)[1];
  main.replaceChildren(...(state.section === "all" ? [el("div", { className: "library-top-row" }, openButton(false), todayTile())] : []),
    ...(state.section === "all" && going.length && !state.query ? [el("h2", { textContent: "Continue reading" }), el("div", { className: "library-going" }, ...going.map((record) => el("button", { type: "button", title: record.name, onclick: () => openDocument(record.id) }, coverOf(record), el("span", {}, el("b", { textContent: nameOf(record) }), el("small", { textContent: `${placeText(record)}, ${ago(record.opened)}` }), progress(record)))))] : []),
    el("div", { className: "library-bar" }, el("h2", { textContent: title }), search, sort, view, selectButton), bulk, listBox);
  drawList();
}
function drawWorkspaces() {
  main.replaceChildren(el("div", { className: "library-bar" }, el("h2", { textContent: "Workspaces" }), el("button", { type: "button", className: "button primary", textContent: "Save the open tabs", disabled: !app.tabs.length, onclick: saveWorkspace })),
    el("p", { className: "note", textContent: "A workspace keeps a set of PDFs together, each on the page where you left it." }),
    lists.workspaces.length ? el("ul", { className: "library-workspaces" }, ...lists.workspaces.map((workspace) => el("li", {}, el("button", { type: "button", onclick: () => openWorkspace(workspace) }, icon("library-stack"), el("span", {}, el("b", { textContent: workspace.name }), el("small", { textContent: workspace.tabs.map((tab) => `${records.has(tab.id) ? nameOf(records.get(tab.id)) : tab.name.replace(/\.pdf$/i, "")} (page ${tab.page})`).join(", ") }))), iconButton("more", `More for ${workspace.name}`, (e) => workspaceMenu(e.currentTarget, workspace)))))
      : el("div", { className: "empty" }, el("strong", { textContent: "No workspaces yet" }), el("p", { textContent: "Open the PDFs you use together, then choose “Save workspace” in Ctrl+K." })));
}
export const draw = () => keepingFocus(paint);
function paint() {
  drawNav();
  if (state.section === "stats") renderStats(main); else if (state.section === "workspaces") drawWorkspaces(); else drawLibrary();
}
export const show = (section) => go(section);
const visible = () => !app.tab;
on("library-change", debounce(() => { if (visible() && state.section !== "stats") draw(); }, 20));
on("tab-change", ({ tab }) => { if (!tab) draw(); });
await Promise.all([loaded, trackerLoaded]);
draw();
