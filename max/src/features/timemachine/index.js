/* The time machine: earlier versions of what was marked and written, and a replay of how it came about. */
import "./style.css";
import { addIcons, app, command, idle, on, openPanel, panel, setting } from "../../core/api.js";

const store = () => import("./store.js"), replay = () => import("./replay.js");
export default {
  setup() {
    addIcons({ "timemachine-past": ["M4.500 12a7.500 7.500 0 1 0 2.300-5.400L4.500 9M4.500 4v5h5M12 8v4.500l3 1.800"], "timemachine-play": ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0", "!M10 8.500v7l5.500-3.500z"], "timemachine-pause": ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M10 9v6M14 9v6"] });
    setting(
      { key: "timemachine-on", group: "Time machine", label: "Keep earlier versions of annotations and notes", type: "checkbox", value: true, hint: "All of today, then one a day for a month, then one a week." },
      { key: "timemachine-limit", group: "Time machine", label: "Room for versions", type: "select", value: 50, options: [[10, "10 MB"], [50, "50 MB"], [200, "200 MB"]], hint: "When it is full, the oldest ones are removed." },
    );
    panel({ id: "timemachine", title: "Time machine", icon: "timemachine-past", side: "right", order: 60, when: "always", keywords: "versions history earlier restore bring back", async mount(root) { (await import("./panel.js")).mount(root); }, async show() { (await import("./panel.js")).show(); }, hide() { import("./panel.js").then((code) => code.hide()); } });
    command(
      { id: "timemachine", title: "Go back to an earlier version", label: "Time machine", group: "Mark up", icon: "timemachine-past", ribbon: "markup", order: 40, when: "always", keywords: "time machine versions history restore bring back undo", run: () => openPanel("timemachine") },
      { id: "timemachine-replay", title: "Replay how this was marked up", label: "Replay", group: "Mark up", icon: "timemachine-play", ribbon: "markup", order: 41, keywords: "animation play time lapse strokes", when: () => app.doc?.saved.annotations.length > 0, run: async () => (await replay()).startReplay() },
    );

    const seen = new WeakMap(); // when the file was last open, before it is written over
    on("doc-open", ({ doc }) => seen.set(doc, doc.saved.seen));
    on("doc-ready", async ({ doc }) => { await idle(); (await store()).opened(doc, seen.get(doc)); });
    on("saved-change", async ({ doc }) => (await store()).changed(doc));
    on("doc-close", async ({ doc }) => (await store()).closed(doc));
    let writing = 0;
    on("notes-change", () => { writing ||= setTimeout(async () => { writing = 0; (await store()).noteKeeper().touch(); }, 1000); });
    on("ready", () => setTimeout(async () => { await idle(); (await store()).checkNotes(); }, 6000));
  },
};
