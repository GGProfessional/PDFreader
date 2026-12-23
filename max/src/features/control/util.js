/* Small things that the parts of this feature share. */
import { $, app, getCommand, prefs, runCommand, toast } from "../../core/api.js";
import { isAvailable, keysOf } from "../../core/commands.js";

export const typing = (node) => !!node?.closest?.("input, textarea, select, [contenteditable=true], [contenteditable='']");
/** True when a key belongs to something else: a field, a dialog, a menu, a full-window layer, or the library. */
export const keysBelongElsewhere = (e) => e.isComposing || !app.tab || typing(e.target) || !$("menu").hidden || !!document.querySelector("dialog[open], .overlay");
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const nameOf = (id) => { const item = getCommand(id); return item ? item.label || item.title : ""; };
export const canRun = (id) => { const item = getCommand(id); return !!item && isAvailable(item); };
export const firstKey = (id) => { const item = getCommand(id); return (item && keysOf(item)[0]) ?? ""; };

/** Something for a command to open its menu at. Focus goes back to the pages, not to this. */
const anchor = document.createElement("div");
anchor.className = "control-anchor";
anchor.focus = () => app.view?.focus();
document.body.append(anchor);
/** Runs a command as if its button was at a place in the window. */
export function runAt(id, x, y) {
  const item = getCommand(id);
  if (!item) return;
  if (!isAvailable(item)) return void toast(`“${item.title}” is not possible right now.`, { ms: 1800 });
  anchor.style.left = `${x}px`;
  anchor.style.top = `${y}px`;
  return runCommand(id, anchor);
}

/* ---- What the person has chosen. Kept values can come from a backup, so they are checked. */
export const WHEEL = ["zoom-in", "markup-highlight", "scan-snip", "markup-ink", "zoom-out", "markup-note", "go-back", "bookmark"];
export const WHEEL_PLACES = ["Up", "Up and right", "Right", "Down and right", "Down", "Down and left", "Left", "Up and left"];
export function wheelSlots() {
  const kept = prefs.get("control-wheel-slots", null);
  return WHEEL.map((id, i) => (Array.isArray(kept) ? (typeof kept[i] === "string" ? kept[i] : "") : id));
}
export const GESTURES = { L: "go-back", R: "go-forward", U: "previous-tab", D: "next-tab", DR: "close-tab", DL: "reopen-tab", UR: "page-first", RD: "page-last", UD: "fit-width", DU: "fit-page", LR: "", RL: "", UL: "", LU: "", LD: "", RU: "" };
export const ARROWS = { L: "←", R: "→", U: "↑", D: "↓" };
export function gestureMap() {
  const kept = prefs.get("control-gestures", null), map = { ...GESTURES };
  if (kept && typeof kept === "object") for (const key of Object.keys(map)) if (typeof kept[key] === "string") map[key] = kept[key];
  return map;
}
export const CHORDS = [["G", "G", "page-go"], ["G", "T", "page-first"], ["G", "E", "page-last"], ["G", "B", "panel-bookmarks"], ["G", "O", "panel-outline"], ["G", "N", "next-tab"], ["G", "P", "previous-tab"], ["G", "L", "home"]];
export function chordList() {
  const kept = prefs.get("control-chords", null);
  return Array.isArray(kept) ? kept.filter((row) => Array.isArray(row) && row.length === 3 && row.every((part) => typeof part === "string" && part.length < 80)).slice(0, 200) : CHORDS.map((row) => [...row]);
}
/* Buttons of the standard controller layout. The triggers (6 and 7) always zoom. */
export const PAD = { 0: "scroll-down", 1: "go-back", 2: "control-wheel", 3: "bookmark", 4: "page-previous", 5: "page-next", 8: "control-pad", 9: "zen", 10: "fit-width", 11: "fit-page", 12: "scroll-up", 13: "scroll-down", 14: "previous-tab", 15: "next-tab" };
export function padMap() {
  const kept = prefs.get("control-pad-buttons", null), map = { ...PAD };
  if (kept && typeof kept === "object") for (const key of Object.keys(map)) if (typeof kept[key] === "string") map[key] = kept[key];
  return map;
}
