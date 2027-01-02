/* The batch window: files on the left, steps in the middle, what comes out on the right. */
import { app, confirmBox, db, desktop, dialog, el, emptyNote, exportPdf, formatSize, formBox, icon, iconButton, loadPdf, openBytes, openMenu, overlay, pickFiles, plural, prefs, renderPage, saveFile, toast, uid } from "../../core/api.js";
import { checkStep, cleanSteps, nameOf, runSteps, startValues, STEPS, tidyName, today } from "./steps.js";

/* Kept while the app runs, so that the window can be closed and opened again. */
let files = []; // { id, name, size, read(), password?, state: "" | "wait" | "busy" | "done" | "failed", message }
let steps = null; // [{ kind, values }]
let results = []; // [{ base, files }]
let rename = "", unlockWith = "";
let window_ = null;

const withoutPasswords = (list) => list.map(({ kind, values }) => ({ kind, values: Object.fromEntries(Object.entries(values).filter(([name]) => STEPS[kind].fields.find((field) => field.name === name)?.type !== "password")) }));
const remember = () => { prefs.set("automate-chain", withoutPasswords(steps)); prefs.set("automate-names", rename); };
const READY = [
  ["Ready to share: no hidden data, compact", [{ kind: "clean" }, { kind: "compress" }]], ["Draft copies: watermark and page numbers", [{ kind: "watermark" }, { kind: "numbers" }]],
  ["Text of every file", [{ kind: "text" }]], ["First page as a picture", [{ kind: "pictures", values: { pages: "1" } }]], ["Gray and small", [{ kind: "raster", values: { gray: true, dpi: "100" } }]],
];
const presets = () => { const saved = prefs.get("automate-presets", []); return (Array.isArray(saved) ? saved : []).filter((item) => item && typeof item.title === "string" && typeof item.id === "string").slice(0, 100).map((item) => ({ id: item.id, title: item.title.slice(0, 80), names: typeof item.names === "string" ? item.names.slice(0, 200) : "{name}", steps: cleanSteps(item.steps) })); };

