/*
 * Folio desktop app: one window around the reader page.
 *
 * PDFs are untrusted. The page that opens them runs in a sandbox without Node.js, cannot reach the
 * network, cannot navigate anywhere, and can ask this process for one thing only: a PDF that the
 * person opened from their file manager. Updates run apart from it, in updates.mjs. See SECURITY.md.
 */
import { app, BrowserWindow, Menu, dialog, ipcMain, protocol, session, shell } from "electron";
import { randomUUID } from "node:crypto";
import { createReadStream, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { startUpdates } from "./updates.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const HOME = "app://reader/";

let win = null;
let pageReady = false;
const waiting = []; // PDFs to open once the page is ready
const saving = new Set(); // files being written to disk
let closeAfterSaving = false;
const tickets = new Map(); // one-time address -> path of a PDF the person opened

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.enableSandbox();
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.setAppUserModelId("app.folio.reader");

/* ---------------------------------------------------------------- Opening PDFs */

function openPdf(path) {
  try { if (!/\.pdf$/i.test(path) || !statSync(path).isFile()) return; } catch { return; }
  waiting.push(path);
  sendWaiting();
}
function sendWaiting() {
  if (!win || !pageReady) return;
  // The reader shows one document at a time, so only the last one matters.
  const path = waiting.pop();
  waiting.length = 0;
  if (!path) return;
  const ticket = randomUUID();
  tickets.clear();
  tickets.set(ticket, path);
  win.webContents.send("open-file", { url: `${HOME}opened/${ticket}`, name: basename(path) });
}
const openFromArguments = (args, folder) => args.filter((arg) => !arg.startsWith("-")).forEach((arg) => openPdf(resolve(folder, arg)));

/* ---------------------------------------------------------------- The page */

function servePage(request) {
  const headers = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "frame-ancestors 'none'" };
  const { host, pathname } = new URL(request.url);
  if (request.method === "GET" && host === "reader") {
    if (pathname === "/") {
      return new Response(readFileSync(join(here, "../dist/pdf-reader.html")), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
    }
    const ticket = /^\/opened\/([\w-]{36})$/.exec(pathname)?.[1];
    const path = tickets.get(ticket);
    if (path) {
      tickets.delete(ticket);
      return new Response(Readable.toWeb(createReadStream(path)), { headers: { ...headers, "Content-Type": "application/pdf" } });
    }
  }
  return new Response("Not found", { status: 404, headers });
}

function lockDown(ses) {
  // Chromium would otherwise fetch spelling dictionaries from Google, even with spelling off in the page.
  ses.setSpellCheckerEnabled(false);
  if (process.platform !== "darwin") ses.setSpellCheckerLanguages([]);
  ses.protocol.handle("app", servePage);
  // Nothing in the window may use the network or read files by address.
  ses.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !["app:", "blob:", "data:"].includes(new URL(details.url).protocol) });
  });
  const allowed = new Set(["clipboard-sanitized-write", "persistent-storage"]);
  ses.setPermissionRequestHandler((_contents, permission, done) => done(allowed.has(permission)));
  ses.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));
  ses.setDevicePermissionHandler(() => false);
  // Only files the page made itself (copies, notes, backups) can be saved; Electron asks where.
  ses.on("will-download", (event, item) => {
    if (!item.getURL().startsWith(`blob:${HOME.slice(0, -1)}`)) return event.preventDefault();
    saving.add(item);
    item.once("done", () => { saving.delete(item); if (closeAfterSaving && !saving.size) win?.close(); });
  });
}

/** Links in a PDF can point anywhere, so the person sees the real address before anything opens. */
let asking = false;
async function offerLink(address) {
  let url;
  try { url = new URL(address); } catch { return; }
  if (!["https:", "http:", "mailto:"].includes(url.protocol) || asking) return;
  asking = true;
  try {
    const mail = url.protocol === "mailto:";
    const full = url.href.length > 400 ? `${url.href.slice(0, 400)}…` : url.href;
    const { response } = await dialog.showMessageBox(win, {
      type: "question", buttons: ["Open", "Cancel"], defaultId: 1, cancelId: 1, noLink: true,
      message: mail ? "Write an email from this link?" : `Open ${url.host} in your browser?`,
      detail: `This document links to:\n${full}\n\nOnly open links you trust.`,
    });
    if (response === 0) await shell.openExternal(url.href);
  } finally { asking = false; }
}

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => { offerLink(url); return { action: "deny" }; });
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

/* ---------------------------------------------------------------- The window */

const boundsFile = () => join(app.getPath("userData"), "window.json");
function savedBounds() {
  try {
    const { width, height, maximized } = JSON.parse(readFileSync(boundsFile(), "utf8"));
    if (width >= 400 && height >= 400 && width < 10000 && height < 10000) return { width, height, maximized: maximized === true };
  } catch { /* first start */ }
  return { width: 1280, height: 860, maximized: false };
}

function createWindow() {
  const { width, height, maximized } = savedBounds();
  pageReady = false;
  win = new BrowserWindow({
    width, height, minWidth: 400, minHeight: 400, show: false, title: "Folio",
    webPreferences: {
      preload: join(here, "preload.cjs"),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  });
  if (maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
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
    if (reason === "clean-exit" || !win) return;
    await dialog.showMessageBox(win, { type: "error", message: "The reader stopped working and will restart.", detail: "The PDF may be damaged or too large. Your notes and highlights are saved." });
    win?.loadURL(HOME);
  });
  win.on("blur", () => win.webContents.session.flushStorageData());
  win.on("close", (event) => {
    // Quitting cancels an unfinished save and deletes the file, so let it finish. Not forever, though.
    if (saving.size && !closeAfterSaving) {
      event.preventDefault();
      closeAfterSaving = true;
      setTimeout(() => { saving.clear(); win?.close(); }, 10_000);
      return;
    }
    if (saving.size) return event.preventDefault();
    win.webContents.session.flushStorageData();
    const size = win.getNormalBounds();
    try { writeFileSync(boundsFile(), JSON.stringify({ width: size.width, height: size.height, maximized: win.isMaximized() })); } catch { /* not important */ }
  });
  win.on("closed", () => { win = null; closeAfterSaving = false; });
  win.loadURL(HOME);
}

ipcMain.on("page-ready", (event) => {
  if (event.sender !== win?.webContents || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== HOME) return;
  pageReady = true;
  sendWaiting();
});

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
    lockDown(session.defaultSession);
    Menu.setApplicationMenu(null); // the page has its own menus and shortcuts
    openFromArguments(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd());
    createWindow();
    startUpdates((version) => win?.webContents.send("update-ready", version));
  });
}
