// Opens the built app in a plain browser, with the same security headers as the desktop app. For quick checks of a feature.
import { spawn } from "node:child_process";
import { chromium } from "@playwright/test";

/** The computers of GitHub are slow and shared, so there everything may take longer. */
export const PATIENCE = process.env.CI ? 4 : 1;
/** const { page, open, errors, close } = await browse({ dir: "dist", port: 5173 }); await open("a.pdf"); */
export async function browse({ dir = "dist", port = 5173, width = 1360, height = 860, scale = 1 } = {}) {
  const server = spawn(process.execPath, ["scripts/serve.mjs", "--dir", dir, "--port", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((ready) => server.stdout.once("data", ready));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000 * PATIENCE);
  if (process.env.SLOW) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.SLOW) }); // SLOW=4: as on a computer four times slower
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (["error", "warning"].includes(message.type())) errors.push(message.text()); });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForSelector("html[data-ready=true]");
  const open = async (...files) => {
    await page.setInputFiles("#file", files);
    await page.waitForFunction((name) => document.querySelector(".tab[aria-selected=true]")?.title === name && document.querySelector(".view-box[data-slot=full] .textLayer span"), files.at(-1).split(/[\\/]/).at(-1));
  };
  return { page, open, errors, context, close: async () => { await browser.close(); server.kill(); } };
}
