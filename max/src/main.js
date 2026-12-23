import "./styles/pdf.css";
import "./styles/app.css";
import * as api from "./core/api.js";
import { setDocumentCheck } from "./core/commands.js";
import { warmUp } from "./core/docs.js";
import { start } from "./core/desktop.js";
import { redraw } from "./core/shell.js";
import features from "virtual:features";

setDocumentCheck(() => !!api.app.tab);
warmUp();
// A feature that fails must not take the reader down with it.
for (const [name, feature] of features) { try { feature.setup?.(api); } catch (error) { console.error(`Feature "${name}" could not start:`, error); } }
if (!features.some(([name]) => name === "library")) api.$("home-screen").append(api.el("button", { className: "open-big", onclick: () => api.runCommand("open") }, api.el("strong", { textContent: "Open a PDF" }), api.el("span", { textContent: "Drop files anywhere, or click to choose them" })));
redraw();
start().finally(() => { document.documentElement.dataset.ready = "true"; api.emit("ready"); performance.mark("ready"); });
if (new URLSearchParams(location.search).has("debug") || !window.folioDesktop) window.folio = api; // for tests in a browser
