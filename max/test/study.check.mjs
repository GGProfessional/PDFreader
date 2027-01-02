// Checks the study feature in a browser. Usage: node test/study.check.mjs [--dir dist] [--port 5204] [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { browse } from "./browser.mjs";
import { mixed, report } from "./fixtures.mjs";
import { makeEngine } from "../src/features/study/engine.js";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", "");
const folder = mkdtempSync(join(tmpdir(), "study-"));
const REEF = [["Coral Reefs", 24], ["1. What reefs are", 16], `Coral reefs are large underwater structures built by tiny animals called polyps. Each polyp makes a hard skeleton of calcium carbonate, and over thousands of years the skeletons grow into a reef. Reefs cover less than one percent of the ocean floor, but about a quarter of all marine species live in them. The largest reef system, the Great Barrier Reef, lies off the coast of Australia and stretches over 2,300 kilometres. Charles Darwin described how atolls form in 1842. Warm, clear and shallow water suits coral best, because the algae inside the polyps need sunlight.`,
  ["2. How coral feeds", 16], `Most polyps live together with algae named zooxanthellae. The algae use sunlight to make sugar, and the polyp receives up to 90 percent of its energy from this sugar. In return the polyp gives the algae shelter and carbon dioxide. At night many polyps also catch plankton with their tentacles.`, null,
  ["3. Threats to reefs", 16], `Rising sea temperature is the greatest threat to coral reefs. When water stays too warm, polyps push out their algae and turn white, which is known as coral bleaching. The mass bleaching of 1998 killed about 16 percent of the coral reefs in the world. Bleached coral can recover if the water cools within a few weeks. Ocean acidification makes it harder for polyps to build a skeleton. Fishing with dynamite and pollution from farms also damage reefs.`,
  ["3.1 Protection", 13], `The International Coral Reef Initiative (ICRI) was founded in 1994 to protect coral reefs. Marine reserves let fish return, and fish keep the algae on a reef short. Scientists at the Florida Keys grow young coral in nurseries and plant it on damaged reefs. A nursery can raise 40,000 corals in one year.`];
async function article(parts, head = "") {
  const pdf = await PDFDocument.create();
  const body = await pdf.embedFont(StandardFonts.TimesRoman), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page, y;
  const fresh = () => { page = pdf.addPage([595, 842]); y = 780; if (head) { page.drawText(head, { x: 60, y: 815, size: 9, font: body }); page.drawText(`Page ${pdf.getPageCount()}`, { x: 280, y: 30, size: 9, font: body }); } };
  fresh();
  for (const part of parts) {
    if (!part) { fresh(); continue; }
    if (Array.isArray(part)) { y -= 14; page.drawText(part[0], { x: 60, y, size: part[1], font: bold }); y -= part[1] + 8; continue; }
    let line = "";
    for (const word of [...part.split(" "), null]) { if (word === null || body.widthOfTextAtSize(`${line} ${word}`, 12) > 470) { page.drawText(line.trim(), { x: 60, y, size: 12, font: body }); y -= 16; line = ""; } line += ` ${word}`; }
    if (head) y -= 6;
  }
  return pdf.save();
}
// An article with a running head, page numbers, a list of sources and a sentence that goes on over the page.
const TEA = [["How Tea Reached Britain and Changed It", 20], ["1. Introduction", 13], "Few drinks are as closely tied to a country as tea is to Britain. Yet in 1650 almost nobody in London had tasted it. Samuel Pepys wrote in his diary on 25 September 1660 that he had sent for a cup of tea, of which he had never drunk before. Historians have often explained the rise of tea by fashion at court. We propose that the price of tea, and above all the tax on it, is a better explanation.",
  ["2. The company", 13], "The East India Company (EIC) held a monopoly on British trade with Asia from 1600 to 1833. In 1848 it sent the Scottish botanist Robert Fortune to China in disguise. He shipped about 20,000 tea plants to the hills of Darjeeling. By 1888 Britain imported more tea from India than from China.", "Such a high tax made smuggling profitable. Gangs landed tea by night on the coasts of Kent, Sussex and Cornwall, and hid it in caves, cellars and even", null,
  "churches. William Pitt the Younger cut the duty on tea from 119 percent to 12.5 percent with the Commutation Act of 1784. Legal imports rose from 5 million pounds in 1783 to 13 million pounds in 1785, and smuggling almost disappeared. Within ten years tea had become cheaper than beer.", ["3. Daily life", 13], "Cheap tea changed the working day. Factory owners allowed a tea break between 10:15 and 10:30 because hot, sweet tea kept workers awake during long shifts. The reformer William Cobbett disapproved and advised labourers to brew beer instead. Several economists have argued that tea drinking lowered death rates in crowded cities before clean water was available. Annual sugar consumption rose from about 4 pounds per person in 1700 to 18 pounds in 1800.",
  ["4. Conclusion", 13], "The tax cut of 1784 made tea common, and cheap tea shaped the factory day, the sugar trade and perhaps even public health.", ["References", 13], "Zimmermann, Q. (2015). Empire of Leaves. Zeppelin Quarterly, 12(3), 45-67.", "Zimmermann, Q. (2018). Zeppelin studies of tea. Zeppelin Quarterly, 15(1), 1-20."];
