/* Marking up: highlights, drawings, shapes, notes, stamps, signatures, measuring and redaction. See ARCHITECTURE.md for the data. */
import { $, activeTool, addIcons, app, clearSelection, command, currentSelection, el, emit, exportHook, icon, layer, on, openMenu, panel, repaint, selectionAction, setTool, toast, uid } from "../../core/api.js";
import { add, at, COLOR_NAMES, COLORS, lookOf, make, safeColor, setLook } from "./model.js";
import { layers } from "./paint.js";
import "./style.css";

const editor = () => import("./editor.js");
const use = (id) => async () => (await editor()).use(id);
let mode = null; // "highlight" and so on: marks every text that is selected from now on

function markText(selection, type, color) {
  if (color) setLook(type, { color });
  const group = selection.parts.length > 1 ? uid() : undefined;
  // Text that runs up or down the page and is read with the view turned: lines go below it as the reader sees it.
  const turn = selection.view.viewer.pagesRotation, tall = (rects) => rects.reduce((sum, [x1, y1, x2, y2]) => sum + y2 - y1 - x2 + x1, 0) > 0;
  add(selection.doc, selection.parts.map(({ page, rects }) => make(type, page, { rects, text: selection.text, ...(turn % 180 && tall(rects) !== !!((selection.view.pageView(page).pdfPage?.rotate ?? 0) % 180) ? { turn } : {}), ...(group ? { group } : {}) })));
  clearSelection();
}
const textCommand = (type, title, label, name, keys, order) => ({
  id: `markup-${type}`, title, label, group: "Mark up", icon: name, keys, ribbon: "markup", order, keywords: "mark text annotate", checked: () => mode === type,
  run() {
    const selection = currentSelection();
    if (selection) return markText(selection, type);
    if (activeTool()) setTool(null);
    mode = mode === type ? null : type;
    if (mode) toast(`${title}: select text and it is marked at once. Press ${keys} or Esc to stop.`);
  },
});
const drawCommand = (id, title, label, name, keys, order, more = {}) => ({ id: `markup-${id}`, title, label, group: "Mark up", icon: name, keys, order, ribbon: order < 50 ? "markup" : undefined, checked: () => activeTool() === `markup-${id}`, run: use(id), ...more });
const menuOf = (id, title, label, name, order, items, keywords) => ({ id, title, label, group: "Mark up", icon: name, ribbon: "markup", order, keywords, quiet: true, run: (from) => openMenu(from instanceof Element ? from : $("palette-open"), items()) });

