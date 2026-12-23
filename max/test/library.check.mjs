// Checks the library, statistics, workspaces, notes and backups. Usage: node test/library.check.mjs [--dir dist] [--port 5206] [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", null);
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

try {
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
  const menu = async (name, item) => { await page.evaluate(() => document.getElementById("toasts").replaceChildren()); await page.locator(`.library-card button[aria-label="More for ${name}"]`).click({ force: true }); await page.locator("#menu button", { hasText: item }).first().click(); };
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
} catch (error) { failed++; console.log("FAIL stopped:", error.message); await shot("stopped"); }
// PDF.js says this when a file finishes opening just as the library is shown. It has no effect.
const real = errors.filter((text) => !text.includes("offsetParent is not set"));
if (real.length) { failed++; console.log("FAIL errors on the page:", real); } else console.log("ok   no errors on the page");
await close();
process.exit(failed ? 1 : 0);
