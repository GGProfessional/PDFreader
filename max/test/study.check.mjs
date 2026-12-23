// Checks the study feature in a browser. Usage: node test/study.check.mjs [--dir dist] [--port 5204] [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", "");
const folder = mkdtempSync(join(tmpdir(), "study-"));
const REEF = [["Coral Reefs", 24], ["1. What reefs are", 16], `Coral reefs are large underwater structures built by tiny animals called polyps. Each polyp makes a hard skeleton of calcium carbonate, and over thousands of years the skeletons grow into a reef. Reefs cover less than one percent of the ocean floor, but about a quarter of all marine species live in them. The largest reef system, the Great Barrier Reef, lies off the coast of Australia and stretches over 2,300 kilometres. Charles Darwin described how atolls form in 1842. Warm, clear and shallow water suits coral best, because the algae inside the polyps need sunlight.`,
  ["2. How coral feeds", 16], `Most polyps live together with algae named zooxanthellae. The algae use sunlight to make sugar, and the polyp receives up to 90 percent of its energy from this sugar. In return the polyp gives the algae shelter and carbon dioxide. At night many polyps also catch plankton with their tentacles.`, null,
  ["3. Threats to reefs", 16], `Rising sea temperature is the greatest threat to coral reefs. When water stays too warm, polyps push out their algae and turn white, which is known as coral bleaching. The mass bleaching of 1998 killed about 16 percent of the coral reefs in the world. Bleached coral can recover if the water cools within a few weeks. Ocean acidification makes it harder for polyps to build a skeleton. Fishing with dynamite and pollution from farms also damage reefs.`,
  ["3.1 Protection", 13], `The International Coral Reef Initiative (ICRI) was founded in 1994 to protect coral reefs. Marine reserves let fish return, and fish keep the algae on a reef short. Scientists at the Florida Keys grow young coral in nurseries and plant it on damaged reefs. A nursery can raise 40,000 corals in one year.`];
async function reef() {
  const pdf = await PDFDocument.create();
  const body = await pdf.embedFont(StandardFonts.TimesRoman), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([595, 842]), y = 780;
  for (const part of REEF) {
    if (!part) { page = pdf.addPage([595, 842]); y = 780; continue; }
    if (Array.isArray(part)) { y -= 14; page.drawText(part[0], { x: 60, y, size: part[1], font: bold }); y -= part[1] + 8; continue; }
    let line = "";
    for (const word of [...part.split(" "), null]) { if (word === null || body.widthOfTextAtSize(`${line} ${word}`, 12) > 470) { page.drawText(line.trim(), { x: 60, y, size: 12, font: body }); y -= 16; line = ""; } line += ` ${word}`; }
  }
  return pdf.save();
}
const path = (name, bytes) => { writeFileSync(join(folder, name), bytes); return join(folder, name); };
const files = { reef: path("Coral reefs.pdf", await reef()), mixed: path("mixed.pdf", await mixed()), long: path("report-1000.pdf", await report(1000)) };

