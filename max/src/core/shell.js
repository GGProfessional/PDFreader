/* The frame around the pages: tab strip, toolbar, status bar, Ctrl+K box, shortcuts, settings. */
import { app, closeTab, duplicateTab, openFile, reopenTab, canReopen, showTab, splitWith } from "./docs.js";
import { emit, on } from "./bus.js";
import { command, commandForKey, commands, getCommand, isAvailable, isChecked, keyOfEvent, keysOf, normalKey, recentCommands, runCommand, setKeys } from "./commands.js";
import { $, clamp, debounce, el, icon, iconButton } from "./dom.js";
import { currentSelection, hidePop, popOpen } from "./selection.js";
import { prefs } from "./store.js";
import { applyTheme, isDark, setTheme, themeName, THEMES } from "./theme.js";
import { activeTool, setTool } from "./tools.js";
import { closeMenu, dialog, openMenu, overlayKey, overlayOpen, toast } from "./ui.js";

/* ---- Files and tabs */
$("home").append(icon("home"));
$("home").onclick = () => showTab(null);
$("tab-add").append(icon("plus"));
$("tab-add").onclick = () => runCommand("open");
$("palette-open").prepend(icon("search"));
$("palette-open").onclick = () => openPalette();
$("file").onchange = async () => { const files = [...$("file").files]; $("file").value = ""; await openFiles(files); };
/** Opens files; the last one ends up in front. Files that are not PDFs are offered to features ("open-other" event). */
export async function openFiles(files) {
  const pdfs = files.filter((file) => /\.pdf$/i.test(file.name) || file.type === "application/pdf"), others = files.filter((file) => !pdfs.includes(file));
  if (others.length) emit("open-other", others);
  for (const [i, file] of pdfs.entries()) await openFile(file, { background: i < pdfs.length - 1 && !!app.tab });
}

let dragged = null;
function drawTabs() {
  $("home").setAttribute("aria-pressed", !app.tab);
  $("tabs").replaceChildren(...app.tabs.map((tab) => {
    const node = el("div", { className: "tab", role: "tab", tabIndex: 0, title: tab.doc.name, "aria-selected": tab === app.tab, draggable: true },
      el("span", { textContent: tab.doc.baseName }), iconButton("close", `Close ${tab.doc.name}`, (e) => { e.stopPropagation(); closeTab(tab); }));
    if (tab === app.split) node.classList.add("in-split");
    node.onclick = () => showTab(tab);
    node.onauxclick = (e) => { if (e.button === 1) closeTab(tab); };
    node.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showTab(tab); } };
    node.oncontextmenu = (e) => { e.preventDefault(); openMenu(node, [
      ["Close", () => closeTab(tab), "Ctrl+W"], ["Close the others", async () => { for (const other of app.tabs.filter((t) => t !== tab)) await closeTab(other); }], null,
      ["Open beside the current one", () => splitWith(tab)], ["Second view of this file", () => duplicateTab(tab)]]); };
    node.ondragstart = (e) => { dragged = tab; e.dataTransfer.setData("text/x-folio-tab", tab.id); };
    node.ondragover = (e) => { if (dragged) e.preventDefault(); };
    node.ondrop = (e) => { if (!dragged || dragged === tab) return; e.preventDefault(); app.tabs.splice(app.tabs.indexOf(dragged), 1); app.tabs.splice(app.tabs.indexOf(tab), 0, dragged); dragged = null; drawTabs(); };
    node.ondragend = () => { dragged = null; };
    return node;
  }));
  $("tabs").querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
$("tabs").addEventListener("wheel", (e) => { if (!e.ctrlKey) $("tabs").scrollLeft += e.deltaY + e.deltaX; }, { passive: true });
on("tabs-change", drawTabs);
on("opening", (count) => document.body.classList.toggle("busy", count > 0));

