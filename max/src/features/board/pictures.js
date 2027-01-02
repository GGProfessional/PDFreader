/* The pictures of a board as bitmaps: a small one for the overview, the sharp one only while it is seen up close. */
import { imageBlob } from "./model.js";

const SMALL = 240, SHARP = 40, AT_ONCE = 4;
export function pictures(ready) {
  const all = new Map(); // id -> { small, sharp, used, bad }
  let queue = [], busy = 0, clock = 0, closed = false;
  async function fetchOne(id, sharp) {
    const entry = all.get(id);
    try {
      const blob = await imageBlob(id);
      if (!blob) { entry.bad = true; return; }
      const made = await createImageBitmap(blob, sharp ? {} : { resizeWidth: SMALL, resizeQuality: "medium" });
      if (closed) return made.close();
      entry[sharp ? "sharp" : "small"] = made;
      if (sharp) { const old = [...all.values()].filter((e) => e.sharp).sort((a, b) => a.used - b.used); for (const e of old.slice(0, Math.max(0, old.length - SHARP))) if (e.used < clock) { e.sharp.close(); e.sharp = null; } }
      ready();
    } catch (error) { console.warn("A picture on the board could not be read:", error); entry.bad = true; }
  }
  const next = () => {
    while (busy < AT_ONCE && queue.length) {
      const [id, sharp] = queue.pop(); // the newest wish first: that is what is on screen now
      const entry = all.get(id), key = sharp ? "wantSharp" : "wantSmall";
      if (sharp && entry.used < clock - 2) { entry[key] = false; continue; } // it has left the screen
      busy++;
      fetchOne(id, sharp).finally(() => { busy--; entry[key] = false; next(); });
    }
  };
  return {
    frame() { clock++; },
    /** The best picture that is there now. A better one is fetched if `pixels` asks for it. */
    get(id, pixels) {
      let entry = all.get(id);
      if (!entry) all.set(id, entry = {});
      entry.used = clock;
      const sharp = pixels > SMALL * 1.3, key = sharp ? "wantSharp" : "wantSmall";
      if (!entry.bad && !entry[key] && !(sharp ? entry.sharp : entry.small ?? entry.sharp)) { entry[key] = true; queue.push([id, sharp]); if (queue.length > 400) for (const [old, was] of queue.splice(0, 100)) all.get(old)[was ? "wantSharp" : "wantSmall"] = false; next(); }
      return (sharp ? entry.sharp : entry.small) ?? entry.sharp ?? entry.small ?? null;
    },
    close() { closed = true; queue = []; for (const e of all.values()) { e.small?.close(); e.sharp?.close(); } all.clear(); },
  };
}
