// Checks the frame of the app: tabs, split view, Ctrl+K, shortcuts, settings, menus, dialogs, printing, panels, themes.
// Usage: node test/core.check.mjs [--dir dist] [--port 5410] [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots");
const folder = mkdtempSync(join(tmpdir(), "core-"));
const file = async (name, bytes) => { const path = join(folder, name); writeFileSync(path, await bytes); return path; };
const long = await file("long.pdf", report(12, "Long")), varied = await file("mixed.pdf", mixed());
const small = []; for (let i = 1; i <= 14; i++) small.push(await file(`file ${i}.pdf`, report(1, `File ${i}`)));
const huge = await file("huge.pdf", report(1000, "Huge"));
const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", 5410)) });
let failed = 0;
async function check(name, run) {
  try { const result = await run(); if (result === false) throw new Error("not as expected"); console.log(`ok    ${name}${typeof result === "string" ? ` (${result})` : ""}`); } catch (error) { failed++; console.log(`FAIL  ${name}: ${String(error).split("\n").slice(0, 3).join(" ")}`); if (shots) await page.screenshot({ path: join(shots, `fail-${failed}.png`) }).catch(() => {}); await page.keyboard.press("Escape").catch(() => {}); }
}
const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 6000 });
const get = (fn, arg) => page.evaluate(fn, arg);
const run = (id) => get((name) => { folio.runCommand(name); }, id);
const press = (...keys) => keys.reduce((before, key) => before.then(() => page.keyboard.press(key)), Promise.resolve());
const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const equal = (a, b, what = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };
const names = () => get(() => folio.app.tabs.map((tab) => tab.doc.baseName));
const now = () => get(() => folio.app.doc?.baseName ?? null);
const focus = () => get(() => { const node = document.activeElement; return node.id || node.getAttribute("aria-label") || node.className || node.tagName; });
/** Everything on screen that can be used needs a name, a valid role and a visible focus. */
const audit = (root = "body") => get((from) => {
  const ROLES = new Set("alert alertdialog application article banner button cell checkbox columnheader combobox complementary contentinfo definition dialog document feed figure form grid gridcell group heading img link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio navigation none note option presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status switch tab table tablist tabpanel term textbox timer toolbar tooltip tree treegrid treeitem".split(" "));
  const PARENT = { tab: "tablist", option: "listbox", menuitem: "menu", menuitemcheckbox: "menu", menuitemradio: "menu", treeitem: "tree" }, NEEDS = { slider: "aria-valuenow", checkbox: "aria-checked", switch: "aria-checked", combobox: "aria-expanded" };
  const wrong = [], text = (node) => node.textContent.trim();
  const tell = (node, what) => wrong.push(`${what}: <${node.tagName.toLowerCase()} id="${node.id}" class="${node.getAttribute("class") ?? ""}">${text(node).slice(0, 30)}`);
  for (const node of document.querySelector(from).querySelectorAll("*")) {
    if (node.closest(".pdfViewer, [hidden], [inert], [aria-hidden=true]") || !node.getClientRects().length) continue;
    const role = node.getAttribute("role");
    if (role) {
      if (!ROLES.has(role)) tell(node, `unknown role ${role}`);
      if (PARENT[role] && !node.parentElement.closest(`[role=${PARENT[role]}]`)) tell(node, `${role} outside a ${PARENT[role]}`);
      if (NEEDS[role] && !(role === "checkbox" && node.type === "checkbox") && !(role === "slider" && node.type === "range") && !node.hasAttribute(NEEDS[role])) tell(node, `${role} without ${NEEDS[role]}`);
    }
    const usable = node.matches("button, input, select, textarea, a[href], [tabindex]:not([tabindex='-1']), [role=button], [role=tab], [role=menuitem], [role=slider]");
    if (!usable) continue;
    const label = node.getAttribute("aria-label") || (node.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join("") || [...(node.labels ?? [])].map(text).join("") || (node.matches("input, select, textarea") ? node.title || node.placeholder : text(node) || node.title);
    if (!label?.trim()) tell(node, "no name");
    if (node.matches("button, [role=tab], [role=option], [role=menuitem]") && node.querySelector("button, a, input, [tabindex]")) tell(node, "a control inside a control");
  }
  const ids = [...document.querySelectorAll("[id]")].filter((node) => !node.closest(".pdfViewer") && node.id !== "hiddenCopyElement").map((node) => node.id), twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length) wrong.push(`ids used twice: ${twice}`);
  return [...new Set(wrong)];
}, root);
const clean = async (root) => { const wrong = await audit(root); if (wrong.length) throw new Error(`${wrong.length} problems: ${wrong.slice(0, 5).join(" | ")}`); };
const top = async () => { if (await get(() => !!document.querySelector("dialog[open]"))) { await press("Escape"); await page.waitForSelector("dialog", { state: "detached" }); } };