export default { setup() {
  addIcons({
    "markup-select": ["M5 4l13 6.500-5.500 1.800L9.500 18z"], "markup-highlight": ["M8 13.500 15.500 5l4 4L11 16.500zM8 13.500 7 17.500l4-1M4 21h14"], "markup-underline": ["M7 4.500v7a5 5 0 0 0 10 0v-7M5.500 20h13"],
    "markup-strike": ["M4 12h16M16.500 7.500C16 5.500 14 4.800 12 4.800c-2.500 0-4.300 1.200-4.300 3.100 0 1 .5 1.700 1.300 2.200M7.300 16c.5 2.200 2.500 3.200 4.900 3.200 2.600 0 4.400-1.200 4.400-3.200 0-.7-.2-1.300-.6-1.700"], "markup-squiggle": ["M7 4.500v5.500a5 5 0 0 0 10 0V4.500M4 19.500l2.500-2 2.700 2 2.700-2 2.700 2 2.700-2 2.700 2"],
    "markup-marker": ["M9 14.500 14 5.500l4.500 2.500-5 9zM9 14.500l-1.500 4 3 .5 3-2M4 21h16"], "markup-eraser": ["M4.500 14.500 13 6l6 6-7 7H8zM9 10.500l6 6M12 19h8"], "markup-shapes": ["M4 4.500h9v9H4zM11 16a4.500 4.500 0 1 0 9 0a4.500 4.500 0 1 0-9 0"],
    "markup-rect": ["M4 6h16v12H4z"], "markup-ellipse": ["M3.500 12a8.500 6 0 1 0 17 0a8.500 6 0 1 0-17 0"], "markup-line": ["M5 19 19 5"], "markup-arrow": ["M5 19 19 5M11 5h8v8"], "markup-poly": ["M5 9l8-5 6.500 6-3 9H8z"],
    "markup-text": ["M4 5h16v14H4zM8.500 9h7M12 9v6.500"], "markup-stamp": ["M9.500 13c.7-2.500-1-3.500-1-5.500a3.500 3.500 0 0 1 7 0c0 2-1.700 3-1 5.500h4v4h-13v-4zM5.500 20h13"], "markup-sign": ["M4 16c3 0 6-11 8.500-11S11 15 9 17.500c2-3 4-5 5-4.500s-.5 3 .8 3 1.700-1.500 2.700-1.500 1 1 2.500 1M4 20.500h16"],
    "markup-image": ["M4 5h16v14H4zM4 16l4.500-4.500 4 4L15.500 13l4.500 4M14 9.500h.01"], "markup-ruler": ["M3.500 15.500l12-12 5 5-12 12zM7 12l2 2M10 9l2.500 2.500M13 6l2 2"], "markup-redact": ["!M4 7h11v3.500H4zM4 13.500h16V17H4z"], "markup-fill": ["M6 12l6.500-6.500 6 6L12 18zM10 3.500l3 3", "!M19.500 14.500c1 1.500 1.500 2.300 1.500 3a1.500 1.500 0 0 1-3 0c0-.7.500-1.500 1.500-3z"],
    "markup-list": ["M4 5h16v11h-8l-4 4v-4H4zM8 9h8M8 12h5"],
  });
  layers.forEach(layer);
  on("saved-change", ({ doc, what, detail }) => { if (what === "annotations") for (const { id } of layers) for (const page of detail?.pages ?? [null]) repaint(id, doc, page); });

  /* Selected text */
  selectionAction(
    { id: "markup-highlight", title: "Highlight", main: true, order: 1, render: (selection, hide) => {
      const now = lookOf("highlight").color, mark = (color) => () => { hide(); markText(currentSelection() ?? selection, "highlight", color); };
      const quick = [now, ...COLORS.slice(0, 5).filter((color) => color !== now)].slice(1, 5);
      return el("span", { className: "markup-dots" }, el("button", { title: "Highlight (H)", onclick: mark() }, el("i", { className: "markup-now", style: { background: safeColor(now) } }), "Highlight"),
        ...quick.map((color) => el("button", { className: "icon markup-dot", title: `Highlight in ${COLOR_NAMES[COLORS.indexOf(color)].toLowerCase()}`, "aria-label": `Highlight in ${COLOR_NAMES[COLORS.indexOf(color)].toLowerCase()}`, onclick: mark(color) }, el("i", { style: { background: color } }))));
    } },
    { id: "markup-underline", title: "Underline (U)", icon: "markup-underline", main: true, order: 2, run: (s) => markText(s, "underline") },
    { id: "markup-strike", title: "Strike through (X)", icon: "markup-strike", main: true, order: 3, run: (s) => markText(s, "strike") },
    { id: "markup-squiggle", title: "Squiggle (Shift+U)", icon: "markup-squiggle", main: true, order: 4, run: (s) => markText(s, "squiggle") },
    { id: "markup-comment", title: "Highlight and comment", order: 10, run: async (s) => { markText(s, "highlight"); (await editor()).editComment([s.doc.saved.annotations.at(-1)]); } },
    { id: "markup-redact", title: "Mark for permanent removal", order: 80, run: (s) => { add(s.doc, s.parts.map(({ page, rects }) => make("redact", page, { rects, text: s.text }))); clearSelection(); toast("Marked. Nothing is removed until you apply it.", { action: ["Apply…", async () => (await import("./redact.js")).applyRedactions(s.doc)] }); } },
  );
  on("selection", (selection) => { if (mode) markText(selection, mode); });
  const endMode = () => { if (mode) { mode = null; emit("state-change"); } };
  on("escape", endMode);
  on("tool-change", (id) => { if (id) endMode(); });

  /* A click on an annotation selects it, also when no tool is active */
  const pointOf = (e) => (!activeTool() && app.doc?.saved.annotations.length && !e.target.closest?.("a, input, textarea, select, button") ? e.target.closest?.(".view-box")?.view.pointAt(e) : null);
  $("views").addEventListener("click", async (e) => {
    const point = getSelection().isCollapsed && pointOf(e), item = point && at(point.view.doc, point);
    if (item && point.view === app.view) (await editor()).pick(item);
  });
  let waiting = false;
  $("views").addEventListener("pointermove", (e) => {
    if (waiting || e.buttons || e.pointerType === "touch") return;
    waiting = true;
    requestAnimationFrame(() => { waiting = false; const box = e.target.closest?.(".view-box"), point = pointOf(e); box?.classList.toggle("markup-over", !!(point && at(point.view.doc, point))); });
  }, { passive: true });

  const stamps = async (parts) => (await import("./stamps.js"))[parts[0]](...parts.slice(1));
  const redact = async (name) => (await import("./redact.js"))[name](app.doc);
  command(
    drawCommand("select", "Select annotations", "Select", "markup-select", "V", 1),
    textCommand("highlight", "Highlight", "Highlight", "markup-highlight", "H", 2), textCommand("underline", "Underline", "Underline", "markup-underline", "U", 3),
    textCommand("strike", "Strike through", "Strike", "markup-strike", "X", 4), textCommand("squiggle", "Squiggle", "Squiggle", "markup-squiggle", "Shift+U", 5),
    drawCommand("ink", "Pen", "Pen", "pen", "P", 6, { keywords: "draw ink write" }), drawCommand("marker", "Marker", "Marker", "markup-marker", "Shift+P", 7), drawCommand("eraser", "Eraser", "Eraser", "markup-eraser", "E", 8),
    menuOf("markup-shapes", "Shapes", "Shapes", "markup-shapes", 9, () => [["Rectangle", use("rect")], ["Ellipse", use("ellipse")], ["Line", use("line")], ["Arrow", use("arrow")], ["Polygon", use("poly")]]),
    drawCommand("text", "Write on the page", "Text", "markup-text", "Shift+T", 10, { keywords: "text box type" }), drawCommand("note", "Sticky note", "Note", "note", "Shift+N", 11, { keywords: "comment" }),
    menuOf("markup-stamps", "Stamps", "Stamp", "markup-stamp", 12, () => [...["Approved", "Draft", "Confidential", "Reviewed", "Final", "Paid"].map((text) => [text, () => stamps(["stamp", text])]), ["Received today", () => stamps(["dateStamp"])], null, ["Your own text…", () => stamps(["ownStamp"])], ["Your own picture…", () => stamps(["picture"])]]),
    { id: "markup-sign", title: "Sign", label: "Sign", group: "Mark up", icon: "markup-sign", ribbon: "markup", order: 13, keywords: "signature initials", run: () => stamps(["sign"]) },
    { id: "markup-image", title: "Put a picture on the page", label: "Picture", group: "Mark up", icon: "markup-image", ribbon: "markup", order: 14, keywords: "image photo", run: () => stamps(["picture"]) },
    menuOf("markup-measuring", "Measure", "Measure", "markup-ruler", 15, () => [["Distance", use("measure")], ["Area", use("area")], null, ["Set the scale…", async () => (await editor()).setScale(app.doc)]]),
    menuOf("markup-hide", "Cover or remove", "Redact", "markup-redact", 16, () => [["Mark areas to remove", use("redact")], ["Mark every match of a word…", () => redact("markMatches")], ["Remove what is marked for good…", () => redact("applyRedactions")], null, ["Cover only (the text stays in the file)", use("cover")]], "redact black out white-out censor"),
    drawCommand("rect", "Draw a rectangle", "", "markup-rect", undefined, 60), drawCommand("ellipse", "Draw an ellipse", "", "markup-ellipse", undefined, 61), drawCommand("line", "Draw a line", "", "markup-line", undefined, 62), drawCommand("arrow", "Draw an arrow", "", "markup-arrow", undefined, 63), drawCommand("poly", "Draw a polygon", "", "markup-poly", undefined, 64),
    drawCommand("measure", "Measure a distance", "", "markup-ruler", undefined, 65), drawCommand("area", "Measure an area", "", "markup-ruler", undefined, 66), drawCommand("cover", "Cover an area (the text stays in the file)", "", "markup-redact", undefined, 67), drawCommand("redact", "Mark areas to remove", "", "markup-redact", undefined, 68),
    { id: "markup-scale", title: "Set the measuring scale", group: "Mark up", icon: "markup-ruler", run: async () => (await editor()).setScale(app.doc) },
    { id: "markup-date-stamp", title: "Stamp today’s date", group: "Mark up", icon: "markup-stamp", run: () => stamps(["dateStamp"]) },
    { id: "markup-redact-matches", title: "Mark every match of a word for removal", group: "Mark up", icon: "markup-redact", run: () => redact("markMatches") },
    { id: "markup-redact-apply", title: "Remove what is marked for good", group: "Mark up", icon: "markup-redact", when: () => app.doc?.saved.annotations.some((a) => a.type === "redact"), run: () => redact("applyRedactions") },
    { id: "markup-highlight-matches", title: "Highlight every match of a word", group: "Mark up", icon: "markup-highlight", run: () => redact("highlightMatches") },
    { id: "markup-export", title: "Export the annotations", group: "Mark up", icon: "save", keywords: "markdown csv html notes", when: () => app.doc?.saved.annotations.length > 0, run: async (from) => (await import("./list.js")).exportMenu(from instanceof Element ? from : $("palette-open")) },
    { id: "markup-fields", title: "Show where form fields are", group: "Forms", icon: "text", checked: () => document.body.classList.contains("markup-fields"), run: () => { document.body.classList.toggle("markup-fields"); } },
    { id: "markup-clear-form", title: "Undo everything typed into the form", group: "Forms", icon: "trash", when: () => (app.doc?.pdf.annotationStorage.size ?? 0) > 0, run: async () => (await import("./list.js")).clearForm() },
  );
  panel({ id: "annotations", title: "Annotations", icon: "markup-list", order: 4, keys: "Shift+C", async mount(root) { (await import("./list.js")).mount(root); }, async show() { (await import("./list.js")).draw(); } });

  exportHook(async (parts) => (await import("./write.js")).writeAnnotations(parts), (doc) => doc.saved.annotations.length > 0, 40);
} };
