// Checks the speed test. Usage: node test/speedtest.check.mjs [--dir dist] [--port 5420] [--shots folder]
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browse } from "./browser.mjs";
import { report } from "./fixtures.mjs";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", "");
let bad = 0;
const check = (label, ok, info = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${label}${info === "" ? "" : `: ${typeof info === "string" ? info : JSON.stringify(info)}`}`); };
const file = join(mkdtempSync(join(tmpdir(), "speedtest-")), "report-300.pdf");
writeFileSync(file, await report(300));
const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5420")) });
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const shot = async (name) => { if (!shots) return; for (const theme of ["Paper", "Ink", "Contrast"]) { await page.evaluate((t) => folio.setTheme(t), theme); await page.waitForTimeout(120); await page.screenshot({ path: join(shots, `${name}-${theme}.png`) }); } };
try {
  await open(file);
  await page.evaluate(() => folio.app.doc.index.ready);
  await page.evaluate(() => folio.app.view.goTo(40));
  await page.waitForTimeout(400);
  await run("speedtest");
  await page.locator(".speedtest button", { hasText: "Start" }).click();
  await page.waitForSelector(".speedtest-card li.now");
  await page.waitForTimeout(3000);
  await shot("speed-run");
  await page.waitForSelector(".speedtest-results", { timeout: 45000 });
  const results = await page.evaluate(async () => (await folio.db.all("speedtest"))[0][1]);
  for (const one of results.results) console.log(`     ${one.id}: ${one.skip ?? `${one.ms !== undefined ? `${one.ms.toFixed(3)} ms` : `${one.value} ${one.unit}`}. ${one.note}`}`);
  check("everything was measured", results.results.length === 9 && results.results.every((one) => !one.skip && (one.ms > 0 || one.raw > 0)));
  const search = results.results.find((one) => one.id === "search");
  check("the comparison follows from the measurement", Math.abs(search.compare - (300 / search.ms) * 1000) < 1 && /pages a second/.test(await page.locator(".speedtest-line").innerText()), await page.locator(".speedtest-line").innerText());
  check("the page is where it was", (await page.locator("#page-input").inputValue()) === "40", await page.locator("#page-input").inputValue());
  await shot("speed-result");
  await page.locator(".speedtest button", { hasText: "Copy the result" }).click();
  await page.waitForTimeout(100);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check("the result can be copied", copied.startsWith("Folio Max speed test") && copied.includes("Drawing a page: "), copied.split("\n")[1]);
  await page.locator(".speedtest button", { hasText: "Run it again" }).click();
  await page.waitForSelector(".speedtest-card li.done");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  check("Esc cancels without a result", (await page.locator(".overlay").count()) === 0 && (await page.evaluate(async () => (await folio.db.all("speedtest")).length)) === 1);
  await run("speedtest");
  await page.waitForSelector(".speedtest-past tbody tr");
  check("earlier results are listed", (await page.locator(".speedtest-past tbody tr").count()) === 1);
  await page.keyboard.press("Escape");
  await run("speedtest-monitor");
  await page.waitForFunction(() => /frames a second/.test(document.querySelector("#status-speedtest")?.textContent));
  await page.evaluate(() => folio.openFind("harbour"));
  await page.waitForFunction(() => /last search/.test(document.querySelector("#status-speedtest").textContent));
  check("the live display", true, await page.locator("#status-speedtest").innerText());
  await shot("speed-monitor");
  await run("speedtest-monitor");
  await page.waitForTimeout(1300); // longer than the display waits before it writes again
  check("it can be turned off", (await page.locator("#status-speedtest").innerText()) === "");
  check("no errors on the page", errors.length === 0, errors.join(" | "));
} catch (error) { bad++; console.log(`FAIL ${error.stack}\n${errors.join("\n")}`); if (shots) await page.screenshot({ path: join(shots, "failed.png") }); } finally { await close(); }
process.exit(bad ? 1 : 0);
