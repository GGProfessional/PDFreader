/* The small window where background sounds are mixed. The sounds go on when it is closed. */
import { app, el, iconButton, prefs, statusItem, emit } from "../../core/api.js";
import { NOISES, nowPlaying, setMusic, setNoise, setVolume, stopAll } from "./sound.js";

let box = null, status = null;
const levels = prefs.get("play-levels", {});
const text = () => app.doc?.index.pages.slice(0, 20).join(" ") || "Folio Max";
const apply = (name, level) => { if (name === "music") setMusic(level, text()); else setNoise(name, level); showStatus(); };
function showStatus() {
  status ??= statusItem({ id: "play-sound", title: "Background sounds", run: () => toggle(true) });
  const { noises, music } = nowPlaying();
  status.textContent = [music && "Lo-fi music", ...noises.map((name) => NOISES.find(([id]) => id === name)[1])].filter(Boolean).join(", ");
}
export function toggle(show = !box) {
  if (!show || box) { box?.remove(); box = null; return emit("state-change"); }
  const { noises, music } = nowPlaying(), on = new Set([...noises, ...(music ? ["music"] : [])]);
  const row = ([name, label]) => {
    const slider = el("input", { type: "range", min: 0, max: 1, step: 0.01, value: levels[name] ?? 0.6, "aria-label": `Volume of ${label}` });
    const check = el("input", { type: "checkbox", checked: on.has(name) });
    const update = () => { levels[name] = Number(slider.value); prefs.set("play-levels", levels); apply(name, check.checked ? levels[name] : 0); };
    check.onchange = update;
    slider.oninput = () => { if (!check.checked) check.checked = true; update(); };
    return el("div", { className: "play-mix-row" }, el("label", {}, check, label), slider);
  };
  const volume = el("input", { type: "range", min: 0, max: 1, step: 0.01, value: prefs.get("play-volume", 0.6), "aria-label": "Volume of everything", oninput: () => setVolume(Number(volume.value)) });
  box = el("section", { className: "play-mixer", role: "dialog", "aria-label": "Sounds" },
    el("header", {}, el("h2", { textContent: "Sounds" }), iconButton("close", "Close", () => toggle(false))),
    row(["music", "Lo-fi music"]), el("small", { textContent: app.doc ? "Every document has its own tune." : "Open a document to hear its own tune." }), ...NOISES.map(row),
    el("div", { className: "play-mix-row" }, el("span", { textContent: "Everything" }), volume),
    el("button", { className: "button", textContent: "Stop all sounds", onclick: () => { stopAll(); showStatus(); for (const check of box.querySelectorAll("[type=checkbox]")) check.checked = false; } }));
  box.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); toggle(false); } };
  document.body.append(box);
  box.querySelector("input").focus();
  emit("state-change");
}
