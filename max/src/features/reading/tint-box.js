/* The window for custom page colours. Everything changes at once, on the real pages. */
import { dialog, el, prefs } from "../../core/api.js";
import { applyTint, customTint, setTint, tintName, TINTS } from "./view.js";

export function open() {
  const save = (change) => { prefs.set("reading-tint-custom", { ...customTint(), ...change }); applyTint(); };
  const names = el("div", { className: "seg" });
  const draw = () => names.replaceChildren(...Object.keys(TINTS).map((name) => el("button", { type: "button", textContent: name, "aria-pressed": tintName() === name, onclick: () => { setTint(name); draw(); } })));
  draw();
  const now = customTint();
  const colour = (label, key) => el("label", { className: "field color" }, el("span", { className: "label", textContent: label }), el("input", { type: "color", value: now[key], oninput: (e) => { save({ [key]: e.target.value }); if (tintName() !== "Custom") { setTint("Custom"); draw(); } } }));
  const slider = (label, key, min, max) => {
    const output = el("output", { textContent: `${Math.round(now[key] * 100)}%` });
    const input = el("input", { type: "range", min, max, step: 0.05, value: now[key], oninput: () => { save({ [key]: Number(input.value) }); output.textContent = `${Math.round(input.value * 100)}%`; } });
    input.value = now[key];
    return el("label", { className: "field range" }, el("span", { className: "label", textContent: label }), input, output);
  };
  return dialog({ title: "Page colour", className: "rd-tint-box", body: [names, colour("Paper (custom)", "paper"), colour("Text (custom)", "ink"), slider("Contrast", "contrast", 0.5, 2), slider("Brightness", "brightness", 0.4, 1.4)],
    actions: [["Reset", () => { save({ contrast: 1, brightness: 1 }); setTint("Original"); return true; }], ["Done", true, { primary: true }]] });
}
