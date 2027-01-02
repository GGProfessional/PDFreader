/* More ways to control the reader: tool wheel, page menu, mouse gestures, hand tool, game controller, Vim keys, two-key shortcuts, text caret, gliding scroll and page magnet. */
import { activeTool, addIcons, command, on, prefs, setting, setTool, tool } from "../../core/api.js";
import "./style.css";

addIcons({
  "control-wheel": ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M9.500 12a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0M12 4v5.500M12 14.500V20M4 12h5.500M14.500 12H20"],
  "control-hand": ["M8 12V6.500a1.500 1.500 0 0 1 3 0V11M11 10.500V5a1.500 1.500 0 0 1 3 0v5.500M14 11V6.500a1.500 1.500 0 0 1 3 0V14c0 4-2 6.500-5.500 6.500-3 0-4.500-1.500-6-4.500L4 13.200c-.6-1.300 1-2.300 2-1.200l2 2.300"],
  "control-gesture": ["M5 5v9.500h12M13.500 11l3.500 3.500-3.500 3.500"], "control-caret": ["M9 4.500c2 0 3 .7 3 2.500v10c0 1.800-1 2.500-3 2.500M15 4.500c-2 0-3 .7-3 2.500M12 17c0 1.800 1 2.500 3 2.500M10 12h4"],
  "control-pad": ["M7.500 7h9c3 0 4.500 3 4.500 7.500 0 3-2.800 3.300-4.300 1.300L15.500 14h-7l-1.200 1.800C5.800 17.800 3 17.500 3 14.500 3 10 4.500 7 7.500 7zM8.500 9v3M7 10.500h3M15.500 9.500h.01M17 11.500h.01"], "control-magnet": ["M6 4.500h4V13a2 2 0 0 0 4 0V4.500h4V13a6 6 0 0 1-12 0zM6 8h4M14 8h4"],
});

const group = "Mouse, keyboard and controller";
const load = { mouse: () => import("./mouse.js"), keys: () => import("./keys.js"), pad: () => import("./pad.js"), caret: () => import("./caret.js"), scroll: () => import("./scroll.js"), edit: () => import("./edit.js") };
const state = { caret: false };
const flip = (key) => () => prefs.set(key, !prefs.get(key, false));

tool({ id: "control-hand", cursor: "grab", passClicks: true, down: () => false });
command(
  { id: "control-hand", title: "Hand: drag to move the page", label: "Hand", group: "View", icon: "control-hand", ribbon: "read", order: 6, keys: "Shift+H", keywords: "pan grab move scroll", checked: () => activeTool() === "control-hand", run: () => setTool("control-hand") },
  { id: "control-wheel", title: "Tool wheel", group: "Control", icon: "control-wheel", keys: "Q", quiet: true, keywords: "radial pie menu", run: async () => (await load.mouse()).wheelFromKey() },
  { id: "control-wheel-edit", title: "Change the tool wheel", group: "Control", icon: "control-wheel", when: "always", keywords: "radial pie menu slots", run: async () => (await load.edit()).editWheel() },
  { id: "control-gestures-edit", title: "Mouse gestures", group: "Control", icon: "control-gesture", when: "always", keywords: "right button draw", run: async () => (await load.edit()).editGestures() },
  { id: "control-chords-edit", title: "Two-key shortcuts", group: "Control", icon: "keyboard", when: "always", keywords: "chords g then t sequence", run: async () => (await load.edit()).editChords() },
  { id: "control-pad", title: "Game controller", group: "Control", icon: "control-pad", when: "always", keywords: "gamepad xbox playstation joystick", run: async () => (await import("./pad-help.js")).open() },
  { id: "control-vim", title: "Vim keys on or off", group: "Control", icon: "keyboard", when: "always", checked: () => prefs.get("control-vim", false), run: flip("control-vim") },
  { id: "control-vim-help", title: "Vim keys: the list", group: "Control", icon: "keyboard", when: "always", run: async () => (await load.edit()).vimHelp() },
  { id: "control-caret", title: "Text cursor: select text with the keyboard", group: "Control", icon: "control-caret", keys: "F7", keywords: "caret browsing select shift arrows", checked: () => state.caret, run: async () => (await load.caret()).toggle(state) },
);
setting(
  { key: "control-right", group, label: "Hold the right mouse button and drag", type: "select", value: "wheel", options: [["wheel", "Tool wheel"], ["gestures", "Mouse gestures"], ["off", "Nothing"]], hint: "To change them, press Ctrl+K and type “wheel” or “gestures”." },
  { key: "control-middle", group, label: "Middle mouse button", type: "select", value: "browser", options: [["browser", "Scrolls by itself (Windows standard)"], ["drag", "Drags the page"]] },
  { key: "control-space", group, label: "Hold Space and drag to move the page", type: "checkbox", value: false, hint: "Space alone then scrolls when you let it go." },
  { key: "control-momentum", group, label: "A dragged page keeps gliding", type: "checkbox", value: true },
  { key: "control-smooth", group, label: "Glide of the mouse wheel", type: "range", min: 0, max: 10, value: 0, hint: "0 is the normal scrolling of Windows." },
  { key: "control-magnet", group, label: "Pages snap into place after scrolling", type: "select", value: "off", options: [["off", "Off"], ["gentle", "When nearly there"], ["strong", "From further away"]] },
  { key: "control-vim", group, label: "Vim keys (j, k, gg, G, /, n, marks)", type: "checkbox", value: false, hint: "Some one-letter shortcuts then have another meaning, such as H and N." },
  { key: "control-chords-on", group, label: "Two-key shortcuts, such as G then T", type: "checkbox", value: false, hint: "To change them, press Ctrl+K and type “two-key”." },
  { key: "control-pad-speed", group, label: "Scrolling speed of a game controller", type: "range", min: 1, max: 10, value: 5 },
);

/* What is off is not even loaded. */
let keys = null, scroll = null;
async function apply(key) {
  if (!key || key === "control-vim" || key === "control-chords-on") {
    const vim = prefs.get("control-vim", false), chords = prefs.get("control-chords-on", false);
    if (keys || vim || chords) (keys ??= await load.keys()).setModes({ vim, chords });
  }
  if (!key || key === "control-smooth" || key === "control-magnet") {
    const smooth = prefs.get("control-smooth", 0), magnet = prefs.get("control-magnet", "off");
    if (scroll || smooth > 0 || magnet !== "off") (scroll ??= await load.scroll()).setScroll({ smooth, magnet });
  }
}
export default {
  setup() {
    on("ready", () => { load.mouse(); apply(); });
    on("pref-change", ({ key }) => { if (key?.startsWith("control-")) apply(key); });
    const pad = async () => (await load.pad()).start();
    addEventListener("gamepadconnected", pad);
    if (navigator.getGamepads?.().some(Boolean)) pad();
  },
};