try {
  await check("the library: names and roles", () => clean());
  await open(long);

  /* Tabs */
  await check("several files at once", async () => {
    await get(() => { window.other = []; folio.on("open-other", (files) => window.other.push(...files.map((f) => f.name))); });
    const bytes = [varied, small[0], small[1]].map((path) => [path.split("/").pop(), [...readFileSync(path)]]);
    await get((list) => {
      const data = new DataTransfer();
      for (const [name, content] of list) data.items.add(new File([new Uint8Array(content)], name, { type: "application/pdf" }));
      const send = (type) => document.querySelector("#stage").dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
      send("dragenter"); send("dragover");
      if (document.querySelector("#drop").hidden) throw new Error("no sign that files can be dropped");
      send("drop");
      if (!document.querySelector("#drop").hidden) throw new Error("the sign stays");
    }, bytes);
    await until(() => folio.app.tabs.length === 4 && folio.app.doc.baseName === "file 2");
    equal(await now(), "file 2");
  });
  await check("tabs with the keyboard", async () => {
    await get(() => folio.showTab(folio.app.tabs[0]));
    await press("Control+Tab"); const second = await now();
    await press("Control+Shift+Tab"); equal(await now(), (await names())[0]);
    await press("Control+Shift+Tab"); equal(await now(), (await names()).at(-1), "around the end");
    await get(() => { folio.showTab(folio.app.tabs[0]); });
    await page.locator("#home").focus(); await press("Tab");
    equal(await get(() => document.activeElement.getAttribute("role")), "tab");
    await press("ArrowRight", "Enter"); equal(await now(), second);
    await page.locator("#home").focus(); await press("Tab", "End", "Delete");
    await until(() => folio.app.tabs.length === 3);
    equal(await now(), second, "the open one stays");
    await press("Control+Shift+T"); await until(() => folio.app.tabs.length === 4);
  });
  await check("tabs change places by dragging and by command", async () => {
    const before = await names();
    const at = (i) => page.locator(".tab").nth(i);
    await at(0).dragTo(at(1)); equal(await names(), [before[1], before[0], ...before.slice(2)], "one to the right:");
    await at(3).dragTo(at(0)); equal(await names(), [before[3], before[1], before[0], before[2]], "to the start:");
    await get(() => folio.showTab(folio.app.tabs[0]));
    await press("Control+Shift+PageDown"); equal((await names())[1], before[3]);
    equal(await get(() => JSON.parse(localStorage["max:session"]).map((tab) => tab.name.slice(0, -4))), await names(), "kept for the next start:");
  });
  await check("middle click, the close cross and the tab menu", async () => {
    const list = await names();
    await page.locator(".tab").nth(3).click({ button: "middle" }); await until(() => folio.app.tabs.length === 3);
    await page.locator(".tab").nth(2).locator(".icon").click(); await until(() => folio.app.tabs.length === 2);
    equal(await names(), list.slice(0, 2));
    await page.locator(".tab").first().click({ button: "right" });
    await clean("#menu");
    await press("Escape"); equal(await get(() => document.querySelector("#menu").hidden), true);
    await page.locator(".tab").first().click({ button: "right" }); await page.locator("#menu button", { hasText: "Close the others" }).click();
    await until(() => folio.app.tabs.length === 1);
  });
  await check("many tabs", async () => {
    await page.setInputFiles("#file", small);
    await until(() => folio.app.tabs.length >= 14 && folio.app.doc.baseName === "file 14");
    await page.waitForTimeout(150);
    const seen = () => get(() => { const node = document.querySelector(".tab[aria-selected=true]").getBoundingClientRect(), box = document.querySelector("#tabs").getBoundingClientRect(); return node.left >= box.left - 1 && node.right <= box.right + 1; });
    equal(await seen(), true, "the last one is in view:");
    await get(() => folio.showTab(folio.app.tabs[0])); equal(await seen(), true, "the first one is in view:");
    await shot("many-tabs");
    await get(async () => { for (const tab of [...folio.app.tabs]) await folio.closeTab(tab); });
    equal(await get(() => document.body.dataset.state), "home");
  });

  /* Split view */
  await open(varied); await open(long);
  const half = (slot) => page.locator(`.view-box[data-slot=${slot}]`);
  const middle = async (slot) => { const box = await half(slot).boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
  await check("split view: the half that is clicked is the active one", async () => {
    await get(() => folio.splitWith(folio.app.tabs.find((tab) => tab !== folio.app.tab)));
    await page.waitForSelector(".view-box[data-slot=second] .textLayer span");
    equal(await now(), "long");
    const left = await half("first").getAttribute("aria-label");
    await page.mouse.click(...await middle("second"));
    equal(await now(), "mixed");
    equal(await half("first").getAttribute("aria-label"), left, "the halves stay where they are:");
    equal(await half("second").evaluate((node) => node.classList.contains("active-half")), true);
    equal(await page.locator("#page-total").textContent(), "/ 4");
    await page.locator("#page-input").fill("3"); await press("Enter");
    await until(() => folio.app.view.page === 3);
    equal(await get(() => folio.app.split.view.page), 1, "the other half does not move:");
    await press("ArrowRight"); await until(() => folio.app.view.page === 4);
    await press("Control+f"); await page.keyboard.type("lantern");
    await until(() => folio.found.doc?.baseName === "mixed" && folio.found.hits.length > 0);
    const scale = await get(() => folio.app.split.view.viewer.currentScale);
    await press("Escape", "Control+Equal");
    equal(await get(() => folio.app.split.view.viewer.currentScale), scale, "zoom of the other half:");
    await shot("split");
    await press("F6"); equal(await now(), "long"); await press("F6"); equal(await now(), "mixed");
    await press("b"); await until(() => folio.app.doc.saved.marks.length === 1);
    equal(await get(() => folio.app.doc.baseName), "mixed"); await press("Control+z");
  });
  await check("split view: another tab takes the active half; closing leaves the other", async () => {
    await open(varied).catch(() => {});
    await page.setInputFiles("#file", small[0]); await until(() => folio.app.doc.baseName === "file 1");
    equal(await get(() => [folio.app.tab.view.placed, folio.app.split?.doc.baseName]), ["second", "long"]);
    await press("Control+w"); await until(() => !folio.app.split);
    equal(await get(() => [folio.app.tab.view.placed, folio.app.doc.baseName]), ["full", "long"]);
    await press("Control+\\");
    await page.locator("#menu button", { hasText: "This file twice" }).click();
    await until(() => folio.app.split?.doc === folio.app.doc);
    await press("Control+\\"); await until(() => !folio.app.split);
    await get(async () => { for (const tab of folio.app.tabs.filter((t) => t !== folio.app.tab)) await folio.closeTab(tab); });
  });

  /* Ctrl+K */
  await check("Ctrl+K: ranking", async () => {
    const first = async (query) => { await page.locator("#palette input").fill(query); return page.locator("#palette [role=option] span").first().textContent(); };
    await press("Control+k");
    for (const [query, want] of [["zoom in", "Zoom in"], ["print", "Print"], ["undo", "Undo"], ["settings", "Settings"], ["split", "Split view"], ["next page", "Next page"], ["page next", "Next page"], ["3", "Go to page 3"], ["theme ink", "Theme: Ink"], ["full", "Full screen"], ["ctrl+p", "Print"], ["keyboard", "Keyboard shortcuts"], ["bookmark", "Bookmark this page"]]) equal(await first(query), want, `“${query}”:`);
  });
  await check("Ctrl+K: speed", async () => {
    const [ms, list] = await get(() => { const input = document.querySelector("#palette input"), times = []; for (const query of ["s", "se", "sea", "sear", "search", "", "m", "ma", "mar"]) { input.value = query; const start = performance.now(); input.dispatchEvent(new Event("input")); void document.querySelector("#palette-list").offsetHeight; times.push(performance.now() - start); } return [Math.max(...times), folio.commands().length]; });
    if (ms > 120) throw new Error(`${ms.toFixed(0)} ms`);
    return `slowest ${ms.toFixed(0)} ms with ${list} commands`;
  });
  await check("Ctrl+K: empty and without results, keyboard, names", async () => {
    const input = page.locator("#palette input");
    await input.fill(""); await clean("#palette"); await shot("palette");
    if (await page.locator("#palette [role=option]").count() < 50) throw new Error("the empty box should list the commands");
    await press("ArrowDown", "ArrowDown", "ArrowUp");
    equal(await get(() => document.getElementById(document.querySelector("#palette input").getAttribute("aria-activedescendant")).getAttribute("aria-selected")), "true");
    await input.fill("qqzzxxww"); equal(await page.locator("#palette [role=option] small").evaluateAll((list) => list.every((node) => node.textContent !== "Open a PDF first")), true); // only offers to search for these words
    if (await page.locator("#palette [role=option]").count() > 6) throw new Error("too many results for a word that does not exist");
    await press("Escape"); await page.waitForSelector("#palette", { state: "detached" });
    await page.locator("#zoom").focus(); await press("Control+k", "Escape"); await page.waitForSelector("#palette", { state: "detached" }); equal(await focus(), "zoom", "focus goes back:");
  });

  /* Shortcuts */
  await check("no shortcut is given twice", async () => {
    const twice = await get(() => { const seen = new Map(), list = []; for (const item of folio.commands()) for (const key of folio.keysOf(item)) { const plain = key.toLowerCase(); if (seen.has(plain)) list.push(`${key}: ${seen.get(plain)}, ${item.id}`); seen.set(plain, item.id); } return list; });
    if (twice.length) throw new Error(twice.join(" | "));
  });
  const rowOf = (id) => page.locator(`.shortcut-list .row[data-id="${id}"]`);
  await check("shortcut editor: conflicts, removing, reset", async () => {
    const keys = (id) => get((name) => folio.keysOf(folio.getCommand(name)), id);
    await press("?"); await page.waitForSelector(".shortcut-list"); await clean("dialog"); await shot("shortcuts");
    await page.locator("dialog input[type=search]").fill("rotate");
    await rowOf("rotate").locator("button").first().click(); await press("b");
    equal([await keys("rotate"), await keys("bookmark")], [["B"], []]);
    equal(await get(() => document.activeElement.closest(".row")?.dataset.id), "rotate", "focus:");
    await press("Enter", "Enter"); equal(await keys("rotate"), ["B"], "Enter is refused:"); await press("Escape");
    equal(await page.locator("dialog").count(), 1, "Esc only stops the waiting:");
    await press("Enter", "Backspace"); equal(await keys("rotate"), []);
    await rowOf("rotate").locator(".icon").click(); equal(await keys("rotate"), ["R"]);
    await page.locator("dialog input[type=search]").fill("rotate");
    await rowOf("rotate").locator("button").first().click(); await press("w");
    equal(await keys("fit-width"), []);
    await page.locator("dialog input[type=search]").fill("fit to width");
    await rowOf("fit-width").locator(".icon").click(); // its own key comes back, and is taken from the other one
    equal([await keys("fit-width"), await keys("rotate")], [["W"], []]);
    await page.locator("dialog footer button", { hasText: "Reset all" }).click();
    equal([await keys("rotate"), await keys("bookmark"), await keys("fit-width")], [["R"], ["B"], ["W"]]);
    await top();
    await press("r"); equal(await get(() => folio.app.view.viewer.pagesRotation), 90); await press("Shift+R");
  });

  /* Settings */
  await check("settings", async () => {
    await press("Control+,"); await page.waitForSelector("dialog.settings"); await clean("dialog"); await shot("settings");
    await page.locator(".themes button", { hasText: "Sepia" }).click();
    equal(await get(() => folio.themeName()), "Sepia"); equal(await page.locator(".themes [aria-pressed=true]").textContent(), "Sepia");
    await page.locator("dialog label", { hasText: "Zoom of new files" }).locator("select").selectOption("page-fit");
    equal(await get(() => folio.getSetting("default-zoom")), "page-fit");
    await page.locator("dialog label", { hasText: "Zoom of new files" }).locator("select").selectOption("auto");
    await top(); await run("theme-paper");
  });

  /* Dialogs */
  await check("dialogs: focus stays inside, Enter, Esc, focus returns", async () => {
    await page.locator("#zoom").focus();
    await get(() => { window.answer = "waiting"; folio.formBox({ title: "A form", fields: [{ name: "a", label: "Text", value: "x" }, { name: "b", label: "Choice", type: "radio", options: [["1", "One"], ["2", "Two"]] }], check: (v) => v.a === "no" && "Not this" }).then((v) => { window.answer = v; }); });
    equal(await get(() => document.activeElement.value), "x");
    for (let i = 0; i < 14; i++) { await press("Tab"); if (!(await get(() => document.activeElement === document.body || !!document.activeElement.closest("dialog")))) throw new Error("the focus left the window"); }
    await page.locator("dialog .field.radio .label").click(); // the caption of a group does not choose anything
    await page.locator("dialog label", { hasText: "Two" }).click(); await page.locator("dialog .field.radio .label").click();
    await page.locator("dialog input").first().fill("no"); await press("Enter");
    equal(await page.locator("dialog .error").textContent(), "Not this"); equal(await get(() => document.activeElement.value), "no");
    await page.locator("dialog input").first().fill("yes"); await press("Enter");
    await until(() => window.answer !== "waiting"); equal(await get(() => window.answer), { a: "yes", b: "2" });
    equal(await focus(), "zoom");
    await get(() => { folio.confirmBox("Sure?", "Text", "Delete", true).then((v) => { window.answer = v; }); }); await press("Escape");
    await until(() => window.answer === null); equal(await focus(), "zoom");
  });
  await check("a full window layer keeps the focus and gives it back", async () => {
    await get(() => { const { root } = folio.overlay({ title: "Test" }); root.append(Object.assign(document.createElement("button"), { textContent: "Inside" })); });
    for (let i = 0; i < 6; i++) { await press("Tab"); if (await get(() => !!document.activeElement.closest("#app"))) throw new Error("the focus is behind the layer"); }
    await press("Escape"); equal(await page.locator(".overlay").count(), 0); equal(await focus(), "zoom");
  });

  /* Menus and messages */
  await check("menus stay in the window and work with the keyboard", async () => {
    for (const [x, y] of [[2, 2], [1358, 2], [2, 858], [1358, 858], [700, 430]]) {
      await get(([px, py]) => folio.openMenu({ x: px, y: py }, Array.from({ length: 12 }, (_, i) => [`Line ${i}`, () => {}])), [x, y]);
      const box = await page.locator("#menu").boundingBox();
      if (box.x < 0 || box.y < 0 || box.x + box.width > 1360 || box.y + box.height > 860) throw new Error(`outside at ${x}, ${y}: ${JSON.stringify(box)}`);
    }
    await press("Escape");
    await get(() => { folio.openMenu({ x: 300, y: 300 }, Array.from({ length: 80 }, (_, i) => [`Line ${i}`, () => {}])); });
    const tall = await page.locator("#menu").boundingBox(); if (tall.y < 0 || tall.y + tall.height > 860) throw new Error("a long menu is cut off");
    await press("Escape");
    await page.locator("#zoom").focus(); await press("Enter"); await clean("#menu");
    await press("ArrowUp"); equal(await get(() => document.activeElement.textContent), "800%"); await press("Home", "f"); equal(await get(() => document.activeElement.textContent.startsWith("Fit to width")), true);
    await press("b"); equal(await get(() => folio.app.doc.saved.marks.length), 0, "letters do not start shortcuts:");
    await press("Escape"); equal(await focus(), "zoom");
    await press("Enter"); await page.locator("#menu button", { hasText: "150%" }).click(); await until(() => document.querySelector("#zoom").textContent === "150%");
    await press("Enter"); await page.locator("#menu button", { hasText: "Fit to width" }).click();
  });
  await check("messages: undo, above dialogs, not twice", async () => {
    await get(() => { window.undone = 0; folio.toast("Gone", { undo: () => { window.undone++; } }); folio.toast("Same"); folio.toast("Same"); });
    equal(await page.locator(".toast", { hasText: "Same" }).count(), 1);
    await page.locator(".toast button", { hasText: "Undo" }).click(); equal(await get(() => window.undone), 1);
    await press("Control+,"); await get(() => { folio.toast("Above"); });
    await page.waitForTimeout(250);
    equal(await get(() => { const node = [...document.querySelectorAll(".toast")].at(-1); const box = node.getBoundingClientRect(); return document.querySelector("#toasts").matches(":popover-open") && box.top > 0 && box.bottom <= innerHeight && Math.abs((box.left + box.right) / 2 - innerWidth / 2) < 2; }), true);
    await shot("toast"); await top();
  });
  await check("a wrong page number", async () => {
    for (const text of ["0", "13", "abc", ""]) { await page.locator("#page-input").fill(text); await press("Enter"); await page.waitForSelector(".toast", { hasText: "between 1 and 12" }); equal(await focus(), "page-input"); }
    await press("Escape"); equal(await page.locator("#page-input").inputValue(), String(await get(() => folio.app.view.page)));
  });

  /* Pages, back and forward */
  await check("back and forward", async () => {
    await get(() => folio.app.view.goTo(2)); await until(() => folio.app.view.page === 2); await page.waitForTimeout(200);
    await press("g"); await page.keyboard.type("9"); await press("Enter"); await until(() => folio.app.view.page === 9); await page.waitForTimeout(200);
    await press("Alt+ArrowLeft"); await until(() => folio.app.view.page === 2); await page.waitForTimeout(200);
    await press("Alt+ArrowRight"); await until(() => folio.app.view.page === 9);
    await get(() => dispatchEvent(new MouseEvent("mouseup", { button: 3, bubbles: true, cancelable: true }))); await until(() => folio.app.view.page === 2);
  });

  /* Panels */
  await check("bookmarks: add, rename, remove, undo", async () => {
    const marks = () => get(() => folio.app.doc.saved.marks.map((mark) => mark.title));
    await get(() => folio.openPanel("bookmarks")); await get(() => folio.app.view.focus());
    await press("b"); await page.waitForSelector(".panel-bookmarks .item"); const [title] = await marks();
    await page.locator(".panel-bookmarks .go").focus(); await press("F2"); await page.locator("dialog input").fill("My place"); await press("Enter");
    await until(() => document.querySelector(".panel-bookmarks .go span")?.textContent === "My place");
    await get(() => folio.runCommand("undo")); equal(await marks(), [title]);
    await clean("#dock-left");
    await page.locator(".panel-bookmarks [aria-label^=Remove]").click(); equal(await marks(), []);
    await get(() => folio.runCommand("undo")); equal(await marks(), [title]);
    await get(() => folio.runCommand("undo")); equal(await marks(), []); await get(() => folio.runCommand("redo")); equal(await marks(), [title]); await get(() => folio.runCommand("undo"));
  });
  await check("contents", async () => {
    await get(() => folio.openPanel("outline")); await page.waitForSelector(".panel-outline .item");
    await page.locator(".panel-outline .go").nth(4).click(); await page.waitForTimeout(300);
    if ((await get(() => folio.app.view.page)) < 3) throw new Error("it did not go there");
    await clean("#dock-left");
  });
  await check("the width of a panel with the keyboard", async () => {
    const width = () => get(() => document.querySelector("#dock-left").offsetWidth), before = await width();
    await page.locator("#dock-left .grip").focus(); await press("ArrowRight", "ArrowRight"); equal(await width(), before + 40); await press("ArrowLeft", "ArrowLeft");
  });
  await check("thumbnails of 1000 pages", async () => {
    await get(() => folio.openPanel("pages")); await open(huge);
    await page.waitForSelector('.thumb[aria-label="Page 1"] canvas');
    equal(await page.locator(".thumb").count(), 1000); equal(await page.locator('.thumb[tabindex="0"]').count(), 1, "stops for the Tab key:");
    const start = Date.now();
    await get(() => folio.app.view.goTo(700)); await page.waitForSelector('.thumb[aria-label="Page 700"][aria-current] canvas');
    const took = Date.now() - start;
    await page.locator(".thumb[aria-current]").focus(); await press("ArrowDown", "ArrowDown", "Enter"); await until(() => folio.app.view.page === 702);
    await press("End", "Enter"); await until(() => folio.app.view.page === 1000);
    const ms = await get(async () => { const slow = []; for (let i = 0; i < 20; i++) { const at = performance.now(); document.querySelector(".panel-pages").scrollTop = i * 9000; await new Promise(requestAnimationFrame); slow.push(performance.now() - at); } return Math.max(...slow); });
    await shot("thumbs");
    return `picture of page 700 after ${took} ms, slowest step while scrolling ${ms.toFixed(0)} ms`;
  });
  await get(async () => { await folio.closeTab(); folio.closePanel("left"); });

  /* Printing */
  await check("printing", async () => {
    await get(() => { window.printed = 0; window.print = () => { window.printed++; }; });
    await press("Control+p"); await page.waitForSelector("dialog"); await clean("dialog"); await shot("print");
    await page.locator("dialog label", { hasText: "Some" }).click(); await page.locator("dialog input[placeholder]").fill("99"); await press("Enter");
    equal(await page.locator("dialog .error").textContent(), "Enter pages between 1 and 12, such as 1-5, 8.");
    await page.locator("dialog input[placeholder]").fill("2, 4-5"); await press("Enter");
    await until(() => window.printed === 1);
    const made = await get(() => [...document.querySelectorAll("#print-area > div")].map((node) => { const img = node.firstChild; return [img.alt, img.naturalWidth, img.naturalHeight, node.style.width]; }));
    equal(made, [2, 4, 5].map((n) => [`Page ${n}`, 1275, 1650, "612pt"]));
    if (!(await get(() => document.querySelector("#print-area style").textContent)).includes("size:612.0pt 792.0pt")) throw new Error("the paper size is missing");
    const paper = await page.pdf({ preferCSSPageSize: true }); equal((paper.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length, 3, "sheets:");
    await get(() => dispatchEvent(new Event("afterprint"))); await until(() => !document.querySelector("#print-area").firstChild);
    equal(await page.title(), "long.pdf - Folio Max");
  });

  /* Zen and full screen */
  await check("zen: Esc, Z, the button, the library", async () => {
    const zen = () => get(() => document.body.classList.contains("zen"));
    await get(() => { folio.openPanel("pages"); }); await get(() => folio.app.view.focus());
    await press("z"); equal(await zen(), true); equal(await page.locator("#dock-left").isVisible(), false); await shot("zen");
    await press("Escape"); equal(await zen(), false); equal(await page.locator("#dock-left").isVisible(), true, "the panel comes back:");
    await press("z"); await press("z"); equal(await zen(), false);
    await press("z"); await page.mouse.move(500, 400); await page.mouse.move(520, 420); await page.locator("#zen-leave.show").click(); equal(await zen(), false);
    await press("z", "Alt+Home"); equal(await page.locator("#toolbar").isVisible(), true, "in the library:");
    await get(() => folio.showTab(folio.app.tabs[0]));
  });
  await check("full screen", async () => {
    await press("F11"); await until(() => !!document.fullscreenElement); await press("F11"); await until(() => !document.fullscreenElement);
  });

  /* Toolbar */
  await check("pinned tools", async () => {
    await page.locator("#ribbon-tabs button", { hasText: "Read" }).click();
    await page.locator("#ribbon .tool", { hasText: "Zen" }).click({ button: "right" }); await page.locator("#menu button", { hasText: "Pin to" }).click();
    await page.locator("#ribbon-tabs button", { hasText: "Pinned" }).click(); await page.waitForSelector("#ribbon .tool:has-text('Zen')");
    for (let left = await page.locator("#ribbon .tool").count(); left > 0; left--) { await page.locator("#ribbon .tool").first().click({ button: "right" }); await page.locator("#menu button", { hasText: "Unpin" }).click(); }
    if (!(await page.locator("#ribbon").textContent()).includes("Nothing pinned")) throw new Error("no word about how to pin");
    await get(() => { localStorage.removeItem("max:pins"); });
  });
  await check("the toolbar at every width", async () => {
    const wrong = [];
    for (const width of [480, 640, 800, 1024, 1360, 1920, 2560]) {
      await page.setViewportSize({ width, height: 800 }); await page.waitForTimeout(120);
      for (const name of ["Pinned", "Read", "Mark up", "Tools", "Study", "Play"]) {
        await page.locator("#ribbon-tabs button", { hasText: name }).click();
        const out = await get(() => [...document.querySelectorAll("#ribbon > *, #ribbon-tabs > *, #reader-controls > *, #tabstrip > *")].filter((node) => node.getClientRects().length && !node.hidden && (node.getBoundingClientRect().right > innerWidth + 1 || node.getBoundingClientRect().left < 0)).map((node) => node.id || node.textContent || node.title));
        const both = await get(() => { const a = document.querySelector("#ribbon-tabs").lastChild.getBoundingClientRect(), b = document.querySelector("#reader-controls").firstChild.getBoundingClientRect(); return a.top < b.bottom && b.top < a.bottom && a.right > b.left + 1; });
        if (out.length || both) wrong.push(`${width} ${name}: ${both ? "the rows overlap " : ""}${out}`);
      }
      await shot(`width-${width}`);
      if (await page.locator("#ribbon-more").count()) { await page.locator("#ribbon-more").click(); const box = await page.locator("#menu").boundingBox(); if (box.x + box.width > width || box.y + box.height > 800) wrong.push(`${width}: the menu does not fit`); await press("Escape"); }
    }
    await page.setViewportSize({ width: 1360, height: 860 });
    if (wrong.length) throw new Error(wrong.join(" | "));
  });
  await check("every control of the frame has a name and a valid role", async () => {
    for (const name of ["Pinned", "Read", "Mark up", "Tools", "Study", "Play"]) { await page.locator("#ribbon-tabs button", { hasText: name }).click(); await clean(); }
    await press("Control+f"); await clean("#float"); await press("Escape");
  });

  /* Themes */
  await check("text can be read in all themes", async () => {
    const wrong = await get(() => {
      const c = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
      const probe = document.body.appendChild(document.createElement("i"));
      const colour = (value) => { probe.style.color = ""; probe.style.color = value; return getComputedStyle(probe).color; };
      const over = (...layers) => { c.clearRect(0, 0, 1, 1); for (const layer of layers) { c.fillStyle = colour(layer); c.fillRect(0, 0, 1, 1); } return `#${[...c.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, "0")).join("")}`; };
      const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const contrast = (a, b) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };
      const wrong = [];
      for (const name of Object.keys(folio.THEMES)) {
        folio.setTheme(name);
        const [ink, mute, bar, desk, hover, press, field] = ["ink", "mute", "bar", "desk", "hover", "press", "field"].map((v) => `var(--${v})`);
        const test = (what, text, least, ...behind) => { const value = contrast(over(...behind, text), over(...behind)); if (value < least) wrong.push(`${name}: ${what} ${value.toFixed(2)}`); };
        for (const [where, ...layers] of [["bar", bar], ["desk", desk], ["bar, hover", bar, hover], ["desk, hover", desk, hover], ["chosen", bar, press], ["field", field]]) { test(`text on ${where}`, ink, 4.5, ...layers); test(`quiet text on ${where}`, mute, 4.5, ...layers); }
        test("text on the accent", "var(--on-accent)", 4.5, "var(--accent)"); test("error", "var(--bad)", 4.5, bar); test("danger button", bar, 4.5, "var(--bad)"); test("message", desk, 4.5, ink);
        test("marked text", "var(--mark-ink, var(--ink))", 4.5, bar, "var(--mark, transparent)"); test("focus ring", "var(--focus)", 3, bar); test("focus ring on the desk", "var(--focus)", 3, desk);
      }
      probe.remove(); folio.setTheme("Paper");
      return wrong;
    });
    if (wrong.length) throw new Error(wrong.join(" | "));
  });
  await check("the focus can be seen", async () => {
    await page.locator("#home").focus(); const without = [];
    for (let i = 0; i < 40; i++) {
      await press("Tab");
      const seen = await get(() => { const node = document.activeElement, style = getComputedStyle(node); return node === document.body || node.matches(".view-box, .textLayer, #find input") || (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 1) ? "" : node.id || node.className; });
      if (seen) without.push(seen);
    }
    if (without.length) throw new Error(without.join(", "));
  });
  if (shots) for (const name of ["Ink", "Contrast", "Sepia"]) { await get((n) => folio.setTheme(n), name); await shot(`theme-${name}`); }
  if (errors.length) { failed++; console.log("FAIL  errors on the page:\n", [...new Set(errors)].slice(0, 6).join("\n")); }
} finally { await close(); }
console.log(failed ? `${failed} failed` : "The frame works.");
process.exit(failed ? 1 : 0);
