// Tests of the desktop app: what it opens, what it keeps, and what it refuses.
import { createServer } from "node:net";
import { expect, test } from "@playwright/test";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { documentReady, launch, tempFolder, useProxy, writePdf } from "./helpers.mjs";
import { FileTokens } from "../desktop/files.mjs";

const LINES = ["The harbour was quiet before the storm.", "A lantern moved along the old stone wall.", "Nobody saw who carried it."];
const tabs = (page) => page.locator(".tab span");
const tokensIn = (folder) => JSON.parse(readFileSync(join(folder, "files.json"), "utf8"));
const fetchIn = (page, url, headers = {}) => page.evaluate(async ([u, h]) => {
  try {
    const r = await fetch(u, { headers: h });
    return { status: r.status, range: r.headers.get("content-range"), text: new TextDecoder("latin1").decode(await r.arrayBuffer()) };
  } catch { return { status: "blocked" }; }
}, [url, headers]);

test("opens every PDF it is given, and brings the tabs back", async () => {
  const folder = tempFolder();
  const one = writePdf(join(folder, "Story (1) é.pdf"), [LINES, ["Second page with another lantern."]]), two = writePdf(join(folder, "two.pdf"), [["Another file."]]), three = writePdf(join(folder, "three.pdf"), [["A third file."]]);
  let { app, page } = await launch(folder, one, two);
  await expect(tabs(page)).toHaveText(["Story (1) é", "two"]);
  await documentReady(page, "two.pdf");
  // A second start hands its files to the open window.
  await app.evaluate(({ app: electron }, [files, cwd]) => electron.emit("second-instance", {}, ["folio", "--flag", ...files], cwd), [["three.pdf", "three.pdf.txt", "missing.pdf"], folder]);
  await documentReady(page, "three.pdf");
  await page.locator(".tab").first().click();
  await documentReady(page, "Story (1) é.pdf");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("lantern");
  await expect(page.locator("#find output")).toHaveText("1 of 2");
  await page.keyboard.press("Enter");
  await expect(page.locator("#page-input")).toHaveValue("2");
  await page.keyboard.press("Escape");
  await app.close();

  renameSync(three, `${three}.moved`);
  ({ app, page } = await launch(folder));
  await expect(tabs(page)).toHaveText(["Story (1) é", "two"]); // the third file is gone, and that is no problem
  await expect(page.locator("#page-input")).toHaveValue("2");
  await app.close();
});

test("a change made right before quitting is saved", async () => {
  const folder = tempFolder();
  const pdf = writePdf(join(folder, "a.pdf"), [LINES, LINES, LINES]);
  let { app, page } = await launch(folder, pdf);
  await documentReady(page, "a.pdf");
  await page.keyboard.press("End");
  await expect(page.locator("#page-input")).toHaveValue("3");
  await page.keyboard.press("b");
  await expect(page.locator("#undo")).toBeEnabled();
  await app.close();
  ({ app, page } = await launch(folder, pdf));
  await documentReady(page, "a.pdf");
  await expect(page.locator("#page-input")).toHaveValue("3");
  await page.locator("#rail button[aria-label=Bookmarks]").click();
  await expect(page.locator(".panel-bookmarks .item")).toHaveCount(1);
  await app.close();
});

test("files are reached through tokens only", async () => {
  const folder = tempFolder(), elsewhere = tempFolder();
  const pdf = writePdf(join(elsewhere, "secret place.pdf"), [LINES]);
  const bytes = readFileSync(pdf, "latin1");
  let { app, page } = await launch(folder, pdf);
  await documentReady(page, "secret place.pdf");
  const [[token, path]] = tokensIn(folder);
  expect(path).toBe(pdf);
  expect(token).toMatch(/^[0-9a-f-]{36}$/);
  await app.close();

  ({ app, page } = await launch(folder)); // the token still works after a restart
  const at = `/opened/${token}`;
  expect(await page.evaluate((t) => window.folioDesktop.info(t), token)).toEqual({ name: "secret place.pdf", size: bytes.length });
  expect(await fetchIn(page, at)).toEqual({ status: 200, range: null, text: bytes });
  expect(await fetchIn(page, at, { Range: "bytes=5-9" })).toEqual({ status: 206, range: `bytes 5-9/${bytes.length}`, text: bytes.slice(5, 10) });
  expect(await fetchIn(page, at, { Range: `bytes=${bytes.length - 3}-${bytes.length + 500}` })).toMatchObject({ status: 206, text: bytes.slice(-3) });
  expect(await fetchIn(page, at, { Range: "bytes=10-" })).toMatchObject({ status: 206, text: bytes.slice(10) });
  for (const bad of [`bytes=${bytes.length}-`, "bytes=9-5", "bytes=-5", "bytes=0-1,3-4", "pages=1-2"]) expect(await fetchIn(page, at, { Range: bad })).toMatchObject({ status: 416, text: "" });

  // A file made by a script has no path, so it gets no token; a path is not a token either.
  expect(await page.evaluate(() => window.folioDesktop.adopt(new File(["%PDF-1.7"], "/etc/passwd")))).toBeNull();
  expect(await page.evaluate((p) => window.folioDesktop.adopt(p).catch(() => null), pdf)).toBeNull();
  expect(await page.evaluate((p) => window.folioDesktop.info(p), pdf)).toBeNull();
  for (const unknown of ["00000000-0000-0000-0000-000000000000", encodeURIComponent(pdf), "../files.json", "..%2f..%2ffiles.json", "%2e%2e/%2e%2e/window.json"]) {
    expect((await fetchIn(page, `/opened/${unknown}`)).text ?? "").not.toContain(token);
  }
  expect((await fetchIn(page, "/opened/00000000-0000-0000-0000-000000000000")).status).toBe(404);
  await page.evaluate((t) => window.folioDesktop.forget(t), token);
  expect((await fetchIn(page, at)).status).toBe(404);
  expect(tokensIn(folder)).toEqual([]);
  await app.close();
});

