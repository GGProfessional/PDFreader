/* "Do this when a PDF opens": rules that look at the name and the length of a file. */
import { app, commands, dialog, el, emptyNote, getCommand, iconButton, on, prefs, toast, uid } from "../../core/api.js";
import { perform, stepEditor } from "./actions.js";
import { cleanRules, nameFits, ZOOMS } from "./data.js";

const allRules = () => cleanRules(prefs.get("automate-rules", []));
const store = (list) => prefs.set("automate-rules", list);
const fits = (rule, doc) => rule.on && nameFits(doc.name, rule.names) && doc.pages >= rule.pages;

/* ---- Layout, zoom and steps: once, when the file is open and in front */
const waiting = new Map(); // tab -> document, for files that opened behind another one
export function opened(doc, tab) {
  if (doc.closed || !allRules().some((rule) => fits(rule, doc))) return;
  if (app.tab === tab) follow(doc, tab); else waiting.set(tab, doc);
}
let queue = Promise.resolve();
const follow = (doc, tab) => (queue = queue.then(() => doRules(doc, tab)));
async function doRules(doc, tab) {
  const stop = new AbortController(), leave = on("tab-change", (now) => { if (now.tab !== tab && now.before === tab) stop.abort(); }); // the steps are meant for this file only
  try {
    for (const rule of allRules().filter((item) => fits(item, doc))) {
      if (app.tab !== tab || doc.closed || stop.signal.aborted) return;
      const done = Array.isArray(doc.saved.data.automate?.done) ? doc.saved.data.automate.done : [];
      if (rule.first && done.includes(rule.id)) continue;
      const steps = [rule.layout && getCommand(rule.layout) && { type: "command", id: rule.layout, set: "on" }, rule.zoom && { type: "zoom", value: rule.zoom }, ...rule.steps].filter(Boolean);
      if (!steps.length) continue;
      if (rule.first) { doc.saved.data.automate = { done: [...done, rule.id].slice(-200) }; doc.changed("data"); }
      try { await perform(steps, stop.signal); } catch (error) { if (error?.name !== "AbortError") { if (!error?.friendly) console.error(error); toast(`The rule “${rule.title}” stopped. ${error?.friendly ?? "A step did not work."}`, { ms: 6000 }); } }
    }
  } finally { leave(); }
}

/* ---- The page colour is one setting for all files. A rule changes it only while its file is in front. */
const KEPT = "automate-tint-before"; // the colour to go back to; also kept over a restart
const current = () => commands().find((item) => tintOf(item) && item.checked?.())?.id ?? "";
const tintOf = (item) => /^reading-tint-(?!box$)/.test(item.id);
let mine = false; // whether the change comes from here
const chosen = new WeakSet(); // files whose colour the person changed by hand
function setTint(id) { const item = getCommand(id); if (!item || !tintOf(item)) return; mine = true; try { item.run(); } finally { mine = false; } }
export function shown(tab) {
  const before = prefs.get(KEPT, null), wanted = tab && !chosen.has(tab.doc) ? allRules().filter((rule) => rule.tint && getCommand(rule.tint) && fits(rule, tab.doc)).at(-1)?.tint : null;
  if (wanted) { if (before === null) prefs.set(KEPT, current()); if (current() !== wanted) setTint(wanted); } else if (before !== null) { prefs.set(KEPT, null); setTint(before); }
  if (tab && waiting.has(tab)) { const doc = waiting.get(tab); waiting.delete(tab); follow(doc, tab); }
}
on("pref-change", ({ key }) => { if (key === "reading-tint" && !mine && app.doc && prefs.get(KEPT, null) !== null) { chosen.add(app.doc); prefs.set(KEPT, null); } });
on("doc-close", ({ doc }) => { for (const [tab, other] of waiting) if (other === doc) waiting.delete(tab); });

