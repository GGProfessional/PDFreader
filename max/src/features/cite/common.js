/* Small things that the windows of this feature share. */
import { el, getSetting, prefs, saveFile } from "../../core/api.js";
import { toBibtex, toCsl, toRis } from "./formats.js";
import { html, pieces, plain, STYLES } from "./styles.js";

export const styleNow = () => { const style = getSetting("cite-style"); return STYLES.some(([id]) => id === style) ? style : "apa"; };
export const setStyle = (style) => prefs.set("cite-style", style);
export const capitalsNow = () => prefs.get("cite-capitals", false) === true;
/** A reference as nodes, with its italics. */
export const shown = (text) => pieces(text).map(([part, italic]) => (italic ? el("i", { textContent: part }) : part));
/** Copies references with their italics for word processors, and as plain text for everything else. */
export async function copyRich(list) {
  const text = list.map(plain).join("\n\n"), markup = list.map((part) => (list.length > 1 ? `<p>${html(part)}</p>` : html(part))).join("\n");
  try { await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([markup], { type: "text/html" }) })]); } catch { await navigator.clipboard.writeText(text); }
}
export const FILES = [["bib", "BibTeX (.bib)", "application/x-bibtex", toBibtex], ["ris", "RIS (.ris)", "application/x-research-info-systems", toRis], ["json", "CSL-JSON (.json)", "application/json", toCsl]];
export function exportAs(kind, items, name) { const [, , type, make] = FILES.find(([id]) => id === kind); saveFile(make(items), `${name}.${kind}`, type); }
export const styleSelect = (onchange) => el("select", { "aria-label": "Style", onchange: (e) => { setStyle(e.target.value); onchange(); } }, ...STYLES.map(([id, name]) => el("option", { value: id, textContent: name, selected: id === styleNow() })));
export const capitalsBox = (onchange) => el("label", { className: "cite-check", title: "APA, Harvard, IEEE and Vancouver write titles like a sentence, MLA and Chicago Like This. Check the names in titles afterwards." }, el("input", { type: "checkbox", checked: capitalsNow(), onchange: (e) => { prefs.set("cite-capitals", e.target.checked); onchange(); } }), "Change the capitals of titles to suit the style");
