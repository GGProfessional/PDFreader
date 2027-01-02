// The only connection between the page and the app. The page never gets a path, only tokens.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("folioDesktop", {
  /** The token of a File that the person chose or dropped, or null. A File made by a script has no path. */
  adopt(file) {
    let path = "";
    try { path = webUtils.getPathForFile(file); } catch { /* not a File */ }
    return path ? ipcRenderer.invoke("adopt", path) : Promise.resolve(null);
  },
  info: (token) => ipcRenderer.invoke("info", String(token)),
  forget: (token) => ipcRenderer.invoke("forget", String(token)),
  hasFiles: () => ipcRenderer.invoke("has-files"),
  onOpenFile(open) {
    ipcRenderer.on("open-file", (_event, { token, name, size }) => open({ token, name, size }));
    ipcRenderer.send("page-ready");
  },
  /** save() may take a moment; the window closes when it is done. */
  onFlush(save) {
    ipcRenderer.on("flush", async () => { try { await save(); } finally { ipcRenderer.send("flushed"); } });
  },
});
