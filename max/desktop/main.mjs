/*
 * Folio Max desktop app: one window around the reader page.
 *
 * PDFs are untrusted. The page that opens them runs in a sandbox without Node.js, cannot reach the network and
 * cannot navigate anywhere. It can read only the files of the app itself and PDFs that the person opened, each
 * through a random token; it never sees or names a path. See SECURITY.md.
 */
import { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, protocol, session, shell } from "electron";
import { randomUUID } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { FileTokens, saveJson } from "./files.mjs";
import { HEADERS, TYPES } from "./policy.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dist = (!app.isPackaged && process.env.FOLIO_DIST) || join(here, "../dist");
const ORIGIN = "app://reader";
const HOME = `${ORIGIN}/`;
// The page can ask for these files by name, and for nothing else.
const pages = new Map(JSON.parse(readFileSync(join(dist, "files.json"), "utf8")).map((name) => [name, join(dist, ...name.split("/"))]));

// What every start needs is read while the window is being made.
const early = new Map(["/index.html", "/warm.js", "/pdfjs/pdf.worker.min.mjs", "/pdfjs/pdf.renderer.min.mjs", "/main.css", "/main.js", ...[...readFileSync(pages.get("/index.html"), "utf8").matchAll(/modulepreload" href="([^"]+)"/g)].map(([, name]) => name)].filter((name) => pages.has(name)).map((name) => [name, readFile(pages.get(name))]));

let win = null;
let pageReady = false;
let cameWithFiles = false; // PDFs were waiting when the page started
let crashed = false; // the last page stopped working; its tabs must not come back, or it would stop again and again
let tokens;
const waiting = []; // PDFs to open once the page is ready
const saving = new Set(); // files being written to disk

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
app.enableSandbox();
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND"); // no name on the internet can be looked up, not even by Chromium itself
app.setAppUserModelId("app.folio.max");

/* ---------------------------------------------------------------- Opening PDFs */

const describe = (token) => {
  const path = tokens.path(token);
  if (!path) return null;
  try { const info = statSync(path); return info.isFile() ? { token, name: basename(path), size: info.size } : null; } catch { return null; }
};
function openPdf(path) {
  const token = tokens.add(path);
  if (!token) return;
  waiting.push(token);
  sendWaiting();
}
function sendWaiting() {
  if (!win || !pageReady) return;
  for (const token of waiting.splice(0)) { const info = describe(token); if (info) win.webContents.send("open-file", info); }
}
const openFromArguments = (args, folder) => args.filter((arg) => !arg.startsWith("-")).forEach((arg) => openPdf(resolve(folder, arg)));

/* ---------------------------------------------------------------- The page */

const refuse = (status, extra = {}) => new Response(null, { status, headers: { ...HEADERS, ...extra } });
async function serve(request) {
  const { host, pathname } = new URL(request.url);
  if (request.method !== "GET" || host !== "reader") return refuse(404);
  const opened = /^\/opened\/([\w-]{36})$/.exec(pathname);
  if (opened) return serveOpened(tokens.path(opened[1]), request.headers.get("range"));
  const name = pathname === "/" ? "/index.html" : pathname;
  const file = pages.get(name);
  if (!file) return refuse(404);
  return new Response(await (early.get(name) ?? readFile(file)), { headers: { ...HEADERS, "Content-Type": TYPES[extname(name)] ?? "application/octet-stream" } });
}
/** A PDF the person opened, whole or the part that is asked for. */
async function serveOpened(path, range) {
  if (!path) return refuse(404);
  let size;
  try { const info = await stat(path); if (!info.isFile()) return refuse(404); size = info.size; } catch { return refuse(404); }
  const headers = { ...HEADERS, "Content-Type": "application/pdf", "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  if (range === null) {
    const body = !size ? null : size < 3e7 ? await readFile(path) : Readable.toWeb(createReadStream(path, { highWaterMark: 2 ** 20 })); // in one piece is much faster
    return new Response(body, { headers: { ...headers, "Content-Length": String(body?.length ?? size) } });
  }
  const match = /^bytes=(\d{1,15})-(\d{1,15})?$/.exec(range);
  const start = match ? Number(match[1]) : NaN, end = match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!(start < size) || end < start) return refuse(416, { "Content-Range": `bytes */${size}` });
  return new Response(Readable.toWeb(createReadStream(path, { start, end, highWaterMark: 2 ** 20 })), { status: 206, headers: { ...headers, "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${size}` } });
}

function lockDown(ses) {
  // Chromium would otherwise fetch spelling dictionaries from Google, even with spelling off in the page.
  ses.setSpellCheckerEnabled(false);
  if (process.platform !== "darwin") ses.setSpellCheckerLanguages([]);
  ses.setCodeCachePath(join(app.getPath("userData"), "Compiled code"));
  ses.protocol.handle("app", serve);
  // Nothing in the window may use the network or read files by address.
  ses.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !["app:", "blob:", "data:"].includes(new URL(details.url).protocol) });
  });
  const allowed = new Set(["clipboard-sanitized-write", "persistent-storage", "fullscreen"]);
  ses.setPermissionRequestHandler((_contents, permission, done) => done(allowed.has(permission)));
  ses.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));
  ses.setDevicePermissionHandler(() => false);
  // Only files the page made itself (copies, notes, backups) can be saved; Electron asks where.
  ses.on("will-download", (event, item) => {
    if (!item.getURL().startsWith(`blob:${ORIGIN}/`)) return event.preventDefault();
    saving.add(item);
    item.once("done", () => { saving.delete(item); if (closing === "waiting" && !saving.size) finishClosing(); });
  });
}

