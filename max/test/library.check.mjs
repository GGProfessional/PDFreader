// Checks the library, statistics, workspaces, notes and backups. Usage: node test/library.check.mjs [--dir dist] [--port 5206] [--shots folder] [--part 1|2]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", null), part = option("--part", ""); // part 1: every feature once; part 2: hard use; both without it
const folder = mkdtempSync(join(tmpdir(), "library-"));
const mixedPdf = join(folder, "mixed.pdf"), reportPdf = join(folder, "report-12.pdf");
writeFileSync(mixedPdf, await mixed());
writeFileSync(reportPdf, await report(12));

const { page, open, errors, context, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5206")) });
let failed = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ok = (name, good, detail = "") => { if (!good) failed++; console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : ` ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`); };
const until = async (name, fn, wanted = true, arg) => { let got; for (let i = 0; i < 50; i++) { got = await page.evaluate(fn, arg).catch((e) => String(e)); if (same(got, wanted)) return ok(name, true); await page.waitForTimeout(100); } ok(name, false, { got, wanted }); };
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const theme = (name) => page.evaluate((n) => folio.setTheme(n), name);
const reload = async () => { await page.evaluate(() => folio.flush()); await page.reload(); await page.waitForSelector("html[data-ready=true]"); };
const choose = async (path, action) => { const [chooser] = await Promise.all([page.waitForEvent("filechooser"), action()]); await chooser.setFiles(path); };
const saved = async (action) => { const [download] = await Promise.all([page.waitForEvent("download"), action()]); const path = join(folder, download.suggestedFilename()); await download.saveAs(path); return path; };
const text = "#dock-right textarea.library-text";
const answer = (label) => page.locator("dialog[open] footer button", { hasText: label }).last().click();
const goHome = async () => { await page.evaluate(() => folio.showTab(null)); await page.waitForSelector(".library-main"); };

