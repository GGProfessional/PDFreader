/* Lists of commands: playing them, and the editor for them. Macros and rules share this. */
import { app, commands, dialog, el, emit, emptyNote, getCommand, icon, iconButton, keysOf, overlayOpen, prefs, score, toast } from "../../core/api.js";
import { cleanMacros, MACRO, ZOOMS } from "./data.js";

export const allMacros = () => cleanMacros(prefs.get("automate-macros", []));
const usable = ({ when }) => (when === "doc" ? !!app.tab : when === "always" || !!when());
const LEFT_OUT = new Set(["palette", "automate-record", "automate-macros", "automate-rules", "automate-batch"]);
export const canBeStep = (item) => !LEFT_OUT.has(item.id);
export const nameOfStep = (step) => (step.type === "command" ? getCommand(step.id)?.title ?? "A command that is gone" : step.type === "wait" ? "Wait" : step.type === "page" ? "Go to page" : "Zoom");

/* ---- Playing */
export const stopped = () => new DOMException("Stopped", "AbortError");
const pause = (ms, signal) => new Promise((done, fail) => { if (signal.aborted) return fail(stopped()); const end = () => { clearTimeout(timer); fail(stopped()); }, timer = setTimeout(() => { signal.removeEventListener("abort", end); done(); }, ms); signal.addEventListener("abort", end, { once: true }); });
const waiting = () => !document.getElementById("menu").hidden || !!document.querySelector("dialog[open]") || overlayOpen();
/** Waits until menus, windows and full-window tools that a command opened are closed again. */
async function calm(signal) {
  for (let quiet = 0; quiet < 2;) { await pause(waiting() ? 80 : 20, signal); quiet = waiting() ? 0 : quiet + 1; }
}
const failed = (friendly) => Object.assign(new Error(friendly), { friendly });
/** Does the steps one after the other. Stops with a friendly error at a step that cannot be done. told(i, title) is called before each step. */
export async function perform(steps, signal, { told = () => {}, inside = [] } = {}) {
  for (const [i, step] of steps.entries()) {
    if (signal.aborted) throw stopped();
    told(i, nameOfStep(step));
    if (step.type === "wait") { await pause(step.seconds * 1000, signal); continue; }
    if (step.type !== "command") {
      if (!app.view) throw failed(`“${nameOfStep(step)}” needs an open PDF.`);
      if (step.type === "zoom") app.view.setZoom(step.value); else app.view.goTo(step.page === 0 ? app.doc.pages : Math.min(step.page, app.doc.pages));
      await pause(0, signal);
      continue;
    }
    const item = getCommand(step.id);
    if (!item) throw failed(`Step ${i + 1} uses a command that is gone.`);
    if (step.id.startsWith(MACRO)) { // a macro in a macro
      const other = allMacros().find(({ id }) => MACRO + id === step.id);
      if (!other || inside.includes(other.id)) throw failed(`“${other?.title ?? "A macro"}” would start itself again and again.`);
      for (let n = 0; n < other.times; n++) await perform(other.steps, signal, { inside: [...inside, other.id] });
      continue;
    }
    if (!usable(item)) throw failed(item.when === "doc" ? `“${item.title}” needs an open PDF.` : `“${item.title}” cannot be used right now.`);
    if (step.set && item.checked && !!item.checked() === (step.set === "on")) continue;
    try { await item.run(); } catch (error) { if (error?.name !== "AbortError") { console.warn(`Step "${step.id}" failed:`, error); throw failed(`“${item.title}” did not work. ${error?.friendly ?? ""}`.trim()); } }
    emit("state-change");
    await calm(signal);
  }
}

/** The small bar at the bottom while something records or plays. Returns { text(…), remove() }. */
export function floatingBar(kind, ...content) {
  const node = el("div", { className: `automate-bar ${kind}`, role: "status" }, ...content);
  document.body.append(node);
  return node;
}

