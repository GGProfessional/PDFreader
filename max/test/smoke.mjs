/*
 * Starts a finished build the way a person would, with a PDF, and checks that it opens.
 * Usage: node test/smoke.mjs <path to the app> [screenshot.png]
 */
import { chromium, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tempFolder, writePdf } from "./helpers.mjs";

const [exe, screenshot] = process.argv.slice(2);
const folder = tempFolder();
const pdf = writePdf(join(folder, "smoke test.pdf"), [["The installed app opened this page."], ["Second page."]]);
const port = 9334;
const args = [pdf, `--user-data-dir=${join(folder, "data")}`, `--remote-debugging-port=${port}`];
if (process.getuid?.() === 0) args.push("--no-sandbox");
const child = spawn(exe, [...args, "--enable-logging=stderr"], { stdio: ["ignore", "pipe", "pipe"] });
let log = "";
for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { log = (log + data).slice(-6000); });
child.on("exit", (code) => { log += `\nThe app ended with code ${code}.`; });
const targets = () => fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch((error) => String(error.cause ?? error));
let failed = false;
try {
  let browser;
  // A connection made while the app is still starting its workers can hang, so each try is short.
  await expect.poll(async () => {
    const list = await targets();
    if (!Array.isArray(list) || !list.some(({ type, url }) => type === "page" && url === "app://reader/")) return "not started";
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 10_000 }); return "connected"; } catch (error) { return error.message; }
  }, { timeout: 60_000 }).toBe("connected");
  const page = browser.contexts()[0].pages()[0];
  await expect(page.locator(".tab[aria-selected=true] span")).toHaveText("smoke test", { timeout: 15_000 });
  await expect(page.locator('.page[data-page-number="1"] .textLayer')).toContainText("The installed app opened this page.", { timeout: 15_000 });
  expect(page.url()).toBe("app://reader/");
  expect(await page.evaluate(() => typeof require)).toBe("undefined");
  expect(await page.evaluate(() => typeof window.folio)).toBe("undefined");
  if (screenshot) await page.screenshot({ path: screenshot });
  console.log("The app starts and opens a PDF.");
} catch (error) {
  failed = true;
  console.error(error);
  console.error("Open pages:", await targets());
  console.error(`What the app wrote:\n${log}`);
} finally {
  child.kill();
}
process.exit(failed ? 1 : 0);