const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5204")) });
let bad = 0;
const check = (label, ok, info = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${label}${info === "" ? "" : `: ${typeof info === "string" ? info : JSON.stringify(info)}`}`); };
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const texts = (selector) => page.locator(selector).allInnerTexts();
const shot = async (name) => { if (!shots) return; for (const theme of ["Paper", "Midnight"]) { await page.evaluate((t) => folio.setTheme(t), theme); await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${name}-${theme}.png`) }); } };
const download = async (action) => { const [file] = await Promise.all([page.waitForEvent("download"), action()]); return [file.suggestedFilename(), readFileSync(await file.path())]; };
const button = (name) => page.locator("#dock-right button", { hasText: name }).first();
try {
  await open(files.reef);
  // Summary
  await run("study-summary");
  await page.waitForSelector(".study-summary button");
  let lines = await texts(".study-summary button");
  check("summary has the chosen number of sentences", lines.length === 6 && lines.every((l) => /[.]\s*p\. \d$/.test(l)), lines.length);
  await shot("summary");
  await page.locator(".study-summary button").last().click();
  await page.waitForSelector(".textLayer .highlight.selected");
  check("a summary sentence is shown in the file", (await page.locator("#page-input").inputValue()) === "2");
  await page.locator(".study-control input[type=text]").fill("1");
  await page.waitForFunction(() => [...document.querySelectorAll(".study-summary small")].every((n) => n.textContent === "p. 1"));
  check("summary of some pages only", true);
  // Terms
  await run("study-terms");
  await page.waitForSelector(".study-terms button");
  lines = await texts(".study-terms span");
  check("key terms", lines.slice(0, 12).some((t) => /coral|reef/i.test(t)) && !lines.some((t) => /^(the|and|with)$/i.test(t)), lines.slice(0, 10).join(", "));
  await shot("terms");
  await page.locator(".study-terms button", { hasText: "algae" }).first().click();
  await page.waitForSelector(".study-hit mark");
  check("a term opens the search panel", /match/.test(await page.locator(".panel-search [role=status]").innerText()), await page.locator(".panel-search [role=status]").innerText());
  await shot("search");
  // Ask
  for (const [question, want] of [["When was the coral reef initiative founded?", /1994/], ["How do polyps get energy from sugar?", /90 percent/], ["what causes bleaching", /bleaching/]]) {
    await page.evaluate(() => folio.runCommand("study-ask"));
    await page.locator(".study-in-ask input").fill(question);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".study-answers blockquote mark");
    const first = await page.locator(".study-answers blockquote mark").first().innerText();
    check(`ask: ${question}`, want.test(first), first);
  }
  await shot("ask");
  // Quiz
  await run("study-quiz");
  await button("Start the quiz").click();
  await page.waitForSelector(".study-options button");
  const total = Number((await page.locator(".study-progress small").innerText()).split(" of ")[1]);
  await shot("quiz");
  let good = true;
  for (let i = 0; i < total; i++) {
    const options = await texts(".study-options span");
    good &&= options.length >= 3 && new Set(options).size === options.length;
    if (i === 0) console.log(`     ${(await page.locator(".study-question").innerText()).trim()} [${options.join(" | ")}]`);
    await page.keyboard.press("1");
    good &&= (await page.locator(".study-options button.good").count()) === 1;
    if (i === 0) await shot("quiz-answer");
    await page.keyboard.press("Enter");
  }
  check(`quiz of ${total} questions`, good && total >= 5 && /of \d+ right/.test(await page.locator(".study-in-quiz h3").innerText()), await page.locator(".study-in-quiz h3").innerText());
  check("the best result is kept with the file", await page.evaluate(() => Number.isInteger(folio.app.doc.saved.data.study.quizBest)));
  // Flashcards
  await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations.push({ id: "h1", page: 1, type: "highlight", text: "Charles Darwin described how atolls form in 1842.", rects: [], tags: [] }, { id: "h2", page: 2, type: "highlight", text: "Bleached coral can recover if the water cools.", comment: "What can bleached coral do?", rects: [], tags: [] }); });
  await run("study-cards");
  await button("Make cards from my highlights").click();
  await page.waitForFunction(() => document.querySelectorAll(".study-in-cards .item").length >= 2);
  check("cards from highlights", (await texts(".study-in-cards .go")).some((t) => t.includes("_____")), (await texts(".study-in-cards .go")).join(" / "));
  await page.evaluate(() => folio.emit("card-add", { front: "Front <b>x</b>", back: "Back\t\"quoted\"", doc: folio.app.doc, page: 1 }));
  await page.waitForFunction(() => document.querySelector(".study-list").querySelectorAll(".item").length >= 3);
  check("text of a card is only text", (await page.locator(".study-in-cards b").count()) === 0);
  await shot("cards");
  const more = page.locator(".study-in-cards button[title='Import and export']");
  await more.click();
  const [ankiName, anki] = await download(() => page.locator("#menu button", { hasText: "Save this file's cards for Anki" }).click());
  check("export for Anki", anki.toString().startsWith("#separator:tab") && anki.toString().includes('"Back\t""quoted"""'), ankiName);
  await more.click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#menu button", { hasText: "Add cards from a file" }).click()]);
  await chooser.setFiles(path("deck.csv", 'Front,Back\n"Capital of Wales, please",Cardiff\nTwo,"a ""b"""\n'));
  await page.waitForFunction(() => [...document.querySelectorAll(".study-in-cards .go")].some((n) => n.textContent.startsWith("deck")));
  check("import of a table", true);
  await run("study-review");
  await page.waitForSelector(".study-card");
  await page.keyboard.press("Space");
  await shot("review");
  check("the card shows its answer and when it returns", (await texts(".study-grades button small")).join() === "1 min,10 min,1 day,4 days", (await texts(".study-grades button small")).join());
  for (const key of ["1", "3", "4", "3", "3", "3", "3"]) { if (await page.locator(".study-turn").count()) await page.keyboard.press("Space"); if (await page.locator(".study-grades").count()) await page.keyboard.press(key); }
  await page.waitForSelector("text=Done for now");
  await page.keyboard.press("Escape");
  const stored = await page.evaluate(async () => (await folio.db.all("study-cards")).map(([, c]) => c.interval));
  check("the schedule is saved", stored.length === 5 && stored.every((n) => n >= 1), stored);
  // Statistics, words
  await run("study-stats");
  await page.waitForSelector(".study-numbers dd");
  check("statistics", (await page.locator(".study-numbers").innerText()).includes("Flesch"), (await texts(".study-numbers dd")).join(", "));
  await shot("stats");
  await run("study-word");
  await page.locator(".study-in-word input").fill("reefs");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".study-kwic button");
  check("word lookup joins forms", /reefs \(\d+\).*[Rr]eef \(\d+\)/.test(await page.locator(".study-in-word").innerText()));
  await shot("word");
  // Pictures
  await run("study-cloud");
  await page.waitForSelector(".study-cloud-words button");
  check("word cloud", (await page.locator(".study-cloud-words button").count()) > 25, await page.locator(".study-cloud-words button").count());
  const [, png] = await download(() => page.locator("button", { hasText: "Save as a picture" }).click());
  check("the cloud is saved as a picture", png.subarray(1, 4).toString() === "PNG");
  await shot("cloud");
  await page.locator(".study-cloud-words button").first().click();
  await page.waitForSelector(".study-hit mark");
  await run("study-map");
  await page.waitForSelector(".study-map li");
  await page.waitForTimeout(300);
  await shot("map");
  check("concept map lists links", (await page.locator(".study-map li").count()) > 5, (await texts(".study-map li")).slice(0, 3).join("; "));
  await page.keyboard.press("Escape");
  // Contents made from headings
  const outline = await page.evaluate(async () => { await folio.openPanel("outline"); await new Promise((r) => setTimeout(r, 500)); return document.querySelector(".panel-outline").innerText; });
  check("contents are made from headings", ["Coral Reefs", "1. What reefs are", "3. Threats to reefs"].every((t) => outline.includes(t)), outline.replace(/\s+/g, " ").slice(0, 160));

  // Facts, in the mixed file
  await open(files.mixed);
  await run("study-facts");
  await page.waitForSelector(".study-in-facts details");
  const facts = await page.locator(".study-in-facts").innerText();
  for (const want of ["WHO", "World Health Organization", "lantern@example.com", "https://example.com/study", "+44 20 7946 0958", "$4,500", "10.1000/182", "(Smith, 2019)"]) check(`facts: ${want}`, facts.includes(want));
  await shot("facts");
  const [, csv] = await download(() => button("Save everything as a table").click());
  check("the table is protected from formulas", !/(^|,)"?=/m.test(csv.toString()) && csv.toString().includes("lantern@example.com"));

  // Search: ways to search
  const search = async (query, how) => { await page.evaluate(() => folio.openPanel("search")); await page.locator(".panel-search select").selectOption(how); await page.locator(".panel-search input[type=search]").fill(query); await page.waitForTimeout(450); return page.locator(".panel-search [role=status]").innerText(); };
  check("typing mistakes are allowed", /[1-9]\d* match/.test(await search("lanturn", "fuzzy")), await search("lanturn", "fuzzy"));
  check("swapped letters too", /[1-9]\d* match/.test(await search("lnatern", "fuzzy")));
  check("words near each other", /^1 match/.test(await search("nobody carried", "near")), await search("nobody carried", "near"));
  check("pattern", /^[1-9]\d* match/.test(await search("\\d{4}", "regex")) && (await page.locator(".textLayer .highlight").count()) > 0);
  check("a wrong pattern is explained", (await search("(", "regex")) === "This is not a valid pattern.");
  check("a word over two lines", /match/.test(await search("example above", "exact")));
  await page.evaluate(() => folio.openFind("lantern"));
  await page.waitForTimeout(200);
  check("the panel follows the search bar", (await page.locator(".panel-search input[type=search]").inputValue()) === "lantern" && (await page.locator(".study-hit").count()) > 3);
  await page.evaluate(() => folio.closeFind());

  // A long file
  await open(files.long);
  await page.waitForFunction(() => folio.app.doc.index.complete, null, { timeout: 30000 });
  await page.evaluate(() => { window.longest = 0; let last = performance.now(); const tick = () => { const now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now; window.ticking = setTimeout(tick, 5); }; tick(); });
  let begun = Date.now();
  await run("study-summary");
  await page.waitForFunction(() => document.querySelectorAll(".study-summary button").length > 3, null, { timeout: 40000 });
  check("1000 pages: summary", true, `${Date.now() - begun} ms, longest pause of the window ${Math.round(await page.evaluate(() => window.longest))} ms`);
  check("the window stays usable", (await page.evaluate(() => window.longest)) < 400);
  for (const [id, sel] of [["study-terms", ".study-terms button"], ["study-stats", ".study-chart button"], ["study-facts", ".study-section > :not(.note)"]]) { begun = Date.now(); await run(id); await page.waitForSelector(sel, { timeout: 20000 }); console.log(`     ${id}: ${Date.now() - begun} ms`); }
  begun = Date.now();
  check("1000 pages: search", /[\d,]{5,} matches/.test(await search("lantern", "exact")), `${await page.locator(".panel-search [role=status]").innerText()}`);
  check("only a part of the list is built", (await page.locator(".study-hit").count()) <= 400, await page.locator(".study-hit").count());
  await page.waitForSelector(".study-marks:not([hidden])");
  await page.locator(".study-marks").click({ position: { x: 4, y: 400 } });
  await page.waitForTimeout(500);
  check("match marks jump", Number(await page.locator("#page-input").inputValue()) > 300, await page.locator("#page-input").inputValue());
  await shot("long");
  begun = Date.now();
  await search("lanturn harbor", "fuzzy");
  await page.waitForFunction(() => /match/i.test(document.querySelector(".panel-search [role=status]").textContent) || /No/.test(document.querySelector(".panel-search [role=status]").textContent), null, { timeout: 15000 });
  console.log(`     fuzzy on 1000 pages: ${Date.now() - begun} ms`);
  begun = Date.now();
  await page.evaluate(() => folio.openPanel("outline"));
  await page.waitForFunction(() => document.querySelectorAll(".panel-outline .item").length > 900, null, { timeout: 30000 });
  check("contents of 1000 pages", true, `${Date.now() - begun} ms, ${await page.locator(".panel-outline .item").count()} entries`);

  // All files, from the library, with everything closed
  await page.evaluate(async () => { for (const tab of [...folio.app.tabs]) await folio.closeTab(tab); });
  await run("study-search-all");
  await page.locator(".panel-search input[type=search]").fill("coral bleaching");
  await page.waitForSelector(".study-hit mark");
  check("search in all files", (await page.locator(".panel-search section").count()) === 1 && /1 of 3 files/.test(await page.locator(".panel-search [role=status]").innerText()), await page.locator(".panel-search [role=status]").innerText());
  await shot("library");
  await page.locator(".study-hit").first().click();
  await page.waitForSelector(".textLayer .highlight.selected");
  check("a result opens its file", (await page.evaluate(() => folio.app.doc.name)) === "Coral reefs.pdf" && (await page.locator("#page-input").inputValue()) === "2");
} catch (error) { bad++; console.log("FAIL", String(error).split("\n").slice(0, 6).join(" ")); if (shots) await page.screenshot({ path: join(shots, "failure.png") }); }
check("no errors in the page", errors.length === 0, errors.slice(0, 4).join(" | "));
await close();
process.exit(bad ? 1 : 0);