/* ---- Choosing a command */
export function chooseCommand(title = "Add a command") {
  return dialog({ title, body: (close) => {
    const search = el("input", { type: "search", placeholder: "Find a command", "aria-label": "Find a command" }), list = el("div", { className: "automate-commands" });
    const draw = () => {
      const query = search.value.trim();
      const found = commands().filter(canBeStep).map((item) => [query ? Math.max(score(query, item.title), score(query, `${item.keywords ?? ""} ${item.group}`) * 0.6) : 1, item]).filter(([s]) => s > (query ? 15 : 0)).sort((a, b) => b[0] - a[0] || a[1].group.localeCompare(b[1].group) || a[1].title.localeCompare(b[1].title));
      list.replaceChildren(...found.map(([, item]) => el("button", { type: "button", onclick: () => close(item.id) }, icon(item.icon ?? "star"), el("span", { textContent: item.title }), el("small", { textContent: item.group }))));
      if (!found.length) list.append(el("p", { className: "empty", textContent: "Nothing with that name." }));
    };
    search.oninput = draw;
    search.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); list.querySelector("button")?.click(); } if (e.key === "ArrowDown") { e.preventDefault(); list.querySelector("button")?.focus(); } };
    list.onkeydown = (e) => { const way = { ArrowDown: "nextElementSibling", ArrowUp: "previousElementSibling" }[e.key]; if (way) { e.preventDefault(); (document.activeElement[way] ?? search).focus(); } };
    draw();
    return [search, list];
  }, actions: [["Cancel"]] });
}

/* ---- The editor. steps is changed in place. */
export function stepEditor(steps, { set = "" } = {}) {
  const list = el("ol", { className: "automate-actions", "aria-label": "Steps" });
  const draw = (at = -1, which = "") => {
    list.replaceChildren(...steps.map((step, i) => {
      const item = step.type === "command" ? getCommand(step.id) : null, name = nameOfStep(step), move = (to) => { steps.splice(to, 0, ...steps.splice(i, 1)); draw(to, to < i ? "up" : "down"); };
      const number = (key, label, max, unit) => el("label", { className: "automate-inline" }, el("input", { type: "number", min: 0, max, step: key === "seconds" ? 0.5 : 1, value: step[key], "aria-label": label, oninput: (e) => { const n = Number(e.target.value); if (e.target.value !== "" && n >= 0 && n <= max) step[key] = key === "page" ? Math.round(n) : n; } }), unit);
      return el("li", {}, icon(step.type === "command" ? item?.icon ?? "star" : { wait: "auto-wait", page: "forward", zoom: "search" }[step.type]), el("span", { className: "automate-name", textContent: name }),
        step.type === "wait" && number("seconds", "Seconds to wait", 600, "seconds"), step.type === "page" && number("page", "Page number, 0 for the last page", 1000000, "0 is the last"),
        step.type === "zoom" && el("select", { "aria-label": "Zoom", onchange: (e) => { step.value = e.target.value; } }, ...ZOOMS.map(([value, label]) => el("option", { value, textContent: label, selected: value === step.value }))),
        item?.checked && el("select", { "aria-label": `What to do with ${name}`, onchange: (e) => { step.set = e.target.value; } }, ...[["", "Switch"], ["on", "Turn on"], ["off", "Turn off"]].map(([value, label]) => el("option", { value, textContent: label, selected: value === step.set }))),
        iconButton("up", `Move ${name} up`, () => move(i - 1), { type: "button", disabled: i === 0, dataset: { move: "up" } }), iconButton("down", `Move ${name} down`, () => move(i + 1), { type: "button", disabled: i === steps.length - 1, dataset: { move: "down" } }), iconButton("close", `Remove ${name}`, () => { steps.splice(i, 1); draw(Math.min(i, steps.length - 1)); }, { type: "button" }));
    }));
    if (!steps.length) list.append(el("li", { className: "automate-none" }, emptyNote("No steps yet", "Add the commands to do, from top to bottom.")));
    if (at >= 0) { const row = list.children[at]; (row?.querySelector(`[data-move="${which}"]:enabled`) ?? row?.querySelector("button:enabled"))?.focus(); }
  };
  const add = (step) => { if (steps.length >= 200) return toast("That is enough steps: 200."); steps.push(step); draw(); list.lastElementChild.scrollIntoView({ block: "nearest" }); };
  const button = (label, onclick) => el("button", { type: "button", className: "button", textContent: label, onclick });
  draw();
  return el("div", { className: "automate-editor" }, list, el("div", { className: "automate-row" }, button("Add a command", async () => { const id = await chooseCommand(); if (id) add({ type: "command", id, set: getCommand(id)?.checked ? set : "" }); }), button("Go to a page", () => add({ type: "page", page: 1 })), button("Zoom", () => add({ type: "zoom", value: "page-width" })), button("Wait", () => add({ type: "wait", seconds: 1 }))), el("p", { className: "note", textContent: "A command that has a menu or a window of its own asks as usual. The next step waits for it." }));
}

/** Whether a shortcut is used: the command that has it, or undefined. */
export const ownerOf = (key, except) => commands().find((item) => item.id !== except && keysOf(item).includes(key));
