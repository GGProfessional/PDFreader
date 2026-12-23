/* Themes: the colours of the app. The pages themselves are tinted by the reading feature. */
import { emit } from "./bus.js";
import { prefs } from "./store.js";

// name: [dark?, desk, bar, ink, mute, line, accent, text on accent]
export const THEMES = {
  Ink: [1, "#161616", "#1f1f1e", "#f0efe9", "#a3a29b", "#33332f", "#ffe45c", "#191800"],
  Paper: [0, "#ecebe6", "#fbfaf7", "#1c1b18", "#66645d", "#dbd9d1", "#ffd83a", "#1d1900"],
  Midnight: [1, "#0d1424", "#141d31", "#e4eaf7", "#92a0bd", "#26324c", "#8ab4ff", "#071228"],
  Forest: [1, "#111a15", "#18241d", "#e6efe6", "#94a698", "#2a3b30", "#9fdc7c", "#0d1d08"],
  Ember: [1, "#1c1210", "#281a17", "#f6e9e2", "#b59c92", "#432c26", "#ff9b62", "#2a0f02"],
  Grape: [1, "#17121f", "#211a2d", "#eee8f7", "#a598b8", "#372c49", "#cba6ff", "#1c0b33"],
  Sepia: [0, "#e5d8bd", "#f4ead4", "#3a2c18", "#786546", "#d3c2a0", "#b65c1c", "#fff6e6"],
  Mint: [0, "#dcebe4", "#f3faf6", "#14281f", "#547064", "#c4dbd0", "#138a5e", "#f2fff9"],
  Sky: [0, "#dde7f0", "#f5f9fc", "#152534", "#546a7d", "#c6d5e2", "#1767b3", "#f3f9ff"],
  Blossom: [0, "#f1dfe4", "#fdf5f7", "#35171f", "#825d68", "#e3c8cf", "#c22f5e", "#fff3f6"],
  Contrast: [1, "#000000", "#000000", "#ffffff", "#d6d6d6", "#8a8a8a", "#ffff00", "#000000"],
  Terminal: [1, "#050a05", "#0a120a", "#a9f5a9", "#64a864", "#1c3a1c", "#5bff5b", "#021202"],
};
export const themeName = () => prefs.get("theme", matchMedia("(prefers-color-scheme: dark)").matches ? "Ink" : "Paper");
export const isDark = () => !!THEMES[themeName()]?.[0];
export function setTheme(name) {
  if (!THEMES[name]) return;
  prefs.set("theme", name);
  applyTheme();
}
export function applyTheme() {
  const [dark, desk, bar, ink, mute, line, accent, onAccent] = THEMES[themeName()] ?? THEMES.Ink;
  const { style, dataset } = document.documentElement;
  dataset.theme = dark ? "dark" : "light";
  for (const [name, value] of Object.entries({ desk, bar, ink, mute, line, accent, "on-accent": onAccent })) style.setProperty(`--${name}`, value);
  emit("theme-change", themeName());
}
applyTheme();
