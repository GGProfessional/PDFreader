/* The page organiser: every page as a small picture that can be moved, turned, copied, removed or added. */
import { app, clamp, confirmBox, el, icon, loadPdf, openMenu, overlay, plural, renderPage, showTab, toast, uid, working } from "../../core/api.js";
import { blank, blobBytes, copyInto, edit, finish, openForEdit, pickPdfs, problem, setPages, twin } from "./engine.js";

export async function organise() {
  const { doc, view } = app;
  const first = (await doc.pdf.getPage(1)).getViewport({ scale: 1 });
  // An entry is one page of the result: { key, source, page, turn, width, height }. source: null is an empty page.
  const main = { title: doc.baseName, drawing: { pdf: doc.pdf }, work: null };
  const extra = [];
  let entries = Array.from({ length: doc.pages }, (_, i) => ({ key: uid(), source: main, page: i + 1, turn: 0 }));
  const picked = new Set();
  let past = [], future = [], anchor = 0, cursor = 0, busy = 0, dropAt = null, held = false;
  const pictures = new Map(); // "source:page" -> canvas
  const nodes = new Map(); // key -> element
  const wanted = new Set();

  const layer = overlay({ title: `Organize pages: ${doc.baseName}`, className: "tools-organise", onClose: () => { observer.disconnect(); for (const source of extra) source.drawing.pdf.destroy(); }, onKey: (e) => key(e) });
  const grid = el("div", { className: "tools-grid", role: "listbox", "aria-multiselectable": "true", "aria-label": "Pages", tabIndex: 0 });
  const line = el("i", { className: "tools-drop", hidden: true });
  const info = el("span", { className: "note", role: "status" });
  const button = (name, label, run, props = {}) => el("button", { className: "tool", title: props.hint ?? label, onclick: run, ...props }, icon(name), el("span", { textContent: label }));
  const bar = {
    left: button("tools-turn-left", "Left", () => turn(-90), { hint: "Rotate left (Shift+R)" }), right: button("rotate", "Right", () => turn(90), { hint: "Rotate right (R)" }), copy: button("copy", "Duplicate", () => duplicate(), { hint: "Duplicate (Ctrl+D)" }), trash: button("trash", "Delete", () => remove(), { hint: "Delete" }), extract: button("save", "Extract", () => extract(), { hint: "Open the selected pages as a new PDF" }),
    add: button("plus", "Insert", () => openMenu(bar.add, [["Empty page", insertBlank], ["Pages of another PDF", insertFile]])), select: button("check", "Select", () => openMenu(bar.select, [["All", () => choose(() => true)], ["None", () => choose(() => false)], ["Odd pages", () => choose((_, i) => i % 2 === 0)], ["Even pages", () => choose((_, i) => i % 2 === 1)], ["The others", () => choose((entry) => !picked.has(entry.key))]])),
    undo: button("undo", "Undo", () => step(past, future), { hint: "Undo (Ctrl+Z)" }), redo: button("redo", "Redo", () => step(future, past), { hint: "Redo (Ctrl+Y)" }),
  };
  const done = el("button", { className: "button primary", textContent: "Make the new PDF", onclick: () => apply(entries, "organized") });
  layer.root.append(el("div", { className: "tools-bar" }, ...Object.values(bar), info, done), grid);

  const observer = new IntersectionObserver((list) => { for (const { target, isIntersecting } of list) isIntersecting ? wanted.add(target.entry) : wanted.delete(target.entry); pump(); }, { root: grid, rootMargin: "300px 0px" });
  async function pump() {
    while (busy < 3 && wanted.size) {
      const [entry] = wanted;
      wanted.delete(entry);
      if (!entry.source) continue;
      const id = `${main === entry.source ? 0 : extra.indexOf(entry.source) + 1}:${entry.page}`;
      if (pictures.has(id)) { show(entry, pictures.get(id)); continue; }
      busy++;
      renderPage(entry.source.drawing, entry.page, { width: 170 * Math.min(devicePixelRatio, 2) }).then((canvas) => {
        pictures.set(id, canvas);
        if (pictures.size > 400) pictures.delete(pictures.keys().next().value);
        show(entry, canvas);
      }).catch(() => {}).finally(() => { busy--; pump(); });
    }
  }
  function show(entry, canvas) {
    const sheet = nodes.get(entry.key)?.querySelector(".sheet");
    if (!sheet || sheet.firstChild) return;
    const copy = el("canvas", { width: canvas.width, height: canvas.height });
    copy.getContext("2d").drawImage(canvas, 0, 0);
    entry.ratio = canvas.width / canvas.height;
    sheet.append(copy);
    fit(entry);
  }
  /** The picture always fits a square, whichever way it is turned. */
  function fit(entry) {
    const sheet = nodes.get(entry.key)?.querySelector(".sheet");
    if (!sheet) return;
    const ratio = entry.ratio ?? (entry.source ? first.width / first.height : entry.width / entry.height);
    sheet.style.width = `${ratio >= 1 ? 100 : ratio * 100}%`;
    sheet.style.aspectRatio = ratio;
    sheet.style.transform = `rotate(${entry.turn}deg)`;
  }
  function nodeOf(entry) {
    if (nodes.has(entry.key)) return nodes.get(entry.key);
    const node = el("div", { className: "tools-page", role: "option" }, el("div", { className: "tools-frame" }, el("div", { className: "sheet" })), el("b"));
    node.entry = entry;
    nodes.set(entry.key, node);
    fit(entry);
    observer.observe(node);
    return node;
  }
  function draw() {
    const now = entries.map(nodeOf);
    const keep = new Set(now);
    for (const [name, node] of nodes) if (!keep.has(node)) { observer.unobserve(node); nodes.delete(name); }
    // Only what moved is touched, which keeps 1000 pages quick.
    let at = grid.firstElementChild;
    for (const node of now) { if (at === node) at = at.nextElementSibling; else grid.insertBefore(node, at); }
    while (at) { const next = at.nextElementSibling; at.remove(); at = next; }
    grid.append(line);
    mark();
  }
  function mark() {
    entries.forEach((entry, i) => {
      const node = nodes.get(entry.key), on = picked.has(entry.key);
      node.setAttribute("aria-selected", on);
      node.classList.toggle("at", i === cursor);
      const from = !entry.source ? "Empty" : entry.source !== main ? `${entry.source.title}, ${entry.page}` : entry.page !== i + 1 ? `was ${entry.page}` : "";
      const label = `${i + 1}${from ? ` (${from})` : ""}`;
      if (node.lastChild.textContent !== label) { node.lastChild.textContent = label; node.setAttribute("aria-label", `Page ${label}`); }
    });
    info.textContent = `${plural(entries.length, "page")}${picked.size ? `, ${picked.size} selected` : ""}`;
    for (const name of ["left", "right", "copy", "trash", "extract"]) bar[name].disabled = !picked.size;
    bar.undo.disabled = !past.length;
    bar.redo.disabled = !future.length;
    done.disabled = !entries.length;
  }
  const change = (next) => { past.push(entries); future = []; entries = next; cursor = clamp(cursor, 0, Math.max(0, entries.length - 1)); draw(); };
  function step(from, to) { const state = from.pop(); if (!state) return; to.push(entries); entries = state; for (const name of picked) if (!entries.some((entry) => entry.key === name)) picked.delete(name); entries.forEach((entry) => { nodeOf(entry).entry = entry; fit(entry); }); draw(); }
  const chosen = () => entries.filter((entry) => picked.has(entry.key));
  const choose = (test) => { const now = entries.filter(test).map((entry) => entry.key); picked.clear(); now.forEach((name) => picked.add(name)); mark(); };
  const turn = (by) => { if (!picked.size) return; change(entries.map((entry) => (picked.has(entry.key) ? { ...entry, turn: (entry.turn + by) } : entry))); entries.forEach((entry) => { nodes.get(entry.key).entry = entry; if (picked.has(entry.key)) fit(entry); }); };
  const remove = () => { if (!picked.size) return; if (picked.size === entries.length) return toast("A PDF needs at least one page."); const next = entries.filter((entry) => !picked.has(entry.key)); picked.clear(); change(next); };
  const duplicate = () => { const next = []; const made = []; for (const entry of entries) { next.push(entry); if (picked.has(entry.key)) { const copy = { ...entry, key: uid() }; next.push(copy); made.push(copy.key); } } picked.clear(); made.forEach((name) => picked.add(name)); change(next); };
  const insertAt = () => (picked.size ? entries.findLastIndex((entry) => picked.has(entry.key)) + 1 : entries.length);
  const insert = (list) => { const at = insertAt(); picked.clear(); list.forEach((entry) => picked.add(entry.key)); cursor = at; change([...entries.slice(0, at), ...list, ...entries.slice(at)]); nodes.get(list[0].key).scrollIntoView({ block: "nearest" }); };
  const insertBlank = () => insert([{ key: uid(), source: null, turn: 0, width: first.width, height: first.height }]);
  async function insertFile() {
    for (const file of await pickPdfs()) {
      const bytes = await blobBytes(file);
      try {
        const work = await openForEdit(bytes.slice(), file.name);
        const pdf = await loadPdf(bytes, work.password !== undefined ? { password: work.password } : {});
        const source = { title: file.name.replace(/\.pdf$/i, ""), drawing: { pdf }, work };
        extra.push(source);
        insert(Array.from({ length: pdf.numPages }, (_, i) => ({ key: uid(), source, page: i + 1, turn: 0 })));
      } catch (error) { if (error.name !== "AbortError") toast(error.friendly ?? `“${file.name}” could not be added.`); }
    }
  }
  const extract = () => apply(chosen(), "extracted");
  async function apply(list, suffix) {
    if (!list.length) return;
    const tab = await working("Making the new PDF…", async (progress, signal) => {
      progress(null, "Reading the file…");
      const work = await edit(doc), { pdf, lib } = work, pages = pdf.getPages(), used = new Set(), others = new Map();
      for (const source of new Set(list.map((entry) => entry.source))) {
        if (!source || source === main) continue;
        const needed = [...new Set(list.filter((entry) => entry.source === source).map((entry) => entry.page - 1))];
        const copies = await copyInto(work, source.work.pdf, needed);
        others.set(source, new Map(needed.map((index, i) => [index + 1, copies[i]])));
      }
      signal.throwIfAborted();
      const result = list.map((entry) => {
        let page = !entry.source ? blank(pdf, lib, entry.width, entry.height) : entry.source === main ? pages[entry.page - 1] : others.get(entry.source).get(entry.page);
        if (!page) throw problem(`Page ${entry.page} is damaged and cannot be copied. Delete it here, then make the new PDF.`);
        if (used.has(page)) page = twin(pdf, lib, page);
        used.add(page);
        return [page, entry.turn];
      });
      // Turned only now: a second copy must start from the original direction.
      const before = result.map(([page]) => page.getRotation().angle);
      result.forEach(([page, by], i) => { if (by % 360) page.setRotation(lib.degrees((((before[i] + by) % 360) + 360) % 360)); });
      setPages(pdf, lib, result.map(([page]) => page));
      return finish(work, suffix, { signal });
    });
    if (tab) layer.close(), tab.view.focus();
  }

  /* Pointer: click selects, Shift extends, Ctrl adds; dragging moves the selection */
  const entryAt = (e) => e.target.closest?.(".tools-page")?.entry;
  const extend = (to) => { const [a, b] = [Math.min(anchor, to), Math.max(anchor, to)]; picked.clear(); for (let i = a; i <= b; i++) picked.add(entries[i].key); };
  let from = null, timer = 0;
  grid.onpointerdown = (e) => {
    const entry = entryAt(e);
    if (e.button !== 0) return;
    if (!entry) { if (e.target === grid && e.offsetX < grid.clientWidth) { picked.clear(); mark(); } return; }
    const at = entries.indexOf(entry);
    cursor = at;
    if (e.shiftKey) extend(at); else if (e.ctrlKey || e.metaKey) { picked.has(entry.key) ? picked.delete(entry.key) : picked.add(entry.key); anchor = at; } else { if (!picked.has(entry.key)) { picked.clear(); picked.add(entry.key); } anchor = at; }
    from = { x: e.clientX, y: e.clientY, single: !e.shiftKey && !e.ctrlKey && !e.metaKey ? entry : null, id: e.pointerId };
    mark();
  };
  const place = (x, y) => {
    let best = null, near = Infinity;
    for (const node of document.elementsFromPoint(x, y)) if (node.classList?.contains("tools-page")) best = node;
    if (!best) for (const [, node] of nodes) { const box = node.getBoundingClientRect(); if (box.bottom < y - 200 || box.top > y + 200) continue; const d = Math.hypot(box.left + box.width / 2 - x, box.top + box.height / 2 - y); if (d < near) { near = d; best = node; } }
    if (!best) return;
    const box = best.getBoundingClientRect(), after = x > box.left + box.width / 2, outer = grid.getBoundingClientRect();
    dropAt = entries.indexOf(best.entry) + (after ? 1 : 0);
    line.hidden = false;
    Object.assign(line.style, { left: `${(after ? box.right : box.left) - outer.left + grid.scrollLeft - 1.5}px`, top: `${box.top - outer.top + grid.scrollTop}px`, height: `${box.height}px` });
  };
  let pointer = null;
  const drift = () => { if (!held) return; const box = grid.getBoundingClientRect(); const by = pointer.y < box.top + 50 ? -14 : pointer.y > box.bottom - 50 ? 14 : 0; if (by) { grid.scrollTop += by; place(pointer.x, pointer.y); } timer = requestAnimationFrame(drift); };
  grid.onpointermove = (e) => {
    if (!from || (!held && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 7)) return;
    pointer = { x: e.clientX, y: e.clientY };
    if (!held) { held = true; grid.setPointerCapture(from.id); grid.classList.add("moving"); drift(); }
    place(e.clientX, e.clientY);
  };
  const drop = (cancel) => {
    cancelAnimationFrame(timer);
    line.hidden = true;
    grid.classList.remove("moving");
    if (held && !cancel && dropAt !== null) moveTo(dropAt); else if (!held && from?.single && picked.size > 1) { picked.clear(); picked.add(from.single.key); mark(); }
    held = false; from = null; dropAt = null;
  };
  grid.onpointerup = () => drop(false);
  grid.onpointercancel = () => drop(true);
  function moveTo(at) {
    const moving = chosen(), before = entries.slice(0, at).filter((entry) => !picked.has(entry.key)), after = entries.slice(at).filter((entry) => !picked.has(entry.key));
    const next = [...before, ...moving, ...after];
    if (next.some((entry, i) => entry !== entries[i])) { cursor = before.length; change(next); }
  }
  grid.ondblclick = (e) => { const entry = entryAt(e); if (entry?.source === main) leave(() => { showTab(view.tab); view.goTo(entry.page); }); };
  /** Closes the window, but asks first if there are changes that were not used. */
  let asking = false;
  async function leave(then) {
    if (asking) return;
    asking = true;
    const yes = !past.length || await confirmBox("Close without making a new PDF?", "The changes in this window will be lost.", "Close", true);
    asking = false;
    if (yes) layer.close(), then?.();
  }
  layer.node.querySelector("header button").onclick = () => leave();
  function key(e) {
    if (e.target.closest?.("button") && ["Enter", " "].includes(e.key)) return;
    if (e.key === "Escape") { if (held) drop(true); else leave(); e.preventDefault(); return true; } // Without preventDefault the same key press closes the question again.
    const ctrl = e.ctrlKey || e.metaKey, name = e.key.toLowerCase();
    const columns = Math.max(1, [...grid.children].findIndex((node, i) => i && node.offsetTop !== grid.firstElementChild.offsetTop));
    const by = { arrowleft: -1, arrowright: 1, arrowup: -columns, arrowdown: columns, home: -entries.length, end: entries.length }[name];
    const run = ctrl ? { a: () => choose(() => true), z: () => (e.shiftKey ? step(future, past) : step(past, future)), y: () => step(future, past), d: duplicate }[name] : { delete: remove, backspace: remove, r: () => turn(e.shiftKey ? -90 : 90) }[name];
    if (run) { e.preventDefault(); return run(); }
    if (by === undefined) return;
    e.preventDefault();
    if (e.altKey && picked.size) { const at = entries.findIndex((entry) => picked.has(entry.key)); moveTo(by < 0 ? clamp(at + by, 0, entries.length) : clamp(entries.findLastIndex((entry) => picked.has(entry.key)) + 1 + by, 0, entries.length)); } else {
      cursor = clamp(cursor + by, 0, entries.length - 1);
      if (e.shiftKey) extend(cursor); else { anchor = cursor; picked.clear(); picked.add(entries[cursor].key); }
      mark();
    }
    nodes.get(entries[cursor].key).scrollIntoView({ block: "nearest" });
  }
  draw();
  picked.add(entries[view.page - 1].key);
  cursor = anchor = view.page - 1;
  mark();
  nodes.get(entries[cursor].key).scrollIntoView({ block: "center" });
  grid.focus();
  return layer;
}
