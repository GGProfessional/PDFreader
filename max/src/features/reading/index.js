/* Ways of reading: layouts, page colours, helpers for the eye, presenting, reader view, speed reader, reading aloud. */
import { activeTool, addIcons, app, command, on, openMenu, prefs, setting } from "../../core/api.js";
import { applyTint, isCropped, LAYOUTS, layoutOf, setLayout, setTint, tintName, TINTS, toggleCrop, watchCrop } from "./view.js";
import "./style.css";

addIcons({
  "rd-layout": ["M4 5h7v14H4zM13 5h7v14h-7z"], "rd-tint": ["M12 4s-6 6.200-6 10a6 6 0 0 0 12 0c0-3.800-6-10-6-10z", "!M12 6.500V18a4 4 0 0 0 4-4c0-2.400-2.500-5.700-4-7.500z"],
  "rd-crop": ["M7.500 3.500v13h13M3.500 7.500h13v13"], "rd-ruler": ["M3.500 9h17v6h-17zM7 9v2.500M10.500 9v3.500M14 9v2.500M17.500 9v3.500"],
  "rd-loupe": ["M4.500 10.500a6 6 0 1 0 12 0a6 6 0 1 0-12 0M15 15l5 5M8 10.500h5M10.500 8v5"], "rd-map": ["M4 4.500h11v15H4zM17.500 4.500H20v5h-2.500zM17.500 12H20M17.500 15H20M17.500 18H20"],
  "rd-auto": ["M12 4v13M7 12.500l5 5 5-5M6 20.500h12"], "rd-present": ["M3.500 4.500h17v11h-17zM12 15.500v4M8 20h8M10.500 7.500l4 2.500-4 2.500z"],
  "rd-laser": ["M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 3.500v3M12 17.500v3M3.500 12h3M17.500 12h3"], "rd-spot": ["M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3"], "rd-line": ["M4 6h.010M8 6h12M4 18h.010M8 18h12", "!M3.500 10.250h17v3.500h-17z"], "rd-reader": ["M12 6.500C10 5 7 4.500 3.500 4.500v13c3.500 0 6.500.500 8.500 2 2-1.500 5-2 8.500-2v-13c-3.500 0-6.500.500-8.500 2zM12 6.500v13"], "rd-speed": ["M4 16a8 8 0 1 1 16 0M12 16l4-5M4 19.500h16"],
  "rd-voice": ["M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15 9a4 4 0 0 1 0 6M17.500 6.500a7.500 7.500 0 0 1 0 11"], "rd-pause": ["!M7.500 5.500h3v13h-3zM13.500 5.500h3v13h-3z"], "rd-play": ["!M8 5l11 7-11 7z"], "rd-focus": ["M5 13a7 7 0 1 0 14 0a7 7 0 1 0-14 0M12 9v4l2.500 1.500M9.500 3.500h5"],
});

/* Code that is loaded at first use. The names of what is on are kept here, so that the toolbar can show it. */
const state = { ruler: "", loupe: false, auto: false, voice: false };
const load = { pointer: () => import("./pointer.js"), map: () => import("./minimap.js"), voice: () => import("./aloud.js") };
const from = (node) => (node instanceof Element ? node : { x: innerWidth / 2 - 110, y: 130 });
const ribbon = "read", group = "Reading";

const layoutMenu = (node) => openMenu(from(node), LAYOUTS.map(([id, title]) => [title, () => setLayout(id), "", layoutOf(app.view) === id]));
const tintMenu = (node) => openMenu(from(node), [...Object.keys(TINTS).map((name) => [name, () => setTint(name), "", tintName() === name]), null, ["Custom colors and brightness", () => import("./tint-box.js").then((m) => m.open())]]);
const setRuler = async (kind) => { state.ruler = state.ruler === kind ? "" : kind; (await load.pointer()).setRuler(state.ruler); };