/* ---- The windows */
const choices = (start, skip) => [["", "Leave as it is"], ...commands().filter((item) => item.id.startsWith(start) && item.id !== skip).map((item) => [item.id, item.title.replace(/^[^:]+: /, "").replace(/^./, (c) => c.toUpperCase())])];
export async function edit(rule, fresh = false) {
  const steps = structuredClone(rule.steps), error = el("p", { className: "error", role: "alert" });
  const select = (options, value) => el("select", {}, ...options.map(([v, label]) => el("option", { value: v, textContent: label, selected: v === value })));
  const row = (label, input, hint) => el("label", { className: `field ${input.type === "checkbox" ? "checkbox" : ""}` }, el("span", { className: "label", textContent: label }), input, hint && el("small", { textContent: hint }));
  const title = el("input", { type: "text", value: rule.title, maxLength: 80, placeholder: "Such as: papers in the evening" }), names = el("input", { type: "text", value: rule.names, maxLength: 200, placeholder: "every file" }), pages = el("input", { type: "number", min: 0, value: rule.pages }), first = el("input", { type: "checkbox", checked: rule.first });
  const tint = select(choices("reading-tint-", "reading-tint-box"), rule.tint), layout = select(choices("reading-layout-"), rule.layout), zoom = select([["", "Leave as it is"], ...ZOOMS], rule.zoom);
  title.setAttribute("autofocus", "");
  const now = app.doc && el("small", { className: "automate-fits", role: "status" });
  const check = () => { if (now) now.textContent = nameFits(app.doc.name, names.value) && app.doc.pages >= Number(pages.value) ? `Fits “${app.doc.name}”.` : `Does not fit “${app.doc.name}”.`; };
  names.oninput = pages.oninput = check;
  check();
  const made = await dialog({ title: fresh ? "New rule" : "Edit the rule", wide: true, className: "automate-dialog", body: [
    el("div", { className: "fields" }, row("Name of the rule", title), el("h3", { textContent: "For which files" }), row("File name has", names, "Several with commas. * stands for anything: invoice, report 20*"), row("At least this many pages", pages), now, row("Only the first time a file is opened", first, "This is for the layout, the zoom and the steps."),
      el("h3", { textContent: "What to do" }), row("Page color", tint, "While such a file is in front. Other files keep theirs."), row("Layout", layout), row("Zoom", zoom)), el("h3", { textContent: "Also do" }), stepEditor(steps, { set: "on" }), error,
  ], actions: [["Cancel"], ["Save", () => {
    const n = Number(pages.value);
    if (!Number.isInteger(n) || n < 0) { error.textContent = "Enter a whole number of pages."; pages.focus(); return undefined; }
    if (!tint.value && !layout.value && !zoom.value && !steps.length) { error.textContent = "Choose at least one thing to do."; return undefined; }
    return { ...rule, title: title.value.trim() || (names.value.trim() ? `Files with “${names.value.trim()}”`.slice(0, 80) : "Every file"), names: names.value.trim(), pages: n, first: first.checked, tint: tint.value, layout: layout.value, zoom: zoom.value, steps };
  }, { primary: true }]] });
  if (!made) return null;
  const list = allRules(), at = list.findIndex(({ id }) => id === made.id);
  if (at < 0) list.push(made); else list[at] = made;
  store(list);
  if (app.doc) chosen.delete(app.doc);
  shown(app.tab);
  toast("Saved. It works from the next time such a file opens.");
  return made;
}
const about = (rule) => [rule.names ? `Name: ${rule.names}` : "Every file", rule.pages > 0 && `${rule.pages} pages or more`, rule.first && "first time only"].filter(Boolean).join(", ");
export function manage() {
  return dialog({ title: "Do this when a PDF opens", wide: true, className: "automate-dialog", body: () => {
    const list = el("div", { className: "automate-list" }), save = (rules) => { store(rules); shown(app.tab); draw(); };
    const draw = () => {
      const rules = allRules();
      list.replaceChildren(...rules.map((rule, i) => el("div", { className: "item" }, el("input", { type: "checkbox", checked: rule.on, "aria-label": `Use ${rule.title}`, onchange: (e) => { rule.on = e.target.checked; save(rules); } }),
        el("button", { type: "button", className: "go", title: "Edit", onclick: async () => { await edit(rule); draw(); } }, el("span", { textContent: rule.title }), el("small", { textContent: about(rule) })),
        iconButton("up", `Move ${rule.title} up`, () => { rules.splice(i - 1, 0, ...rules.splice(i, 1)); save(rules); }, { type: "button", disabled: i === 0 }), iconButton("pen", `Edit ${rule.title}`, async () => { await edit(rule); draw(); }, { type: "button" }),
        iconButton("trash", `Delete ${rule.title}`, () => { save(rules.filter((other) => other !== rule)); toast(`Deleted “${rule.title}”`, { undo: () => save(rules) }); }, { type: "button" }))));
      if (!rules.length) list.append(emptyNote("No rules yet", "For example: dark pages for every file with “paper” in its name, or two pages side by side for long books."));
    };
    draw();
    return [list, el("p", { className: "note", textContent: "Rules are done from top to bottom. If two set the same thing, the lower one wins." }), el("div", { className: "automate-row" }, el("button", { type: "button", className: "button primary", textContent: "Add a rule", onclick: async () => { await edit({ id: uid(), title: "", on: true, names: "", pages: 0, first: false, tint: "", layout: "", zoom: "", steps: [] }, true); draw(); } }))];
  }, actions: [["Done", true, { primary: true }]] });
}