/* ---- Page number and zoom */
const pageInput = el("input", { id: "page-input", inputMode: "numeric", autocomplete: "off", title: "Go to page (G)", "aria-label": "Page number" });
const pageTotal = el("span", { id: "page-total" });
const zoomButton = el("button", { id: "zoom", title: "Zoom level", textContent: "100%", onclick: () => zoomMenu() });
$("reader-controls").append(iconButton("up", "Previous page (←)", () => runCommand("page-previous")), iconButton("down", "Next page (→)", () => runCommand("page-next")), pageInput, pageTotal,
  iconButton("minus", "Zoom out (Ctrl −)", () => runCommand("zoom-out")), zoomButton, iconButton("plus", "Zoom in (Ctrl +)", () => runCommand("zoom-in")),
  iconButton("search", "Search (Ctrl+F)", () => runCommand("find")), iconButton("undo", "Undo (Ctrl+Z)", () => runCommand("undo"), { id: "undo" }), iconButton("redo", "Redo (Ctrl+Y)", () => runCommand("redo"), { id: "redo" }));
function zoomMenu() {
  const { viewer } = app.view, now = viewer.currentScaleValue;
  const set = (label, value, hint) => [label, () => app.view.setZoom(value), hint, now === String(value)];
  openMenu(zoomButton, [set("Automatic", "auto"), set("Fit to width", "page-width", "W"), set("Fit to page", "page-fit", "Ctrl+0"), set("Real size", "page-actual"), null, ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 8].map((s) => set(`${s * 100}%`, s))]);
}
const showPage = () => {
  if (!app.view) return;
  if (document.activeElement !== pageInput) pageInput.value = app.view.page;
  pageTotal.textContent = `/ ${app.doc.pages}`;
  zoomButton.textContent = `${Math.round(app.view.viewer.currentScale * 100)}%`;
};
for (const name of ["page-change", "scale-change", "tab-change"]) on(name, showPage);
pageInput.onfocus = () => pageInput.select();
pageInput.onblur = showPage;
pageInput.onkeydown = (e) => {
  e.stopPropagation();
  if (e.key === "Escape") return app.view.focus();
  if (e.key !== "Enter") return;
  const n = Number(pageInput.value);
  if (Number.isInteger(n) && n >= 1 && n <= app.doc.pages) { app.view.goTo(n); app.view.focus(); } else { toast(`Enter a page between 1 and ${app.doc.pages}.`); pageInput.select(); }
};

