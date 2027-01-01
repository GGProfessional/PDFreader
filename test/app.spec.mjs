import { createServer } from "node:net";
import { expect, test } from "@playwright/test";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pickVersion } from "../desktop/releases.mjs";
import { documentReady, launch, selectLines, tempFolder, writePdf, useProxy } from "./helpers.mjs";

const LINES = ["The harbour was quiet before the storm.", "A lantern moved along the old stone wall.", "Nobody saw who carried it."];

test("opens a PDF from the file manager, searches and remembers highlights and notes", async () => {
  const folder = tempFolder();
  const pdf = writePdf(join(folder, "Story (1) é.pdf"), [LINES, ["Second page with another lantern."]]);
  let { app, page } = await launch(folder, pdf);
  await documentReady(page, "Story (1) é.pdf");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("lantern");
  await expect(page.locator("#find-count")).toHaveText("1 of 2");
  await page.keyboard.press("Escape");

  await selectLines(page, 1);
  await expect(page.locator("#pop .color")).toHaveCount(4);
  await page.locator("#pop").getByLabel("Highlight in green").click(); // one click, and the toolbar is gone
  await expect(page.locator(".marks i.green")).toHaveCount(1);
  await expect(page.locator("#pop")).toBeHidden();
  await selectLines(page, 2);
  await page.keyboard.press("h"); // the key repeats the last colour
  await expect(page.locator(".marks i.green")).toHaveCount(2);
  await expect(page.locator("#pop")).toBeHidden();

  const mark = await page.locator(".marks i").first().boundingBox(); // a click on a highlight still edits it
  await page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await page.locator("#pop").getByLabel("Make it pink").click();
  await expect(page.locator(".marks i.pink")).toHaveCount(1);
  await page.locator("#pop button", { hasText: "Add to notes" }).click();
  await expect(page.locator("#notes-text")).toHaveValue(/A lantern moved along the old stone wall\.”\n\(Story \(1\) é, page 1\)/);
  await page.locator("#note-add").click();
  await page.locator("#notes-text").fill("Second tab");
  await app.close();

  ({ app, page } = await launch(folder));
  await expect(page.locator("#note-tabs [role=tab]")).toHaveCount(2);
  await expect(page.locator("#notes-text")).toHaveValue("Second tab");
  await page.locator(".recent").click();
  await documentReady(page, "Story (1) é.pdf");
  await expect(page.locator(".marks i.pink")).toHaveCount(1);
  await expect(page.locator(".marks i.green")).toHaveCount(1);
  await app.close();
});

test("a second start hands its file to the open window", async () => {
  const folder = tempFolder();
  const { app, page } = await launch(folder);
  const pdf = writePdf(join(folder, "later.pdf"), [LINES]);
  await app.evaluate(({ app: electron }, [file, cwd]) => electron.emit("second-instance", {}, ["folio", "--flag", file], cwd), ["later.pdf", folder]);
  await documentReady(page, "later.pdf");
  await app.evaluate(({ app: electron }, file) => electron.emit("second-instance", {}, ["folio", file], "/"), `${pdf}.txt`);
  await expect(page.locator("#doc-name")).toHaveText("later.pdf");
  await app.close();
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

  // No Node.js and nothing but the two bridge functions.
  expect(await page.evaluate(() => [typeof require, typeof process, typeof module, typeof Buffer])).toEqual(["undefined", "undefined", "undefined", "undefined"]);
  expect(await page.evaluate(() => Object.keys(window.folioDesktop))).toEqual(["onOpenFile", "onUpdateReady"]);
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const { sandbox, contextIsolation, nodeIntegration, webSecurity } = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return { sandbox, contextIsolation, nodeIntegration, webSecurity };
  });
  expect(preferences).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });

  // No network, no files, no foreign scripts.
  const reach = (url) => page.evaluate((u) => fetch(u).then((r) => (r.ok ? "reached" : `status ${r.status}`), () => "blocked"), url);
  expect(await reach("https://example.com/")).toBe("blocked");
  expect(await reach("file:///etc/passwd")).toBe("blocked");
  expect(await reach("app://reader/desktop/main.mjs")).toBe("status 404");
  expect(await reach("app://reader/opened/00000000-0000-0000-0000-000000000000")).toBe("status 404");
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

  // Web links ask first, everything else is ignored.
  await page.evaluate(() => { window.open("file:///etc/passwd"); });
  await page.waitForTimeout(300);
  expect(await app.evaluate(() => globalThis.asked.length)).toBe(0);
  await expect(page.locator(".annotationLayer a[href]")).toHaveCount(1);
  await page.locator(".annotationLayer a[href]").click();
  await expect.poll(() => app.evaluate(() => globalThis.asked.length)).toBe(1);
  expect(await app.evaluate(() => globalThis.asked[0].detail)).toContain("https://example.com/path?q=1");
  expect(await app.evaluate(() => globalThis.opened)).toEqual([]);
  await page.locator(".annotationLayer a[href]").click();
  await expect.poll(() => app.evaluate(() => globalThis.opened)).toEqual(["https://example.com/path?q=1"]);
  expect(app.windows()).toHaveLength(1);
  expect(await page.title()).not.toBe("hacked");

  // No navigation. Last, because Playwright keeps waiting for the page that never loads.
  await page.evaluate(() => { location.href = "https://example.com/"; });
  await page.waitForTimeout(500);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL())).toBe("app://reader/");
  await app.close();
});

