/* Automation: the same steps for many PDFs, macros, and rules for when a PDF opens. */
import { addIcons, app, command, commands, emit, getCommand, on, prefs, removeCommand } from "../../core/api.js";
import { cleanMacros, MACRO } from "./data.js";
import "./style.css";

addIcons({
  "auto-batch": ["M8 3.500h9.500v12H8zM5.500 7v11.500H15M3 10.500V21.500h9.500M10.500 8h4.500M10.500 11h4.500"], "auto-macro": ["M4 6h9M4 12h6M4 18h6", "!M13.500 10.500l7 4.500-7 4.500z"],
  "auto-rule": ["M13 3.500 6 12.500h5L10 20l7.500-9.500h-5z"], "auto-record": ["M4.500 12a7.500 7.500 0 1 0 15 0a7.500 7.500 0 1 0-15 0", "!M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0"], "auto-play": ["!M8 5l11 7-11 7z"], "auto-stop": ["!M7 7h10v10H7z"],
  "auto-small": ["M4.500 9.500h5v-5M19.500 14.500h-5v5M14.500 4.500v5h5M9.500 19.500v-5h-5"], "auto-grip": ["M9 7h.010M15 7h.010M9 12h.010M15 12h.010M9 17h.010M15 17h.010"],
  "auto-files": ["M6 3.500h8l4 4v13H6zM14 3.500v4h4"], "auto-wait": ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M12 7.500V12l3 2"],
});

const group = "Automation", ribbon = "tools";
const macros = () => import("./macros.js"), rules = () => import("./rules.js");

command(
  { id: "automate-batch", title: "Do the same to many PDFs", label: "Batch", group, icon: "auto-batch", keys: "Alt+Shift+B", ribbon, order: 80, when: "always", keywords: "batch bulk several files convert watermark compress rename all at once", run: async () => (await import("./batch.js")).open() },
  { id: "automate-macros", title: "Macros", label: "Macros", group, icon: "auto-macro", ribbon, order: 81, when: "always", keywords: "automate repeat sequence commands shortcut", run: async () => (await macros()).manage() },
  { id: "automate-record", title: "Record a macro", group, icon: "auto-record", keys: "Alt+Shift+R", when: "always", keywords: "macro automate", checked: () => document.body.classList.contains("automate-recording"), run: async () => (await macros()).toggleRecording() },
  { id: "automate-rules", title: "Do this when a PDF opens", label: "Opening rules", group, icon: "auto-rule", ribbon, order: 82, when: "always", keywords: "rules automatic always dark layout zoom", run: async () => (await rules()).manage() },
);

/* Every macro is a command of its own, so that it is in Ctrl+K and can have a shortcut. */
let known = "";
function register() {
  const list = cleanMacros(prefs.get("automate-macros", [])), now = JSON.stringify(list.map(({ id, title, keys }) => [id, title, keys]));
  if (now === known) return;
  known = now;
  for (const { id } of commands().filter((item) => item.id.startsWith(MACRO))) removeCommand(id);
  command(...list.map(({ id, title, keys }) => ({ id: MACRO + id, title: `Macro: ${title}`, label: title, group: "Macros", icon: "auto-play", keys: keys || undefined, when: "always", keywords: "macro play", run: async () => (await macros()).play(id) })));
}

export default {
  setup() {
    register();
    on("pref-change", ({ key }) => { if (key === "automate-macros") register(); });
    const some = () => prefs.get("automate-rules", []).length > 0 || prefs.get("automate-tint-before", null) !== null;
    on("doc-ready", ({ doc, tab }) => { if (some()) rules().then((m) => m.opened(doc, tab)); });
    on("tab-change", ({ tab }) => { if (some()) rules().then((m) => m.shown(tab)); });
  },
};
