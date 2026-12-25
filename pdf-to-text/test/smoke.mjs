// Opens the app (or an installed copy given as an argument) and reads a PDF with a typed page and a scanned page.
import { _electron } from "playwright-core";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const exe = process.argv[2];
const executablePath = exe || createRequire(import.meta.url)("electron");
const args = exe ? [] : [resolve(fileURLToPath(new URL("..", import.meta.url)))];
const app = await _electron.launch({ executablePath, args, chromiumSandbox: process.getuid?.() !== 0, timeout: 60000 });
const page = await app.firstWindow();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
try {
  await page.waitForFunction(() => document.getElementById("sample").onclick);
  await page.setInputFiles("#file", fileURLToPath(new URL("sample.pdf", import.meta.url)));
  await page.waitForFunction(() => document.querySelectorAll(".txt").length === 2 && document.getElementById("stop").hidden, null, { timeout: 120000 });
  const text = (await page.locator(".txt").allInnerTexts()).join("\n");
  console.log(text);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  for (const expected of ["selectable text", "Tenancy Agreement", "£1,250", "bank transfer"]) {
    if (!text.includes(expected)) throw new Error(`Missing from the output: ${expected}\n${errors.join("\n")}`);
  }
  console.log("OK");
} catch (e) {
  console.error(errors.join("\n"));
  throw e;
} finally {
  await app.close();
}
