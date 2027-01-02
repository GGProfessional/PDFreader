/* The windows in which the wheel, the gestures and the two-key shortcuts are filled in. */
import { commands, dialog, el, getCommand, getSetting, icon, iconButton, prefs, toast } from "../../core/api.js";
import { keyOfEvent } from "../../core/commands.js";
import { ARROWS, CHORDS, chordList, gestureMap, GESTURES, WHEEL, WHEEL_PLACES, wheelSlots } from "./util.js";

/** A list of all commands, by group. */
export function commandSelect(value, change, label) {
  const groups = Map.groupBy(commands(), (item) => item.group);
  const node = el("select", { "aria-label": label }, el("option", { value: "", textContent: "Nothing" }), ...[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([name, items]) =>
    el("optgroup", { label: name }, ...items.sort((a, b) => a.title.localeCompare(b.title)).map((item) => el("option", { value: item.id, textContent: item.title })))));
  node.value = getCommand(value) ? value : "";
  node.onchange = () => change(node.value);
  return node;
}
const mode = (text) => {
  const select = el("select", { onchange: () => prefs.set("control-right", select.value) }, ...[["wheel", "Tool wheel"], ["gestures", "Mouse gestures"], ["off", "Nothing"]].map(([value, name]) => el("option", { value, textContent: name })));
  select.value = getSetting("control-right");
  return [el("p", { className: "note", textContent: text }), el("label", { className: "control-row" }, el("span", { textContent: "Hold the right button and drag" }), select)];
};
export function editWheel() {
  const slots = wheelSlots(), list = el("div", { className: "control-list" });
  const save = () => prefs.set("control-wheel-slots", slots);
  const draw = () => list.replaceChildren(...slots.map((id, i) => {
    const sign = el("i", { className: "control-sign" }), show = () => sign.replaceChildren(icon(getCommand(slots[i])?.icon ?? (slots[i] ? "star" : "plus")));
    show();
    return el("label", { className: "control-row" }, el("span", { textContent: `${i + 1}. ${WHEEL_PLACES[i]}` }), sign, commandSelect(id, (next) => { slots[i] = next; show(); save(); }));
  }));
  draw();
  return dialog({ title: "Tool wheel", wide: true, className: "control-edit", body: [...mode("Hold the right mouse button on a page and flick towards a tool, or press Q. While the wheel is open, the keys 1 to 8 work too."), list],
    actions: [["Reset", () => { slots.splice(0, 8, ...WHEEL); prefs.set("control-wheel-slots", null); draw(); }], ["Done", true, { primary: true }]] });
}
export function editGestures() {
  let map = gestureMap();
  const list = el("div", { className: "control-list" });
  const WORDS = { L: "left", R: "right", U: "up", D: "down" };
  const draw = () => list.replaceChildren(...Object.keys(GESTURES).map((path) => el("label", { className: "control-row" }, el("span", {}, el("b", { className: "control-arrows", "aria-hidden": "true", textContent: [...path].map((c) => ARROWS[c]).join(" ") }), ` ${[...path].map((c) => WORDS[c]).join(", then ")}`), commandSelect(map[path], (id) => { map[path] = id; prefs.set("control-gestures", map); }))));
  draw();
  return dialog({ title: "Mouse gestures", wide: true, className: "control-edit", body: [...mode("Hold the right mouse button on a page and draw. The name of the command shows while you draw; Esc cancels."), list],
    actions: [["Reset", () => { prefs.set("control-gestures", null); map = gestureMap(); draw(); }], ["Done", true, { primary: true }]] });
}
export function editChords() {
  let rows = chordList();
  const list = el("div", { className: "control-list one" });
  const save = () => prefs.set("control-chords", rows.filter(([a, b, id]) => a && b && id));
  const keyField = (row, i, label) => {
    const input = el("input", { className: "control-key", value: row[i], placeholder: "Key", "aria-label": label, readOnly: true, title: "Click, then press a key" });
    input.onkeydown = (e) => {
      if (["Tab", "Escape", "Shift", "Control", "Alt", "Meta", "Enter"].includes(e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      const key = keyOfEvent(e);
      if (rows.some((other) => other !== row && other[i] === key && other[1 - i] === row[1 - i] && key)) return void toast(`${i ? row[0] : key} then ${i ? key : row[1]} is in the list already.`);
      row[i] = input.value = key;
      save();
    };
    return input;
  };
  const draw = () => list.replaceChildren(...rows.map((row) => el("div", { className: "control-row keys" }, keyField(row, 0, "First key"), el("span", { textContent: "then" }), keyField(row, 1, "Second key"), commandSelect(row[2], (id) => { row[2] = id; save(); }, "Command"),
    iconButton("trash", `Remove ${row[0]} then ${row[1]}`, () => { rows = rows.filter((other) => other !== row); save(); draw(); }, { type: "button" }))));
  draw();
  const active = el("input", { type: "checkbox", checked: prefs.get("control-chords-on", false), onchange: () => prefs.set("control-chords-on", active.checked) });
  return dialog({ title: "Two-key shortcuts", wide: true, className: "control-edit", body: [el("p", { className: "note", textContent: "Press one key, then the other. If no second key follows within a second, the first key does what it always does." }),
    el("label", { className: "control-row" }, el("span", { textContent: "Use two-key shortcuts" }), active), list, el("button", { type: "button", className: "button", textContent: "Add a shortcut", onclick: () => { rows.push(["", "", ""]); draw(); list.lastChild.querySelector("input").focus(); } })],
  actions: [["Reset", () => { prefs.set("control-chords", null); rows = CHORDS.map((row) => [...row]); draw(); }], ["Done", true, { primary: true }]] });
}
export function vimHelp() {
  const keys = [["j  k", "Scroll down and up"], ["h  l", "Scroll left and right, or turn the page if it fits"], ["J  K", "Next and previous page"], ["Ctrl+D  Ctrl+U", "Half a screen down and up"], ["gg  G", "First and last page. 12G goes to page 12"], ["5j", "A number first repeats: five steps down"], ["/", "Search. Enter goes back to the page"], ["n  N", "Next and previous match"], ["ma", "Set mark a (any letter) in this file"], ["'a", "Go to mark a"], ["''", "Back to where you were"], [":", "Find any command"]];
  const active = el("input", { type: "checkbox", checked: prefs.get("control-vim", false), onchange: () => prefs.set("control-vim", active.checked) });
  return dialog({ title: "Vim keys", body: [el("label", { className: "control-row" }, el("span", { textContent: "Use Vim keys" }), active), el("dl", { className: "control-keys" }, ...keys.flatMap(([key, text]) => [el("dt", { textContent: key }), el("dd", { textContent: text })])), el("p", { className: "note", textContent: "All other shortcuts stay as they are." })], actions: [["Done", true, { primary: true }]] });
}