test("a backup moves notes and highlights, and a bad one changes nothing", async () => {
  const folder = tempFolder();
  const pdf = writePdf(join(folder, "a.pdf"), [LINES]);
  let { app, page } = await launch(folder, pdf);
  await documentReady(page, "a.pdf");
  await selectLines(page, 0, 1);
  await page.keyboard.press("h");
  await page.keyboard.press("n");
  await page.locator("#notes-text").fill("Carry me over");
  const saved = join(folder, "backup.json");
  await app.evaluate(({ session }, path) => session.defaultSession.on("will-download", (_event, item) => item.setSavePath(path)), saved);
  await page.locator("#btn-more").click();
  await page.locator("#menu button", { hasText: "Back up" }).click();
  await expect.poll(() => { try { return JSON.parse(readFileSync(saved, "utf8")).notes[0].text; } catch { return null; } }).toBe("Carry me over");
  await app.close(); // straight away: closing must not lose a file that is still being saved

  ({ app, page } = await launch(tempFolder(), pdf));
  await documentReady(page, "a.pdf");
  await page.locator("#btn-notes").click();
  await page.locator("#notes-text").fill("Already here");
  const restore = (text) => page.setInputFiles("#backup-file", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(text) });
  const contents = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([key]) => /note-tabs/.test(key))));

  const before = await contents();
  for (const bad of ["not json", "null", "[]", '{"app":"folio","version":2}', '{"app":"other","version":1}']) {
    await restore(bad);
    await expect(page.locator("#toast")).toHaveText("This is not a Folio backup.");
  }
  await restore(JSON.stringify({
    app: "folio", version: 1, notes: [null, 5, { id: "../x", text: "bad id" }, { id: "empty", text: 7 }],
    documents: { "../../evil": { highlights: [] }, abc: { marks: [{ page: -1 }], highlights: [{ id: "h", parts: [{ page: 1, rects: [[0, 1, "x", 2]] }] }] } },
  }));
  await expect(page.locator("#toast")).toHaveText("Everything in this backup is already here.");
  expect(await contents()).toBe(before);

  await restore(readFileSync(saved, "utf8"));
  await expect(page.locator("#toast")).toHaveText("Restored 1 note and 1 highlight");
  await expect(page.locator("#note-tabs [role=tab]")).toHaveText(["Already here", "Carry me over"]);
  await expect(page.locator(".marks i")).toHaveCount(2);
  await restore(readFileSync(saved, "utf8"));
  await expect(page.locator("#toast")).toHaveText("Everything in this backup is already here.");
  await expect(page.locator("#note-tabs [role=tab]")).toHaveCount(2);

  // Text in a backup is only ever text.
  await restore(JSON.stringify({ app: "folio", version: 1, notes: [{ id: "html", title: "<img src=x onerror=alert(1)>", text: "<b>x</b>" }], documents: {} }));
  await expect(page.locator("#note-tabs [role=tab]")).toHaveCount(3);
  await expect(page.locator("#note-tabs img")).toHaveCount(0);
  await app.close();
});

test("damaged files are refused politely", async () => {
  const folder = tempFolder();
  const bad = join(folder, "bad.pdf");
  writeFileSync(bad, "not a pdf");
  const { app, page } = await launch(folder, bad);
  await expect(page.locator("#toast")).toHaveText("“bad.pdf” is not a PDF, or it is damaged.");
  await expect(page.locator("#welcome-open")).toBeVisible();
  await app.close();
});

test("the reader itself contacts nobody", async () => {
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

test("an update is chosen from the right releases and announced", async () => {
  const { app, page } = await launch(tempFolder());
  const release = (tag, more = {}) => ({
    tag_name: tag, draft: false, prerelease: false,
    assets: ["latest.yml", `Folio-Setup-${tag.slice(1)}.exe`].map((name) => ({ name, state: "uploaded" })), ...more,
  });
  const pick = (...releases) => pickVersion(releases, "1.9.0");
  expect(pick(release("v1.9.1"), release("v1.10.0"), release("v1.9.2"))).toBe("1.10.0");
  expect(pick(release("v1.9.0"), release("v1.8.9"), release("v0.99.99"))).toBe(null);
  // Another app in the same repository, unfinished releases and odd tags.
  expect(pick(release("max-v9.0.0"), release("v9.0.0", { draft: true }), release("v9.0.0", { prerelease: true }), release("v9.0.0", { assets: [] }),
    release("v9.0.0", { assets: [{ name: "latest.yml", state: "uploaded" }, { name: "Folio-Setup-9.0.0.exe", state: "starter" }] }), release("v9.0"), release("v9.0.0/../x"))).toBe(null);

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("update-ready", "9.9.9"));
  await expect(page.locator("#toast")).toHaveText("Folio 9.9.9 is ready. It installs when you close the app.");
  await app.close();
});