export function open() {
  if (window_) return;
  steps ??= cleanSteps(prefs.get("automate-chain", []));
  rename ||= String(prefs.get("automate-names", "{name}")).slice(0, 200);
  let stop = null, previewStop = null;

  const fileList = el("ul", { className: "automate-files", "aria-label": "Files" }), fileCount = el("h3"), stepList = el("ol", { className: "automate-steps", "aria-label": "Steps" });
  const error = el("p", { className: "error", role: "alert" }), summary = el("p", { className: "automate-summary", role: "status" }), out = el("div", { className: "automate-out" });
  const bar = el("progress", { max: 1, value: 0 }), barText = el("small"), cancel = el("button", { className: "button", textContent: "Cancel", onclick: () => (stop ?? previewStop)?.abort() });
  const busyBox = el("div", { className: "automate-busy", hidden: true, role: "status" }, bar, barText, cancel);
  const button = (label, onclick, className = "") => el("button", { className: `button ${className}`, textContent: label, onclick });

  /* ---- Files */
  const add = (list) => {
    const known = new Set(files.map((item) => item.key)), fresh = list.filter((item) => !known.has(item.key) && known.add(item.key));
    files.push(...fresh.map((item) => ({ id: uid(), state: "", message: "", ...item })));
    if (list.length && !fresh.length) toast("Already in the list.");
    drawFiles();
  };
  const addFiles = (list) => {
    const good = list.filter((file) => /\.pdf$/i.test(file.name) || file.type === "application/pdf");
    if (good.length < list.length) toast(`Left out ${plural(list.length - good.length, "file")} that ${list.length - good.length === 1 ? "is not a PDF" : "are not PDFs"}.`);
    add(good.map((file) => ({ key: `${file.name}|${file.size}|${file.lastModified}`, name: file.name, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) })));
  };
  const addTabs = () => {
    const docs = [...app.docs.values()];
    if (!docs.length) return toast("No PDF is open.");
    add(docs.map((doc) => ({ key: `doc|${doc.id}`, name: doc.name, size: doc.size, password: doc.password, read: () => exportPdf(doc) })));
  };
  const addLibrary = async () => {
    const list = await fromLibrary();
    if (list) add(list);
  };
  const rowOf = new Map();
  function drawFiles() {
    fileCount.textContent = files.length ? plural(files.length, "file") : "Files";
    rowOf.clear();
    fileList.replaceChildren(...files.map((item) => {
      const text = el("small"), node = el("li", {}, el("span", { className: "automate-name" }, el("span", { textContent: item.name, title: item.name }), text), iconButton("close", `Take ${item.name} out of the list`, () => { files = files.filter((other) => other !== item); drawFiles(); }));
      rowOf.set(item, { node, text });
      showFile(item);
      return node;
    }));
    if (!files.length) fileList.append(el("li", { className: "automate-drop" }, emptyNote("No files yet", "Drop PDFs here, or choose where they come from.")));
    clear.hidden = !files.length;
    drawButtons();
  }
  function showFile(item) {
    const row = rowOf.get(item);
    if (!row) return;
    row.node.dataset.state = item.state;
    row.text.textContent = { "": formatSize(item.size), wait: "Waiting", busy: item.message || "Working…", done: `Done${item.message ? `. ${item.message}` : ""}`, failed: `Failed. ${item.message}` }[item.state];
  }
  const clear = button("Clear", () => { files = []; drawFiles(); });

  /* ---- Steps */
  const move = (from, to) => { if (to < 0 || to >= steps.length || from === to) return; steps.splice(to, 0, ...steps.splice(from, 1)); remember(); drawSteps(); };
  let dragged = -1;
  function drawSteps() {
    stepList.replaceChildren(...steps.map((step, i) => {
      const about = STEPS[step.kind];
      const grip = el("span", { className: "automate-grip", title: "Drag to move", draggable: true, "aria-hidden": "true" }, icon("auto-grip"));
      const node = el("li", { dataset: { kind: step.kind } },
        el("header", {}, grip, icon(about.icon), el("strong", { textContent: `${i + 1}. ${about.title}` }), iconButton("up", `Move ${about.title} up`, () => { move(i, i - 1); focusMove(i - 1, 0); }, { disabled: i === 0 }), iconButton("down", `Move ${about.title} down`, () => { move(i, i + 1); focusMove(i + 1, 1); }, { disabled: i === steps.length - 1 }), iconButton("close", `Remove ${about.title}`, () => { steps.splice(i, 1); remember(); drawSteps(); })),
        about.fields.length > 0 && el("div", { className: "automate-fields" }, ...about.fields.map((field) => fieldOf(step, field))), about.note && el("p", { className: "note", textContent: about.note }));
      grip.ondragstart = (e) => { dragged = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/x-automate", String(i)); e.dataTransfer.setDragImage(node, 12, 12); node.classList.add("dragged"); };
      grip.ondragend = () => { dragged = -1; drawSteps(); };
      node.ondragover = (e) => { if (dragged < 0) return; e.preventDefault(); for (const other of stepList.children) other.classList.toggle("over", other === node && i !== dragged); };
      node.ondrop = (e) => { if (dragged < 0) return; e.preventDefault(); const from = dragged; dragged = -1; move(from, i); };
      return node;
    }));
    if (!steps.length) stepList.append(el("li", { className: "automate-none" }, emptyNote("What should happen?", "Add steps. They are done from top to bottom, to a copy of every file.")));
    summary.textContent = whatComesOut();
    error.textContent = "";
    drawButtons();
  }
  const focusMove = (i, which) => { const buttons = stepList.children[i]?.querySelectorAll("header button"); (buttons?.[which]?.disabled ? buttons[1 - which] : buttons?.[which])?.focus(); };
  function fieldOf(step, field) {
    const { name, label, type = "text", options, min, max, placeholder, hint } = field, value = step.values[name];
    let input;
    const set = (now) => { step.values[name] = now; error.textContent = ""; remember(); };
    if (type === "select") { input = el("select", {}, ...options.map(([v, text]) => el("option", { value: v, textContent: text, selected: v === value }))); input.onchange = () => set(input.value); }
    else if (type === "checkbox") { input = el("input", { type, checked: !!value }); input.onchange = () => set(input.checked); }
    else { input = el("input", { type, min, max, placeholder, maxLength: 300, autocomplete: type === "password" ? "new-password" : "off" }); input.value = value; input.oninput = () => set(type === "number" ? (input.value === "" ? NaN : Number(input.value)) : input.value); }
    return el("label", { className: `automate-field ${type}` }, el("span", { textContent: label }), input, hint && el("small", { textContent: hint }));
  }
  const addStep = (from) => openMenu(from, Object.entries(STEPS).map(([kind, { title }]) => [title, () => { steps.push({ kind, values: startValues(kind) }); remember(); drawSteps(); const last = stepList.lastElementChild; last.scrollIntoView({ block: "nearest" }); (last.querySelector(".automate-fields :is(input, select)") ?? adder).focus(); }]));
  const adder = el("button", { className: "button primary", "aria-haspopup": "menu", onclick: () => addStep(adder) }, "Add a step");
  const use = (list, names) => { steps = cleanSteps(list.map(({ kind, values }) => ({ kind, values: { ...startValues(kind), ...values } }))); if (names) { rename = names; nameInput.value = names; } remember(); drawSteps(); };
  const lists = el("button", { className: "button", "aria-haspopup": "menu", onclick: () => {
    const saved = presets();
    openMenu(lists, [...saved.map((item) => [item.title, () => use(item.steps, item.names)]), saved.length > 0 && null, ...READY.map(([title, list]) => [title, () => use(list)]), null, steps.length > 0 && ["Save these steps as a list", saveList], saved.length > 0 && ["Delete a saved list", deleteList]]);
  } }, "Saved lists");
  async function saveList() {
    const made = await formBox({ title: "Save these steps", submit: "Save", intro: steps.some(({ kind }) => kind === "lock") ? "The password is not saved." : undefined, fields: [{ name: "title", label: "Name", placeholder: "Such as: for the office" }], check: ({ title }) => (title.trim() ? null : "Give it a name.") });
    if (!made) return;
    const title = made.title.trim().slice(0, 80), list = presets().filter((item) => item.title !== title);
    prefs.set("automate-presets", [...list, { id: uid(), title, names: rename, steps: withoutPasswords(steps) }]);
    toast(`Saved as “${title}”`);
  }
  async function deleteList() {
    const list = presets(), made = await formBox({ title: "Delete a saved list", submit: "Delete", fields: [{ name: "id", label: "List", type: "select", options: list.map(({ id, title }) => [id, title]) }] });
    if (made) { prefs.set("automate-presets", list.filter(({ id }) => id !== made.id)); toast("Deleted", { undo: () => prefs.set("automate-presets", list) }); }
  }
  function whatComesOut() {
    const making = steps.filter(({ kind }) => STEPS[kind].makes), changing = steps.length - making.length;
    if (!steps.length) return "";
    if (!making.length) return "You get a new PDF for every file. Your files stay as they are.";
    const what = making.map(({ kind }) => (kind === "text" ? "a text file" : "pictures")).filter((word, i, all) => all.indexOf(word) === i).join(" and ");
    return changing ? `You get a new PDF and ${what} for every file.` : `You get ${what} for every file.`;
  }

  /* ---- The result */
  const nameInput = el("input", { type: "text", value: rename, maxLength: 200, oninput: () => { rename = nameInput.value; prefs.set("automate-names", rename); showName(); } }), nameNote = el("small");
  const showName = () => { const name = files[0]?.name.replace(/\.pdf$/i, "") ?? "Report"; nameNote.textContent = `Such as “${tidyName((rename || "{name}").replaceAll("{name}", name).replaceAll("{n}", "1".padStart(String(files.length).length, "0")).replaceAll("{date}", today()).replaceAll("{pages}", "12")) || name}”. Use {name}, {n}, {date}, {pages}.`; };
  const passwordInput = el("input", { type: "password", value: unlockWith, autocomplete: "new-password", placeholder: "Only if some are locked", oninput: () => { unlockWith = passwordInput.value; } });
  const previewButton = button("Try on the first file", () => preview()), runButton = button("Run", () => run(files), "primary");
  function drawButtons() {
    const ready = files.length > 0 && steps.length > 0, busy = !!(stop || previewStop);
    previewButton.disabled = runButton.disabled = !ready || busy;
    runButton.textContent = files.length ? `Run on ${plural(files.length, "file")}` : "Run";
    showName();
  }
  const setBusy = (on) => { for (const part of [left, middle, options]) part.inert = on; busyBox.hidden = !on; bar.value = 0; barText.textContent = ""; drawButtons(); if (on) cancel.focus(); };
  function problemWithSteps() {
    for (const [i, step] of steps.entries()) {
      const message = checkStep(step);
      if (!message) continue;
      error.textContent = `Step ${i + 1}, ${STEPS[step.kind].title}: ${message}`;
      stepList.children[i].scrollIntoView({ block: "nearest" });
      stepList.children[i].querySelector(".automate-fields :is(input, select)")?.focus();
      return true;
    }
    error.textContent = "";
    return false;
  }
  const doFile = async (item, i, signal, step) => runSteps({ name: item.name.replace(/\.pdf$/i, ""), bytes: await item.read() }, steps, { passwords: [...new Set([item.password, unlockWith].filter(Boolean))], rename: rename.trim() || "{name}", n: i + 1, count: files.length, signal, step });
  const reason = (failure) => { if (!failure?.friendly) console.info("A batch step failed:", failure?.message); return failure?.friendly ?? "A step did not work on this file."; };

  async function preview() {
    if (problemWithSteps()) return;
    previewStop = new AbortController();
    const { signal } = previewStop, [item] = files;
    out.replaceChildren();
    setBusy(true);
    try {
      const made = await doFile(item, 0, signal, (part, text) => { bar.value = part; barText.textContent = text; });
      const [first] = made.files, facts = first.pages ? `${plural(first.pages, "page")}, ${formatSize(first.data.size)} (before: ${formatSize(item.size)})` : plural(made.files.length, "file");
      const show = el("div", { className: "automate-pages" });
      out.replaceChildren(el("h3", { textContent: nameOf(made.base, first).split("/").at(-1) }), el("p", { className: "note", textContent: [facts, ...made.notes].join(". ") }), show);
      if (first.type === "application/pdf") {
        const pdf = await loadPdf(new Uint8Array(await first.data.arrayBuffer()), first.password !== undefined ? { password: first.password } : {});
        try { for (let n = 1; n <= Math.min(6, pdf.numPages); n++) { signal.throwIfAborted(); const canvas = await renderPage({ pdf }, n, { width: 300 }); canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", `Page ${n} of the result`); show.append(canvas); } if (pdf.numPages > 6) out.append(el("p", { className: "note", textContent: `And ${plural(pdf.numPages - 6, "more page")}.` })); } finally { pdf.destroy(); }
      } else if (first.type === "text/plain") show.replaceWith(el("pre", { className: "automate-text", tabIndex: 0, textContent: (await first.data.slice(0, 6000).text()).replace(/^\ufeff/, "") }));
      const pictures = made.files.filter(({ type }) => type.startsWith("image/")).slice(0, 6);
      if (pictures.length && first.type !== "application/pdf") for (const { data, end } of pictures) { const image = await createImageBitmap(data), canvas = el("canvas", { width: 300, height: Math.round((300 * image.height) / image.width), role: "img", "aria-label": `Picture${end}` }); canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height); show.append(canvas); }
      out.append(button("Save this one", () => saveOne(made.base, first)));
    } catch (failure) { out.replaceChildren(el("p", { className: signal.aborted ? "note" : "error", textContent: signal.aborted ? "Canceled." : `${item.name}: ${reason(failure)}` })); }
    previewStop = null;
    setBusy(false);
    previewButton.focus();
  }

  async function run(list, again = false) {
    if (problemWithSteps()) return;
    stop = new AbortController();
    const { signal } = stop, numbers = new Map(files.map((item, i) => [item, i])), started = performance.now();
    if (!again) results = [];
    out.replaceChildren();
    for (const item of list) { item.state = "wait"; showFile(item); }
    setBusy(true);
    for (const [i, item] of list.entries()) {
      if (signal.aborted) break;
      item.state = "busy"; item.message = "";
      showFile(item);
      rowOf.get(item)?.node.scrollIntoView({ block: "nearest" });
      try {
        const made = await doFile(item, numbers.get(item), signal, (part, text) => { bar.value = (i + part) / list.length; barText.textContent = `File ${i + 1} of ${list.length}`; item.message = text; showFile(item); });
        results.push({ order: numbers.get(item), ...made });
        item.state = "done"; item.message = made.notes.join(" ");
      } catch (failure) { if (signal.aborted) break; item.state = "failed"; item.message = reason(failure); }
      showFile(item);
      await new Promise((done) => setTimeout(done));
    }
    const cancelled = signal.aborted;
    for (const item of list) if (["wait", "busy"].includes(item.state)) { item.state = ""; showFile(item); }
    results.sort((a, b) => a.order - b.order);
    stop = null;
    if (!window_) return;
    setBusy(false);
    drawResults(cancelled, performance.now() - started);
  }
  function drawResults(cancelled = false, ms = 0) {
    const failed = files.filter((item) => item.state === "failed"), all = named(), size = all.reduce((sum, { data }) => sum + data.size, 0), pdfs = all.filter(({ type }) => type === "application/pdf");
    const zip = button("Save all as one zip", () => saveZip(all), "primary");
    out.replaceChildren(...[
      el("h3", { textContent: cancelled ? "Canceled" : failed.length ? `${results.length} done, ${failed.length} failed` : `All done${ms > 1500 ? ` in ${Math.round(ms / 1000)} s` : ""}` }),
      all.length > 0 && el("p", { className: "note", textContent: `${plural(all.length, "new file")}, ${formatSize(size)}. ${cancelled ? "These were ready. " : ""}Save them before you close Folio Max.` }),
      failed.length > 0 && el("ul", { className: "automate-failed", "aria-label": "Failed" }, ...failed.map((item) => el("li", {}, el("strong", { textContent: item.name }), el("span", { textContent: item.message })))),
      el("div", { className: "automate-row" }, all.length > 0 && zip, pdfs.length > 0 && button("Open as tabs", () => openAll(pdfs)), failed.length > 0 && button("Try the failed again", () => run(failed, true))),
      all.length > 0 && el("ul", { className: "automate-made", "aria-label": "New files" }, ...all.slice(0, 200).map((item) => el("li", {}, el("span", { textContent: item.name, title: item.name }), el("small", { textContent: formatSize(item.data.size) }), iconButton("save", `Save ${item.name}`, () => saveFile(item.data, item.name.split("/").at(-1), item.type))))),
      all.length > 200 && el("p", { className: "note", textContent: `And ${all.length - 200} more, all in the zip.` }),
    ].filter(Boolean));
    if (all.length) zip.focus();
  }
  async function openAll(list) {
    if (list.length > 10 && !(await confirmBox("Open them all?", `This opens ${list.length} tabs.`, "Open"))) return;
    layer.close();
    for (const [i, { data, name, password }] of list.entries()) await openBytes(await data.arrayBuffer(), name, { background: i < list.length - 1, ...(password !== undefined ? { password } : {}) });
  }

  const left = el("section", { "aria-label": "Files" }, el("header", {}, fileCount, clear), el("div", { className: "automate-row" }, button("Choose files", async () => addFiles(await pickFiles("application/pdf,.pdf", true)), "primary"), button("Open tabs", addTabs), button("From the library", addLibrary)), fileList);
  const middle = el("section", { "aria-label": "Steps" }, el("header", {}, el("h3", { textContent: "Steps" })), el("div", { className: "automate-row" }, adder, lists), stepList);
  const options = el("div", { className: "automate-options" }, el("label", { className: "automate-field" }, el("span", { textContent: "Names of the new files" }), nameInput, nameNote), el("label", { className: "automate-field" }, el("span", { textContent: "Password of locked files" }), passwordInput), summary, error, el("div", { className: "automate-row" }, runButton, previewButton));
  const right = el("section", { "aria-label": "Result" }, el("header", {}, el("h3", { textContent: "Result" })), options, busyBox, out);
  const layer = overlay({ title: "Do the same to many PDFs", className: "automate", onKey: (e) => { if (e.key === "Escape" && (stop || previewStop)) { (stop ?? previewStop).abort(); return true; } }, onClose: () => { stop?.abort(); previewStop?.abort(); window_ = null; } });
  window_ = layer;
  layer.root.append(el("div", { className: "automate-window" }, left, middle, right));
  /* Files dropped on this window go into its list, not into tabs. */
  const carries = (e) => e.dataTransfer?.types.includes("Files");
  for (const name of ["dragenter", "dragleave", "dragover", "drop"]) layer.node.addEventListener(name, (e) => {
    if (!carries(e)) return;
    e.preventDefault(); e.stopPropagation();
    left.classList.toggle("over", name === "dragenter" || name === "dragover");
    if (name === "drop" && !stop && !previewStop) addFiles([...e.dataTransfer.files]);
  });
  drawFiles();
  drawSteps();
  if (results.length) drawResults(); // from the last time
  (files.length ? adder : left.querySelector(".primary")).focus();
}

/** All results with names that are not used twice. */
function named() {
  const taken = new Set(), all = [];
  for (const { base, files: made } of results) {
    let name = base;
    for (let i = 2; made.some((file) => taken.has(nameOf(name, file).toLowerCase())); i++) name = `${base} (${i})`;
    for (const file of made) { const full = nameOf(name, file); taken.add(full.toLowerCase()); all.push({ ...file, name: full }); }
  }
  return all;
}
const saveOne = (base, file) => saveFile(file.data, nameOf(base, file).split("/").at(-1), file.type);
async function saveZip(all) {
  const { Zip, ZipDeflate, ZipPassThrough } = await import("fflate"), chunks = [];
  let failed = null;
  const zip = new Zip((error, chunk) => { if (error) failed = error; else chunks.push(new Blob([chunk])); });
  for (const { name, data, type } of all) { // one after the other, so that not everything is in memory twice
    const entry = type === "text/plain" ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name); // PDFs and pictures are packed already
    zip.add(entry);
    entry.push(new Uint8Array(await data.arrayBuffer()), true);
  }
  zip.end();
  if (failed) return toast("The zip could not be made.");
  saveFile(new Blob(chunks, { type: "application/zip" }), `Folio batch ${today()}.zip`, "application/zip");
}