/* ---- Toolbar groups, made from the commands */
const GROUPS = [["pinned", "Pinned"], ["read", "Read"], ["markup", "Mark up"], ["tools", "Tools"], ["study", "Study"], ["play", "Play"]];
let group = prefs.get("ribbon", "read");
const DEFAULT_PINS = ["toggle-split", "find", "print", "save-copy"];
export const pins = () => prefs.get("pins", DEFAULT_PINS).filter((id) => getCommand(id));
export const togglePin = (id) => { const now = pins(); prefs.set("pins", now.includes(id) ? now.filter((other) => other !== id) : [...now, id]); drawRibbon(); };
function drawRibbon() {
  $("ribbon-tabs").replaceChildren(...GROUPS.map(([id, label]) => el("button", { role: "tab", "aria-selected": id === group, textContent: label, onclick: () => { group = id; prefs.set("ribbon", id); drawRibbon(); } })));
  const list = group === "pinned" ? pins().map(getCommand) : commands().filter((item) => item.ribbon === group).sort((a, b) => a.order - b.order);
  $("ribbon").replaceChildren(...list.map((item) => {
    const node = el("button", { className: "tool", title: [item.title, keysOf(item)[0] && `(${keysOf(item)[0]})`].filter(Boolean).join(" "), onclick: () => runCommand(item, node) }, icon(item.icon ?? "star"), el("span", { textContent: item.label ?? item.title }));
    node.item = item;
    node.oncontextmenu = (e) => { e.preventDefault(); openMenu(node, [[pins().includes(item.id) ? "Unpin" : "Pin to the Pinned group", () => togglePin(item.id)], ["Change the shortcut", () => openShortcuts(item.title)]]); };
    return node;
  }));
  drawState();
  fitRibbon();
}
/* Tools that do not fit in the window go into a menu at the end. */
const moreTools = el("button", { id: "ribbon-more", className: "tool", "aria-haspopup": "menu", onclick: () => openMenu(moreTools, [...$("ribbon").children].filter((node) => node.hidden && node.item).map((node) => [`${node.item.title}`, () => (isAvailable(node.item) ? runCommand(node.item, moreTools) : toast("Open a PDF first.")), keysOf(node.item)[0] ?? "", isChecked(node.item)])) }, icon("more"), el("span"));
function fitRibbon() {
  const box = $("ribbon"), nodes = [...box.children].filter((node) => node.item);
  for (const node of nodes) node.hidden = false;
  moreTools.remove();
  const room = box.clientWidth;
  if (!room || box.scrollWidth <= room + 1) return;
  const ends = nodes.map((node) => node.offsetLeft + node.offsetWidth - box.offsetLeft);
  const fits = Math.max(1, ends.filter((end) => end <= room - 112).length);
  nodes.forEach((node, i) => { node.hidden = i >= fits; });
  moreTools.querySelector("span").textContent = `${nodes.length - fits} more`;
  box.append(moreTools);
}
new ResizeObserver(debounce(fitRibbon, 30)).observe($("ribbon"));
document.fonts?.ready.then(fitRibbon);
function drawState() {
  for (const node of $("ribbon").children) {
    if (!node.item) continue;
    node.disabled = !isAvailable(node.item);
    const checked = isChecked(node.item);
    if (checked === undefined) node.removeAttribute("aria-pressed"); else node.setAttribute("aria-pressed", checked);
  }
  $("undo").disabled = !app.doc?.history.canUndo;
  $("redo").disabled = !app.doc?.history.canRedo;
}
export const showRibbon = (id) => { group = id; drawRibbon(); };
let drawing = false;
on("commands-change", () => { if (drawing) return; drawing = true; queueMicrotask(() => { drawing = false; drawRibbon(); }); });
for (const name of ["state-change", "tab-change", "history-change", "tool-change", "panel-change", "pref-change"]) on(name, debounce(drawState, 0));

/* ---- Status bar: statusItem({ id, side: "left" | "right", title, run }) returns the element to fill in */
export function statusItem({ id, side = "right", title = "", run }) {
  const node = el(run ? "button" : "span", { id: `status-${id}`, title, ...(run ? { onclick: run } : {}) });
  $(`status-${side}`).append(node);
  return node;
}
const indexStatus = statusItem({ id: "index", side: "left" });
on("index-progress", ({ doc, done, total }) => { if (doc === app.doc) indexStatus.textContent = `Preparing search: ${Math.round((done / total) * 100)}%`; });
on("index-ready", ({ doc }) => { if (doc === app.doc) indexStatus.textContent = ""; });
on("tab-change", () => { indexStatus.textContent = ""; });

