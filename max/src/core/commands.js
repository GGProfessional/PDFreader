/*
 * Everything the app can do is a command. The Ctrl+K box, the toolbar, the menus and the shortcuts are all made from this list.
 *
 * { id, title, group, icon, keys, when, checked, keywords, ribbon, order, run }
 *   keys    "Ctrl+Shift+E", "h", ["F3", "Ctrl+G"]
 *   when    "doc" (default: needs an open document), "always", or a function that returns true or false
 *   checked function: whether an on/off command is on now
 *   ribbon  "read" | "markup" | "tools" | "study" | "play": the toolbar group that shows it. Leave out to list it in Ctrl+K only.
 */
import { emit, on } from "./bus.js";
import { prefs } from "./store.js";

const all = new Map();
let hasDocument = () => false;
export const setDocumentCheck = (fn) => { hasDocument = fn; };

export function command(...list) {
  for (const item of list) {
    if (all.has(item.id)) console.warn(`Command "${item.id}" is defined twice.`);
    all.set(item.id, { when: "doc", group: "Other", order: 50, ...item });
  }
  keyMap = null;
  emit("commands-change");
}
/** Takes a command away again, for example a macro that was deleted. */
export function removeCommand(id) { if (all.delete(id)) { keyMap = null; emit("commands-change"); } }
export const commands = () => [...all.values()];
export const getCommand = (id) => all.get(id);
export const isAvailable = ({ when }) => (when === "doc" ? !!hasDocument() : when === "always" ? true : !!when());
export const isChecked = (item) => (item.checked ? !!item.checked() : undefined);

let recent = prefs.get("recent-commands", []);
export const recentCommands = () => recent.map((id) => all.get(id)).filter(Boolean);
export async function runCommand(id, argument) {
  const item = typeof id === "string" ? all.get(id) : id;
  if (!item || !isAvailable(item)) return;
  emit("command", item);
  if (!item.quiet) { recent = [item.id, ...recent.filter((other) => other !== item.id)].slice(0, 12); prefs.set("recent-commands", recent); }
  const doc = hasDocument();
  try { return await item.run(argument); } catch (error) {
    if (error?.name === "AbortError") return;
    const { toast } = await import("./ui.js");
    if (doc && !error?.friendly && (doc.closed || !hasDocument())) { console.info(error); return void toast(`“${item.title}” stopped, because ${doc.closed ? "the PDF was closed" : "no PDF is open in front"}.`); }
    console.error(error);
    toast(`“${item.title}” did not work. ${error?.friendly ?? ""}`.trim());
  } finally { emit("state-change"); }
}

/* Shortcuts, which the person can change. */
let keyMap = null, own = null;
on("pref-change", ({ key }) => { if (key === "keys") { own = null; keyMap = null; } });
export const keysOf = (item) => { const custom = (own ??= prefs.get("keys", {}))[item.id]; return Array.isArray(custom) ? custom.filter((key) => typeof key === "string" && key) : [item.keys ?? []].flat(); };
export function setKeys(id, keys) {
  const custom = prefs.get("keys", {});
  if (keys === null) delete custom[id]; else custom[id] = keys;
  prefs.set("keys", custom);
  keyMap = null;
  emit("commands-change");
}
/** Puts a shortcut in one spelling: "shift+ctrl+e" -> "Ctrl+Shift+E". */
export function normalKey(text) {
  const parts = text.split(/\+(?=.)/).map((part) => part.trim());
  const key = parts.pop();
  const has = (name) => parts.some((part) => part.toLowerCase() === name);
  return [has("ctrl") && "Ctrl", has("alt") && "Alt", has("shift") && "Shift", key.length === 1 ? key.toUpperCase() : key].filter(Boolean).join("+");
}
export function keyOfEvent(e) {
  const key = e.key === " " ? "Space" : e.key;
  const letter = key.length === 1 && key.toLowerCase() !== key.toUpperCase();
  // For symbols such as "?" the Shift key is already part of the character.
  const shift = e.shiftKey && (letter || key.length > 1);
  return normalKey([(e.ctrlKey || e.metaKey) && "Ctrl", e.altKey && "Alt", shift && "Shift", key].filter(Boolean).join("+"));
}
export function commandForKey(key) {
  if (!keyMap) {
    keyMap = new Map();
    for (const item of all.values()) for (const k of keysOf(item)) keyMap.set(normalKey(k), item);
  }
  return keyMap.get(key);
}
