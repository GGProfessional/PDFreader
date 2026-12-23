/* Counts how often each command ran, on this computer only. */
import { commands, db, debounce, emit, on, onFlush } from "../../core/api.js";

export const used = new Map();
const save = () => { if (dirty) { dirty = false; db.set("guide", "used", Object.fromEntries(used)).catch(() => { dirty = true; }); } };
const saveSoon = debounce(save, 800);
let dirty = false;
export const loaded = db.get("guide", "used").then((before) => {
  for (const [id, n] of Object.entries(before ?? {})) if (Number.isInteger(n) && n > 0) used.set(id, (used.get(id) ?? 0) + n);
}).catch(() => {});
export function startCounting() {
  on("command", ({ id }) => {
    used.set(id, (used.get(id) ?? 0) + 1);
    dirty = true;
    loaded.then(saveSoon);
    emit("guide-used", id);
  });
  onFlush(() => { loaded.then(save); });
}
export async function forgetUsed() { used.clear(); dirty = false; await db.delete("guide", "used"); }
export const untried = () => commands().filter(({ id }) => !used.has(id));
