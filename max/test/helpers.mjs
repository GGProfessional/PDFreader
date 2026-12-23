import { _electron, expect } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// No trailing separator: on Windows, Playwright quotes arguments, and a final backslash would escape the quote.
export const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const tempFolder = () => mkdtempSync(join(tmpdir(), "folio-max-test-"));

/** Writes a small PDF: one string per line, one list of lines per page, and optional links on page 1. */
export function writePdf(path, pages, links = []) {
  const objects = [];
  const add = (text) => objects.push(text);
  const escape = (text) => text.replace(/[\\()]/g, "\\$&");
  const pageId = (i) => 4 + i * 2;
  const linkId = (i) => 4 + pages.length * 2 + i;
  add("<</Type/Catalog/Pages 2 0 R>>");
  add(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}]>>`);
  add("<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>");
  pages.forEach((lines, i) => {
    const body = `BT /F1 16 Tf 24 TL 60 740 Td ${lines.map((line) => `(${escape(line)}) Tj T*`).join(" ")} ET`;
    const annotations = i === 0 ? links.map((_, n) => `${linkId(n)} 0 R`).join(" ") : "";
    add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${pageId(i) + 1} 0 R/Annots[${annotations}]>>`);
    add(`<</Length ${body.length}>>stream\n${body}\nendstream`);
  });
  links.forEach((url, i) => add(`<</Type/Annot/Subtype/Link/Rect[60 ${400 - i * 40} 300 ${430 - i * 40}]/Border[0 0 1]/A<</S/URI/URI(${escape(url)})>>>>`));
  let file = "%PDF-1.7\n";
  const offsets = objects.map((text, i) => { const at = file.length; file += `${i + 1} 0 obj\n${text}\nendobj\n`; return at; });
  const start = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  file += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`;
  writeFileSync(path, file, "latin1");
  return path;
}

let proxy = 0;
/** Sends all network traffic of the next app starts to a local port, or directly again with 0. */
export const useProxy = (port) => { proxy = port; };

/** Starts Folio Max with a data folder of its own. */
export const launch = (folder, ...files) => launchApp(root, folder, files);
/** Starts any app folder. `ready` runs in the page and tells when it can be used. */
export async function launchApp(appFolder, folder, files = [], ready = () => document.documentElement.dataset.ready === "true") {
  const args = [appFolder, ...files, `--user-data-dir=${folder}`];
  if (proxy) args.push(`--proxy-server=127.0.0.1:${proxy}`, "--proxy-bypass-list=<-loopback>");
  const chromiumSandbox = process.getuid?.() !== 0; // it does not run as root
  const app = await _electron.launch({ args, cwd: root, chromiumSandbox, timeout: 30_000 });
  const page = await app.firstWindow();
  await page.waitForFunction(ready);
  return { app, page };
}
/** Waits until a document is in front and its text can be selected. */
export const documentReady = (page, name) => expect.poll(() => page.evaluate(() => [
  document.querySelector(".tab[aria-selected=true]")?.title, !!document.querySelector(".view-box:not([data-slot=none]) .textLayer span"),
])).toEqual([name, true]);