/* ---- Ctrl+K */
const paletteSources = [];
/** Adds results to the Ctrl+K box: paletteSource((query) => [{ title, hint, icon, run }]). Keep it quick; it runs on every key. */
export const paletteSource = (fn) => paletteSources.push(fn);
/** How well a query fits a text: 0 is no match, higher is better. */
export function score(query, text) {
  const q = query.toLowerCase(), t = text.toLowerCase();
  if (!q) return 1;
  const at = t.indexOf(q);
  if (at === 0) return 100;
  if (at > 0) return (/\W/.test(t[at - 1]) ? 80 : 50) - at / 10;
  if (q.split(/\s+/).every((word) => t.includes(word))) return 40;
  let i = 0, gaps = 0, last = -1;
  for (let k = 0; k < t.length && i < q.length; k++) if (t[k] === q[i]) { if (last >= 0) gaps += k - last - 1; last = k; i++; }
  return i === q.length && gaps < q.length * 3 ? 20 - gaps / q.length : 0;
}
let palette = null;
export function openPalette(start = "") {
  if (palette) return palette.close();
  const before = document.activeElement;
  const input = el("input", { type: "text", placeholder: "Type a command, a page number, or a file name", "aria-label": "Find a command", spellcheck: false, value: start });
  const list = el("div", { className: "results", role: "listbox" });
  const node = el("dialog", { id: "palette", "aria-label": "Commands" }, input, list);
  let at = 0, results = [];
  const choose = async (result) => { if (!result) return; node.close(); await result.run(); };
  const mark = () => { [...list.querySelectorAll("button")].forEach((button, i) => button.setAttribute("aria-selected", i === at)); list.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); };
  const draw = () => {
    const query = input.value.trim();
    const ofCommand = (item, hint = item.group) => ({ title: item.title, hint, keys: keysOf(item)[0], icon: item.icon, off: !isAvailable(item), checked: isChecked(item), run: () => runCommand(item) });
    results = [];
    if (/^\d+$/.test(query) && app.doc && +query >= 1 && +query <= app.doc.pages) results.push({ title: `Go to page ${query}`, icon: "forward", run: () => app.view.goTo(+query) });
    if (!query) {
      results.push(...recentCommands().filter(isAvailable).slice(0, 5).map((item) => ofCommand(item, "Recent")));
      results.push(...commands().filter(isAvailable).sort((a, b) => a.group.localeCompare(b.group)).map((item) => ofCommand(item)));
    } else {
      results.push(...commands().map((item) => [Math.max(score(query, item.title), score(query, `${item.keywords ?? ""} ${item.group}`) * 0.6) - (isAvailable(item) ? 0 : 30), item]).filter(([s]) => s > 4).sort((a, b) => b[0] - a[0]).slice(0, 40).map(([, item]) => ofCommand(item)));
      for (const source of paletteSources) { try { results.push(...source(query)); } catch (error) { console.error(error); } }
    }
    at = 0;
    list.replaceChildren(...results.map((result) => el("button", { role: "option", disabled: !!result.off, onclick: () => choose(result), onpointermove: () => { const i = results.indexOf(result); if (at !== i) { at = i; mark(); } } },
      icon(result.icon ?? "star"), el("span", { textContent: result.title }), result.checked && el("em", { textContent: "On" }), el("small", { textContent: result.off ? "Open a PDF first" : result.hint ?? "" }), result.keys && el("kbd", { textContent: result.keys }))));
    if (!results.length) list.append(el("p", { className: "empty", textContent: "Nothing with that name." }));
    mark();
  };
  input.oninput = draw;
  node.addEventListener("keydown", (e) => {
    e.stopPropagation();
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (step && results.length) { e.preventDefault(); at = clamp(at + step, 0, results.length - 1); mark(); }
    if (e.key === "Enter") { e.preventDefault(); if (!results[at]?.off) choose(results[at]); }
    if (keyOfEvent(e) === "Ctrl+K") { e.preventDefault(); node.close(); }
  });
  node.onclick = (e) => { if (e.target === node) node.close(); };
  node.onclose = () => { palette = null; node.remove(); if (document.activeElement === document.body) before?.focus?.({ preventScroll: true }); };
  palette = node;
  document.body.append(node);
  node.showModal();
  draw();
  input.focus();
}