/* ---- Hard use, in a second profile: midnight, a large library, odd names, big and hostile notes, broken and hostile backups. */
async function hardUse() {
  const own = await context.browser().newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true, timezoneId: "Europe/London" });
  const p = await own.newPage();
  p.setDefaultTimeout(10_000);
  p.on("pageerror", (error) => errors.push(`hard use: ${error.stack}`));
  p.on("console", (message) => { if (["error", "warning"].includes(message.type())) errors.push(`hard use: ${message.text()}`); });
  const eva = (fn, arg) => p.evaluate(fn, arg), start = (id) => eva((name) => { folio.runCommand(name); }, id);
  const wait = async (name, fn, wanted = true, arg) => { let got; for (let i = 0; i < 60; i++) { got = await eva(fn, arg).catch((e) => String(e)); if (same(got, wanted)) return ok(name, true); await p.waitForTimeout(80); } ok(name, false, { got, wanted }); };
  const ready = () => p.waitForSelector("html[data-ready=true]"), again = async () => { await eva(() => folio.flush()); await p.reload(); await ready(); };
  const openIn = async (path) => { await p.setInputFiles("#file", path); await p.waitForFunction((name) => folio.app.doc?.name === name && document.querySelector(".view-box[data-slot=full] .textLayer span"), path.split(/[\\/]/).at(-1)); };
  const button = (label) => p.locator("dialog[open] footer button", { hasText: label }).last().click();
  const note = "#dock-right textarea.library-text";
  const clear = () => eva(() => document.getElementById("toasts").replaceChildren());
  const drop = async (...files) => { await clear(); await eva((list) => { const data = new DataTransfer(); for (const [name, text] of list) data.items.add(new File([text], name)); document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true })); }, files.map(([name, value]) => [name, typeof value === "string" ? value : JSON.stringify(value)])); await p.waitForFunction((n) => document.querySelectorAll(".toast").length >= n, files.length); return p.locator(".toast span").allInnerTexts(); };
  const keep = async (action) => { const [download] = await Promise.all([p.waitForEvent("download"), action()]); const path = join(folder, `hard ${download.suggestedFilename()}`); await download.saveAs(path); return [download.suggestedFilename(), readFileSync(path)]; };
  const everything = () => eva(async () => {
    await folio.flush();
    const db = await new Promise((done) => { const r = indexedDB.open("folio-max"); r.onsuccess = () => done(r.result); }), kv = db.transaction("kv").objectStore("kv"), get = (r) => new Promise((done) => { r.onsuccess = () => done(r.result); });
    const [keys, values] = await Promise.all([get(kv.getAllKeys()), get(kv.getAll())]);
    db.close();
    const out = keys.map((key, i) => [key.join("/"), key[0] === "copies" ? "" : values[i]]).filter(([key]) => !/^(reading-meta|index|guide|looks|timemachine)|^reading\/2026-02-01/.test(key));
    return JSON.stringify([out.map(([key, value]) => [key, key.startsWith("docs/") ? { ...value, seen: 0 } : value]), Object.entries(localStorage).filter(([key]) => /^max:/.test(key) && !/recent|session|looks/.test(key)).sort()]);
  });

  /* Midnight, at the end of a month */
  const dayText = (date) => date.toISOString().slice(0, 10);
  const run = (from, count) => Array.from({ length: count }, (_, i) => dayText(new Date(Date.parse(`${from}T12:00:00Z`) + i * 864e5)));
  await own.clock.install({ time: new Date("2026-01-31T23:57:28Z") });
  await p.goto(`http://127.0.0.1:${option("--port", "5206")}/`);
  await ready();
  await eva(async (list) => { folio.prefs.set("reading-goal", 1); for (const day of list) await folio.db.set("reading", day, { docs: { old: { seconds: 70, pages: [1] } }, hours: new Array(24).fill(0), goal: false }); }, [...run("2025-10-20", 12), ...run("2026-01-06", 25)]); // 12 days over the end of summer time; 25 up to yesterday
  await again();
  await openIn(mixedPdf);
  await eva(() => { window.reached = 0; folio.on("goal-reached", () => window.reached++); });
  for (let i = 0; i < 10; i++) { await p.mouse.move(700 + (i % 2) * 5, 400); await own.clock.runFor(30_000); }
  const two = await eva(async () => { await folio.flush(); const sum = (day) => Object.values(day?.docs ?? {}).reduce((n, doc) => n + doc.seconds, 0); return [sum(await folio.db.get("reading", "2026-01-31")), sum(await folio.db.get("reading", "2026-02-01")), window.reached]; });
  ok("reading over midnight counts for both days, and each day has its goal", two[0] > 110 && two[0] < 160 && two[1] > 130 && two[1] < 190 && Math.abs(two[0] + two[1] - 300) < 12 && two[2] === 2, two);
  await eva(() => folio.showTab(null));
  await p.locator(".library-today-tile", { hasText: "27 days in a row" }).click();
  await p.waitForSelector(".library-stats");
  ok("streaks go over the ends of months and of summer time", (await p.locator(".library-numbers").innerText()).includes("27\ndays, longest streak") && await p.locator(".library-heat rect:not(.level-0)").count() === 39, await p.locator(".library-numbers").innerText());
  await eva(async () => { await folio.db.delete("reading", "2026-01-31"); });
  await again();
  await wait("a day without reading ends the streak, the longest stays", () => { if (folio.app.tab) folio.showTab(null); return document.querySelector(".library-today-tile > span > small")?.textContent; }, "1 day in a row");

  /* 500 PDFs with odd names */
  const ODD = ["x".repeat(290) + ".pdf", "العربية والبحر.pdf", "漢字 と 仮名.pdf", "😀👩‍👩‍👧 family.pdf", "<img src=x onerror=window.hacked=1>.pdf", ".pdf", "CON.pdf", "a\u202Etxt.pdf", "constructor.pdf", "Ünïcödé   spaces .pdf"];
  await eva(async (odd) => {
    for (let i = 0; i < 500; i++) folio.db.set("library", `big${i}`, { id: `big${i}`, name: odd[i] ?? `Paper ${i}.pdf`, title: "", size: 1e4 + ((i * 7919) % 500) * 1e4, pages: 10 + ((i * 31) % 97), page: 1 + (i % 9), added: 1.6e12 + ((i * 137) % 500) * 1e8, opened: 1.6e12 + ((i * 271) % 500) * 1e8, locked: i === 20, favorite: false, tags: i % 5 ? [] : ["five"], collections: [], read: [], finished: i === 30 ? 1.61e12 : null, marks: 0, annotations: 0, info: { title: "", author: "" } });
    await folio.flush();
  }, ODD);
  await again();
  await eva(() => { if (folio.app.tab) folio.showTab(null); });
  await p.waitForFunction(() => document.querySelectorAll(".library-card").length === 501);
  const timed = await eva(async () => { const t = performance.now(); folio.emit("tab-change", { tab: null }); document.body.offsetHeight; return performance.now() - t; });
  ok("a library of 500 PDFs is drawn quickly", timed < 250, `${timed} ms`);
  ok("odd names do no harm", await eva(() => !window.hacked && !document.querySelector(".library-title img") && [...document.querySelectorAll(".library-title")].every((node) => node.textContent) && document.querySelector(".library-main").scrollWidth <= document.querySelector(".library-main").clientWidth + 1));
  const sorted = async () => eva(async () => {
    const wrong = [], select = document.querySelector(".library-bar select"), all = new Map((await folio.db.all("library")).map(([id, r]) => [id, r]));
    const value = { opened: (r) => -r.opened, added: (r) => -r.added, size: (r) => -r.size, pages: (r) => -r.pages, progress: (r) => -(r.finished ? 1 : (r.page - 1) / (r.pages - 1)), time: (r) => (r.id.startsWith("big") ? 1 : 0) };
    for (const option of select.options) {
      select.value = option.value;
      select.dispatchEvent(new Event("change"));
      const cards = [...document.querySelectorAll(".library-card .library-cover")].map((node) => all.get(node.dataset.id));
      if (cards.length !== all.size) wrong.push(`${option.value}: ${cards.length}`);
      for (let i = 1; i < cards.length; i++) if (option.value === "name" ? new Intl.Collator("en", { numeric: true }).compare(cards[i - 1].name.replace(/(?<=.)\.pdf$/, ""), cards[i].name.replace(/(?<=.)\.pdf$/, "")) > 0 : value[option.value](cards[i - 1]) > value[option.value](cards[i])) { wrong.push(option.value); break; }
    }
    select.value = "name"; select.dispatchEvent(new Event("change"));
    return wrong;
  });
  ok("every sort order is right", same(await sorted(), []), await sorted());
  await p.locator("#library-search").fill("#five");
  await p.locator(".library-bar button", { hasText: "Select" }).click();
  ok("the Select button shows that it is on", await p.locator('.library-bar button[aria-pressed="true"]', { hasText: "Select" }).count() === 1);
  await p.locator(".library-bulk button", { hasText: "All" }).click();
  ok("everything that was found can be selected", await p.locator(".library-bulk b").innerText() === "100 selected");
  await p.locator(".library-bulk button", { hasText: "Open" }).click();
  ok("a hundred tabs are not opened by accident", (await p.locator(".toast").last().innerText()).includes("up to 20") && await eva(() => folio.app.tabs.length) === 1);
  await p.locator(".library-bulk button", { hasText: "Finished" }).click();
  await wait("a hundred are marked as finished, and earlier dates stay", async () => { await folio.flush(); const all = (await folio.db.all("library")).map(([, r]) => r); return [all.filter((r) => r.finished && r.id !== "big30" && r.id.startsWith("big")).length, all.find((r) => r.id === "big30").finished]; }, [99, 1.61e12]);
  await p.locator(".library-bulk button", { hasText: "Favorite" }).click();
  await wait("and as favorites", async () => { await folio.flush(); return (await folio.db.all("library")).filter(([, r]) => r.favorite).length; }, 100);
  const began = Date.now();
  await p.locator(".library-bulk button", { hasText: "Remove" }).click();
  await button("Remove");
  await wait("a hundred can be removed", async () => { await folio.flush(); return [(await folio.db.all("library")).length, document.querySelector(".library-bulk").hidden]; }, [401, true]);
  ok("without a long wait", Date.now() - began < 4000, `${Date.now() - began} ms`);
  await p.locator("#library-search").fill("");
  await p.locator(".library-card .library-go").nth(2).click({ modifiers: ["Control"] });
  await p.locator(".library-card .library-go").nth(6).click({ modifiers: ["Shift"] });
  ok("Shift selects from one to the other", await p.locator(".library-card.picked").count() === 5);
  await p.locator(".library-bulk button", { hasText: "Done" }).click();
  await p.locator(".library-card .library-star").nth(3).focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(150);
  ok("the keyboard stays on the button that was pressed", await eva(() => document.activeElement.classList.contains("library-star") && document.activeElement === document.querySelectorAll(".library-card .library-star")[3] && document.activeElement.classList.contains("on")));
  if (shots) await p.screenshot({ path: join(shots, "hard-library.png") });
  for (let i = 0; i < 3; i++) {
    await eva(async () => { while (folio.app.tab ?? folio.app.tabs[0]) await folio.closeTab(folio.app.tabs[0]); });
    await start("library-random");
    await p.waitForFunction(() => folio.app.doc?.name === "mixed.pdf");
  }
  ok("a PDF at random skips those that are gone", await p.locator("dialog[open]").count() === 0);

  /* Tabs and workspaces */
  await openIn(reportPdf);
  const ids = await eva(() => Object.fromEntries(folio.app.tabs.map((tab) => [tab.doc.name, tab.doc.id])));
  await eva(async ([one, two]) => {
    const tab = (id, name, page) => ({ id, name, page });
    await folio.db.set("library-lists", "workspaces", [{ id: "w1", name: "Partly gone", created: 1, tabs: [tab(one, "mixed.pdf", 2), tab("gone1", "Lost and gone.pdf", 1), tab(two, "report-12.pdf", 5), tab(two, "report-12.pdf", 9)] }, { id: "w2", name: "All gone", created: 1, tabs: [tab("gone2", "Never seen.pdf", 1)] }]);
  }, [ids["mixed.pdf"], ids["report-12.pdf"]]);
  await again();
  await p.waitForFunction(() => folio.app.tabs.length === 2 && folio.app.view);
  await eva(async () => { while (folio.app.tabs[0]) await folio.closeTab(folio.app.tabs[0]); });
  await p.locator(".library-nav button", { hasText: "Workspaces" }).click();
  await p.locator(".library-workspaces li > button", { hasText: "Partly gone" }).click();
  await wait("a workspace opens what is there, in order, and says what is not", () => [folio.app.tabs.map((tab) => [tab.doc.name, tab.view.page]), folio.app.tabs.indexOf(folio.app.tab), [...document.querySelectorAll(".toast span")].some((node) => node.textContent === "Not available any more: Lost and gone.pdf")], [[["mixed.pdf", 2], ["report-12.pdf", 5], ["report-12.pdf", 9]], 0, true]);
  await start("workspace-open");
  await p.locator("#menu button", { hasText: "All gone" }).click();
  await p.waitForTimeout(300);
  ok("a workspace with nothing left closes nothing", await eva(() => folio.app.tabs.length) === 3);

  /* Notes */
  await eva(async (seed) => { for (const item of seed) await folio.db.set("notes", item.id, { title: "", doc: null, docName: "", created: 1e12, modified: 1e12, ...item }); }, [
    { id: "n1", text: "Look [there](folio:nobody#4)\r\nsecond line" }, { id: "n2", text: "About a lost PDF", doc: "lost", docName: "Lost.pdf" }, { id: "n3", text: "x", title: "../../CON" }, { id: "n4", text: "y", title: "plan: a/b?" }, { id: "n5", text: "z", title: "PLAN  A B" }, { id: "n6", text: "NUL" }, { id: "n7", text: `${"😀".repeat(50)}` }, { id: "n8", text: "dots", title: "end..." }]);
  await again();
  await p.waitForFunction(() => folio.app.tabs.length === 2 && folio.app.view);
  const find = async (text) => { await start("notes-search"); await p.locator('.library-notes input[type=search]').fill(text); await p.locator(".library-results button").first().click(); };
  await find("Look");
  await p.waitForSelector(note);
  await p.locator(note).press("Control+Home");
  await p.keyboard.press("Control+Enter");
  await p.locator(".library-place").click();
  await p.waitForSelector("dialog[open]");
  ok("a link to a page of a PDF that is gone says so", (await p.locator("dialog[open]").innerText()).includes("not in your library"));
  await button("Cancel");
  await p.locator(".library-page").press("Control+Enter").catch(() => {});
  await eva(() => { if (!document.querySelector(".library-page").hidden) folio.runCommand("notes-preview"); });
  await find("lost PDF");
  await p.waitForSelector("dialog[open]");
  await button("Cancel");
  await wait("a note about a PDF that is gone can still be read", () => { const area = document.querySelector("#dock-right textarea.library-text"); return !area.hidden && area.value; }, "About a lost PDF");
  await p.locator(note).fill("About a lost PDF, and changed");
  const [zipName, zipBytes] = await keep(() => start("notes-save-all"));
  const names = Object.keys(unzipSync(zipBytes));
  ok("notes saved as files have names that Windows takes", names.length === 8 && new Set(names.map((name) => name.toLowerCase())).size === 8 && names.every((name) => name.split("/").every((part) => part && !/[\\:*?"<>|\p{C}]|[. ]$|^\.|^(con|nul)\./iu.test(part.replace(/😀/g, "e")))), names);
  ok("and the file has the date", /^Folio Max notes 2026-02-01\.zip$/.test(zipName), zipName);
  const [mdName, mdBytes] = await keep(() => start("notes-save"));
  ok("one note is saved as a file", mdName === "About a lost PDF, and changed.md" && mdBytes.toString() === "About a lost PDF, and changed", mdName);

  const big = Array.from({ length: 11000 }, (_, i) => (i % 9 ? `Line ${i} with some **bold** words, a [link](https://example.com/${i}) and *more* text to read here.` : `\n## Head ${i}\n\n- [ ] thing ${i}\n`)).join("\n");
  await start("notes-new");
  await wait("a new note is empty", () => document.querySelector("#dock-right textarea.library-text").value, "");
  const put = (text) => eva((value) => { const area = document.querySelector("#dock-right textarea.library-text"); area.value = value; const t = performance.now(); area.dispatchEvent(new Event("input")); return performance.now() - t; }, text);
  await put(big);
  const typed = await put(`${big}!`);
  const shown = await eva(async () => { const t = performance.now(); await folio.runCommand("notes-preview"); document.body.offsetHeight; return [performance.now() - t, document.querySelectorAll(".library-page h3").length]; });
  ok("a note of a megabyte is quick to write and to show", big.length > 1e6 && typed < 25 && shown[0] < 4000 && shown[1] > 1200, [big.length, typed, shown]);
  await eva(() => document.querySelector(".library-page input").click());
  ok("a checkbox in it too", await eva(async () => { await folio.flush(); return (await folio.db.all("notes")).some(([, n]) => n.text.length > 1e6 && n.text.includes("- [x] thing 0")); }));
  // "lines": a text field with half a million lines takes the Chromium of Electron 45 about 4.5 seconds, and the newer one that
  // Playwright brings some minutes, with nothing of this app in it. Look at this again when Electron is updated.
  const hostile = { brackets: "[".repeat(5e5), stars: "**a ".repeat(12e4), under: "__a ".repeat(12e4), spaces: `a|b\n${" ".repeat(1e6)}x`, quotes: ">".repeat(1e6), head: `# a${" ".repeat(1e6)}b`, pairs: "**a** ".repeat(8e4), links: "[a](b(".repeat(8e4), lines: "a\n".repeat(5e4), rules: "a|b\n|-|-|\n".repeat(2e4) };
  const slow = [];
  for (const [name, value] of Object.entries(hostile)) {
    await eva(() => (document.querySelector(".library-page").hidden ? null : folio.runCommand("notes-preview")));
    const writing = Math.round(await put(value));
    if (process.env.CI) console.log("    ", name, "written in", writing, "ms");
    const ms = await eva(async () => { const t = performance.now(); await folio.runCommand("notes-preview"); return Math.round(performance.now() - t); });
    if (ms > 6000) slow.push([name, ms]);
    if (process.env.CI || option("--times", null)) console.log("    ", name, ms, "ms");
  }
  ok("a hostile note cannot stop the app", !slow.length, slow);
  await eva(() => folio.runCommand("notes-preview"));
  await put('<iframe src=//evil></iframe> [a](javascript:hacked=1) [b](JaVaScRiPt:1) [c](data:text/html,x) [d](file:///c:/x) [e](vbscript:1) ![i](https://evil.example/x.png) <a href="javascript:1">f</a> [g](folio:../x#1) [h](folio:ok#99999999)');
  await eva(() => folio.runCommand("notes-preview"));
  ok("only web, mail and page links work in a note", await eva(() => !document.querySelector(".library-page :is(iframe, img, .library-place)") && [...document.querySelectorAll(".library-page a")].every((a) => a.href === "https://evil.example/x.png")));
  await eva(() => folio.runCommand("notes-preview"));
  for (let i = 0; i < 3; i++) {
    await start("notes-new");
    await p.waitForFunction(() => document.querySelector("#dock-right textarea.library-text").value === "");
    await p.locator(note).fill(`typed just before closing ${i}`);
    await p.reload();
    await ready();
    await wait(`a note typed just before closing is saved (${i + 1})`, async (n) => (await folio.db.all("notes")).filter(([, item]) => item.text === `typed just before closing ${n}`).length, 1, i);
    await p.waitForSelector(note).catch(() => p.keyboard.press("n"));
  }

  /* Backups */
  await eva(async () => {
    await folio.db.set("play", "typing", { best: 71, accuracy: 98, races: 3, recent: [60, 71] });
    await folio.db.set("board-images", "pic", { blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }) });
    await folio.db.set("newcomer", "thing", { deep: [{ id: 1, list: [1, 2] }], none: null });
    folio.prefs.set("reading-tint", "Sepia"); folio.prefs.set("study-near", 25);
    folio.app.doc.saved.data.newcomer = { a: 1 }; folio.app.doc.changed("data");
    const all = await folio.db.all("notes"); for (const [id, n] of all) if (n.text.length > 1e5) await folio.db.delete("notes", id);
  });
  await again();
  const [, bytes] = await keep(() => start("library-backup"));
  const good = JSON.parse(bytes.toString());
  ok("a backup has the data of every feature", good.spaces.play.length && good.spaces["board-images"][0][1].blob.$bytes === "iVBORw==" && good.spaces.newcomer.length === 1 && !good.spaces.looks && good.prefs["reading-tint"] === "Sepia" && !good.spaces.copies && !good.prefs.session && !JSON.stringify(good.prefs).includes("restoring"), Object.keys(good.spaces));
  const before = await everything();
  const cut = bytes.toString().slice(0, -200);
  for (const [name, bad] of Object.entries({ "cut off.json": cut, "empty.json": "", "text.json": "hello", "number.json": "5", "list.json": "[]", "nothing.json": { app: "folio-max", version: 1 }, "spaces.json": { app: "folio-max", version: 1, spaces: [1] }, "version.json": { ...good, version: 2 }, "other.json": { ...good, app: "acrobat" }, "app.json": { ...good, app: { toString: "folio-max" } }, "old.json": { app: "folio", version: 1, notes: "x", documents: 5 } })) {
    const said = await drop([name, bad]);
    if (!said.at(-1).includes("Nothing was changed")) ok(`${name} is refused`, false, said);
  }
  const differs = async () => { const now = JSON.parse(await everything()).flat().map((x) => JSON.stringify(x)), was = JSON.parse(before).flat().map((x) => JSON.stringify(x)); return now.filter((x) => !was.includes(x)).concat(was.filter((x) => !now.includes(x))).map((x) => x.slice(0, 300)); };
  ok("broken backups are refused, and nothing changes", same(await differs(), []), await differs());
  const told = await drop(["again.json", good]);
  ok("a backup of what is here already changes nothing", told.at(-1) === "Everything in this backup is already here." && same(await differs(), []), [told, await differs()]);
  await wait("the window is itself again after a drop", () => document.getElementById("drop").hidden);

  const deep = "[".repeat(5000) + "]".repeat(5000);
  const evilText = `{"app":"folio-max","version":1,"__proto__":{"hacked":1},"prefs":{"__proto__":{"hacked":1},"constructor":1,"theme":{"a":1},"keys":[1],"pins":{"x":1},"recent-commands":5,"notes-active":"x","dock-left":"9e99","dock-right":[1],"open-left":{"a":1},"library-sort":"constructor","library-list":[1],"markup-looks":[1],"study-searches":{"a":2},"default-zoom":{"z":1},"reading-reader":3,"play-levels":null,"scan-colours":7,"ribbon":["a"]},
    "spaces":{"__proto__":[["hacked",{"hacked":1}]],"constructor":[["a",1]],"library":[["__proto__",{"name":"p"}],["evil1",{"name":{"a":1},"pages":"many","read":"all","tags":{"length":9},"collections":[["x"]],"info":"i","opened":1e300}],["evil2",{"name":"${"n".repeat(3e5)}","pages":1e9,"read":[-1,1.5,"2",3e9],"finished":true,"size":-1}],["${ids["mixed.pdf"]}",{"tags":5,"read":{"a":1},"page":"x"}]],
    "docs":[["__proto__",{"page":1}],["evil1",{"page":"x","marks":{"a":1},"annotations":"x","data":[1],"hash":"page=1&zoom=<b>"}],["${ids["mixed.pdf"]}",{"data":{"__proto__":{"hacked":1},"study":"x","markup":[1],"reading":7,"deep":${deep}},"marks":[{"page":1e99},{"page":2,"title":{"a":1}}],"annotations":[{"id":"e1","page":1,"type":"highlight","rects":[[0,0,1e300,1e300]]},{"id":"e2","page":1,"type":"ink","strokes":"x"},{"id":"e3","page":1,"type":"constructor","rect":[0,0,1,1]},{"id":"e4","page":900,"type":"text","rect":[10,10,90,30],"text":{"a":1},"tags":[{}],"color":"url(//evil)","width":1e9,"size":"big","opacity":-4},{"id":"e5","page":1,"type":"stamp","rect":[10,10,90,30],"color":"red"}]}]],
    "notes":[["a",{"id":"__proto__","text":"bad"}],["b",{"id":"okay","text":["x"],"title":"T","doc":{"a":1},"created":"x"}]],"reading":[["2026-99-99",{"docs":{"a":{"seconds":1e9,"pages":[1]}}}],["2025-01-01",{"docs":{"__proto__":{"seconds":60},"constructor":{"seconds":60},"fine":{"seconds":60,"pages":"x"},"many":{"seconds":1e9},"minus":{"seconds":-5}},"hours":["a"]}]],
    "reading-meta":[["awards",{"__proto__":5,"toString":1700000000000,"streak-7":"yes"}],["themes",{"a":1}],["commands",{"__proto__":3,"valueOf":2,"find":-1}]],"library-lists":[["collections","x"],["workspaces",[{"id":"w9","name":{"a":1},"tabs":"x"},{"id":"w8","tabs":[{"id":"gone","page":-1},5]},null]]],"covers":[["evil1","https://evil.example/x.png"]],"files":[["evil1",{"token":"x"}]],"copies":[["evil1","x"]],"study":[["c1","x"],["c2",{"id":"c2","front":{"a":1},"due":"x"}],["c3",null]],"study-cards":[["c1",5],["c2",{"id":"zzz"}]],"play":[["worm",[1]],["bricks","x"]],"board":[["b1",{"items":"x","cards":5}],["b2",7]],"markup":[["signatures",{"a":1}]],"scan":[["${ids["mixed.pdf"]}","x"]],"timemachine":[["a","x"]]}}`;
  const mine = await eva(async (id) => { await folio.flush(); return JSON.stringify([await folio.db.get("library", id), (await folio.db.all("notes")).map(([, n]) => n)]); }, ids["mixed.pdf"]);
  await drop(["evil.json", evilText]);
  const after = await eva(async (id) => {
    await folio.flush();
    const evil = await folio.db.get("library", "evil1"), day = await folio.db.get("reading", "2025-01-01"), meta = await folio.db.get("reading-meta", "commands"), awards = await folio.db.get("reading-meta", "awards");
    return { clean: ({}).hacked === undefined, type: typeof evil.name + evil.pages + evil.read.length + evil.tags.length, day: Object.keys(day.docs), bad: !!(await folio.db.get("reading", "2026-99-99")), covers: !!(await folio.db.get("covers", "evil1")), copies: !!(await folio.db.get("copies", "evil1")), names: Object.keys(meta).concat(Object.keys(awards)).some((key) => ["valueOf", "toString"].includes(key)), notes: JSON.stringify([await folio.db.get("library", id), (await folio.db.all("notes")).filter(([key]) => key !== "okay").map(([, n]) => n)]), marks: (await folio.db.get("docs", id)).annotations.map((a) => [a.id, a.color, a.text]) };
  }, ids["mixed.pdf"]);
  const { notes: mineNow, marks: evilMarks, ...rest } = after;
  ok("values of a wrong kind in a backup are left out", same(rest, { clean: true, type: "string100", day: ["fine"], bad: false, covers: false, copies: false, names: false }), rest);
  ok("wrong colours and places in it too", same(evilMarks, [["e4", "#ffe45c", ""], ["e5", "#ffe45c", ""]]), evilMarks);
  ok("and what was here is as it was", mineNow === mine.replace(/"marks":0,"annotations":0/, '"marks":1,"annotations":2') || mineNow === mine, [mineNow.length, mine.length]);
  // The app has to start, and everything has to open, with what came from that file.
  const works = async (name) => {
    const seen = errors.length;
    await p.reload();
    await ready();
    await openIn(mixedPdf);
    for (const id of ["library-stats", "panel-notes", "panel-annotations", "panel-study", "panel-bookmarks"]) if (await eva((n) => folio.commands().some((item) => item.id === n), id)) { await start(id); await p.waitForTimeout(150); await p.keyboard.press("Escape"); }
    await eva(() => folio.showTab(null));
    await p.waitForSelector(".library-card");
    ok(name, errors.length === seen, errors.slice(seen));
  };
  await works("the app still works after a hostile backup");

  /* Into an empty profile */
  const wipe = async () => { await eva(async () => { while (folio.app.tabs[0]) await folio.closeTab(folio.app.tabs[0]); await folio.flush(); await new Promise((done) => { const r = indexedDB.open("folio-max"); r.onsuccess = () => { const tx = r.result.transaction("kv", "readwrite"); tx.objectStore("kv").clear(); tx.oncomplete = () => { r.result.close(); done(); }; }; }); localStorage.clear(); }); await p.reload(); await ready(); };
  await wipe();
  await drop(["hostile first.json", evilText]);
  await works("and after a hostile backup into an empty profile");
  await wipe();
  await drop(["good.json", good]);
  await p.locator(".toast button", { hasText: "Start again" }).click();
  await p.waitForFunction(() => document.querySelectorAll(".library-card").length > 300);
  const same_ = await eva(async (theirs) => {
    await folio.flush();
    const wrong = [];
    for (const [space, entries] of Object.entries(theirs.spaces)) for (const [key, value] of entries) {
      const mine = await folio.db.get(space, key), text = (v) => JSON.stringify(v === undefined ? null : space === "notes" ? { ...v, text: v.text.replaceAll("\r\n", "\n") } : v, (k, x) => (["imported", "added", "opened"].includes(k) ? undefined : x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
      if (["reading-meta", "guide"].includes(space)) continue;
      if (space === "timemachine" && value?.$bytes) { if (!mine?.length || Object.prototype.toString.call(mine) !== "[object Uint8Array]") wrong.push([space, key]); continue; }
      if (space === "board-images") { if (!(mine.blob instanceof Blob) || mine.blob.size !== 4 || mine.blob.type !== "image/png") wrong.push([space, key]); } else if (space === "docs" ? !mine : text(mine) !== text(value)) wrong.push([space, key, text(mine)?.slice(0, 200), text(value).slice(0, 200)]);
    }
    for (const key of ["reading-tint", "study-near", "reading-goal"]) if (folio.prefs.get(key) !== theirs.prefs[key]) wrong.push(key);
    return wrong.slice(0, 5);
  }, good);
  ok("a backup fills an empty profile completely", same(same_, []), same_);

  /* Into a filled one: both sides changed the same note */
  await eva(async () => { const n = await folio.db.get("notes", "n2"); n.text = "changed here"; delete n.imported; await folio.db.set("notes", "n2", n); await folio.db.set("play", "typing", { best: 99, races: 9 }); folio.prefs.set("study-near", 3); });
  await again();
  await eva(() => { if (folio.app.tab) folio.showTab(null); });
  await drop(["good.json", good], ["good.json", good]);
  const both = await eva(async () => { await folio.flush(); const all = (await folio.db.all("notes")).map(([, n]) => n.text), typing = await folio.db.get("play", "typing"); return [all.filter((t) => t === "changed here").length, all.filter((t) => t.startsWith("About a lost PDF")).length, typing.best, typing.races, typing.accuracy, folio.prefs.get("study-near")]; });
  ok("restoring into a filled profile keeps both versions and overwrites nothing", same(both, [1, 1, 99, 9, 98, 3]), both);
  await own.close();
}

try {
  if (part !== "2") {
  await page.waitForSelector(".library-open.big");
  ok("an empty library invites to open a file", await page.locator(".library-ways", { hasText: "Bring your things from Folio" }).count() === 1);
  await shot("home-empty");
  await open(mixedPdf, reportPdf);
  const ids = await page.evaluate(() => folio.app.tabs.map((tab) => tab.doc.id));
  const [mixedId, reportId] = [await page.evaluate(() => folio.app.tabs.find((t) => t.doc.name === "mixed.pdf").doc.id), await page.evaluate(() => folio.app.tabs.find((t) => t.doc.name === "report-12.pdf").doc.id)];
  ok("two documents are open", ids.length === 2);
  await until("covers are made", async (list) => (await Promise.all(list.map((id) => folio.db.get("covers", id)))).every((cover) => cover?.startsWith("data:image/jpeg")), true, ids);

  /* Notes */
  await page.evaluate(() => folio.app.view.goTo(3));
  await page.locator("#stage").click({ position: { x: 5, y: 300 } });
  await page.keyboard.press("n");
  await page.locator(".library-none button").click();
  await page.locator(text).fill("");
  await page.keyboard.type("# Plan\n\n- [ ] one\ntwo\n\nThen some ");
  await page.keyboard.press("Control+b");
  await page.keyboard.type("bold");
  await page.keyboard.press("End");
  await page.keyboard.type(" words. ");
  await page.keyboard.press("Alt+l");
  const written = await page.locator(text).inputValue();
  ok("lists go on by themselves, Ctrl+B and page links work", written === `# Plan\n\n- [ ] one\n- [ ] two\nThen some **bold** words. [report-12, page 3](folio:${reportId}#3) `, written);
  await page.evaluate(() => folio.app.view.goTo(1));
  await page.keyboard.press("Control+Enter");
  await page.locator(".library-page input[type=checkbox]").first().check();
  ok("the preview shows Markdown", await page.locator(".library-page h2.h1").innerText() === "Plan" && await page.locator(".library-page strong").innerText() === "bold" && await page.locator(".library-task.done").count() === 1);
  await page.locator(".library-place").click();
  await until("a link in a note goes to the page", () => folio.app.view.page, 3);
  await page.keyboard.press("Control+Enter").catch(() => {});
  await run("notes-preview");
  await page.waitForSelector(text);
  ok("ticking a checkbox changes the text", (await page.locator(text).inputValue()).includes("- [x] one"));
  await page.locator(text).fill(`${written}\n<img src=x onerror="window.hacked=1"> [x](javascript:window.hacked=1) <b>no</b>\n\n| A | B |\n|---|--:|\n| 1 | 2 |\n\n> quote\n\n1. a\n   - b\n\n\`\`\`\n<script>\n\`\`\``);
  await run("notes-preview");
  await page.waitForSelector(".library-page table");
  ok("a note cannot put anything harmful on the page", await page.evaluate(() => !window.hacked && !document.querySelector(".library-page :is(img, script, b, a)")) && await page.locator(".library-page pre").innerText() === "<script>");
  ok("tables, quotes and nested lists work", await page.locator(".library-page td").count() === 2 && await page.locator(".library-page blockquote").count() === 1 && await page.locator(".library-page ol li ul li").count() === 1);
  await shot("notes-preview");
  await run("notes-preview");
  await page.waitForSelector(text);

  await page.locator(".library-notes .seg button", { hasText: "This PDF" }).click();
  await until("the open PDF shows the notes that link to it", () => document.querySelectorAll(".library-links button").length, 1);
  await page.evaluate(() => { const spans = document.querySelectorAll(".view-box[data-slot=full] .page[data-page-number='3'] .textLayer span[role=presentation]"); const range = document.createRange(); range.setStart(spans[1].firstChild, 0); range.setEnd(spans[1].firstChild, 12); getSelection().removeAllRanges(); getSelection().addRange(range); });
  await page.locator('#pop button[title="Add to notes"]').click();
  await until("selected text goes into the notes of the PDF, with its page", (id) => { const value = document.querySelector("#dock-right textarea.library-text").value; return /^> \S.*\n\n\[report-12, page 3\]/.test(value) && value.includes(`folio:${id}#3`); }, true, reportId);
  await run("notes-daily");
  await until("today’s note is made", () => /^# \w+day/.test(document.querySelector("#dock-right textarea.library-text").value));
  await run("notes-template");
  await page.locator("#menu button", { hasText: "Cornell" }).click();
  await until("a template makes a note", () => document.querySelector("#dock-right textarea.library-text").value.includes("| Questions | Notes |"));
  await run("notes-search");
  await page.locator('.library-notes input[type=search]').fill("then some");
  ok("search finds a note", await page.locator(".library-results button").count() === 1);
  await page.locator(".library-results button").click();
  const count = () => page.evaluate(async () => { await folio.flush(); return (await folio.db.all("notes")).length; });
  ok("four notes are saved", await count() === 4, String(await count()));
  await page.locator('.library-notes button[title="More for this note"]').click();
  await page.locator("#menu button", { hasText: "Delete" }).click();
  ok("a note can be deleted", await count() === 3);
  await page.locator(".toast button", { hasText: "Undo" }).last().click();
  ok("and brought back", await count() === 4);
  const zip = unzipSync(readFileSync(await saved(() => run("notes-save-all"))));
  ok("all notes are saved as files", Object.keys(zip).length === 4 && Object.keys(zip).includes("Notebook/Plan.md"), Object.keys(zip));
  await page.locator(text).fill("# Plan\n\nchanged at the last moment");
  await reload();
  await until("notes survive a restart", async () => (await folio.db.all("notes")).some(([, note]) => note.text.includes("last moment")));

  /* Reading time */
  await context.clock.install();
  await reload();
  await page.waitForSelector(".view-box:not([data-slot=none]) .textLayer span");
  await page.evaluate((id) => { folio.showTab(folio.app.tabs.find((tab) => tab.doc.id === id)); }, mixedId);
  await page.evaluate(() => folio.prefs.set("reading-goal", 5));
  await page.evaluate(() => { window.goals = 0; folio.on("goal-reached", () => window.goals++); });
  const minutes = async (n, move) => { for (let i = 0; i < n * 2; i++) { if (move) await page.mouse.move(700 + (i % 2) * 5, 400); await context.clock.runFor(30_000); } };
  const read = () => page.evaluate(async () => { await folio.flush(); return Object.values((await folio.db.all("reading"))[0][1].docs).reduce((n, doc) => n + doc.seconds, 0); });
  const start = await read().catch(() => 0);
  for (let n = 1; n <= 4; n++) { await page.evaluate((to) => folio.app.view.goTo(to), n); await minutes(1.5, true); }
  const after = await read();
  ok("reading time counts", Math.abs(after - start - 360) < 25, `${after - start} s`);
  await minutes(10, false);
  const idle = (await read()) - after;
  ok("time without any sign of life does not count for long", idle > 60 && idle < 135, `${idle} s`);
  ok("the daily goal is reached once", await page.evaluate(() => window.goals) === 1);
  ok("a PDF read to its last page is finished", await page.evaluate(async (id) => { const record = await folio.db.get("library", id); return !!record.finished && record.read.length === 4; }, mixedId));
  await run("library-stats");
  await page.waitForSelector(".library-overlay .library-heat .level-1, .library-overlay .library-heat .level-2");
  ok("statistics show the year and the achievements", await page.locator(".library-heat rect").count() >= 365 && await page.locator(".library-awards > div").count() >= 25 && await page.locator(".library-awards .won", { hasText: "The end" }).count() === 1);
  await shot("stats-light");
  await theme("Midnight");
  await shot("stats-dark");
  await theme("Paper");
  await page.keyboard.press("Escape");

  /* Library */
  await goHome();
  await page.waitForSelector(".library-grid .library-card img");
  ok("the library lists both, with one to continue", await page.locator(".library-card").count() === 2 && await page.locator(".library-going button").count() === 1, `${await page.locator(".library-card").count()} ${await page.locator(".library-going button").count()}`);
  await shot("home-light");
  await theme("Ink");
  await shot("home-dark");
  await theme("Paper");
  const menu = async (name, item) => { await page.evaluate(() => document.getElementById("toasts").replaceChildren()); await page.locator(`.library-card button[aria-label="More for ${name}"]`).click(); await page.locator("#menu button", { hasText: item }).first().click(); };
  await menu("mixed", "Tags and collections");
  await page.locator('dialog[open] input[aria-label="Tags"]').fill("lamps, #study");
  await page.locator('dialog[open] input[aria-label="New collection"]').fill("Thesis");
  await answer("Save");
  await until("tags and collections are kept", async (id) => { const r = await folio.db.get("library", id); return [r.tags, r.collections]; }, [["lamps", "study"], ["Thesis"]], mixedId);
  await page.locator("#library-search").fill("#lam");
  ok("search finds by tag", await page.locator(".library-card").count() === 1);
  await page.locator("#library-search").fill("harbour");
  await until("search finds by the title in the file", () => [...document.querySelectorAll(".library-card .library-title")].map((node) => node.textContent), ["report-12"]);
  await page.locator("#library-search").fill("");
  await page.locator(".library-nav button", { hasText: "Thesis" }).first().click();
  ok("a collection shows its PDFs", await page.locator(".library-card").count() === 1);
  await page.locator(".library-nav button", { hasText: "All PDFs" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".library-card").length > 1);
  await menu("report-12", "Rename");
  await page.locator("dialog[open] .content input").fill("Harbour, the long one");
  await answer("Rename");
  await page.waitForFunction(() => [...document.querySelectorAll(".library-title")].some((n) => n.textContent === "Harbour, the long one"));
  await menu("Harbour, the long one", "Add to favorites");
  await until("a favorite counts in the menu", () => document.querySelector(".library-nav button:nth-of-type(5) small")?.textContent, "1");
  await menu("mixed", "Details");
  ok("details show what is known", (await page.locator("dialog[open] dl").innerText()).includes("mixed.pdf"));
  await page.keyboard.press("Escape");
  await page.locator('.library-bar button[title="Show as a list"]').click();
  ok("the list view works", await page.locator(".library-rows .library-card").count() === 2);
  await shot("home-list");
  await page.locator(".library-bar button", { hasText: "Select" }).click();
  await page.locator(".library-bulk button", { hasText: "All" }).click();
  ok("several can be selected", await page.locator(".library-card.picked").count() === 2);
  await page.locator(".library-bulk button", { hasText: "Done" }).click();
  await page.locator('.library-bar button[title="Show as pictures"]').click();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("harbour, the");
  ok("Ctrl+K finds PDFs of the library", await page.locator("#palette .results button", { hasText: "Harbour, the long one" }).count() === 1);
  await page.keyboard.press("Escape");

  /* Workspaces */
  await page.evaluate((id) => { const tab = folio.app.tabs.find((t) => t.doc.id === id); folio.showTab(tab); tab.view.goTo(7); }, reportId);
  await context.clock.runFor(500);
  await run("workspace-save");
  await page.locator("dialog[open] .content input").fill("Both files");
  await answer("Save");
  await until("a workspace is saved", async () => (await folio.db.get("library-lists", "workspaces"))?.[0].tabs.length, 2);
  await page.evaluate(async () => { while (folio.app.tab) await folio.closeTab(); });
  await page.locator(".library-nav button", { hasText: "Workspaces" }).click();
  await page.locator(".library-workspaces li > button").first().click();
  for (let i = 0; i < 10; i++) await context.clock.runFor(200);
  await until("a workspace opens its PDFs on their pages", (id) => [folio.app.tabs.length, folio.app.tabs.find((t) => t.doc.id === id)?.view.page], [2, 7], reportId);

  /* A file that is gone */
  await page.evaluate(async (id) => { await folio.closeTab(folio.app.tabs.find((t) => t.doc.id === id)); await folio.db.delete("copies", id); folio.showTab(null); }, mixedId);
  await page.locator(".library-nav button", { hasText: "All PDFs" }).click();
  await page.locator(".library-card", { hasText: "mixed" }).locator(".library-go").click();
  await page.waitForSelector("dialog[open]");
  ok("a missing file is explained", (await page.locator("dialog[open]").innerText()).includes("not available"));
  await choose(mixedPdf, () => answer("Choose the file"));
  await until("and can be found again", (id) => folio.app.doc?.id === id, true, mixedId);

  /* Backups */
  await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations.push({ id: "mine", page: 1, type: "highlight", color: "#a8ecae", opacity: 1, rects: [[60, 710, 300, 725]], text: "x", comment: "", tags: [], created: 1e12, modified: 1e12 }); doc.changed("annotations"); return folio.db.set("study", "card-1", { id: "card-1", front: "Q", back: "A", raw: new Uint8Array([1, 2, 3]).buffer }); });
  const backup = await saved(() => run("library-backup"));
  const data = JSON.parse(readFileSync(backup, "utf8"));
  ok("the backup has everything but the files", ["notes", "docs", "library", "reading", "study", "covers"].every((space) => data.spaces[space]?.length) && !data.spaces.copies && !data.spaces.index && !data.spaces.files, Object.keys(data.spaces));
  const restoreFile = async (path, command = "library-restore") => { const before = await page.locator(".toast").count(); await choose(path, () => run(command)); await page.waitForFunction((n) => document.querySelectorAll(".toast").length !== n || n > 2, before); await page.waitForTimeout(400); return page.locator(".toast span").last().innerText(); };
  const snapshot = () => page.evaluate(async () => { await folio.flush(); const out = {}; for (const space of ["notes", "docs", "library-lists", "study", "covers"]) out[space] = await folio.db.all(space); return JSON.stringify(out, (key, value) => (key === "seen" ? undefined : value)); });
  const before = await snapshot();
  await restoreFile(backup);
  ok("restoring what is already here changes nothing", await snapshot() === before);
  const write = (name, value) => { const path = join(folder, name); writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value)); return path; };
  for (const [i, bad] of ["not json", "null", "[]", '{"app":"folio-max","version":9}', '{"app":"other","version":1}'].entries()) await restoreFile(write(`bad${i}.json`, bad));
  await restoreFile(write("evil.json", '{"app":"folio-max","version":1,"prefs":{"__proto__":{"x":1}},"spaces":{"notes":[["a",{"id":"../x","text":"bad"}],[1]],"docs":[["../../evil",{}],["abc",{"marks":[{"page":-1}],"annotations":[{"id":"h","page":1,"type":"highlight","rects":[[0,1,"x",2]]},{"id":"i","page":1,"type":"image","rect":[0,0,1,1],"image":"https://example.com/x.png"},{"id":"s","page":1,"type":"script"}]}]],"covers":[["abc","javascript:1"]],"copies":[["abc","x"]]}}'));
  ok("harmful values in a backup are left out", await page.evaluate(async () => ({}).x === undefined && (await folio.db.get("docs", "abc"))?.annotations.length === 0 && !(await folio.db.get("covers", "abc")) && !(await folio.db.get("copies", "abc")) && !(await folio.db.all("notes")).some(([, n]) => n.text === "bad")));
  const old = write("Folio backup.json", { app: "folio", version: 1, notes: [{ id: "1790000000000-abcde", title: "", text: "From the old app" }, { id: "e", title: "", text: "" }], documents: { [mixedId]: { page: 2, marks: [{ page: 2, title: "Table" }], highlights: [{ id: "1790000000001-fghij", color: "pink", text: "two pages", parts: [{ page: 1, rects: [[60, 690, 200, 705]] }, { page: 2, rects: [[60, 755, 200, 770]] }] }] }, abcdef0123456789: { marks: [], highlights: [{ id: "h2", color: "evil", text: "t", parts: [{ page: 5, rects: [[1, 2, 3, 4]] }] }] } } });
  await run("library-import-folio");
  await choose(old, () => answer("Choose the file"));
  const imported = () => page.evaluate(async (id) => { await folio.flush(); const doc = await folio.db.get("docs", id), other = await folio.db.get("docs", "abcdef0123456789"); const mine = doc.annotations.filter((a) => a.group === "folio-1790000000001-fghij"); return [mine.map((a) => [a.page, a.type, a.color, a.rects.length]), doc.marks.length, other?.annotations[0]?.color, (await folio.db.all("notes")).filter(([, n]) => n.text === "From the old app").length]; }, mixedId);
  const wanted = [[[1, "highlight", "#ffb8d2", 1], [2, "highlight", "#ffb8d2", 1]], 1, "#ffe45c", 1];
  await page.waitForTimeout(600);
  ok("a backup of Folio becomes annotations, bookmarks and notes", same(await imported(), wanted), await imported());
  await restoreFile(old);
  ok("importing it twice makes no doubles", same(await imported(), wanted), await imported());

  /* A new computer */
  await page.evaluate(async () => { while (folio.app.tab) await folio.closeTab(); await folio.flush(); localStorage.clear(); await new Promise((done) => { const r = indexedDB.open("folio-max"); r.onsuccess = () => { const tx = r.result.transaction("kv", "readwrite"); tx.objectStore("kv").clear(); tx.oncomplete = () => { r.result.close(); done(); }; }; }); });
  await page.reload();
  await page.waitForSelector(".library-open.big");
  await restoreFile(backup);
  await page.waitForSelector(".library-card");
  const back = JSON.parse(await snapshot());
  const was = JSON.parse(before);
  ok("on a new computer everything comes back", back.notes.length === was.notes.length && back.docs.length === was.docs.length && back.covers.length === was.covers.length && await page.evaluate(async () => { const card = await folio.db.get("study", "card-1"); return card.front === "Q" && new Uint8Array(card.raw)[2] === 3; }));

  /* Removing */
  await open(reportPdf);
  await page.evaluate(async () => { while (folio.app.tab) await folio.closeTab(); });
  await page.waitForSelector(".library-card");
  const removeOne = async (name, keep) => { await menu(name, "Remove from library"); if (!keep) await page.locator("dialog[open] .seg label", { hasText: "Delete it too" }).click(); await answer("Remove"); if (!keep) await answer("Delete"); };
  await removeOne("mixed", true);
  await until("removing can keep what was made", async (id) => [!!(await folio.db.get("library", id)), !!(await folio.db.get("docs", id))], [false, true], mixedId);
  await removeOne("Harbour, the long one", false);
  await until("or delete it too", async (id) => [!!(await folio.db.get("library", id)), !!(await folio.db.get("docs", id)), !!(await folio.db.get("copies", id)), (await folio.db.all("notes")).some(([, n]) => n.doc === id)], [false, false, false, false], reportId);

  /* A big library stays quick */
  await page.evaluate(async () => { for (let i = 0; i < 400; i++) folio.db.set("library", `big${i}`, { id: `big${i}`, name: `Paper ${i} about lanterns.pdf`, title: "", size: 1e6, pages: 20, page: 1 + (i % 20), added: Date.now(), opened: Date.now() - i * 1e7, locked: false, favorite: false, tags: i % 3 ? [] : ["bulk"], collections: [], read: [], finished: null, marks: 0, annotations: 0, info: {} }); });
  await reload();
  await page.waitForSelector(".library-card");
  const speed = await page.evaluate(() => { const input = document.getElementById("library-search"); input.value = "lanterns 399"; const t = performance.now(); input.dispatchEvent(new Event("input")); return [performance.now() - t, document.querySelectorAll(".library-card").length]; });
  ok("searching 400 PDFs is quick", speed[0] < 60 && speed[1] === 1, speed);
  }
  if (part !== "1") await hardUse();
} catch (error) { failed++; console.log("FAIL stopped:", error.message); await shot("stopped"); }
// PDF.js says this when a file finishes opening just as the library is shown. It has no effect.
const real = errors.filter((text) => !text.includes("offsetParent is not set"));
if (real.length) { failed++; console.log("FAIL errors on the page:", real); } else console.log("ok   no errors on the page");
await close();
process.exit(failed ? 1 : 0);
