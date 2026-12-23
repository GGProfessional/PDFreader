/* Getting files in and out. */
import { el } from "./dom.js";
import { toast } from "./ui.js";

/** A name that is safe for a file. Marks that turn the direction of text go, because they can hide the real ending ("fdp.exe" shown as "exe.pdf"). */
const clean = (name) => String(name).slice(0, 2000).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]+/g, " ").trim().replace(/^\.+|[. ]+$/g, "").replace(/^(.{140}).*?(.{0,40})$/s, "$1$2") || "Untitled";
/** Saves data as a file. The desktop app asks where. data: Blob, bytes or text. */
export function saveFile(data, name, type = "application/octet-stream") {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  el("a", { href: url, download: clean(name) }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
/** Lets the person choose files. Resolves with a list, empty if cancelled. */
export function pickFiles(accept = "", multiple = false) {
  return new Promise((resolve) => {
    const input = el("input", { type: "file", accept, multiple });
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}
export async function copyText(text, message = "Copied") {
  try { await navigator.clipboard.writeText(text); } catch {
    const field = el("textarea", { value: text, style: { position: "fixed", opacity: 0 } });
    (document.querySelector("dialog[open]") ?? document.body).append(field);
    field.select();
    document.execCommand("copy");
    field.remove();
  }
  if (message) toast(message);
}
export async function copyImage(canvas) {
  const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  toast("Picture copied");
}
/** "1-3, 8, 12-" -> [1, 2, 3, 8, 12, ...]; null if it does not make sense. "all" and "" mean every page; "odd" and "even" work too. */
export function parsePages(text, last) {
  const words = text.trim().toLowerCase();
  const every = Array.from({ length: last }, (_, i) => i + 1);
  if (!words || words === "all") return every;
  if (words === "odd" || words === "even") return every.filter((n) => n % 2 === (words === "odd" ? 1 : 0));
  const pages = new Set();
  for (const part of words.split(",").map((s) => s.trim()).filter(Boolean)) {
    const match = /^(\d+)(?:\s*([-–])\s*(\d+)?)?$/.exec(part);
    if (!match) return null;
    const from = +match[1], to = match[3] ? +match[3] : match[2] ? last : from;
    if (from < 1 || from > to || to > last) return null;
    for (let n = from; n <= to; n++) pages.add(n);
  }
  return pages.size ? [...pages].sort((a, b) => a - b) : null;
}