/** Lets the person choose files that were opened before. */
async function fromLibrary() {
  const known = (await db.all("files")).filter(([, file]) => file && typeof file.name === "string" && (!file.token || desktop)).sort((a, b) => a[1].name.localeCompare(b[1].name, undefined, { numeric: true }));
  if (!known.length) { toast("The library is empty."); return null; }
  const chosen = new Set(), search = el("input", { type: "search", placeholder: "Find a file", "aria-label": "Find a file" }), list = el("div", { className: "automate-library" });
  const shown = () => known.filter(([, file]) => file.name.toLowerCase().includes(search.value.trim().toLowerCase()));
  const draw = () => {
    const now = shown();
    list.replaceChildren(...now.slice(0, 500).map(([id, file]) => el("label", {}, el("input", { type: "checkbox", checked: chosen.has(id), onchange: (e) => { if (e.target.checked) chosen.add(id); else chosen.delete(id); } }), el("span", { textContent: file.name }), el("small", { textContent: formatSize(file.size) }))));
    if (!now.length) list.append(el("p", { className: "empty", textContent: "Nothing with that name." }));
  };
  search.oninput = draw;
  draw();
  const all = el("button", { type: "button", className: "button", textContent: "Choose all shown", onclick: () => { for (const [id] of shown()) chosen.add(id); draw(); } });
  const go = await dialog({ title: "From the library", body: [el("p", { className: "note", textContent: "These are the files as they were opened. For a copy with your marks, open the file and use “Open tabs”." }), el("div", { className: "row" }, search, all), list], actions: [["Cancel"], ["Add", () => (chosen.size ? true : undefined), { primary: true }]] });
  if (!go) return null;
  return known.filter(([id]) => chosen.has(id)).map(([id, file]) => ({ key: `library|${id}`, name: file.name, size: file.size, password: app.docs.get(id)?.password, read: () => readKnown(id, file) }));
}
async function readKnown(id, file) {
  const gone = () => Object.assign(new Error("gone"), { friendly: "The file is not there any more. It may have been moved." });
  if (file.token) {
    if (!(await desktop.info(file.token).catch(() => null))) throw gone();
    const answer = await fetch(`/opened/${file.token}`);
    if (!answer.ok) throw gone();
    return new Uint8Array(await answer.arrayBuffer());
  }
  const copy = await db.get("copies", id);
  if (!copy) throw gone();
  return new Uint8Array(copy);
}
