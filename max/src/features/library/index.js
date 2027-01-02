/* The library, reading statistics, workspaces, notes and backups. */
import "./style.css";
import { addIcons, app, command, debounce, emit, idle, on, openPanel, paletteSource, panel, prefs, runCommand, score, selectionAction, setting, statusItem } from "../../core/api.js";
import { nameOf, openDocument, records } from "./records.js";
import { beginTracking, formatTime, secondsOf, today, trackerLoaded } from "./tracker.js";
import { noteName, notes } from "./notes-data.js";

addIcons({
  "library-books": ["M4.500 4.500h4v15h-4zM8.500 4.500h4v15h-4zM13.500 5.500l3.700-1 3.600 14-3.700 1z"], "library-folder": ["M3.500 18.500v-12a1 1 0 0 1 1-1h5l2 2.500h8a1 1 0 0 1 1 1v9.500a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"],
  "library-stack": ["M12 4 3.500 8.500 12 13l8.500-4.500zM3.500 12.500 12 17l8.500-4.500M3.500 16.500 12 21l8.500-4.500"], "library-chart": ["M4 20h16M6.500 16.500v-5M12 16.500V5M17.500 16.500V9"], "library-grid": ["M4.500 4.500h6v6h-6zM13.500 4.500h6v6h-6zM4.500 13.500h6v6h-6zM13.500 13.500h6v6h-6z"],
  "library-import": ["M12 4v10M8 10.500l4 4 4-4M4.500 13v6.500h15V13"], "library-lock": ["M6 11h12v8.500H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3"], "library-award": ["M7 9.500a5 5 0 1 0 10 0a5 5 0 1 0-10 0M9 13.800 7.500 20.500 12 18l4.500 2.500L15 13.800"],
  "library-check": ["M4.500 4.500h15v15h-15zM8 12l3 3 5.500-6"], "library-table": ["M4 5.500h16v13H4zM4 10h16M4 14.300h16M10.500 5.500v13"], "library-link": ["M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"], "library-dice": ["M5 5h14v14H5z", "!M8 9a1 1 0 1 0 2 0a1 1 0 1 0-2 0M14 9a1 1 0 1 0 2 0a1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M8 15a1 1 0 1 0 2 0a1 1 0 1 0-2 0M14 15a1 1 0 1 0 2 0a1 1 0 1 0-2 0"],
});
const home = () => import("./home.js"), actions = () => import("./actions.js"), panelCode = () => import("./notes.js"), backups = () => import("./backup.js"), stats = () => import("./stats.js");
const record = () => records.get(app.doc?.id);
const all = (...list) => list.map((item) => ({ group: "Library", when: "always", ...item }));

