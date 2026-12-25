// One sandboxed window. The page is served from the app's own files and cannot use the network.
import { app, BrowserWindow, Menu, protocol, session } from "electron";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "app");
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.enableSandbox();
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.setAppUserModelId("app.pdftotext");

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
});

app.whenReady().then(() => {
  const ses = session.defaultSession;
  ses.setSpellCheckerEnabled(false);
  ses.protocol.handle("app", async (request) => {
    const { host, pathname } = new URL(request.url);
    const file = resolve(root, "." + decodeURIComponent(pathname === "/" ? "/index.html" : pathname));
    if (host !== "text" || !file.startsWith(root + sep)) return new Response("Not found", { status: 404 });
    try {
      return new Response(await readFile(file), { headers: { "Content-Type": types[extname(file)] ?? "application/octet-stream" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  ses.webRequest.onBeforeRequest((details, done) => done({ cancel: !["app:", "blob:", "data:"].includes(new URL(details.url).protocol) }));
  ses.setPermissionRequestHandler((_c, permission, done) => done(permission === "clipboard-sanitized-write"));
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1100, height: 780, minWidth: 420, minHeight: 500, backgroundColor: "#0c0c0d", title: "PDF to text",
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged },
  });
  win.loadURL("app://text/");
});
app.on("window-all-closed", () => app.quit());
