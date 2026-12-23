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
const child = spawn(exe, args, { stdio: "ignore" });
let failed = false;
try {
  let browser;
  await expect.poll(async () => { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null); return !!browser; }, { timeout: 30_000 }).toBe(true);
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
} finally {
  child.kill();
}
process.exit(failed ? 1 : 0);
