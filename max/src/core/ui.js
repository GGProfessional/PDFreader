/* Messages, menus, dialogs and full-screen overlays. */
import { $, clamp, el, icon, iconButton } from "./dom.js";

/** Shows a short message. toast("Deleted", { undo: () => ... }) or { action: ["Open", fn] }. */
export function toast(message, { undo, action = undo && ["Undo", undo], ms = action ? 7000 : 3800 } = {}) {
  const node = el("div", { className: "toast" }, el("span", {}, message), action && el("button", { textContent: action[0], onclick: () => { close(); action[1](); } }));
  const close = () => { node.classList.remove("show"); setTimeout(() => node.remove(), 200); };
  const box = $("toasts");
  while (box.children.length > 2) box.firstChild.remove();
  box.append(node);
  requestAnimationFrame(() => node.classList.add("show"));
  setTimeout(close, ms);
  return close;
}

/* ---- Menus: openMenu(ownerElementOrPoint, [["Label", action, "hint", checked], null, ...]) */
let owner = null;
export function closeMenu(refocus) {
  if (!owner) return false;
  $("menu").hidden = true;
  owner.setAttribute?.("aria-expanded", "false");
  if (refocus) owner.focus?.();
  owner = null;
  return true;
}
export function openMenu(from, items) {
  if (owner && owner === from) return closeMenu(true);
  closeMenu();
  owner = from;
  from.setAttribute?.("aria-expanded", "true");
  const menu = $("menu");
  menu.replaceChildren(...items.filter((item) => item !== undefined && item !== false).map((item) => {
    if (!item) return el("hr");
    const [label, action, hint = "", checked] = item;
    return el("button", { role: checked === undefined ? "menuitem" : "menuitemcheckbox", "aria-checked": checked, onclick: () => { closeMenu(true); action(); } }, el("span", {}, label), el("kbd", { textContent: hint }));
  }));
  menu.hidden = false;
  const box = from.getBoundingClientRect?.() ?? { left: from.x, top: from.y, bottom: from.y - 6 };
  const below = box.bottom + 6;
  menu.style.top = `${below + menu.offsetHeight > innerHeight - 8 ? Math.max(8, box.top - menu.offsetHeight - 6) : below}px`;
  menu.style.left = `${clamp(box.left, 8, innerWidth - menu.offsetWidth - 8)}px`;
  menu.querySelector("button")?.focus();
}
$("menu").onkeydown = (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (e.key === "Escape") { e.stopPropagation(); return closeMenu(true); }
  if (!step) return;
  e.preventDefault();
  e.stopPropagation();
  const buttons = [...$("menu").querySelectorAll("button")];
  buttons.at((buttons.indexOf(document.activeElement) + step) % buttons.length).focus();
};
addEventListener("pointerdown", (e) => { if (owner && !$("menu").contains(e.target) && !owner.contains?.(e.target)) closeMenu(); }, true);

/* ---- Dialogs */
/**
 * dialog({ title, body, actions, wide, className }) opens a window and resolves with the value of the chosen action, or null if closed.
 *   body     a node, a list of nodes, or a function (close) => node(s)
 *   actions  [["Cancel"], ["Delete", value, { primary, danger, before }]]. A function as value is called to make the result;
 *            if it returns undefined, the window stays open (for example because a field is not valid).
 */
export function dialog({ title, body = [], actions = [["Close"]], wide = false, className = "" }) {
  return new Promise((resolve) => {
    let result = null;
    const node = el("dialog", { className: `${wide ? "wide " : ""}${className}`, "aria-label": title });
    const close = (value = null) => { result = value; node.close(); };
    const content = typeof body === "function" ? body(close) : body;
    const form = el("form", { method: "dialog", noValidate: true }, el("header", {}, el("h2", { textContent: title }), iconButton("close", "Close", () => close(), { type: "button" })),
      el("div", { className: "content" }, ...[content].flat()),
      actions.length && el("footer", {}, ...actions.map(([label, value = null, options = {}]) => {
        const button = el("button", { type: options.primary ? "submit" : "button", className: options.primary ? "primary" : options.danger ? "danger" : "", textContent: label });
        button.onclick = async (e) => {
          e.preventDefault();
          if (typeof value !== "function") return close(value);
          button.disabled = true;
          try { const made = await value(); if (made !== undefined) close(made); } finally { button.disabled = false; }
        };
        return button;
      })));
    form.onsubmit = (e) => { e.preventDefault(); form.querySelector("footer .primary")?.click(); };
    node.append(form);
    node.onclose = () => { node.remove(); resolve(result); };
    node.addEventListener("keydown", (e) => e.stopPropagation());
    document.body.append(node);
    node.showModal();
    (form.querySelector("[autofocus]") ?? form.querySelector(".content input, .content select, .content textarea") ?? form.querySelector("footer .primary"))?.focus();
  });
}
export const confirmBox = (title, text, label = "OK", danger = false) => dialog({ title, body: el("p", { textContent: text }), actions: [["Cancel", false], [label, true, { primary: !danger, danger }]] });

/**
 * A form made from a description. Resolves with { name: value } or null.
 * fields: [{ name, label, type, value, options, min, max, step, placeholder, hint, show(values) }]
 *   type: text | number | range | color | checkbox | select | textarea | password | file | radio
 *   options (select, radio): [[value, label], ...].   check(values) may return a message to refuse them.
 */
