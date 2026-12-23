/* What can be done with documents in the library, and workspaces. */
import { app, closeTab, duplicateTab, confirmBox, db, desktop, dialog, el, emit, forgetFile, formatSize, formBox, openFile, openMenu, pickFiles, plural, reopen, showTab, splitWith, toast, uid } from "../../core/api.js";
import { changed, lists, nameOf, openDocument, records, saveList, tagsInUse } from "./records.js";
import { notesLoaded, notesOf, removeNote } from "./notes-data.js";
import { days, formatTime } from "./tracker.js";

const isThere = async (id) => {
  const file = await db.get("files", id);
  if (file?.token && desktop) return !!(await desktop.info(file.token).catch(() => null));
  return !!(await db.get("copies", id));
};
/** The file could not be opened. If it is really gone, offers to look for it. */
export async function missing(id, page) {
  if (await isThere(id)) return null; // the person cancelled a password, or it was damaged and that was said already
  const record = records.get(id);
  const answer = await dialog({
    title: "This file is not available", body: el("p", { textContent: record ? `“${record.name}” was moved, renamed or deleted, or it was too large to keep a copy of. Choose it again to carry on where you left off. Your notes and annotations are safe.` : "This place is in a PDF that is not in your library. Choose the file to open it." }),
    actions: [["Cancel"], record && ["Remove from library", "remove"], ["Choose the file", "choose", { primary: true }]].filter(Boolean),
  });
  if (answer === "remove") { await remove([id]); return null; }
  if (answer !== "choose") return null;
  const [file] = await pickFiles("application/pdf,.pdf");
  if (!file) return null;
  const tab = await openFile(file, page ? { page } : undefined);
  if (tab && tab.doc.id !== id) toast("That is a different PDF, so your earlier place and annotations are not in it.");
  return tab;
}
export function toggleFavorite(record) { record.favorite = !record.favorite; changed(record); }
export async function rename(record) {
  const made = await formBox({ title: "Rename in the library", submit: "Rename", intro: "The file on your disk keeps its name.", fields: [{ name: "title", label: "Name", value: nameOf(record), hint: "Leave it empty to use the file name." }] });
  if (made) { record.title = made.title.trim().slice(0, 200); changed(record); }
}
const splitTags = (text) => [...new Set(text.split(",").map((tag) => tag.trim().replace(/^#/, "").slice(0, 40)).filter(Boolean))];
/** Edits the tags and collections of some documents. */
export async function organise(list) {
  if (!list.length) return;
  const one = list.length === 1 ? list[0] : null;
  const input = el("input", { type: "text", value: one ? one.tags.join(", ") : "", placeholder: "work, 2026, history", "aria-label": "Tags" });
  const known = tagsInUse().map(([tag]) => tag);
  const chips = el("div", { className: "library-chips" }, ...known.slice(0, 40).map((tag) => el("button", { type: "button", textContent: tag, onclick: () => { const now = splitTags(input.value); input.value = (now.includes(tag) ? now.filter((t) => t !== tag) : [...now, tag]).join(", "); } })));
  const boxes = lists.collections.map((name) => el("label", { className: "library-check-row" }, el("input", { type: "checkbox", value: name, checked: list.every((record) => record.collections.includes(name)) }), name));
  const fresh = el("input", { type: "text", placeholder: "New collection", "aria-label": "New collection", maxLength: 60 });
  const done = await dialog({ title: one ? `Tags and collections of “${nameOf(one).slice(0, 40)}”` : `Tags and collections of ${list.length} PDFs`, body: [
    el("h3", { textContent: one ? "Tags" : "Add tags" }), input, chips, el("small", { textContent: "Separate tags with commas." }), el("h3", { textContent: "Collections" }), el("div", { className: "library-checks" }, ...boxes, fresh)],
  actions: [["Cancel"], ["Save", true, { primary: true }]] });
  if (!done) return;
  const tags = splitTags(input.value), name = fresh.value.trim().slice(0, 60);
  if (name && !lists.collections.includes(name)) { lists.collections.push(name); lists.collections.sort((a, b) => a.localeCompare(b)); saveList("collections"); }
  const changes = boxes.map((row) => row.firstChild);
  for (const record of list) {
    record.tags = one ? tags : [...new Set([...record.tags, ...tags])];
    const now = new Set(record.collections);
    for (const box of changes) if (box.checked) now.add(box.value); else if (box.checked !== box.defaultChecked || one) now.delete(box.value);
    if (name) now.add(name);
    record.collections = [...now];
    changed(record);
  }
}
export async function newCollection() {
  const made = await formBox({ title: "New collection", submit: "Create", fields: [{ name: "name", label: "Name", placeholder: "Thesis, Recipes, Work" }], check: ({ name }) => (!name.trim() ? "Give it a name." : lists.collections.includes(name.trim()) && "There is a collection with that name.") });
  if (!made) return null;
  const name = made.name.trim().slice(0, 60);
  lists.collections.push(name);
  lists.collections.sort((a, b) => a.localeCompare(b));
  saveList("collections");
  return name;
}
export function collectionMenu(owner, name, after) {
  openMenu(owner, [["Rename", async () => {
    const made = await formBox({ title: "Rename collection", submit: "Rename", fields: [{ name: "name", label: "Name", value: name }], check: (v) => !v.name.trim() && "Give it a name." });
    const next = made?.name.trim().slice(0, 60);
    if (!next || next === name) return;
    lists.collections = [...new Set(lists.collections.map((other) => (other === name ? next : other)))];
    saveList("collections");
    for (const record of records.values()) if (record.collections.includes(name)) { record.collections = [...new Set(record.collections.map((other) => (other === name ? next : other)))]; changed(record); }
    after(next);
  }], ["Delete the collection", () => {
    const members = [...records.values()].filter((record) => record.collections.includes(name));
    const put = (on) => { lists.collections = on ? [...lists.collections, name].sort() : lists.collections.filter((other) => other !== name); saveList("collections"); for (const record of members) { record.collections = on ? [...record.collections, name] : record.collections.filter((other) => other !== name); changed(record); } };
    put(false);
    after(null);
    toast(`Deleted the collection “${name}”. Its PDFs are still in the library.`, { undo: () => put(true) });
  }]]);
}
/** Takes documents out of the library, with a choice about what the person made in them. */
export async function remove(ids) {
  await notesLoaded;
  const list = ids.map((id) => records.get(id)).filter(Boolean);
  if (!list.length) return false;
  const noteCount = list.reduce((n, { id }) => n + notesOf(id).length, 0), markCount = list.reduce((n, record) => n + record.annotations + record.marks, 0);
  const made = [markCount && plural(markCount, "annotation or bookmark", "annotations and bookmarks"), noteCount && plural(noteCount, "note")].filter(Boolean).join(" and ");
  const choice = await formBox({
    title: list.length === 1 ? `Remove “${nameOf(list[0]).slice(0, 40)}”?` : `Remove ${list.length} PDFs?`, submit: "Remove",
    intro: `The ${list.length === 1 ? "file on your disk is" : "files on your disk are"} not deleted, only the ${list.length === 1 ? "entry" : "entries"} in this library.`,
    fields: made ? [{ name: "keep", label: "What you made", type: "radio", value: "yes", options: [["yes", "Keep it"], ["no", "Delete it too"]], hint: `${made}. If you keep it, it comes back when you open the file again.` }] : [],
  });
  if (!choice) return false;
  const all = choice.keep === "no" || !made;
  if (choice.keep === "no" && !(await confirmBox("Delete for good?", `${made} will be deleted. This cannot be undone.`, "Delete", true))) return false;
  for (const { id } of list) {
    for (const tab of [...(app.docs.get(id)?.tabs ?? [])]) await closeTab(tab);
    await forgetFile(id);
    records.delete(id);
    await Promise.all([db.delete("library", id), db.delete("covers", id)]);
    if (all) { await db.delete("docs", id); for (const note of notesOf(id)) removeNote(note); }
  }
  emit("library-change");
  toast(`Removed ${plural(list.length, "PDF")} from the library`);
  return true;
}
export async function details(record) {
  await notesLoaded;
  let seconds = 0;
  for (const day of days.values()) seconds += day.docs[record.id]?.seconds ?? 0;
  const cover = await db.get("covers", record.id);
  const date = (n) => new Date(n).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const rows = [["File", record.name], ["Title in the file", record.info.title], ["Author", record.info.author], ["Size", record.size ? formatSize(record.size) : ""], ["Pages", `${record.pages}, now on page ${record.page}`], ["Pages read", String(record.read.length)], ["Time read", formatTime(seconds)],
    ["Added", date(record.added)], ["Last opened", date(record.opened)], ["Finished", record.finished ? date(record.finished) : ""], ["Annotations", String(record.annotations)], ["Bookmarks", String(record.marks)], ["Notes", String(notesOf(record.id).length)], ["Tags", record.tags.join(", ")], ["Collections", record.collections.join(", ")]];
  const answer = await dialog({ title: nameOf(record), wide: true, body: el("div", { className: "library-details" }, cover && el("img", { src: cover, alt: "First page" }), el("dl", {}, ...rows.filter(([, value]) => value).flatMap(([name, value]) => [el("dt", { textContent: name }), el("dd", { textContent: value })]))), actions: [["Rename", "rename"], ["Tags and collections", "organise"], ["Open", "open", { primary: true }]] });
  if (answer === "rename") rename(record); else if (answer === "organise") organise([record]); else if (answer === "open") openDocument(record.id);
}
export function setFinished(list, on) { for (const record of list) { record.finished = on ? record.finished || Date.now() : null; if (!on && record.page >= record.pages) record.page = 1; changed(record); } }
export function documentMenu(owner, record) {
  openMenu(owner, [["Open", () => openDocument(record.id)], record.page > 1 && ["Open from the first page", () => openDocument(record.id, 1)], !!app.tab && ["Open beside the current PDF", async () => { const before = app.tab; const tab = await openDocument(record.id); if (tab && before && tab !== before) { showTab(before); splitWith(tab); } }], null,
    [record.favorite ? "Remove from favorites" : "Add to favorites", () => toggleFavorite(record)], ["Tags and collections", () => organise([record])], ["Rename", () => rename(record)], [record.finished ? "Mark as not finished" : "Mark as finished", () => setFinished([record], !record.finished)], ["Details", () => details(record)], null, ["Remove from library", () => remove([record.id])]].filter((item) => item !== false));
}
export async function openRandom() {
  const list = [...records.values()].filter((record) => record !== records.get(app.doc?.id));
  const unread = list.filter((record) => !record.finished), from = unread.length ? unread : list;
  if (!from.length) return toast("There is nothing else in your library yet.");
  while (from.length) { // a file that is gone is no surprise worth having: take another one
    const [{ id }] = from.splice(Math.floor(Math.random() * from.length), 1);
    if (app.docs.has(id) || await isThere(id)) return openDocument(id);
  }
  toast("None of the other PDFs in your library is available any more.");
}

/* ---- Workspaces: { id, name, created, tabs: [{ id, name, page }] } */
const openTabs = () => app.tabs.map((tab) => ({ id: tab.doc.id, name: tab.doc.name, page: tab.view.page }));
export async function saveWorkspace() {
  const tabs = openTabs();
  if (!tabs.length) return toast("Open some PDFs first, then save them together as a workspace.");
  const made = await formBox({ title: "Save workspace", submit: "Save", intro: `Saves the ${plural(tabs.length, "open tab")} and the page you are on in each.`, fields: [{ name: "name", label: "Name", placeholder: "Thesis, chapter 2" }], check: ({ name }) => !name.trim() && "Give it a name." });
  if (!made) return;
  const name = made.name.trim().slice(0, 80), same = lists.workspaces.find((other) => other.name === name);
  if (same && !(await confirmBox("Replace the workspace?", `There is a workspace named “${name}”. Replace its tabs with the open ones?`, "Replace"))) return;
  if (same) same.tabs = tabs; else lists.workspaces.unshift({ id: uid(), name, created: Date.now(), tabs });
  saveList("workspaces");
  toast(`Saved “${name}”`);
}
export async function openWorkspace(workspace, { alone = false } = {}) {
  const before = alone ? [...app.tabs] : [], opened = [], lost = [];
  for (const { id, name, page } of workspace.tabs) {
    const known = app.docs.get(id);
    if (known) { // open already; a second view of the same file gets a tab of its own again
      let tab = known.tabs.find((other) => !opened.includes(other));
      if (tab) { if (page && tab.view.page !== page) { showTab(tab); tab.view.goTo(page); } } else tab = duplicateTab(known.tabs[0], { background: true, page });
      opened.push(tab);
      continue;
    }
    const tab = await reopen(id, { page, background: opened.length > 0, quiet: true });
    if (tab) opened.push(tab); else if (!(await isThere(id))) lost.push(name);
  }
  if (opened.length) for (const tab of before) if (!opened.includes(tab)) await closeTab(tab);
  if (opened[0]) showTab(opened[0]);
  if (lost.length) toast(`Not available any more: ${lost.slice(0, 5).map((name) => (name.length > 60 ? `${name.slice(0, 58)}…` : name)).join(", ")}${lost.length > 5 ? ` and ${lost.length - 5} more` : ""}`, { ms: 7000 });
}
export function workspaceMenu(owner, workspace) {
  openMenu(owner, [["Open", () => openWorkspace(workspace)], ["Open and close the other tabs", () => openWorkspace(workspace, { alone: true })], null,
    ["Replace with the open tabs", () => { const tabs = openTabs(); if (!tabs.length) return toast("There are no open tabs."); const old = workspace.tabs; workspace.tabs = tabs; saveList("workspaces"); toast(`Changed “${workspace.name}”`, { undo: () => { workspace.tabs = old; saveList("workspaces"); } }); }],
    ["Rename", async () => { const made = await formBox({ title: "Rename workspace", submit: "Rename", fields: [{ name: "name", label: "Name", value: workspace.name }], check: ({ name }) => !name.trim() && "Give it a name." }); if (made) { workspace.name = made.name.trim().slice(0, 80); saveList("workspaces"); } }],
    ["Delete", () => { const at = lists.workspaces.indexOf(workspace); lists.workspaces.splice(at, 1); saveList("workspaces"); toast(`Deleted “${workspace.name}”`, { undo: () => { lists.workspaces.splice(at, 0, workspace); saveList("workspaces"); } }); }]]);
}
export function pickWorkspace(owner) {
  if (!lists.workspaces.length) return toast("There are no workspaces yet. “Save workspace” keeps the open tabs together.");
  openMenu(owner instanceof Element ? owner : document.getElementById("palette-open"), lists.workspaces.map((workspace) => [workspace.name, () => openWorkspace(workspace), plural(workspace.tabs.length, "PDF")]));
}