/* ---- Shortcuts */
const repeatable = new Set(["page-next", "page-previous", "zoom-in", "zoom-out", "undo", "redo"]);
addEventListener("keydown", (e) => {
  if (e.isComposing || document.querySelector("dialog[open]")) return;
  if (overlayKey(e)) return;
  const typing = e.target.closest?.("input, textarea, select, [contenteditable=true]");
  if (e.key === "Escape") {
    if (closeMenu(true)) return;
    if (popOpen()) return hidePop();
    if (activeTool()) return setTool(null);
    if (typing) return app.view?.focus();
    return emit("escape");
  }
  const key = keyOfEvent(e);
  if (typing && !/^(Ctrl|Alt|F\d)/.test(key)) return;
  const item = commandForKey(key);
  if (!item) return;
  if (typing && ["undo", "redo", "select-all"].includes(item.id)) return;
  if (key === "Space" && e.target.closest?.("button, a")) return;
  if (key === "Ctrl+C") return;
  if (!isAvailable(item) || (e.repeat && !repeatable.has(item.id) && !item.repeat)) return;
  // Sideways arrows pan a page that is wider than the window.
  if (/^Arrow(Left|Right)$/.test(key) && app.view && app.view.box.scrollWidth > app.view.box.clientWidth + 2) return;
  if ($("dock-left").contains(e.target) && /^(Arrow|Page|Home|End)/.test(key)) return;
  e.preventDefault();
  runCommand(item);
});
export function openShortcuts(filter = "") {
  const search = el("input", { type: "search", placeholder: "Find a command", "aria-label": "Find a command", value: filter });
  const list = el("div", { className: "shortcut-list" });
  const draw = () => list.replaceChildren(...commands().filter((item) => score(search.value, `${item.title} ${item.group}`) > 15 || !search.value).sort((a, b) => a.group.localeCompare(b.group) || a.title.localeCompare(b.title)).map((item) => {
    const button = el("button", { type: "button", title: "Click, then press the new shortcut", textContent: keysOf(item).join("  or  ") || "None" });
    button.onclick = () => {
      button.textContent = "Press keys… (Backspace removes)";
      button.onkeydown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
        if (e.key === "Escape") return draw();
        if (e.key === "Backspace") { setKeys(item.id, []); return draw(); }
        const key = keyOfEvent(e), other = commandForKey(key);
        if (other && other !== item) { setKeys(other.id, keysOf(other).filter((k) => normalKey(k) !== key)); toast(`${key} was used by “${other.title}”. It now belongs to “${item.title}”.`); }
        setKeys(item.id, [key]);
        draw();
      };
      button.onblur = draw;
    };
    return el("div", { className: "row" }, el("span", { textContent: item.title }), el("small", { textContent: item.group }), button, prefs.get("keys", {})[item.id] !== undefined && iconButton("undo", "Back to the original", () => { setKeys(item.id, null); draw(); }, { type: "button" }));
  }));
  search.oninput = draw;
  draw();
  return dialog({ title: "Keyboard shortcuts", wide: true, body: [search, list], actions: [["Reset all", () => { prefs.set("keys", {}); setKeys("", null); draw(); }], ["Done", true, { primary: true }]] });
}

/* ---- Settings: setting({ key, group, label, type: "checkbox" | "select" | "range" | "number" | "text", value, options, min, max, step, hint, change(value) }) */
const settings = [];
export const setting = (...items) => settings.push(...items);
/** The value of a setting, or its default. */
export const getSetting = (key) => prefs.get(key, settings.find((item) => item.key === key)?.value);
export function openSettings() {
  const groups = Map.groupBy(settings, (item) => item.group);
  const field = (item) => {
    const now = getSetting(item.key);
    const save = (value) => { prefs.set(item.key, value); item.change?.(value); };
    let input;
    if (item.type === "select") { input = el("select", {}, ...item.options.map(([v, label]) => el("option", { value: v, textContent: label, selected: v === now }))); input.onchange = () => save(item.options.find(([v]) => String(v) === input.value)[0]); }
    else if (item.type === "checkbox") { input = el("input", { type: "checkbox", checked: !!now }); input.onchange = () => save(input.checked); }
    else { input = el("input", { type: item.type, min: item.min, max: item.max, step: item.step }); input.value = now ?? ""; input.oninput = () => save(item.type === "text" ? input.value : Number(input.value)); }
    return el("label", { className: `field ${item.type}` }, el("span", { className: "label", textContent: item.label }), input, item.hint && el("small", { textContent: item.hint }));
  };
  const swatches = el("div", { className: "themes" }, ...Object.entries(THEMES).map(([name, [, desk, bar, ink, , , accent]]) => el("button", {
    type: "button", "aria-pressed": name === themeName(), title: name, style: { background: bar, color: ink, borderColor: desk },
    onclick: (e) => { setTheme(name); for (const other of e.currentTarget.parentNode.children) other.setAttribute("aria-pressed", other === e.currentTarget); },
  }, el("i", { style: { background: accent } }), name)));
  return dialog({ title: "Settings", wide: true, className: "settings", body: [el("h3", { textContent: "Theme" }), swatches, ...[...groups].flatMap(([name, items]) => [el("h3", { textContent: name }), ...items.map(field)])], actions: [["Keyboard shortcuts", () => { openShortcuts(); }], ["Done", true, { primary: true }]] });
}

