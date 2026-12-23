// Checks the feature browser, the tour, the sample PDF, tips and news. Usage: node test/guide.check.mjs [--dir dist] [--port 5209] [--shots folder]
import { browse } from "./browser.mjs";

const arg = (name, value) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? value : process.argv[at + 1]; };
const { page, errors, close } = await browse({ dir: arg("dir", "dist"), port: Number(arg("port", 5209)) });
const shots = arg("shots", null);
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
let failed = 0;
const check = (name, ok, more = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(more)}`}`); };
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const seen = (selector) => page.locator(selector).isVisible();
const until = (fn, arg) => page.waitForFunction(fn, arg);
const again = async () => { await page.evaluate(() => folio.flush()); await page.reload(); await page.waitForSelector("html[data-ready=true]"); };

try {
  // The invitation
  await page.waitForSelector(".guide-invite");
  check("the invitation is there at the first start, and nothing is in the way", !(await page.locator(".overlay, .guide-step, dialog[open]").count()));
  const tip = await page.waitForSelector(".guide-strip button:not(:empty)");
  check("a tip is on the start screen", /^Tip: .{15,}\.$/.test(await tip.textContent()) && !/\{key\}|undefined/.test(await tip.textContent()), await tip.textContent());
  await again();
  await page.waitForSelector(".guide-strip button:not(:empty)");
  await page.waitForTimeout(200);
  check("it does not come back", !(await page.locator(".guide-invite").count()));

  // The tour
  await run("guide-tour");
  await page.waitForSelector(".guide-step");
  const steps = [];
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(280);
    steps.push(await page.evaluate(() => {
      const box = document.querySelector(".guide-step").getBoundingClientRect(), ring = document.querySelector(".guide-ring"), r = ring.getBoundingClientRect(), none = ring.classList.contains("none");
      return { title: document.querySelector("#guide-step-title").textContent, inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, points: !none && r.width > 20, over: !none && box.left < r.right && box.right > r.left && box.top < r.bottom && box.bottom > r.top };
    }));
    await shot(`tour-${i + 1}`);
    if (i < 5) await page.keyboard.press(i % 2 ? "ArrowRight" : "Enter");
  }
  check("six different steps, all inside the window", new Set(steps.map((s) => s.title)).size === 6 && steps.every((s) => s.inside), steps);
  check("four of them point at a place and do not cover it", steps.slice(0, 4).every((s) => s.points && !s.over), steps);
  await page.keyboard.press("Escape");
  check("Esc ends the tour", !(await page.locator(".guide-step, .guide-ring").count()));

  // The browser of features
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("F1");
  await page.waitForSelector(".guide li");
  const list = await page.evaluate(() => ({ cards: document.querySelectorAll(".guide li").length, commands: folio.commands().length, nameless: [...document.querySelectorAll(".guide button")].filter((b) => !b.textContent.trim() && !b.getAttribute("aria-label")).length, total: document.querySelector(".guide-total").textContent }));
  check("every command is in the list", list.cards === list.commands && list.cards > 5, list);
  check("every button has a name", !list.nameless, list.nameless);
  await shot("browse");
  await page.fill(".guide-find input", "tour");
  check("search finds it", (await page.locator(".guide li:visible").count()) < 12 && (await seen(".guide li:has-text('Take the tour')")));
  await page.fill(".guide-find input", "zzzzqq");
  check("says so when there is nothing", await seen(".guide .empty"));
  await page.fill(".guide-find input", "");
  await page.click(".guide-find [data-show=untried]");
  check("“Not tried yet” leaves out what was used", !(await page.locator(".guide li:visible:has-text('Take the tour')").count()) && (await seen(".guide li:has-text('Open the sample PDF')")));
  await page.click(".guide-find [data-show=all]");
  await page.click(".guide li:has-text('Open the sample PDF') footer .icon");
  check("pin puts it in the toolbar", (await page.evaluate(() => folio.pins())).includes("guide-sample"));
  await page.click(".guide-find [data-show=pinned]");
  await page.click(".guide li:has-text('Open the sample PDF') footer .icon");
  check("unpin takes it out", !(await page.evaluate(() => folio.pins())).includes("guide-sample") && !(await seen(".guide li:has-text('Open the sample PDF')")));
  await page.click(".guide-find [data-show=all]");
  await page.click(".guide-top .button");
  await page.waitForSelector(".guide-spot h2");
  const first = await page.textContent(".guide-spot h2");
  await page.click(".guide-spot .button:has-text('Another')");
  const picked = await page.evaluate(async () => { const id = document.querySelector(".guide-spot").dataset.id; return { title: document.querySelector(".guide-spot h2").textContent, used: Object.keys((await folio.db.get("guide", "used")) ?? {}).includes(id) }; });
  check("“Show me something new” picks something else that was not used", picked.title !== first && !picked.used, [first, picked]);
  await shot("new");

  // Trying something that needs a PDF opens the sample
  await page.fill(".guide-find input", "Rotate the view");
  await page.click(".guide li:has(span:text-is('Rotate the view')) .button");
  await until(() => folio.app.view?.viewer.pagesRotation === 90);
  check("“Try it” opens the sample PDF and does it", !(await page.locator(".overlay").count()) && (await page.evaluate(() => folio.app.doc.pages === 6)));
  await run("rotate-back");

  // The sample
  const sample = await page.evaluate(async () => {
    const { doc } = folio.app, out = { words: [], links: 0, fields: 0 };
    for (let n = 1; n <= doc.pages; n++) {
      const p = await doc.pdf.getPage(n), notes = await p.getAnnotations();
      out.words.push((await folio.pageText(doc, n)).split(/\s+/).length);
      out.links += notes.filter((a) => a.subtype === "Link" && (a.dest || a.url)).length;
      out.fields += notes.filter((a) => a.subtype === "Widget").length;
    }
    out.outline = (await doc.pdf.getOutline()).length;
    out.id = doc.id;
    return out;
  });
  check("it has text, links, contents and a form", sample.words.every((n) => n > 40) && sample.links === 7 && sample.fields >= 10 && sample.outline === 6, sample);
  const code = await page.evaluate(async () => { const c = await folio.renderPage(folio.app.doc, 5, { width: 595 }); return c.width; });
  check("its pages can be drawn", code > 0);
  await run("guide-sample");
  await page.waitForTimeout(300);
  check("opening it again goes to the same tab", (await page.evaluate(() => folio.app.tabs.length)) === 1);
  const made = await page.evaluate(async () => { const { lib, pdf } = await folio.editPdf(await folio.app.doc.bytes()); return pdf.getForm().getFields().length + (lib ? 0 : 0); });
  check("the PDF tools can read it", made === 9, made);
  await page.evaluate(() => folio.app.view.goTo(6));
  await page.fill(".annotationLayer input[name=name]", "Ada");
  const kept = await page.evaluate(async () => { const { pdf } = await folio.editPdf(await folio.exportPdf()); return pdf.getForm().getTextField("name").getText(); });
  check("the form can be filled in and saved", kept === "Ada", kept);
  const inBar = await page.textContent("#status-guide-tip");
  check("the tip is in the status bar now", /^Tip: /.test(inBar) && !(await seen(".guide-strip")), inBar);

  // Tips off and on
  await page.click("#status-guide-tip");
  await shot("sample");
  await page.click("#menu button:has-text('Turn tips off')");
  check("tips can be turned off", !(await seen("#status-guide-tip")) && (await page.evaluate(() => folio.getSetting("guide-tips"))) === false);
  await again();
  await page.waitForTimeout(500);
  check("and stay off", (await page.evaluate(() => document.querySelector("#status-guide-tip")?.textContent ?? "")) === "");

  // What was tried is remembered; the list works from inside a document too
  await run("guide-browse");
  await page.waitForSelector(".guide li.used");
  check("what was tried is remembered", await seen(".guide li.used:has(span:text-is('Rotate the view'))"));
  check("things that cannot run now say so", await page.evaluate(() => [...document.querySelectorAll(".guide li")].some((li) => li.querySelector(".button").disabled && /now/.test(li.querySelector("small").textContent))));
  await page.keyboard.press("Escape");

  // News
  await run("guide-news");
  await page.waitForSelector("dialog.guide-news");
  check("what’s new names the version", /1\.0\.0/.test(await page.textContent("dialog.guide-news h2")));
  await shot("news");
  await page.click("dialog.guide-news button:has-text('See everything')");
  await page.waitForSelector(".guide li");
  check("and leads to the list", true);
  await page.keyboard.press("Escape");
} catch (error) { failed++; console.log("FAIL", String(error).split("\n").slice(0, 3).join(" ")); }
const real = errors.filter((text) => !/GL Driver/.test(text));
check("no page errors", !real.length, real);
await close();
process.exit(failed ? 1 : 0);