test("a chosen file gets a token", async () => {
  const folder = tempFolder();
  const pdf = writePdf(join(folder, "chosen.pdf"), [LINES]);
  const { app, page } = await launch(folder);
  await page.setInputFiles("#file", pdf);
  await documentReady(page, "chosen.pdf");
  await expect.poll(() => { try { return tokensIn(folder).map(([, p]) => p); } catch { return null; } }).toEqual([pdf]);
  await app.close();
});

test("the list of files is limited and survives damage", () => {
  const folder = tempFolder();
  const file = join(folder, "files.json");
  let n = 0;
  const make = () => `${String(n++).padStart(8, "0")}-0000-0000-0000-000000000000`;
  const pdfs = ["a", "b", "c", "d"].map((name) => writePdf(join(folder, `${name}.pdf`), [["x"]]));
  const tokens = new FileTokens(file, make, 3);
  const [a, b] = pdfs.map((pdf) => tokens.add(pdf));
  expect(tokens.path(a)).toBeNull(); // the oldest one made room
  expect(tokens.path(b)).toBe(pdfs[1]);
  expect(tokens.add(pdfs[1])).toBe(b);
  copyFileSync(pdfs[0], join(folder, "a.txt"));
  for (const bad of [join(folder, "a.txt"), join(folder, "missing.pdf"), folder, "b.pdf", ""]) expect(tokens.add(bad)).toBeNull();
  expect(new FileTokens(file, make).path(b)).toBe(pdfs[1]);
  expect(existsSync(`${file}.new`)).toBe(false);
  for (const damaged of ["{", "null", '{"a":1}', '[["short","/x.pdf"],[5,6]]']) {
    writeFileSync(file, damaged);
    expect(new FileTokens(file, make).paths.size).toBe(0);
  }
});

test("the page is locked down", async () => {
  const folder = tempFolder();
  const pdf = writePdf(join(folder, "links.pdf"), [LINES], ["https://example.com/path?q=1", "file:///etc/passwd", "javascript:document.title='hacked'"]);
  const { app, page } = await launch(folder, pdf);
  await documentReady(page, "links.pdf");
  await app.evaluate(({ dialog, shell }) => {
    globalThis.asked = [];
    globalThis.opened = [];
    dialog.showMessageBox = async (_win, options) => { globalThis.asked.push(options); return { response: globalThis.asked.length === 1 ? 1 : 0 }; };
    shell.openExternal = async (url) => { globalThis.opened.push(url); };
  });

  // No Node.js and nothing but the bridge.
  expect(await page.evaluate(() => [typeof require, typeof process, typeof module, typeof Buffer, typeof window.folio])).toEqual(Array(5).fill("undefined"));
  expect(await page.evaluate(() => Object.keys(window.folioDesktop).sort())).toEqual(["adopt", "forget", "hasFiles", "info", "onFlush", "onOpenFile"]);
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const { sandbox, contextIsolation, nodeIntegration, webSecurity } = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return { sandbox, contextIsolation, nodeIntegration, webSecurity };
  });
  expect(preferences).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });

  // No network, no files, no foreign scripts.
  for (const url of ["https://example.com/", "http://127.0.0.1:9/", "file:///etc/passwd", "app://other/index.html"]) expect((await fetchIn(page, url)).status).toBe("blocked");
  for (const url of ["/desktop/main.mjs", "/package.json", "/pdfjs/../../package.json", "/..%2fpackage.json", "/%2e%2e/package.json", "/..\\package.json", "/files.json%00"]) {
    expect((await fetchIn(page, `app://reader${url}`)).status, url).toBe(404);
  }
  expect((await fetchIn(page, "app://reader/main.js")).status).toBe(200);
  expect(await page.evaluate(() => fetch("/main.js", { method: "POST" }).then((r) => r.status))).toBe(404);
  // The same without the page's own policy in the way: the app itself blocks requests too.
  const direct = await app.evaluate(({ session }) => session.defaultSession.fetch("https://example.com/").then(() => "reached", (error) => error.message));
  expect(direct).toContain("ERR_BLOCKED_BY_CLIENT");
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.injected = true";
    document.body.append(script);
    const div = document.createElement("div");
    div.innerHTML = '<img src="data:," onerror="window.injected = true">';
    document.body.append(div);
  });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
  expect(await page.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "granted", () => "denied"))).toBe("denied");
  expect(await page.evaluate(() => navigator.clipboard.readText().then(() => "read", () => "denied"))).toBe("denied");

  // Web links ask first, everything else is ignored.
  await page.evaluate(() => { window.open("file:///etc/passwd"); });
  await page.waitForTimeout(300);
  expect(await app.evaluate(() => globalThis.asked.length)).toBe(0);
  const link = page.locator(".annotationLayer a[href]");
  await expect(link).toHaveCount(1);
  await link.click();
  await expect.poll(() => app.evaluate(() => globalThis.asked.length)).toBe(1);
  expect(await app.evaluate(() => globalThis.asked[0].detail)).toContain("https://example.com/path?q=1");
  expect(await app.evaluate(() => globalThis.opened)).toEqual([]);
  await link.click();
  await expect.poll(() => app.evaluate(() => globalThis.opened)).toEqual(["https://example.com/path?q=1"]);
  expect(app.windows()).toHaveLength(1);
  expect(await page.title()).not.toBe("hacked");

  // No navigation. Last, because Playwright keeps waiting for the page that never loads.
  await page.evaluate(() => { location.href = "https://example.com/"; });
  await page.waitForTimeout(500);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL())).toBe("app://reader/");
  await app.close();
});

