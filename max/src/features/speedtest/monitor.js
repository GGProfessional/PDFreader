/* The live display in the status bar. While it is off it does nothing at all. */
import { found, on, statusItem, runCommand } from "../../core/api.js";

let node = null, frame = 0, count = 0, since = 0;
const parts = { fps: "", memory: "", search: "" };
const draw = () => { node.textContent = [parts.fps, parts.memory, parts.search].filter(Boolean).join(" · "); };
export const milliseconds = (ms) => (ms < 0.1 ? "under 0.1 ms" : ms < 10 ? `${ms.toFixed(1)} ms` : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
function tick(time) {
  frame = requestAnimationFrame(tick);
  if (!since) { since = time; count = 0; return; }
  count++;
  if (time - since < 1000) return;
  parts.fps = `${Math.round((count * 1000) / (time - since))} frames a second`;
  const used = performance.memory?.usedJSHeapSize; // not in every browser
  parts.memory = used ? `${Math.round(used / 1e6)} MB` : "";
  since = time;
  count = 0;
  draw();
}
export function monitor(active) {
  cancelAnimationFrame(frame);
  frame = 0;
  since = 0;
  if (active) {
    node ??= statusItem({ id: "speedtest", title: "Speed right now: frames a second, memory used by the window, time of the last search. Click for the speed test.", run: () => runCommand("speedtest") });
    parts.search = found.query ? `last search ${milliseconds(found.ms)}` : "";
    frame = requestAnimationFrame(tick);
  } else if (node) node.textContent = "";
}
on("find-change", ({ query, ms }) => { if (!frame) return; parts.search = query ? `last search ${milliseconds(ms)}` : ""; draw(); });
document.addEventListener("visibilitychange", () => { since = 0; });
