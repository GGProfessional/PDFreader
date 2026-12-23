/* The browser of all features. The list is made from the commands that exist now, so it is never out of date. */
import { app, commands, confirmBox, el, icon, iconButton, isAvailable, keysOf, on, overlay, pins, score, togglePin } from "../../core/api.js";
import { GROUPS, isVariant, lineOf } from "./lines.js";
import { attempt } from "./attempt.js";
import { forgetUsed, loaded, used } from "./used.js";

const state = { group: null, show: "all", query: "" }; // stays as it was when the list is opened again
let current = null;
const times = (n) => (n === 1 ? "Used once" : `Used ${n.toLocaleString("en")} times`);

export async function open({ surprise = false } = {}) {
  await loaded;
  if (current) { if (surprise) current.surprise(); return; }
  if (surprise) Object.assign(state, { group: null, show: "all", query: "" });
  const all = commands();
  const order = Object.keys(GROUPS), place = (name) => { const at = order.indexOf(name); return at < 0 ? order.length - 1.5 : at; };
  const groups = [...Map.groupBy(all, ({ group }) => group)].sort((a, b) => place(a[0]) - place(b[0]));
  const stops = [on("guide-used", (id) => { cards.get(id)?.update(); count(); }), on("commands-change", () => { for (const card of cards.values()) card.update(); })];
  const layer = overlay({ title: "Everything it can do", className: "guide", onClose: () => { current = null; stops.forEach((stop) => stop()); } });
  const start = async (item) => { layer.close(); await attempt(item); };

  const cards = new Map(all.map((item) => {
    const line = lineOf(item);
    const pin = iconButton("guide-pin", "", () => { togglePin(item.id); update(); if (state.show === "pinned") filter(); });
    const fact = el("small"), keys = el("kbd");
    const go = el("button", { type: "button", className: "button", "aria-label": `Try it: ${item.title}`, textContent: "Try it", onclick: () => start(item) });
    const small = isVariant(item), node = el("li", { title: small ? line : "" }, icon(item.icon ?? "star"), el("div", {}, el("strong", {}, el("span", { textContent: item.title })), line && !small && el("p", { textContent: line })), el("footer", {}, go, pin, fact, keys));
    function update() {
      const n = used.get(item.id) ?? 0, pinned = pins().includes(item.id), off = !!app.tab && !isAvailable(item);
      node.classList.toggle("used", n > 0);
      fact.textContent = off ? "Nothing to work on now" : n ? times(n) : "";
      keys.textContent = (keysOf(item)[0] ?? "").replace("Arrow", "");
      go.disabled = off;
      pin.setAttribute("aria-pressed", pinned);
      pin.title = pinned ? "Unpin from the toolbar" : "Pin to the toolbar";
      pin.setAttribute("aria-label", `${pinned ? "Unpin" : "Pin"} ${item.title}`);
    }
    update();
    return [item.id, { item, node, update, words: `${item.title} ${line} ${item.keywords ?? ""} ${item.group}` }];
  }));

  /* The side: groups with what was tried in each */
  const link = (name, label) => { const small = el("small"); const node = el("button", { type: "button", onclick: () => { state.group = name; filter(); layer.root.scrollTop = 0; } }, el("span", { textContent: label }), small); return { name, node, small }; };
  const links = [link(null, "All features"), ...groups.map(([name]) => link(name, name))];
  const nav = el("nav", { "aria-label": "Groups" }, ...links.map(({ node }) => node));

  /* The top */
  const total = el("p", { className: "guide-total" }), bar = el("progress", { max: all.length, "aria-label": "Features tried" });
  const search = el("input", { type: "search", placeholder: "Search all features", "aria-label": "Search all features", value: state.query, oninput: () => { state.query = search.value.trim(); if (state.query) state.group = null; filter(); } });
  const seg = el("div", { className: "seg", role: "group", "aria-label": "Show" }, ...[["all", "All"], ["untried", "Not tried yet"], ["pinned", "Pinned"]].map(([id, label]) => el("button", { type: "button", dataset: { show: id }, textContent: label, onclick: () => { state.show = id; filter(); } })));
  const spot = el("section", { className: "guide-spot", hidden: true, "aria-live": "polite", "aria-label": "Something new" });
  const nothing = el("div", { className: "empty", hidden: true });
  const forget = el("button", { type: "button", className: "guide-forget", textContent: "Forget what I have tried", onclick: async () => { if (!(await confirmBox("Forget what you have tried?", "Every feature counts as new again. Your files, notes and settings stay as they are.", "Forget"))) return; await forgetUsed(); for (const card of cards.values()) card.update(); count(); filter(); } });
  const sections = groups.map(([name, items]) => ({ name, node: el("section", { "aria-label": name }, el("header", {}, el("h2", { textContent: name }), GROUPS[name] && el("p", { textContent: GROUPS[name] })), ...[[items.filter((item) => !isVariant(item)), ""], [items.filter(isVariant), "guide-small"]].filter(([list]) => list.length).map(([list, className]) => el("ul", { className }, ...list.map(({ id }) => cards.get(id).node)))), items }));
  layer.root.append(el("div", { className: "guide-page" }, nav, el("div", { className: "guide-main" },
    el("div", { className: "guide-top" }, el("div", {}, total, bar), el("button", { type: "button", className: "button primary", onclick: () => surpriseMe() }, icon("guide-new"), "Show me something new")),
    spot, el("div", { className: "guide-find" }, search, seg), nothing, ...sections.map(({ node }) => node), forget)));

  function count() {
    const tried = all.filter(({ id }) => used.has(id)).length;
    total.replaceChildren(el("b", { textContent: `${tried} of ${all.length}` }), " features tried");
    bar.value = tried;
    for (const { name, small } of links) { const items = name === null ? all : all.filter(({ group }) => group === name); small.textContent = `${items.filter(({ id }) => used.has(id)).length}/${items.length}`; small.title = "Tried, of all"; }
    forget.hidden = !tried;
  }
  function filter() {
    const pinned = pins();
    let shown = 0;
    for (const { name, node, items } of sections) {
      let here = 0;
      for (const { id } of items) {
        const card = cards.get(id);
        const fits = (state.group === null || state.group === name) && (state.show === "all" || (state.show === "untried" ? !used.has(id) : pinned.includes(id))) && (!state.query || score(state.query, card.words) >= 40);
        card.node.hidden = !fits;
        here += fits;
      }
      for (const list of node.querySelectorAll("ul")) list.hidden = [...list.children].every((child) => child.hidden);
      node.hidden = !here;
      shown += here;
    }
    for (const { name, node } of links) { if (name === state.group) node.setAttribute("aria-current", "page"); else node.removeAttribute("aria-current"); }
    for (const button of seg.children) button.setAttribute("aria-pressed", button.dataset.show === state.show);
    nothing.hidden = shown > 0;
    if (!shown) nothing.replaceChildren(el("strong", { textContent: state.query ? "Nothing with that name" : state.show === "pinned" ? "Nothing pinned here" : "You have tried everything here" }), el("p", { textContent: state.query ? "Try another word for it." : state.show === "pinned" ? "Pin a feature and it stays in the Pinned group of the toolbar." : "Choose another group, or show all." }));
  }
  let last = null;
  function surpriseMe() {
    // First the ones with an explanation that can run now or with the sample; small steps such as “next page” are no surprise.
    const fresh = all.filter((item) => !used.has(item.id) && item.id !== last && !item.quiet && !isVariant(item) && lineOf(item) && item.group !== "Help" && (isAvailable(item) || (!app.tab && item.when === "doc")));
    spot.hidden = false;
    layer.root.scrollTop = 0;
    if (!fresh.length) { spot.replaceChildren(icon("check"), el("div", {}, el("h2", { textContent: "You have tried it all" }), el("p", { textContent: "There is nothing new left to show for now." }))); return; }
    const item = fresh[Math.floor(Math.random() * fresh.length)];
    last = item.id;
    spot.dataset.id = item.id;
    const go = el("button", { type: "button", className: "button primary", textContent: "Try it", onclick: () => start(item) });
    spot.replaceChildren(icon(item.icon ?? "star"), el("div", {}, el("h2", {}, el("span", { textContent: item.title })), el("p", { textContent: lineOf(item) }), !app.tab && item.when === "doc" && el("small", { textContent: "This opens the sample PDF to try it on." }),
      el("div", { className: "row" }, go, el("button", { type: "button", className: "button", textContent: "Another one", onclick: surpriseMe }), keysOf(item)[0] && el("kbd", { textContent: keysOf(item)[0] }))));
    go.focus({ preventScroll: true });
  }
  current = { surprise: surpriseMe };
  count();
  filter();
  if (surprise) surpriseMe(); else search.focus();
}