test("damaged files are refused politely", async () => {
  const folder = tempFolder();
  const bad = join(folder, "bad.pdf");
  writeFileSync(bad, "not a pdf");
  const { app, page } = await launch(folder, bad);
  await expect(page.locator(".toast")).toHaveText("“bad.pdf” is not a PDF, or it is damaged.");
  await expect(page.locator("#home-screen")).toBeVisible();
  await app.close();
});

test("a locked PDF asks for its password, and its text is not kept", async () => {
  const folder = tempFolder();
  const pdf = await PDFDocument.create();
  pdf.addPage([400, 400]).drawText("Behind the lock", { x: 40, y: 300, font: await pdf.embedFont(StandardFonts.Helvetica) });
  pdf.encrypt({ userPassword: "open sesame", ownerPassword: "owner" });
  const path = join(folder, "locked.pdf");
  writeFileSync(path, await pdf.save());
  const { app, page } = await launch(folder, path);
  const field = page.locator("dialog input[type=password]");
  await field.fill("wrong");
  await page.keyboard.press("Enter");
  await expect(page.locator("dialog")).toContainText("did not work");
  await field.fill("open sesame");
  await page.keyboard.press("Enter");
  await documentReady(page, "locked.pdf");
  await expect(page.locator(".textLayer")).toContainText("Behind the lock");
  await page.waitForTimeout(500);
  const kept = await page.evaluate(() => new Promise((done) => {
    indexedDB.open("folio-max").onsuccess = ({ target }) => { target.result.transaction("kv").objectStore("kv").getAllKeys().onsuccess = (e) => done(e.target.result.map(([space]) => space)); };
  }));
  expect(kept).not.toContain("index");
  expect(kept).not.toContain("copies");
  await app.close();
});

test("the app itself contacts nobody", async () => {
  const contacted = [];
  const server = createServer((socket) => { socket.on("error", () => {}); socket.once("data", (data) => { contacted.push(data.toString("latin1").split("\r\n")[0]); socket.destroy(); }); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  useProxy(server.address().port);
  try {
    const folder = tempFolder();
    const { app, page } = await launch(folder, writePdf(join(folder, "quiet.pdf"), [LINES]));
    await documentReady(page, "quiet.pdf");
    await page.waitForTimeout(6000);
    await app.close();
    expect(contacted).toEqual([]);
  } finally { useProxy(0); server.close(); }
});

test("closing waits for a file that is still being saved", async () => {
  const folder = tempFolder();
  const { app, page } = await launch(folder);
  const saved = join(folder, "large.bin");
  const size = 150_000_000;
  await app.evaluate(({ session }, path) => session.defaultSession.on("will-download", (_event, item) => item.setSavePath(path)), saved);
  const started = app.evaluate(({ session, app: electron }) => new Promise((done) => session.defaultSession.once("will-download", () => { setImmediate(() => electron.quit()); done(); })));
  const closed = app.waitForEvent("close");
  await page.evaluate((bytes) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
    link.download = "large.bin";
    link.click();
  }, size);
  await started;
  await closed;
  expect(statSync(saved).size).toBe(size);
});