/* ---- Drag and drop */
let depth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes("Files");
addEventListener("dragenter", (e) => { if (hasFiles(e)) { depth++; $("drop").hidden = false; } });
addEventListener("dragleave", (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; $("drop").hidden = true; } });
addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
addEventListener("drop", (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; $("drop").hidden = true; openFiles([...e.dataTransfer.files]); });

command(
  { id: "palette", title: "Find any command", group: "App", icon: "command", keys: "Ctrl+K", when: "always", quiet: true, run: () => openPalette() },
  { id: "open", title: "Open a file", group: "File", icon: "open", keys: "Ctrl+O", when: "always", run: () => $("file").click() },
  { id: "close-tab", title: "Close this tab", group: "File", icon: "close", keys: "Ctrl+W", run: () => closeTab() },
  { id: "reopen-tab", title: "Reopen the closed tab", group: "File", icon: "undo", keys: "Ctrl+Shift+T", when: canReopen, run: reopenTab },
  { id: "next-tab", title: "Next tab", group: "File", icon: "right", keys: "Ctrl+Tab", quiet: true, run: () => showTab(app.tabs[(app.tabs.indexOf(app.tab) + 1) % app.tabs.length]) },
  { id: "previous-tab", title: "Previous tab", group: "File", icon: "left", keys: "Ctrl+Shift+Tab", quiet: true, run: () => showTab(app.tabs.at(app.tabs.indexOf(app.tab) - 1)) },
  { id: "home", title: "Library", group: "File", icon: "home", keys: "Alt+Home", when: "always", run: () => showTab(null) },
  { id: "toggle-split", title: "Split view", label: "Split", group: "View", icon: "split", keys: "Ctrl+\\", ribbon: "read", order: 1, checked: () => !!app.split, run: (from) => {
    if (app.split) return splitWith(null);
    const others = app.tabs.filter((tab) => tab !== app.tab);
    const same = () => { const now = app.tab, tab = duplicateTab(now, { background: true }); splitWith(tab); };
    if (!others.length) return same();
    openMenu(from instanceof Element ? from : $("palette-open"), [["This file twice", same], null, ...others.map((tab) => [tab.doc.name, () => splitWith(tab)])]);
  } },
  { id: "undo", title: "Undo", group: "Edit", icon: "undo", keys: "Ctrl+Z", quiet: true, when: () => app.doc?.history.canUndo, run: () => { const what = app.doc.history.undo(); if (what) toast(`Undone: ${what}`, { ms: 1500 }); } },
  { id: "redo", title: "Redo", group: "Edit", icon: "redo", keys: ["Ctrl+Y", "Ctrl+Shift+Z"], quiet: true, when: () => app.doc?.history.canRedo, run: () => { const what = app.doc.history.redo(); if (what) toast(`Done again: ${what}`, { ms: 1500 }); } },
  { id: "page-next", title: "Next page", group: "Go", icon: "down", keys: "ArrowRight", quiet: true, run: () => app.view.viewer.nextPage() },
  { id: "page-previous", title: "Previous page", group: "Go", icon: "up", keys: "ArrowLeft", quiet: true, run: () => app.view.viewer.previousPage() },
  { id: "page-first", title: "First page", group: "Go", icon: "up", keys: "Home", quiet: true, run: () => app.view.goTo(1) },
  { id: "page-last", title: "Last page", group: "Go", icon: "down", keys: "End", quiet: true, run: () => app.view.goTo(app.doc.pages) },
  { id: "page-go", title: "Go to a page", group: "Go", icon: "forward", keys: "G", quiet: true, run: () => pageInput.focus() },
  { id: "scroll-down", title: "Scroll one screen down", group: "Go", icon: "down", keys: "Space", quiet: true, repeat: true, run: () => app.view.box.scrollBy({ top: app.view.box.clientHeight * 0.9, behavior: "smooth" }) },
  { id: "scroll-up", title: "Scroll one screen up", group: "Go", icon: "up", keys: "Shift+Space", quiet: true, repeat: true, run: () => app.view.box.scrollBy({ top: -app.view.box.clientHeight * 0.9, behavior: "smooth" }) },
  { id: "go-back", title: "Back to where you were", label: "Back", group: "Go", icon: "back", keys: "Alt+ArrowLeft", ribbon: "read", order: 2, quiet: true, when: () => app.view?.back.length > 0, run: () => app.view.travel(-1) },
  { id: "go-forward", title: "Forward again", label: "Forward", group: "Go", icon: "forward", keys: "Alt+ArrowRight", ribbon: "read", order: 3, quiet: true, when: () => app.view?.ahead.length > 0, run: () => app.view.travel(1) },
  { id: "zoom-in", title: "Zoom in", group: "View", icon: "plus", keys: ["Ctrl++", "Ctrl+="], quiet: true, run: () => app.view.zoom(1) },
  { id: "zoom-out", title: "Zoom out", group: "View", icon: "minus", keys: "Ctrl+-", quiet: true, run: () => app.view.zoom(-1) },
  { id: "fit-width", title: "Fit to width", group: "View", icon: "fit", keys: "W", run: () => app.view.setZoom("page-width") },
  { id: "fit-page", title: "Fit to page", group: "View", icon: "fit", keys: "Ctrl+0", run: () => app.view.setZoom("page-fit") },
  { id: "rotate", title: "Rotate the view", label: "Rotate", group: "View", icon: "rotate", keys: "R", run: () => app.view.rotate(90) },
  { id: "rotate-back", title: "Rotate the view back", group: "View", icon: "rotate", keys: "Shift+R", run: () => app.view.rotate(-90) },
  { id: "theme-next", title: "Next theme", group: "App", icon: "theme", keys: "D", when: "always", run: () => { const names = Object.keys(THEMES); const name = names[(names.indexOf(themeName()) + 1) % names.length]; setTheme(name); toast(`Theme: ${name}`, { ms: 1200 }); } },
  { id: "theme-dark", title: "Light or dark", group: "App", icon: "theme", keys: "Shift+D", when: "always", run: () => setTheme(isDark() ? "Paper" : "Ink") },
  { id: "settings", title: "Settings", group: "App", icon: "settings", keys: "Ctrl+,", when: "always", run: openSettings },
  { id: "shortcuts", title: "Keyboard shortcuts", group: "App", icon: "keyboard", keys: "?", when: "always", run: () => openShortcuts() },
  { id: "full-screen", title: "Full screen", group: "View", icon: "fit", keys: "F11", when: "always", checked: () => !!document.fullscreenElement, run: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()) },
  { id: "zen", title: "Hide everything but the page", label: "Zen", group: "View", icon: "fit", keys: "Z", ribbon: "read", order: 4, checked: () => document.body.classList.contains("zen"), run: () => { document.body.classList.toggle("zen"); if (document.body.classList.contains("zen")) toast("Press Z to bring the toolbar back.", { ms: 2500 }); } },
  ...Object.keys(THEMES).map((name) => ({ id: `theme-${name.toLowerCase()}`, title: `Theme: ${name}`, group: "Themes", icon: "theme", when: "always", checked: () => themeName() === name, run: () => setTheme(name) })),
);
setting(
  { key: "restore-tabs", group: "Files", label: "Open the same tabs at the next start", type: "checkbox", value: true },
  { key: "default-zoom", group: "Reading", label: "Zoom of new files", type: "select", value: "auto", options: [["auto", "Automatic"], ["page-width", "Fit to width"], ["page-fit", "Fit to page"], ["1", "100%"]] },
);
export const redraw = () => { drawTabs(); drawRibbon(); applyTheme(); };
export { currentSelection, overlayOpen };