command(
  { id: "reading-layout", title: "Page layout", label: "Layout", group, icon: "rd-layout", ribbon, order: 10, keywords: "two pages book spread columns horizontal", run: layoutMenu },
  ...LAYOUTS.map(([id, title, , , keys]) => ({ id: `reading-layout-${id}`, title: `Layout: ${title.toLowerCase()}`, group, icon: "rd-layout", keys, checked: () => app.view && layoutOf(app.view) === id, run: () => setLayout(id) })),
  { id: "reading-tint", title: "Page color", label: "Page color", group, icon: "rd-tint", ribbon, order: 11, when: "always", keywords: "colour dark night sepia tint invert", run: tintMenu },
  ...Object.keys(TINTS).map((name) => ({ id: `reading-tint-${name.toLowerCase().replaceAll(" ", "-")}`, title: `Page color: ${name.toLowerCase()}`, group, icon: "rd-tint", when: "always", checked: () => tintName() === name, run: () => setTint(name) })),
  { id: "reading-dark-pages", title: "Dark pages on or off", group, icon: "rd-tint", keys: "I", when: "always", checked: () => tintName() === "Dark", run: () => setTint(tintName() === "Dark" ? "Original" : "Dark") },
  { id: "reading-tint-box", title: "Page color: custom colors, contrast and brightness", group, icon: "rd-tint", when: "always", run: () => import("./tint-box.js").then((m) => m.open()) },
  { id: "reading-crop", title: "Crop the margins away", label: "Crop margins", group, icon: "rd-crop", ribbon, order: 12, keys: "C", checked: () => app.view && isCropped(app.view), run: () => toggleCrop() },
  { id: "reading-reader", title: "Reader view", label: "Reader", group, icon: "rd-reader", ribbon, order: 13, keys: "Shift+E", keywords: "clean text reflow bionic dyslexia font", run: () => import("./reader.js").then((m) => m.open()) },
  { id: "reading-aloud", title: "Read aloud", label: "Read aloud", group, icon: "rd-voice", ribbon, order: 14, keys: "Shift+A", keywords: "speak voice listen speech", checked: () => state.voice, run: async () => (await load.voice()).toggle(state) },
  { id: "reading-speed", title: "Speed reader", label: "Speed reader", group, icon: "rd-speed", ribbon, order: 15, keys: "Shift+F", keywords: "rsvp fast one word at a time", run: () => import("./speed.js").then((m) => m.open()) },
  { id: "reading-present", title: "Present", label: "Present", group, icon: "rd-present", ribbon, order: 16, keys: "F5", keywords: "slides presentation laser spotlight", run: () => import("./present.js").then((m) => m.open()) },
  { id: "reading-autoscroll", title: "Scroll by itself", label: "Auto-scroll", group, icon: "rd-auto", ribbon, order: 17, keys: "Shift+S", checked: () => state.auto, run: async () => (await load.pointer()).toggleAuto(state) },
  { id: "reading-ruler", title: "Reading ruler", label: "Ruler", group, icon: "rd-ruler", ribbon, order: 18, checked: () => state.ruler === "ruler", run: () => setRuler("ruler") },
  { id: "reading-line-focus", title: "Line focus: dim everything but the line you read", label: "Line focus", group, icon: "rd-line", ribbon, order: 19, checked: () => state.ruler === "focus", run: () => setRuler("focus") },
  { id: "reading-loupe", title: "Magnifier", label: "Magnifier", group, icon: "rd-loupe", ribbon, order: 20, keys: "M", keywords: "loupe zoom enlarge", checked: () => state.loupe, run: async () => { state.loupe = !state.loupe; (await load.pointer()).setLoupe(state.loupe); } },
  { id: "reading-minimap", title: "Minimap", label: "Minimap", group, icon: "rd-map", ribbon, order: 21, when: "doc", checked: () => prefs.get("reading-minimap", false), run: async () => { const now = !prefs.get("reading-minimap", false); prefs.set("reading-minimap", now); (await load.map()).setMap(now); } },
  { id: "reading-timer", title: "Focus timer", label: "Focus timer", group, icon: "rd-focus", ribbon, order: 22, when: "always", keywords: "pomodoro break", run: async (node) => (await import("./status.js")).timerMenu(from(node)) },
);
setting(
  { key: "reading-link-preview", group, label: "Show a preview when the pointer rests on a link", type: "checkbox", value: true },
  { key: "reading-time-left", group, label: "Show the reading time that is left", type: "checkbox", value: true },
  { key: "reading-wpm-fixed", group, label: "Your reading speed, in words a minute", type: "number", min: 0, max: 1500, value: 0, hint: "0 measures it while you read." },
  { key: "reading-ruler-height", group, label: "Height of the ruler", type: "range", min: 16, max: 160, value: 44 },
  { key: "reading-loupe-power", group, label: "Strength of the magnifier", type: "range", min: 1.5, max: 5, step: 0.5, value: 2.5 },
);

export default {
  setup() {
    applyTint();
    watchCrop();
    on("theme-change", applyTint);
    on("ready", () => import("./status.js"));
    if (prefs.get("reading-minimap", false)) on("ready", () => load.map().then((m) => m.setMap(true)));
    // The preview code is loaded when the pointer first comes to a link.
    document.getElementById("views").addEventListener("pointerover", (e) => {
      const link = e.target.closest?.(".annotationLayer a");
      if (link && !activeTool() && prefs.get("reading-link-preview", true)) import("./link-preview.js").then((m) => m.hover(link));
    });
  },
};
