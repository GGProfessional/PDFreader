/* Macros: recording, editing and playing. */
import { app, dialog, el, emptyNote, getCommand, iconButton, keyOfEvent, on, plural, prefs, runCommand, toast, uid } from "../../core/api.js";
import { allMacros, canBeStep, floatingBar, ownerOf, perform, stepEditor } from "./actions.js";
import { MACRO } from "./data.js";

const store = (list) => prefs.set("automate-macros", list);
const replace = (macro) => { const list = allMacros(), at = list.findIndex(({ id }) => id === macro.id); if (at < 0) list.push(macro); else list[at] = macro; store(list); };

/* ---- Playing */
let playing = null;
export const isPlaying = () => !!playing;
export async function play(id) {
  const macro = allMacros().find((item) => item.id === id);
  if (!macro) return;
  if (playing) return toast("A macro is already playing.");
  if (recording) return toast("Stop recording first.");
  if (!macro.steps.length) return edit(macro);
  await run(macro);
}
async function run(macro) {
  playing = new AbortController();
  const { signal } = playing, text = el("span");
  let bar = null;
  const timer = setTimeout(() => { bar = floatingBar("playing", el("strong", { textContent: macro.title }), text, el("button", { className: "button", textContent: "Stop", onclick: () => playing?.abort() })); }, 300); // a quick macro shows nothing
  const off = on("escape", () => playing?.abort());
  try {
    for (let n = 0; n < macro.times; n++) await perform(macro.steps, signal, { inside: [macro.id], told: (i, title) => { text.textContent = `${macro.times > 1 ? `Round ${n + 1} of ${macro.times}. ` : ""}Step ${i + 1} of ${macro.steps.length}: ${title}`; } });
  } catch (error) {
    if (error?.name === "AbortError") toast(`“${macro.title}” was stopped.`); else { if (!error?.friendly) console.error(error); toast(`“${macro.title}” stopped. ${error?.friendly ?? "A step did not work."}`, { ms: 6000 }); }
  } finally { clearTimeout(timer); bar?.remove(); off(); playing = null; }
}

/* ---- Recording */
let recording = null;
export function toggleRecording() { return recording ? finish() : start(); }
function start() {
  if (playing) return toast("A macro is playing.");
  const steps = [], count = el("span", { textContent: "Use commands, buttons and shortcuts as usual." });
  const add = (step, title) => { if (steps.length >= 200) return; steps.push(step); count.textContent = `${plural(steps.length, "step")}. Last: ${title}`; };
  let nested = false;
  const off = on("command", (item) => {
    if (nested || !canBeStep(item)) return; // a command that is started by another command is not a step of its own
    nested = true;
    queueMicrotask(() => { nested = false; });
    add({ type: "command", id: item.id, set: "" }, item.title);
  });
  const button = (label, onclick, className = "") => el("button", { className: `button ${className}`, textContent: label, onclick });
  const bar = floatingBar("recording", el("i", { "aria-hidden": "true" }), el("strong", { textContent: "Recording" }), count, button("Add this page", () => (app.view ? add({ type: "page", page: app.view.page }, `go to page ${app.view.page}`) : toast("Open a PDF first."))), button("Stop", () => finish(), "primary"), button("Discard", () => { end(); toast("The recording was thrown away."); }));
  const end = () => { off(); bar.remove(); recording = null; document.body.classList.remove("automate-recording"); };
  recording = { steps, end };
  document.body.classList.add("automate-recording");
}
async function finish() {
  const { steps, end } = recording;
  end();
  if (!steps.length) return toast("Nothing was recorded.");
  await edit({ id: uid(), title: "", keys: "", times: 1, steps }, true);
}