const GERMAN = [["Die Rückkehr der Wölfe", 20], "Im neunzehnten Jahrhundert wurden die Wölfe in Deutschland ausgerottet. Der letzte Wolf wurde 1904 in der Lausitz erschossen. Seit 1990 stehen Wölfe in ganz Deutschland unter Schutz. Im Jahr 2000 wurden in Sachsen zum ersten Mal wieder Welpen in freier Natur geboren. Heute leben mehr als 200 Rudel in Deutschland, die meisten davon in Brandenburg. Ein Rudel besteht aus den Eltern und ihren Nachkommen aus zwei Jahren. Wölfe jagen vor allem Rehe, Hirsche und Wildschweine."];
async function empty() { const pdf = await PDFDocument.create(); pdf.addPage([595, 842]).drawRectangle({ x: 90, y: 200, width: 300, height: 400 }); pdf.addPage([595, 842]).drawRectangle({ x: 90, y: 200, width: 300, height: 400 }); return pdf.save(); }
const path = (name, bytes) => { writeFileSync(join(folder, name), bytes); return join(folder, name); };
const files = { reef: path("Coral reefs.pdf", await article(REEF)), tea: path("Tea.pdf", await article(TEA, "Journal of Food Stories, Vol. 12, No. 3")), german: path("Wolves.pdf", await article(GERMAN)), short: path("Short.pdf", await article(["Hello there."])), scan: path("Scan.pdf", await empty()), mixed: path("mixed.pdf", await mixed()), long: path("report-1000.pdf", await report(1000)) };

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

  // A realistic article: what is in it, what is left out
  await open(files.tea);
  const raw = await page.evaluate(async () => { await folio.app.doc.index.ready; return folio.app.doc.index.pages; });
  const brain = makeEngine();
  brain.load({ id: "tea", pages: raw });
  const sentences = brain.summary({ id: "tea", count: 6 }).sentences.map((s) => s.text);
  check("article: the summary has whole sentences from the text", sentences.length === 6 && sentences.every((t) => /^[A-Z].*[.]$/.test(t) && !/Journal|Zimmermann|Page \d/.test(t)), sentences.join(" / ").slice(0, 200));
  const words = brain.terms({ id: "tea", count: 25 }).map((t) => t.text);
  check("article: key terms without running heads and sources", words.slice(0, 3).includes("tea") && words.some((t) => /smuggling|tax/.test(t)) && !words.some((t) => /journal|zimmermann|zeppelin|vol/i.test(t)), words.slice(0, 12).join(", "));
  for (const [question, want] of [["When was the Commutation Act passed?", /1784/], ["Who was sent to China in disguise?", /Robert Fortune/], ["What does EIC stand for?", /East India Company/], ["where did smugglers hide the tea?", /caves, cellars and even churches\.$/], ["When is the tea break?", /10:15/], ["What did Zimmermann publish?", /Zimmermann|Leaves|Zeppelin/]]) { const { passages: [first] } = brain.ask({ id: "tea", question }); check(`article: ${question}`, want.test(first?.text ?? ""), first?.text); }
  const asked = Array.from({ length: 30 }, () => brain.quiz({ id: "tea", count: 8 })).flat();
  const wrong = asked.filter((q) => { const all = `${q.before}${q.answer}${q.after}`; return !q.options.includes(q.answer) || new Set(q.options).size !== q.options.length || q.options.length < 3 || q.options.some((o) => o !== q.answer && all.toLowerCase().includes(o.toLowerCase())) || (q.before + q.after).toLowerCase().includes(q.answer.toLowerCase()) || /Zimmermann|Zeppelin|Journal/.test(all + q.options) || /^\d{1,2}$/.test(q.answer) && /:$/.test(q.before) || !/[.!?]$/.test(all); });
  check(`article: ${asked.length} quiz questions are sound`, asked.length > 180 && !wrong.length, wrong[0] ? wrong[0] : asked.slice(0, 2).map((q) => `${q.before}___${q.after} [${q.options.join(" | ")}]`));
  const chinese = makeEngine().load({ id: "zh", pages: ["珊瑚礁是由珊瑚虫建造的水下结构。珊瑚虫与藻类共同生活。海水温度上升是珊瑚礁最大的威胁。".repeat(3)] });
  check("text without spaces is cut into words", chinese.words > 30 && chinese.sentences === 9, chinese);
  // Cards from selected text and from highlights, on the page
  const pick = async (needle) => {
    await page.evaluate((text) => { const span = [...document.querySelectorAll(".view-box[data-slot=full] .textLayer span")].find((n) => n.textContent.includes(text)), node = span.firstChild, at = node.data.indexOf(text), range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + text.length); getSelection().removeAllRanges(); getSelection().addRange(range); document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); }, needle);
    await page.waitForSelector("#pop:not([hidden]) button[title='More for this text'], #pop:not([hidden]) button[title='Make a flashcard']");
    if (await page.locator("#pop button[title='Make a flashcard']").count()) await page.locator("#pop button[title='Make a flashcard']").click();
    else { await page.locator("#pop button[title='More for this text']").click(); await page.locator("button", { hasText: "Make a flashcard" }).first().click(); }
    await page.waitForSelector("dialog[open] textarea");
    return page.locator("dialog[open] textarea").evaluateAll((list) => list.map((n) => n.value));
  };
  const [front, back] = await pick("Samuel Pepys");
  check("a card from a name asks for it in its sentence", back === "Samuel Pepys" && front.startsWith("_____ wrote in his diary on 25 September 1660") && front.endsWith("before."), front);
  await page.keyboard.press("Escape");
  await page.evaluate(() => { const { doc } = folio.app; doc.saved.annotations.push({ id: "g1", group: "g", page: 1, type: "highlight", text: "hid it in caves, cellars and even", rects: [], tags: [] }, { id: "g2", group: "g", page: 2, type: "highlight", text: "churches.", rects: [], tags: [] }, { id: "c1", page: 2, type: "highlight", text: "1784", comment: "Year of the Commutation Act?", rects: [], tags: [] }); });
  await run("study-cards");
  await button("Make cards from my highlights").click();
  await page.waitForFunction(() => document.querySelector(".study-in-cards .study-list")?.querySelectorAll(".item button[title='Delete this flashcard']").length >= 2);
  const teaCards = () => page.evaluate(async () => (await folio.db.all("study-cards")).map(([, c]) => c).filter((c) => c.docId === folio.app.doc.id));
  check("a highlight over two pages makes one card", (await teaCards()).length === 2 && (await teaCards()).some((c) => c.front === "Year of the Commutation Act?" && c.back === "1784"), (await teaCards()).map((c) => `${c.front} = ${c.back}`));

  // The schedule over several weeks. Only the clock of the page is moved.
  const DAY = 864e5, begin = new Date(2030, 2, 1, 21, 0).getTime();
  const due = () => page.locator("#status-study-due").innerText();
  const at = async (days) => { await page.clock.setFixedTime(begin + days * DAY); await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); };
  await page.evaluate(async () => { for (const [id] of await folio.db.all("study-cards")) await folio.db.delete("study-cards", id); await folio.db.set("study-cards", "one", { id: "one", front: "Q", back: "A", docId: folio.app.doc.id, docName: "Tea.pdf", page: 1, due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0, created: 1 }); await folio.db.set("study-cards", "bad", { front: { toString: 1 }, back: 7, docName: 12 }); folio.emit("restored", {}); });
  await page.waitForFunction(() => document.getElementById("status-study-due").textContent === "1 flashcard due");
  check("after a backup is restored the cards are read again, and broken ones are left out", true);
  const answer = async (key) => { await run("study-review"); await page.waitForSelector(".study-turn"); await page.keyboard.press("Space"); await page.keyboard.press(key); await page.waitForTimeout(30); const card = await page.evaluate(() => folio.db.get("study-cards", "one")); if (key === "1") { await page.keyboard.press("Space"); await page.keyboard.press("3"); } await page.waitForSelector("text=Done for now"); await page.keyboard.press("Escape"); return card; };
  const waits = [];
  let day = 0;
  for (let i = 0; i < 5; i++) { await at(day); if (!/^1 flashcard due/.test(await due())) waits.push("not due"); const card = await answer("3"); waits.push(card.interval); if (await due()) waits.push("still due"); await at(day + card.interval - 1); if (await due()) waits.push("too early"); day += card.interval; }
  check("good answers: longer and longer waits, and due on the right day", waits.join() === "1,3,8,20,50", waits);
  await at(day - 25);
  const early = [];
  for (let i = 0; i < 3; i++) early.push((await answer("4")).due);
  check("practising ahead again and again does not push a card years away", early[2] === early[0] && early[2] < begin + (day + 90) * DAY, early.map((t) => Math.round((t - begin) / DAY - day)));
  await at(day + 200);
  const failedOnce = await answer("1");
  check("a forgotten card starts again", failedOnce.interval === 0 && failedOnce.lapses === 1 && (await page.evaluate(() => folio.db.get("study-cards", "one"))).interval === 1);
  // A backup is restored while practising: the restored copy counts, not the one on the screen.
  await run("study-review");
  await page.waitForSelector(".study-turn");
  await page.evaluate(async () => { await folio.db.set("study-cards", "one", { ...(await folio.db.get("study-cards", "one")), front: "Restored", interval: 0, reps: 0, due: Date.now() }); folio.emit("restored", {}); });
  await page.waitForTimeout(150);
  await page.keyboard.press("Space");
  await page.keyboard.press("4");
  await page.waitForTimeout(100);
  check("an old copy never overwrites a restored card", (await page.evaluate(() => folio.db.get("study-cards", "one"))).front === "Restored");
  await page.keyboard.press("Escape");
  await page.evaluate(() => folio.toast(""));

  // Out and in again: quotes, line breaks, formulas, tabs, a # at the start
  const HARD = [["=1+1", "@SUM(A1)"], ["He said \"hi\", twice", "two\nlines; and, more"], ["#hash", "tab\there"], ["-2-3", "-7.5"], ["<b>bold</b>", "Ünïcode 漢字"]];
  const refill = (rows) => page.evaluate(async (list) => { for (const [id] of await folio.db.all("study-cards")) await folio.db.delete("study-cards", id); for (const [i, [q, a]] of list.entries()) await folio.db.set("study-cards", `h${i}`, { id: `h${i}`, front: q, back: a, docId: null, docName: "Deck one", page: null, due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0, created: i }); folio.emit("restored", {}); await new Promise((done) => setTimeout(done, 80)); }, rows);
  const all = () => page.evaluate(async () => (await folio.db.all("study-cards")).map(([, c]) => [c.front, c.back, c.docName]));
  const load = async (name, content) => { const [box] = await Promise.all([page.waitForEvent("filechooser"), run("study-import")]); await box.setFiles(path(name, content)); await page.waitForTimeout(250); return all(); };
  const same = (got) => HARD.every(([q, a]) => got.some(([x, y]) => x === q && y === a)) && got.length === HARD.length;
  for (const [id, file] of [["study-export-csv", "all.csv"], ["study-export-anki", "all.txt"]]) {
    await refill(HARD);
    const [, bytes] = await download(() => run(id));
    if (id.endsWith("csv")) check("CSV: no cell starts a formula", !/(?:^|,|\n)"?[=@]/m.test(bytes.toString()) && /'-2-3/.test(bytes.toString()) && /,-7\.5,/.test(bytes.toString()), bytes.toString().split("\r\n")[1]);
    await refill([]);
    const got = await load(file, bytes);
    check(`${file.endsWith("csv") ? "CSV" : "Anki text"}: everything comes back as it was`, same(got), got);
  }
  check("the same file again adds nothing", (await load("all2.csv", 'Front,Back\n"=1+1",@SUM(A1)\n')).length === HARD.length);
  await refill([]);
  let got = await load("anki.txt", "#separator:tab\n#html:true\n#guid column:1\n#deck column:2\n#tags column:5\nabc\tGeo\tCapital of <b>France</b>&nbsp;<img src=x onerror=alert(1)>\tParis<br>(city)\ttag\ndef\tGeo\tThe {{c1::Rhine::river}} flows\t\ttag\n");
  check("Anki's own export with extra columns, HTML and gaps", got.length === 2 && got.some(([q, a]) => q === "Capital of France" && a === "Paris\n(city)") && got.some(([q, a]) => q === "The _____ flows" && a === "Rhine"), got);
  await refill([]);
  got = await load("excel.csv", Buffer.from("Frage, die; Kommas, hat;Antwort\r\n\"a, b, c\";Stra\xdfe\r\n", "latin1"));
  check("semicolons and an old Windows encoding", got.some(([q, a]) => q === "a, b, c" && a === "Straße"), got);
  await run("study-review");
  await page.waitForSelector(".study-card");
  await page.keyboard.press("Escape");
  await page.clock.setFixedTime(Date.now());

  // Moving a term in the concept map
  await run("study-map");
  await page.waitForSelector(".study-map canvas");
  await page.waitForTimeout(1200);
  const mapBox = await page.locator(".study-map canvas").boundingBox();
  const grab = async () => { for (let y = 40; y < mapBox.height - 20; y += 14) for (let x = 40; x < mapBox.width - 20; x += 40) { await page.mouse.move(mapBox.x + x, mapBox.y + y); if (await page.evaluate(() => document.querySelector(".study-map canvas").style.cursor === "pointer")) return [mapBox.x + x, mapBox.y + y]; } return null; };
  const start = await grab();
  const goal = [mapBox.x + mapBox.width - 160, mapBox.y + mapBox.height - 50];
  await page.mouse.down();
  await page.mouse.move((start[0] + goal[0]) / 2, (start[1] + goal[1]) / 2, { steps: 5 });
  await page.mouse.move(...goal, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(1500);
  await page.mouse.move(mapBox.x + 5, mapBox.y + 5);
  await page.mouse.move(...goal);
  check("a term that was dragged stays there, and is not searched for", (await page.locator(".study-map canvas").evaluate((n) => n.style.cursor)) === "pointer");
  await shot("map-moved");
  await page.mouse.click(...goal);
  await page.waitForSelector(".study-hit mark");
  check("a click on a term finds it", (await page.locator(".study-map").count()) === 0);

  // Words of two files
  await run("study-stats");
  await page.locator(".study-section select").selectOption({ label: "Coral reefs.pdf" });
  await page.waitForFunction(() => document.querySelectorAll(".study-in-stats .study-chips").length >= 3);
  const compared = await page.locator(".study-in-stats").innerText();
  check("words of two files are compared", /Only in this file[\s\S]*\btea\b[\s\S]*Only in Coral reefs[\s\S]*\bcoral\b/i.test(compared) && !/Zimmermann|Journal/.test(compared.split("Only in this file")[1]));
  await shot("compare");

  // Files with little, no or other text
  await page.setInputFiles("#file", files.scan);
  await page.waitForFunction(() => folio.app.doc?.name === "Scan.pdf");
  for (const id of ["summary", "ask", "terms", "quiz", "facts", "stats", "word"]) { await run(`study-${id}`); await page.waitForFunction(() => /No text was found/.test(document.querySelector(".panel-study").innerText)); }
  check("a scan without text: every tool says so", true);
  await run("study-cards");
  await page.waitForSelector("text=No flashcards for this file");
  for (const id of ["study-cloud", "study-map"]) { await run(id); await page.waitForSelector("text=Not enough text"); await page.keyboard.press("Escape"); }
  await open(files.short);
  await run("study-summary");
  await page.waitForSelector("text=There are no full sentences");
  check("a short file: nothing to copy", await button("Copy").isDisabled());
  await run("study-quiz");
  await button("Start the quiz").click();
  await page.waitForSelector("text=No questions");
  await run("study-terms");
  await run("study-stats");
  await page.waitForSelector(".study-numbers dd");
  check("a short file: statistics have no nonsense numbers", !/NaN|Infinity|undefined/.test(await page.locator(".panel-study").innerText()));
  await open(files.german);
  await run("study-terms");
  await page.waitForSelector(".study-terms button");
  lines = await texts(".study-terms span");
  check("German: key terms", lines.includes("Wölfe") && !lines.some((t) => /^(für|wurden|der|zwei)$/i.test(t)), lines.slice(0, 8).join(", "));
  await page.evaluate(() => folio.runCommand("study-ask"));
  await page.locator(".study-in-ask input").fill("Wann wurde der letzte Wolf erschossen?");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".study-answers mark");
  check("German: ask", /1904/.test(await page.locator(".study-answers mark").first().innerText()) && !(await page.locator("text=Not in this file").count()));

  // Ctrl+K
  await page.evaluate(() => folio.openPalette("wolf 1904"));
  await page.waitForTimeout(150);
  const entries = await page.locator("[role=option]").allInnerTexts();
  check("Ctrl+K offers to search and to ask", entries.some((t) => t.includes("Search for “wolf 1904” in this file")) && entries.some((t) => t.includes("Ask this file: wolf 1904")) && entries.some((t) => t.includes("in all your files")), entries.length);
  await page.locator("[role=option]", { hasText: "Ask this file" }).click();
  await page.waitForFunction(() => document.querySelector(".study-in-ask input")?.value === "wolf 1904" && document.querySelector(".study-answers mark"));
  await page.evaluate(() => folio.openPalette("Deutschland"));
  await page.locator("[role=option]", { hasText: "in this file" }).first().click();
  await page.waitForFunction(() => /^3 matches/.test(document.querySelector(".panel-search [role=status]").textContent));
  check("Ctrl+K: search from there", true);
  await page.locator(".panel-search input[type=search]").fill("");
  await page.waitForSelector("text=Earlier searches");
  check("the search is in the history", (await texts(".study-hit"))[0] === "Deutschland", await texts(".study-hit"));
  await page.locator(".study-hit").first().click();
  await page.waitForSelector(".study-hit mark");
  check("an earlier search runs again", (await page.locator(".panel-search input[type=search]").inputValue()) === "Deutschland");
  await page.locator(".panel-search button[title='History and export']").click();
  await page.locator("#menu button", { hasText: "Forget earlier searches" }).click();
  check("the history can be forgotten", await page.evaluate(() => folio.prefs.get("study-searches").length === 0));
  await page.evaluate(() => folio.prefs.set("study-searches", "nonsense"));
  await page.locator(".panel-search input[type=search]").fill("");
  await page.evaluate(() => folio.prefs.set("study-searches", []));
  await open(files.mixed);

  // Search: ways to search
  const search = async (query, how) => { await page.evaluate(() => folio.openPanel("search")); await page.locator(".panel-search select").selectOption(how); await page.locator(".panel-search input[type=search]").fill(query); await page.waitForTimeout(450); return page.locator(".panel-search [role=status]").innerText(); };
  check("typing mistakes are allowed", /[1-9]\d* match/.test(await search("lanturn", "fuzzy")), await search("lanturn", "fuzzy"));
  check("swapped letters too", /[1-9]\d* match/.test(await search("lnatern", "fuzzy")));
  check("words near each other", /^1 match/.test(await search("nobody carried", "near")), await search("nobody carried", "near"));
  check("pattern", /^[1-9]\d* match/.test(await search("\\d{4}", "regex")) && (await page.locator(".textLayer .highlight").count()) > 0);
  check("a wrong pattern is explained", (await search("(", "regex")) === "This is not a valid pattern.");
  await page.evaluate(() => { window.gap = 0; let last = performance.now(); window.ticker = setInterval(() => { const now = performance.now(); window.gap = Math.max(window.gap, now - last); last = now; }, 20); });
  await page.evaluate(() => { const { index } = folio.app.doc; window.was = index.pages[3]; index.set(4, `${"a".repeat(60)}! ${window.was}`); });
  await search("(a+)+$", "regex");
  await page.waitForFunction(() => /takes too long/.test(document.querySelector(".panel-search [role=status]").textContent), null, { timeout: 8000 });
  check("a slow pattern is stopped and the window stays usable", (await page.evaluate(() => window.gap)) < 500, `longest pause ${Math.round(await page.evaluate(() => window.gap))} ms`);
  await search("(a+)+$", "regex");
  check("a new search ends a slow one", /^[1-9]\d* match/.test(await search("lan\\w+n", "regex")), await page.locator(".panel-search [role=status]").innerText());
  await page.evaluate(() => folio.openFind("(a+)+$"));
  await page.locator("#find button[title*='pattern']").click();
  await page.waitForFunction(() => /takes too long/.test(document.querySelector("#find output").textContent), null, { timeout: 8000 });
  await page.locator("#find input").fill("lan\\w+n");
  await page.waitForFunction(() => /^\d+ of \d+/.test(document.querySelector("#find output").textContent));
  await page.locator("#find input").fill("(");
  await page.waitForFunction(() => /Not a valid/.test(document.querySelector("#find output").textContent));
  await page.locator("#find button[title*='pattern']").click();
  check("the search bar survives slow and wrong patterns too", (await page.evaluate(() => window.gap)) < 500);
  await page.evaluate(() => { clearInterval(window.ticker); folio.closeFind(); folio.app.doc.index.set(4, window.was); });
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
  check("search in all files", (await page.locator(".panel-search section").count()) === 1 && /1 of 7 files/.test(await page.locator(".panel-search [role=status]").innerText()), await page.locator(".panel-search [role=status]").innerText());
  await shot("library");
  await page.locator(".study-hit").first().click();
  await page.waitForSelector(".textLayer .highlight.selected");
  check("a result opens its file", (await page.evaluate(() => folio.app.doc.name)) === "Coral reefs.pdf" && (await page.locator("#page-input").inputValue()) === "2");
} catch (error) { bad++; console.log("FAIL", String(error).split("\n").slice(0, 6).join(" "), /check\.mjs:\d+/.exec(error?.stack ?? "")?.[0] ?? ""); if (shots) await page.screenshot({ path: join(shots, "failure.png") }); }
check("no errors in the page", errors.length === 0, errors.slice(0, 4).join(" | "));
await close();
process.exit(bad ? 1 : 0);