/** Links in a PDF can point anywhere, so the person sees the real address before anything opens. */
let asking = false;
async function offerLink(address) {
  let url;
  try { url = new URL(address); } catch { return; }
  if (!["https:", "http:", "mailto:"].includes(url.protocol) || asking || !win) return;
  asking = true;
  try {
    const mail = url.protocol === "mailto:";
    const full = url.href.length > 400 ? `${url.href.slice(0, 300)} … (${url.href.length - 400} more characters) … ${url.href.slice(-100)}` : url.href;
    const { response } = await dialog.showMessageBox(win, {
      type: "question", buttons: ["Open", "Cancel"], defaultId: 1, cancelId: 1, noLink: true,
      message: mail ? "Write an email from this link?" : `Open ${url.host} in your browser?`,
      detail: `This file links to:\n${full}\n\nOnly open links you trust.`,
    });
    if (response === 0) await shell.openExternal(url.href);
  } catch (error) { console.error("The link could not be opened:", error); } finally { asking = false; }
}

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => { offerLink(url); return { action: "deny" }; });
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

/* ---------------------------------------------------------------- What the page may ask (see preload.cjs) */

const isPage = (event) => !!win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === HOME;
const answer = (channel, fn) => ipcMain.handle(channel, (event, value) => { if (!isPage(event)) throw new Error("Not allowed"); return fn(value); });
answer("adopt", (path) => (typeof path === "string" && path ? tokens.add(path) : null));
answer("info", (token) => { const info = describe(token); return info && { name: info.name, size: info.size }; });
answer("forget", (token) => tokens.remove(token));
answer("has-files", () => cameWithFiles || waiting.length > 0 || crashed);
ipcMain.on("page-ready", (event) => { if (!isPage(event)) return; pageReady = true; cameWithFiles = waiting.length > 0; sendWaiting(); });
ipcMain.on("flushed", (event) => { if (isPage(event)) flushed?.(); });

/* ---------------------------------------------------------------- The window */

const boundsFile = () => join(app.getPath("userData"), "window.json");
function savedBounds() {
  try {
    const { width, height, maximized } = JSON.parse(readFileSync(boundsFile(), "utf8"));
    if (width >= 400 && height >= 400 && width < 10000 && height < 10000) return { width, height, maximized: maximized === true };
  } catch { /* first start */ }
  return { width: 1360, height: 900, maximized: false };
}

/*
 * Closing: the page saves what is not on disk yet (at most 3 seconds), then files that are being written are finished
 * (at most 10 seconds), and only then the window goes.
 */
let closing = null; // null, "saving", "waiting" or "done"
let flushed = null;
async function beginClosing() {
  closing = "saving";
  if (pageReady) {
    await new Promise((done) => {
      flushed = done;
      setTimeout(done, 3000);
      win.webContents.send("flush");
    });
    flushed = null;
  }
  if (!win) return;
  closing = "waiting";
  if (!saving.size) return finishClosing();
  setTimeout(finishClosing, 10_000);
}
function finishClosing() {
  if (!win || closing === "done") return;
  closing = "done";
  saving.clear();
  win.close();
}

function createWindow() {
  const { width, height, maximized } = savedBounds();
  pageReady = false;
  closing = null;
  win = new BrowserWindow({
    width, height, minWidth: 480, minHeight: 400, show: false, title: "Folio Max",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#161616" : "#ecebe6",
    webPreferences: {
      preload: join(here, "preload.cjs"),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  });
  if (maximized) win.maximize();
  win.once("ready-to-show", () => win?.show());
  win.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  win.webContents.on("did-start-loading", () => { pageReady = false; });
  win.webContents.on("context-menu", (_event, { isEditable, editFlags, selectionText }) => {
    if (!isEditable && !selectionText.trim()) return;
    Menu.buildFromTemplate([
      ...(isEditable ? [{ role: "undo", enabled: editFlags.canUndo }, { type: "separator" }, { role: "cut", enabled: editFlags.canCut }] : []),
      { role: "copy", enabled: editFlags.canCopy },
      ...(isEditable ? [{ role: "paste", enabled: editFlags.canPaste }, { role: "selectAll" }] : []),
    ]).popup({ window: win });
  });
  win.webContents.on("render-process-gone", async (_event, { reason }) => {
    pageReady = false;
    crashed = true;
    flushed?.();
    if (reason === "clean-exit" || !win || closing) return;
    await dialog.showMessageBox(win, { type: "error", message: "The reader stopped working and will restart.", detail: "The PDF may be damaged or too large. Your notes and annotations are saved. The tabs that were open are not opened again, so that you can go on." });
    win?.loadURL(HOME);
  });
  win.on("blur", () => win.webContents.session.flushStorageData());
  win.on("close", (event) => {
    if (closing !== "done") {
      event.preventDefault();
      if (!closing) beginClosing();
      return;
    }
    win.webContents.session.flushStorageData();
    tokens.save();
    const size = win.getNormalBounds();
    try { saveJson(boundsFile(), { width: size.width, height: size.height, maximized: win.isMaximized() }); } catch { /* not important */ }
  });
  win.on("closed", () => { win = null; });
  win.loadURL(HOME);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, args, folder) => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
    openFromArguments(args.slice(1), folder);
  });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(() => {
    tokens = new FileTokens(join(app.getPath("userData"), "files.json"), randomUUID);
    lockDown(session.defaultSession);
    Menu.setApplicationMenu(null); // the page has its own menus and shortcuts
    openFromArguments(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd());
    createWindow();
  });
}
