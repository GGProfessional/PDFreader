// Checks the time machine and the replay. Usage: node test/timemachine.check.mjs [--dir dist] [--port 5420] [--shots folder]
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";
import { checkBook, compare, newBook, read, record, thin } from "../src/features/timemachine/versions.js";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", "");
let bad = 0;
const check = (label, ok, info = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${label}${info === "" ? "" : `: ${typeof info === "string" ? info : JSON.stringify(info)}`}`); };

// The book of versions alone
{
  const DAY = 864e5, now = new Date(2026, 5, 17, 15).getTime(), book = newBook(), picture = `data:image/png;base64,${"A".repeat(4000)}`;
  const item = (id, more = {}) => ({ id, page: 1, type: "rect", rect: [1, 2, 3, 4], ...more });
  for (let d = 100; d > 0; d--) for (let k = 0; k < 4; k++) record(book, now - d * DAY + k * 6e5, [item("a"), item("b", { type: "image", image: picture, rect: [d, k, 300, 300] })], { marks: [], data: {} });
  for (let k = 0; k < 9; k++) record(book, now - 36e5 + k * 2e5, [item("a", { comment: `c${k}` })], { marks: [], data: {} });
  const full = JSON.stringify(book).length;
  check("a picture is stored once, however often it moves", full < 4000 + 409 * 330, full);
  check("the same state is not kept twice", !record(book, now, [item("a", { comment: "c8" })], { marks: [], data: {} }));
  thin(book, now);
  const days = book.snaps.filter((s) => now - s.t > DAY && now - s.t < 30 * DAY), old = book.snaps.filter((s) => now - s.t >= 31 * DAY), today = book.snaps.filter((s) => now - s.t < 36e5 + 1);
  check("versions are thinned out", today.length === 9 && days.length >= 28 && days.length <= 30 && old.length >= 9 && old.length <= 12, [today.length, days.length, old.length]);
  check("thinning keeps the contents", read(book, days.at(-1)).items[1].image === picture && read(book, book.snaps.at(-1)).items[0].comment === "c8" && !!checkBook(JSON.parse(JSON.stringify(book))));
  const diff = compare([item("a"), item("b")], [item("b", { comment: "x" }), item("c")]);
  check("differences", diff.gone[0].id === "a" && diff.added[0].id === "c" && diff.changed[0][1].comment === "x");
  check("damaged books are refused", !checkBook({ v: 1, pool: [["{}", 9]], snaps: [] }) && checkBook({ v: 1, pool: ["{}"], snaps: [{ t: 1, a: [5], r: -1 }] }).snaps.length === 0);
}

const folder = mkdtempSync(join(tmpdir(), "timemachine-"));
const files = { mixed: join(folder, "mixed.pdf"), report: join(folder, "report-12.pdf") };
writeFileSync(files.mixed, await mixed());
writeFileSync(files.report, await report(12));
const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5420")) });
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const shot = async (name) => { if (!shots) return; for (const theme of ["Paper", "Ink", "Contrast"]) { await page.evaluate((t) => folio.setTheme(t), theme); await page.waitForTimeout(120); await page.screenshot({ path: join(shots, `${name}-${theme}.png`) }); } };
const annotations = () => page.evaluate(() => folio.app.doc.saved.annotations.map((a) => a.id));
const add = (list) => page.evaluate((items) => { const { doc } = folio.app; doc.saved.annotations = [...doc.saved.annotations, ...items]; doc.changed("annotations"); }, list);
const back = () => page.locator(".timemachine-time button[aria-label='Older version']").click();
const make = async () => { await page.locator(".timemachine-head button[aria-label=More]").click(); await page.locator("#menu button", { hasText: "Make a version now" }).click(); await page.waitForTimeout(150); };
const base = { opacity: 1, comment: "", tags: [] }, at = 1.7e12;
const wave = Array.from({ length: 60 }, (_, i) => [80 + i * 5, 420 + Math.sin(i / 5) * 40, 0.3 + (i % 20) / 40]);
const first = [
  { ...base, id: "hi", page: 1, type: "highlight", color: "#ffe45c", rects: [[60, 710, 420, 726], [60, 690, 380, 706]], text: "The first lantern study", created: at + 1 },
  { ...base, id: "ink", page: 1, type: "ink", color: "#1f5fd6", width: 3, strokes: [wave, [[100, 350, 0.5], [300, 350, 0.5]]], created: at + 2 },
];
const second = [
  { ...base, id: "box", page: 1, type: "ellipse", color: "#e5383b", width: 2, rect: [60, 200, 240, 300], created: at + 3 },
  { ...base, id: "stamp", page: 1, type: "stamp", color: "#e5383b", rect: [320, 220, 520, 290], text: "APPROVED", created: at + 4 },
  { ...base, id: "words", page: 2, type: "text", color: "#1d1d1b", size: 14, rect: [60, 300, 300, 400], text: "Compare Norway with Wales before the meeting", created: at + 5 },
  { ...base, id: "arrow", page: 2, type: "arrow", color: "#e5383b", width: 2, points: [[100, 500], [300, 600]], created: at + 6 },
];
try {
  await open(files.mixed);
  await run("timemachine");
  await page.waitForSelector(".timemachine-panel .empty");
  check("an empty time machine says when versions come", (await page.locator(".timemachine-panel .empty").innerText()).includes("every few minutes"));
  await add(first);
  await page.evaluate(() => { const { doc } = folio.app; doc.saved.marks.push({ id: "m1", page: 2, title: "Sales table" }); doc.changed("marks"); });
  await make();
  await add(second);
  await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations = doc.saved.annotations.filter((a) => a.id !== "ink").map((a) => (a.id === "hi" ? { ...a, color: "#8fe388" } : a)); doc.saved.marks = []; doc.changed("annotations"); doc.changed("marks"); });
  await page.waitForSelector(".timemachine-title strong");
  await page.waitForTimeout(150);

  await back();
  await page.waitForSelector(".layer-timemachine-over [data-id=ink]");
  check("the page shows the version of then", await page.evaluate(() => { const layer = document.querySelector(".layer-timemachine-under rect"); return layer.getAttribute("fill") === "#ffe45c" && getComputedStyle(document.querySelector(".layer-markup")).display === "none"; }));
  check("the real annotations are not touched", (await annotations()).join() === "hi,box,stamp,words,arrow");
  const text = await page.locator(".timemachine-body").innerText();
  check("what is different", /Not there any more \(2\)/.test(text) && /Changed since \(1\)/.test(text) && /Added since \(4\)/.test(text) && text.includes("Bookmark: Sales table"), text.replace(/\s+/g, " ").slice(0, 140));
  check("frames point out differences", (await page.locator(".timemachine-frame").count()) === 2);
  await shot("panel");
  await page.locator(".timemachine-body .item", { hasText: "Pen" }).locator("input").check();
  await page.locator(".timemachine-foot button", { hasText: "Bring back 1 chosen" }).click();
  await page.waitForFunction(() => folio.app.doc.saved.annotations.some((a) => a.id === "ink"));
  check("only the chosen one comes back", (await annotations()).sort().join() === "arrow,box,hi,ink,stamp,words" && (await page.evaluate(() => folio.app.doc.saved.annotations.find((a) => a.id === "hi").color)) === "#8fe388");
  check("the pages are normal again", (await page.locator(".timemachine-on").count()) === 0 && (await page.locator(".layer-timemachine-over").count()) === 0);
  await run("undo");
  check("bringing back can be undone", !(await annotations()).includes("ink"));

  await page.waitForTimeout(300);
  const count = await page.locator(".timemachine-bars i").count();
  await page.locator(".timemachine-time input").focus();
  await page.keyboard.press("Home");
  if (count > 2) await page.keyboard.press("ArrowRight"); // the first version is the empty document
  await page.waitForSelector(".layer-timemachine-over [data-id=ink]");
  await page.locator(".timemachine-foot button", { hasText: "Go back to this version" }).click();
  await page.waitForFunction(() => folio.app.doc.saved.annotations.length === 2);
  check("everything goes back", (await annotations()).join() === "hi,ink" && (await page.evaluate(() => folio.app.doc.saved.marks[0]?.title)) === "Sales table");
  await run("undo");
  check("and forward again with undo", (await annotations()).join() === "hi,box,stamp,words,arrow" && (await page.evaluate(() => folio.app.doc.saved.marks.length)) === 0);

  // Replay
  await run("timemachine-replay");
  await page.waitForSelector("#timemachine-replay");
  await page.waitForTimeout(700);
  await shot("replay");
  const range = page.locator("#timemachine-replay input[type=range]");
  const place = Number(await range.inputValue());
  await page.waitForTimeout(250);
  check("the replay runs", Number(await range.inputValue()) > place);
  await page.evaluate(() => document.getElementById("toasts").replaceChildren()); // a message can lie over the buttons for a moment
  await page.locator("#timemachine-replay button", { hasText: "Whole PDF" }).click();
  await page.locator("#timemachine-replay select").selectOption("8");
  await page.waitForFunction(() => /^5 of 5/.test(document.querySelector("#timemachine-replay output").textContent) && document.querySelector("#timemachine-replay button").title === "Play");
  await page.waitForTimeout(200);
  check("it goes to the next page", (await page.locator("#page-input").inputValue()) === "2" && (await page.locator(".layer-timemachine-over [data-id=arrow]").count()) === 1);
  await range.focus();
  await page.keyboard.press("Home");
  check("it can be moved by hand", (await page.locator(".layer-timemachine-over [data-id]").count()) === 0);
  await page.keyboard.press("Escape");
  check("Esc ends it", (await page.locator("#timemachine-replay").count()) === 0 && (await page.locator(".timemachine-on").count()) === 0 && (await annotations()).length === 5);

  // Closing keeps a version; opening again finds it
  await add([{ ...base, id: "late", page: 1, type: "line", color: "#e5383b", width: 2, points: [[60, 100], [200, 100]], created: at + 9 }]);
  const before = await page.evaluate(async () => (await folio.db.all("timemachine")).length);
  await run("close-tab");
  await page.waitForTimeout(400);
  check("versions are in the database", before >= 2, before);
  await open(files.report);
  await open(files.mixed);
  await run("timemachine");
  await page.waitForSelector(".timemachine-title strong");
  await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations = []; doc.changed("annotations"); });
  await page.waitForTimeout(250);
  await back();
  await page.waitForSelector(".layer-timemachine-over [data-id=late]", { state: "attached" });
  check("what was there when the file was closed is a version", true);
  await page.locator(".tab", { hasText: "report-12" }).click();
  await page.waitForTimeout(300);
  check("another file has its own versions", (await page.locator(".timemachine-on").count()) === 0 && (await page.locator(".timemachine-panel .empty").count()) === 1);

  // Notes
  await page.evaluate(() => folio.runCommand("notes-new"));
  await page.locator(".library-notes textarea").fill("Shopping\nbread, milk and lamp oil");
  await page.waitForTimeout(1500);
  await run("timemachine");
  await page.locator(".timemachine-head .seg button", { hasText: "Notes" }).click();
  await make();
  await run("panel-notes");
  await page.locator(".library-notes textarea").fill("Shopping\nbread and milk");
  await page.waitForTimeout(600);
  await run("timemachine");
  await page.waitForTimeout(300);
  await back();
  await page.waitForSelector(".timemachine-body details");
  check("an old note is shown with what is different", (await page.locator(".timemachine-text mark").first().innerText()).includes("lamp oil"), await page.locator(".timemachine-text mark").first().innerText());
  await shot("notes");
  await page.locator(".timemachine-body button", { hasText: "Bring back this version" }).click();
  await page.waitForTimeout(500);
  await run("panel-notes");
  await page.waitForTimeout(200);
  check("the note is back", (await page.locator(".library-notes textarea").inputValue()).includes("lamp oil"));
  check("no errors on the page", errors.length === 0, errors.join(" | "));
} catch (error) { bad++; console.log(`FAIL ${error.stack}\n${errors.join("\n")}`); if (shots) await page.screenshot({ path: join(shots, "failed.png") }); } finally { await close(); }
process.exit(bad ? 1 : 0);