export function formBox({ title, fields, submit = "OK", check, intro, preview, wide }) {
  const inputs = new Map();
  const values = () => Object.fromEntries([...inputs].map(([name, read]) => [name, read()]));
  const error = el("p", { className: "error", role: "alert" });
  const rows = fields.map((field) => {
    const { name, label, type = "text", value, options, hint, min, max, step, placeholder, accept, multiple } = field;
    let input, extra;
    if (type === "select") {
      input = el("select", {}, ...options.map(([v, text]) => el("option", { value: v, textContent: text, selected: v === value })));
      inputs.set(name, () => options.find(([v]) => String(v) === input.value)?.[0]);
    } else if (type === "radio") {
      input = el("div", { className: "seg", role: "radiogroup" }, ...options.map(([v, text], i) => el("label", {}, el("input", { type: "radio", name, value: v, checked: value === undefined ? i === 0 : v === value }), el("span", { textContent: text }))));
      inputs.set(name, () => { const picked = input.querySelector(":checked")?.value; return options.find(([v]) => String(v) === picked)?.[0]; });
    } else if (type === "checkbox") {
      input = el("input", { type, checked: !!value });
      inputs.set(name, () => input.checked);
    } else if (type === "textarea") {
      input = el("textarea", { value: value ?? "", placeholder, rows: field.rows ?? 5 });
      inputs.set(name, () => input.value);
    } else {
      input = el("input", { type, min, max, step, placeholder, accept, multiple, autocomplete: "off" });
      if (type !== "file") input.value = value ?? "";
      if (type === "range") { extra = el("output", { textContent: input.value }); input.addEventListener("input", () => { extra.textContent = input.value; }); }
      inputs.set(name, () => (type === "file" ? [...input.files] : type === "number" || type === "range" ? (input.value === "" ? null : Number(input.value)) : input.value));
    }
    const row = el("label", { className: `field ${type}` }, el("span", { className: "label", textContent: label }), input, extra, hint && el("small", { textContent: hint }));
    row.field = field;
    return row;
  });
  const update = () => { const now = values(); for (const row of rows) row.hidden = row.field.show ? !row.field.show(now) : false; error.textContent = ""; preview?.(now); };
  const box = el("div", { className: "fields", oninput: update, onchange: update }, intro && el("p", { className: "note" }, intro), ...rows, error);
  update();
  return dialog({ title, wide, body: box, actions: [["Cancel"], [submit, async () => {
    const now = values();
    const problem = await check?.(now);
    if (problem) { error.textContent = problem; return undefined; }
    return now;
  }, { primary: true }]] });
}

/**
 * Runs long work with a progress message and a Cancel button.
 * await working("Merging…", async (step, signal) => { step(0.5, "Page 3 of 6"); signal.throwIfAborted(); ... })
 * Resolves with the result, or null if cancelled. Errors are passed on.
 */
export async function working(title, job) {
  const stop = new AbortController();
  const bar = el("progress", { max: 1 }), text = el("small");
  const node = el("div", { className: "working", role: "status" }, el("strong", { textContent: title }), bar, text, el("button", { textContent: "Cancel", onclick: () => stop.abort() }));
  const timer = setTimeout(() => document.body.append(node), 250); // quick work shows nothing
  try {
    return await job((value, message) => { if (value !== null && value !== undefined) bar.value = value; if (message !== undefined) text.textContent = message; }, stop.signal);
  } catch (error) { if (stop.signal.aborted) return null; throw error; } finally { clearTimeout(timer); node.remove(); }
}

/**
 * A full-window layer for games, presentations and the like. Returns { root, close }.
 * Esc and the close button close it; onClose is called once. Keys do not reach the reader while it is open.
 */
const overlays = [];
export function overlay({ title = "", className = "", onClose, onKey, bare = false } = {}) {
  const before = document.activeElement;
  const root = el("div", { className: "overlay-root", tabIndex: -1 });
  const node = el("div", { className: `overlay ${className}`, role: "dialog", "aria-modal": "true", "aria-label": title },
    !bare && el("header", {}, el("h2", { textContent: title }), iconButton("close", "Close (Esc)", () => close())), root);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    overlays.splice(overlays.indexOf(layer), 1);
    node.remove();
    onClose?.();
    before?.focus?.({ preventScroll: true });
  };
  const layer = { root, node, close, onKey };
  overlays.push(layer);
  document.body.append(node);
  root.focus({ preventScroll: true });
  return layer;
}
/** Used by the keyboard code: gives the top overlay the key. Returns true if an overlay is open. */
export function overlayKey(e) {
  const top = overlays.at(-1);
  if (!top) return false;
  if (e.key === "Escape" && !e.defaultPrevented) { if (top.onKey?.(e) !== true) top.close(); return true; }
  top.onKey?.(e);
  return true;
}
export const overlayOpen = () => overlays.length > 0;

/** Tells how to fill an empty panel. */
export const emptyNote = (title, text, ...buttons) => el("div", { className: "empty" }, el("strong", { textContent: title }), el("p", { textContent: text }), ...buttons);