export default {
  setup() {
    setting(
      { key: "reading-goal", group: "Reading", label: "Daily goal in minutes", type: "number", min: 0, max: 600, step: 5, value: 20, hint: "0 turns the goal off." },
    );
    panel({ id: "notes", title: "Notes", icon: "note", side: "right", order: 1, when: "always", keys: "N", ribbon: "study", ribbonOrder: 1, keywords: "notebook write markdown", mount: async (root) => (await panelCode()).mountNotes(root), show: async () => (await panelCode()).showNotes() });
    command(...all(
      { id: "library-stats", title: "Reading statistics", label: "Reading statistics", icon: "library-chart", ribbon: "study", order: 60, keywords: "streak goal time achievements heat map", run: async () => (app.tab ? (await stats()).openStats() : (await home()).show("stats")) },
      { id: "library-favorite", title: "Favorite this PDF", icon: "star", when: "doc", checked: () => record()?.favorite, run: async () => (await actions()).toggleFavorite(record()) },
      { id: "library-organise", title: "Tags and collections of this PDF", icon: "library-folder", when: "doc", run: async () => (await actions()).organise([record()]) },
      { id: "library-details", title: "Details of this PDF", icon: "list", when: "doc", keywords: "info properties author size", run: async () => (await actions()).details(record()) },
      { id: "library-finished", title: "Mark this PDF as finished", icon: "check", when: "doc", checked: () => !!record()?.finished, run: async () => (await actions()).setFinished([record()], !record().finished) },
      { id: "library-random", title: "Open something at random", icon: "library-dice", keywords: "surprise shuffle", run: async () => (await actions()).openRandom() },
      { id: "workspace-save", title: "Save workspace", icon: "library-stack", when: "doc", keywords: "tabs session set", run: async () => (await actions()).saveWorkspace() },
      { id: "workspace-open", title: "Open a workspace", icon: "library-stack", keywords: "tabs session set", run: async (from) => (await actions()).pickWorkspace(from) },
      { id: "library-backup", title: "Back up everything", icon: "save", keywords: "export save notes highlights", run: async () => (await backups()).backup() },
      { id: "library-restore", title: "Restore a backup", icon: "undo", keywords: "import", run: async () => (await backups()).chooseBackup() },
      { id: "library-import-folio", title: "Bring your things from Folio", icon: "library-import", keywords: "import notes highlights minimalist old", run: async () => (await backups()).importFolio() },
    ), ...all(
      { id: "notes-new", title: "New note", icon: "plus", keys: "Ctrl+Shift+N", run: async () => (await panelCode()).newNote() },
      { id: "notes-daily", title: "Today’s note", icon: "clock", keywords: "daily journal diary", run: async () => (await panelCode()).daily() },
      { id: "notes-template", title: "New note from a template", icon: "note", keywords: "cornell meeting book summary literature review to-do", run: async (from) => (await panelCode()).fromTemplate(from) },
      { id: "notes-search", title: "Search all notes", icon: "search", run: async () => (await panelCode()).searchNotes() },
      { id: "notes-link", title: "Link to this page in the notes", icon: "library-link", keys: "Alt+L", when: "doc", run: async () => (await panelCode()).insertPlace() },
      { id: "notes-preview", title: "Preview or write the note", icon: "text", run: async () => { await openPanel("notes"); (await panelCode()).togglePreview(); } },
      { id: "notes-save", title: "Save this note as a file", icon: "save", run: async () => (await panelCode()).exportCurrent() },
      { id: "notes-save-all", title: "Save all notes as files", icon: "save", keywords: "export zip markdown", run: async () => (await panelCode()).exportAll() },
    ).map((item) => ({ ...item, group: "Notes" })));
    selectionAction({ id: "library-note", title: "Add to notes", icon: "note", main: true, order: 20, run: ({ text, doc, page }) => { emit("note-add", { text, doc, page }); getSelection().removeAllRanges(); } });
    on("note-add", async (data) => (await panelCode()).receive(data));

    // Backups dropped on the window
    on("open-other", async (files) => { for (const file of files.filter(({ name }) => /\.json$/i.test(name))) await (await backups()).restore(file); });

    paletteSource((query) => {
      if (query.length < 2) return [];
      const found = [];
      for (const item of records.values()) { const fit = Math.max(score(query, nameOf(item)), item.title ? score(query, item.name) : 0); if (fit >= 40) found.push([fit + 1, { title: nameOf(item), hint: "Library", icon: "library-books", run: () => openDocument(item.id) }]); }
      for (const note of notes.values()) { const name = noteName(note), fit = score(query, name); if (fit >= 40) found.push([fit, { title: name, hint: "Notes", icon: "note", run: async () => { await openPanel("notes"); (await panelCode()).openNote(note); } }]); }
      return found.sort((a, b) => b[0] - a[0]).slice(0, 12).map(([, result]) => result);
    });

    const time = statusItem({ id: "reading-time", title: "Reading time today", run: () => runCommand("library-stats") });
    const showTime = () => { const seconds = secondsOf(today()); time.textContent = seconds >= 60 ? `${formatTime(seconds)} today` : ""; };
    trackerLoaded.then(() => { beginTracking(); showTime(); on("reading-tick", showTime); });

    // Achievements are checked now and then, not on every event.
    const check = debounce(async () => { await idle(); (await import("./awards.js")).checkAwards(); }, 3000);
    for (const name of ["reading-tick", "library-change", "notes-change", "command", "goal-reached"]) on(name, throttled(check, 10000));

    // With tabs to bring back, the library waits: it is not what the person sees first.
    const load = () => { off(); home(); };
    const off = on("tab-change", ({ tab }) => { if (!tab) load(); });
    if (prefs.get("restore-tabs", true) && prefs.get("session", []).length) on("ready", () => { if (!app.tab) load(); }); else load();
  },
};
function throttled(fn, ms) { let last = 0; return () => { const now = Date.now(); if (now - last < ms) return; last = now; fn(); }; }
