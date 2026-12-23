/* The saved things of this feature, checked every time they are read: they can come from a backup file. */
export const MACRO = "automate-macro-";

const text = (value, most = 200) => (typeof value === "string" ? value.slice(0, most) : "");
const number = (value, low, high, fallback) => (typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback);
const objects = (value, most) => (Array.isArray(value) ? value.slice(0, most).filter((item) => item && typeof item === "object" && !Array.isArray(item)) : []);
const isId = (value) => typeof value === "string" && /^[\w-]{1,60}$/.test(value);

export const ZOOMS = [["auto", "Automatic"], ["page-width", "Fit to width"], ["page-fit", "Fit to page"], ["page-actual", "Real size"], ["0.75", "75%"], ["1", "100%"], ["1.25", "125%"], ["1.5", "150%"], ["2", "200%"], ["3", "300%"]];

/* Steps of macros and rules:
 *   { type: "command", id, set: "" | "on" | "off" }, { type: "wait", seconds }, { type: "page", page } (0 is the last page), { type: "zoom", value } */
export const cleanActions = (value) => objects(value, 200).map((step) => {
  if (step.type === "command" && isId(step.id)) return { type: "command", id: step.id, set: ["on", "off"].includes(step.set) ? step.set : "" };
  if (step.type === "wait") return { type: "wait", seconds: number(step.seconds, 0, 600, 1) };
  if (step.type === "page") return { type: "page", page: Math.round(number(step.page, 0, 1e6, 1)) };
  if (step.type === "zoom" && ZOOMS.some(([id]) => id === step.value)) return { type: "zoom", value: step.value };
  return null;
}).filter(Boolean);
const once = (list) => { const ids = new Set(); return list.filter(({ id }) => !ids.has(id) && ids.add(id)); };
export const cleanMacros = (value) => once(objects(value, 200).filter((item) => isId(item.id)).map((item) => ({ id: item.id, title: text(item.title, 80).trim() || "Macro", keys: text(item.keys, 40), times: Math.round(number(item.times, 1, 999, 1)), steps: cleanActions(item.steps) })));
export const cleanRules = (value) => once(objects(value, 100).filter((item) => isId(item.id)).map((item) => ({
  id: item.id, title: text(item.title, 80).trim() || "Rule", on: item.on !== false, names: text(item.names), pages: Math.round(number(item.pages, 0, 1e6, 0)), first: item.first === true,
  tint: isId(item.tint) ? item.tint : "", layout: isId(item.layout) ? item.layout : "", zoom: ZOOMS.some(([id]) => id === item.zoom) ? item.zoom : "", steps: cleanActions(item.steps),
})));

/** Whether a name fits "invoice, *report 20??*": words separated by commas; * is anything, ? is one letter. Without them, the name has to contain the word. Empty fits all. */
export function nameFits(name, pattern) {
  const words = pattern.toLowerCase().split(",").map((word) => word.trim()).filter(Boolean);
  const full = name.toLowerCase(), bare = full.replace(/\.pdf$/, "");
  return !words.length || words.some((word) => (/[*?]/.test(word) ? glob(full, word) || glob(bare, word) : full.includes(word)));
}
function glob(name, word) { // goes back to the last * only, so it is quick for every pattern
  let n = 0, w = 0, star = -1, from = 0;
  while (n < name.length) {
    if (w < word.length && word[w] === "*") { star = w++; from = n; } else if (w < word.length && (word[w] === "?" || word[w] === name[n])) { n++; w++; } else if (star >= 0) { w = star + 1; n = ++from; } else return false;
  }
  while (word[w] === "*") w++;
  return w === word.length;
}
