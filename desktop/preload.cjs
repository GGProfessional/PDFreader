// The only connection between the page and the app: the app may tell the page to open a PDF.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("folioDesktop", {
  onOpenFile(open) {
    ipcRenderer.on("open-file", (_event, { url, name }) => open({ url, name }));
    ipcRenderer.send("page-ready");
  },
});