/* ---- Editing */
export async function edit(macro, fresh = false) {
  const steps = structuredClone(macro.steps), id = MACRO + macro.id, custom = prefs.get("keys", {})[id];
  let keys = custom !== undefined ? custom[0] ?? "" : macro.keys;
  const title = el("input", { type: "text", value: macro.title, maxLength: 80, placeholder: "Such as: evening reading", autofocus: true }), times = el("input", { type: "number", min: 1, max: 999, value: macro.times }), error = el("p", { className: "error", role: "alert" });
  title.setAttribute("autofocus", "");
  const key = el("button", { type: "button", className: "button automate-key", textContent: keys || "None" });
  const show = () => { key.textContent = keys || "None"; key.onkeydown = null; };
  key.onclick = () => {
    key.textContent = "Press keys… (Backspace removes)";
    key.onkeydown = (e) => {
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
      if (e.key === "Tab") return show();
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape") return show();
      if (e.key === "Backspace" || e.key === "Delete") { keys = ""; return show(); }
      const made = keyOfEvent(e), other = ownerOf(made, id);
      if (["Enter", "Space"].includes(made)) return;
      if (other) { error.textContent = `${made} is already used by “${other.title}”.`; return show(); }
      error.textContent = "";
      keys = made;
      show();
    };
  };
  key.onblur = show;
  const row = (label, input, hint) => el("label", { className: "field" }, el("span", { className: "label", textContent: label }), input, hint && el("small", { textContent: hint }));
  const saved = await dialog({ title: fresh ? "New macro" : "Edit the macro", wide: true, className: "automate-dialog", body: [
    el("div", { className: "fields" }, row("Name", title), el("div", { className: "field" }, el("span", { className: "label", textContent: "Shortcut" }), key), row("How many times", times)), stepEditor(steps), error,
  ], actions: [["Cancel"], ["Save", () => {
    const n = Number(times.value);
    if (!title.value.trim()) { error.textContent = "Give it a name."; title.focus(); return undefined; }
    if (!Number.isInteger(n) || n < 1 || n > 999) { error.textContent = "It can be played 1 to 999 times."; times.focus(); return undefined; }
    if (!steps.length) { error.textContent = "Add at least one step."; return undefined; }
    return { ...macro, title: title.value.trim(), keys, times: n, steps };
  }, { primary: true }]] });
  if (!saved) { if (fresh && macro.steps.length) toast("The recording was not saved.", { action: ["Back to it", () => edit({ ...macro, steps }, true)] }); return null; }
  if (custom !== undefined) { const all = prefs.get("keys", {}); delete all[id]; prefs.set("keys", all); } // the shortcut is now kept in the macro
  replace(saved);
  toast(`Saved. Find “Macro: ${saved.title}” with Ctrl+K${saved.keys ? `, or press ${saved.keys}` : ""}.`);
  return saved;
}

/* ---- The list */
export function manage() {
  return dialog({ title: "Macros", wide: true, className: "automate-dialog", body: (close) => {
    const list = el("div", { className: "automate-list" });
    const draw = () => {
      const macros = allMacros();
      list.replaceChildren(...macros.map((macro) => el("div", { className: "item" }, iconButton("auto-play", `Play ${macro.title}`, () => { close(); runCommand(MACRO + macro.id); }, { type: "button" }),
        el("button", { type: "button", className: "go", title: "Edit", onclick: async () => { await edit(macro); draw(); } }, el("span", { textContent: macro.title }), el("small", { textContent: [plural(macro.steps.length, "step"), macro.times > 1 && `${macro.times} times`, (getCommand(MACRO + macro.id) && (prefs.get("keys", {})[MACRO + macro.id]?.[0] ?? macro.keys))].filter(Boolean).join(", ") })),
        iconButton("pen", `Edit ${macro.title}`, async () => { await edit(macro); draw(); }, { type: "button" }), iconButton("copy", `Make a copy of ${macro.title}`, () => { replace({ ...macro, id: uid(), title: `${macro.title} (copy)`.slice(0, 80), keys: "" }); draw(); }, { type: "button" }),
        iconButton("trash", `Delete ${macro.title}`, () => { store(macros.filter(({ id }) => id !== macro.id)); draw(); toast(`Deleted “${macro.title}”`, { undo: () => { store(macros); draw(); } }); }, { type: "button" }))));
      if (!macros.length) list.append(emptyNote("No macros yet", "A macro plays a row of commands for you. Record one while you work, or put one together by hand."));
    };
    draw();
    return [list, el("div", { className: "automate-row" }, el("button", { type: "button", className: "button primary", textContent: "Record one", onclick: () => { close(); runCommand("automate-record"); } }), el("button", { type: "button", className: "button", textContent: "Make one by hand", onclick: async () => { await edit({ id: uid(), title: "", keys: "", times: 1, steps: [] }, true); draw(); } }))];
  }, actions: [["Done", true, { primary: true }]] });
}
