/* Themes: the colours of the app. test/core.check.mjs checks that all text can be read well (contrast of at least 4.5 to 1). The pages themselves are tinted by the reading feature. */
import { emit } from "./bus.js";
import { prefs } from "./store.js";

// name: [dark?, desk, bar, ink, mute, line, accent, text on accent]
export const THEMES = {
  Ink: [1, "#161616", "#1f1f1e", "#f0efe9", "#abaaa3", "#33332f", "#ffe45c", "#191800"],
  Paper: [0, "#ecebe6", "#fbfaf7", "#1c1b18", "#605e57", "#dbd9d1", "#ffd83a", "#1d1900"],
  Midnight: [1, "#0d1424", "#141d31", "#e4eaf7", "#99a7c2", "#26324c", "#8ab4ff", "#071228"],
  Forest: [1, "#111a15", "#18241d", "#e6efe6", "#9fb0a3", "#2a3b30", "#9fdc7c", "#0d1d08"],
  Ember: [1, "#1c1210", "#281a17", "#f6e9e2", "#baa298", "#432c26", "#ff9b62", "#2a0f02"],
  Grape: [1, "#17121f", "#211a2d", "#eee8f7", "#aea2c0", "#372c49", "#cba6ff", "#1c0b33"],
  Sepia: [0, "#e5d8bd", "#f4ead4", "#3a2c18", "#655338", "#d3c2a0", "#934b17", "#fff6e6"],
  Mint: [0, "#dcebe4", "#f3faf6", "#14281f", "#486358", "#c4dbd0", "#107550", "#f2fff9"],
  Sky: [0, "#dde7f0", "#f5f9fc", "#152534", "#4a5f71", "#c6d5e2", "#1767b3", "#f3f9ff"],
  Blossom: [0, "#f1dfe4", "#fdf5f7", "#35171f", "#75515c", "#e3c8cf", "#b82d59", "#fff3f6"],
  Contrast: [1, "#000000", "#000000", "#ffffff", "#d6d6d6", "#8a8a8a", "#ffff00", "#000000"],
  Terminal: [1, "#050a05", "#0a120a", "#a9f5a9", "#64a864", "#1c3a1c", "#5bff5b", "#021202"],
};
const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
/** The contrast of two colours "#rrggbb": 1 (none) to 21 (black on white). */
export const contrast = (a, b) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };
export const themeName = () => { const usual = matchMedia("(prefers-color-scheme: dark)").matches ? "Ink" : "Paper", name = prefs.get("theme", usual); return Object.hasOwn(THEMES, name) ? name : usual; };
export const isDark = () => !!THEMES[themeName()]?.[0];
export function setTheme(name) {
  if (!Object.hasOwn(THEMES, name)) return;
  prefs.set("theme", name);
  applyTheme();
}
export function applyTheme() {
  const [dark, desk, bar, ink, mute, line, accent, onAccent] = THEMES[themeName()] ?? THEMES.Ink;
  const { style, dataset } = document.documentElement;
  dataset.theme = dark ? "dark" : "light";
  dataset.flat = desk === bar;
  dataset.deep = !dark && onAccent > "#8"; // a light theme with a dark accent: no text in ink on it
  for (const [name, value] of Object.entries({ desk, bar, ink, mute, line, accent, "on-accent": onAccent, focus: contrast(accent, bar) >= 3 && contrast(accent, desk) >= 3 ? accent : ink })) style.setProperty(`--${name}`, value);
  emit("theme-change", themeName());
}
applyTheme();
