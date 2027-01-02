/* The bookworm: a pet that lives at the bottom edge of the pages and grows with every page read. */
import { $, app, clamp, confirmBox, db, el, formBox, on, openMenu, overlayOpen, plural, prefs, svg, toast } from "../../core/api.js";
import { loop, reduced } from "./util.js";

let worm = null, node = null, stop = null, dwell = null, lastActive = Date.now(), lastRead = Date.now(), x = 120, way = 1, stretch = 0, chew = 0, joy = 0, wait = 3, seen = null, bubbleTimer, nap, moved = 0, room = 600, body = null;
/** Between its walks the worm draws nothing at all. This ends the pause. */
const wakeUp = () => { clearTimeout(nap); stop?.wake(); };
const HATS = [[3, "glasses"], [6, "a hat"], [10, "a crown"]];
export const levelOf = (pages) => Math.floor(Math.sqrt(pages / 2)) + 1;
const nextLevel = (level) => 2 * level * level;
const save = () => db.set("play", "worm", worm);
export const wormState = () => ({ ...worm, level: levelOf(worm.pages), mood: mood() });

function mood() {
  if (joy > 0) return "happy";
  if (Date.now() - lastActive > 150_000) return "asleep";
  if (worm.food <= 2) return "hungry";
  return "fine";
}
/** Shows or hides the worm, as the setting says. */
export async function start() {
  worm ??= { name: "Inky", pages: 0, words: 0, food: 6, born: Date.now(), ...(await db.get("play", "worm")) };
  if (!prefs.get("play-worm", true)) { stop?.(); clearTimeout(nap); clearTimeout(dwell); stop = null; node?.remove(); node = body = null; return; }
  if (node) return;
  node = el("button", { className: "play-worm", onclick: () => feed(), oncontextmenu: (e) => { e.preventDefault(); menu(); }, onkeydown: (e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); menu(); } } });
  const box = $("stage");
  box.append(node);
  room = box.clientWidth;
  x = clamp(x, 20, Math.max(40, box.clientWidth - 160));
  draw(0);
  if (!seen) {
    seen = new Set();
    new ResizeObserver(() => { room = box.clientWidth; wakeUp(); }).observe(box);
    on("tab-change", wakeUp);
    on("page-change", ({ tab, page }) => { lastActive = Date.now(); if (node?.dataset.mood === "asleep") wakeUp(); clearTimeout(dwell); dwell = setTimeout(() => read(tab, page), 2500); });
    on("goal-reached", () => party());
    on("celebrate", () => { joy = 5; wakeUp(); });
  }
  if (app.tab) { clearTimeout(dwell); dwell = setTimeout(() => read(app.tab, app.view?.page), 2500); }
  moved = performance.now();
  const pause = (ms) => { clearTimeout(nap); nap = setTimeout(() => stop?.wake(), ms); return false; };
  stop = loop((dt, time) => {
    if (!app.tab || document.hidden || overlayOpen()) { moved = performance.now(); return pause(1500); }
    const passed = (performance.now() - moved) / 1000;
    if (passed < 0.03) return true; // 30 pictures a second are enough for a worm
    moved = performance.now();
    return move(Math.min(passed, 10), time) || pause(clamp(wait * 1000, 200, 4000));
  });
}
function read(tab, page) {
  if (!worm || !tab || tab !== app.tab || !page) return;
  const key = `${tab.doc.id}#${page}`;
  if (seen.has(key)) return;
  seen.add(key);
  lastRead = Date.now();
  const before = levelOf(worm.pages);
  worm.pages++;
  worm.food = Math.min(12, worm.food + 1);
  save();
  const level = levelOf(worm.pages);
  if (level > before && node) {
    joy = 5;
    wakeUp();
    const hat = HATS.find(([at]) => at === level);
    say(hat ? `Level ${level}! I have ${hat[1]} now` : `I grew! Level ${level}`);
  }
}
function say(text, ms = 3200) {
  if (!node) return;
  $("stage").querySelector(".play-bubble")?.remove();
  const bubble = el("div", { className: "play-bubble", role: "status", textContent: text, style: { left: `${clamp(x + 10, 8, $("stage").clientWidth - 210)}px` } });
  $("stage").append(bubble);
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => bubble.remove(), ms);
}
export function party() { joy = 9; wakeUp(); if (node) say("Best day ever!"); }

/** Gives the worm a word from the page. The word flies to it; on the page it stays where it is. */
export function feed() {
  if (!node) return;
  lastActive = Date.now();
  wakeUp();
  const stage = $("stage").getBoundingClientRect();
  const spans = [...(app.view?.box.querySelectorAll(".textLayer span[role=presentation]") ?? [])].filter((span) => { const box = span.getBoundingClientRect(); return box.top > stage.top + 20 && box.bottom < stage.bottom - 40 && span.textContent.trim(); });
  if (!spans.length) return say("Nothing to eat here");
  const span = spans[Math.floor(Math.random() * spans.length)], text = span.firstChild?.data ?? span.textContent, words = [...text.matchAll(/[\p{L}\p{N}'’-]+/gu)];
  if (!words.length) return say("Nothing to eat here");
  const word = words[Math.floor(Math.random() * words.length)], range = document.createRange();
  let box = span.getBoundingClientRect();
  if (span.firstChild?.nodeType === 3) { range.setStart(span.firstChild, word.index); range.setEnd(span.firstChild, word.index + word[0].length); box = range.getBoundingClientRect(); }
  const bite = el("span", { className: "play-bite", textContent: word[0], style: { left: `${box.left - stage.left}px`, top: `${box.top - stage.top}px`, fontSize: `${clamp(box.height * 0.8, 10, 30)}px` } });
  $("stage").append(bite);
  const mouth = node.getBoundingClientRect(), dx = (way > 0 ? mouth.right - 12 : mouth.left + 12) - box.left, dy = mouth.top + 14 - box.top;
  const eaten = () => { bite.remove(); worm.words++; worm.food = Math.min(12, worm.food + 1); chew = 1.4; joy = Math.max(joy, 1.6); wakeUp(); save(); if (worm.words % 5 === 1) say(["Yum", "Crunchy", `“${word[0]}” tastes good`, "More, please", "A fine word"][Math.floor(Math.random() * 5)], 1800); };
  if (reduced()) return eaten();
  wait = Math.max(wait, 1.2);
  bite.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${dx * 0.45}px, ${dy * 0.35 - 60}px) rotate(12deg) scale(1.25)`, offset: 0.45 }, { transform: `translate(${dx}px, ${dy}px) rotate(200deg) scale(.15)`, opacity: 0.9 }], { duration: 750, easing: "cubic-bezier(.5,0,.8,.6)" }).finished.then(eaten, () => bite.remove());
}
async function rename() {
  const made = await formBox({ title: "Name your bookworm", submit: "Save", fields: [{ name: "name", label: "Name", value: worm.name }], check: ({ name }) => !name.trim() && "Give it a name." });
  if (made) { worm.name = made.name.trim().slice(0, 24); save(); label(); say(`I am ${worm.name}`); }
}
function menu() { openMenu(node, [["Feed", feed], ["About", about], ["Rename", rename], null, ["Hide", () => { prefs.set("play-worm", false); start(); toast("The bookworm is hidden. Bring it back in the Play group."); }]]); }
export async function about() {
  worm ??= { name: "Inky", pages: 0, words: 0, food: 6, born: Date.now(), ...(await db.get("play", "worm")) };
  const level = levelOf(worm.pages), days = Math.max(1, Math.ceil((Date.now() - worm.born) / 86400000)), hat = HATS.find(([at]) => at > level);
  const text = `${worm.name} is ${plural(days, "day")} old and at level ${level}. It has read ${plural(worm.pages, "page")} with you and eaten ${plural(worm.words, "word")}. ${plural(nextLevel(level) - worm.pages, "more page", "more pages")} to level ${level + 1}.${hat ? ` At level ${hat[0]} it gets ${hat[1]}.` : ""}`;
  if (await confirmBox(`About ${worm.name}`, text, "Rename")) rename();
}
const label = () => { if (node) { node.title = `${worm.name}, level ${levelOf(worm.pages)}. Click to feed, right-click for more.`; node.setAttribute("aria-label", `Bookworm ${worm.name}. Feed it a word.`); } };

function move(dt, time) {
  if (Date.now() - lastRead > 240_000 && worm.food > 0) { worm.food--; lastRead = Date.now(); }
  joy = Math.max(0, joy - dt);
  chew = Math.max(0, chew - dt);
  wait -= dt;
  const now = mood(), width = body?.wide ?? 90, walks = !reduced() && now !== "asleep" && wait <= 0;
  if (walks) {
    dt = Math.min(dt, 0.05);
    const pace = now === "hungry" ? 0.8 : joy > 0 ? 2 : 1.25;
    const before = Math.sin(stretch);
    stretch += dt * pace * 3.2;
    x += way * Math.max(0, Math.sin(stretch) - before) * 15; // it moves while it stretches, as worms do
    if (x > room - width - 24) way = -1;
    if (x < 14) way = 1;
    if (Math.random() < dt * 0.12) { wait = 2 + Math.random() * 7; if (Math.random() < 0.35) way = -way; }
  }
  draw(time);
  return (walks && wait <= 0) || (!reduced() && (joy > 0 || chew > 0));
}
/** Draws the worm as a row of balls: a hump that grows and flattens as it crawls. The parts are made anew only when it looks different. */
function draw(time) {
  const level = levelOf(worm.pages), count = Math.min(4 + level, 13), now = mood(), size = Math.min(7 + level * 0.25, 9.5), high = 44, open = chew > 0, key = `${level} ${now} ${open}`;
  const hump = now === "asleep" ? 0.1 : 0.5 - 0.5 * Math.sin(stretch), gap = size * (1.22 - hump * 0.32);
  if (body?.key !== key) {
    const balls = Array.from({ length: count }, (_, i) => svg("circle", { r: (i === count - 1 ? size * 1.28 : size * (0.72 + 0.28 * Math.min(1, i / 2))).toFixed(2), class: i % 2 ? "b" : "a" }));
    const face = []; // around the middle of the head
    if (now === "asleep") face.push(svg("path", { d: "M-1-1q2 2 4 0M5-1q2 2 4 0", class: "line" }), svg("text", { x: 8, y: -12, class: "z" }, "z"));
    else {
      for (const dx of [0, 6]) face.push(svg("circle", { cx: dx, cy: -2.5, r: 3, class: "eye" }), svg("circle", { cx: dx + 0.9, cy: -2.3, r: 1.4, class: "pupil" }));
      face.push(open ? svg("ellipse", { cx: 4, cy: 4.5, rx: 2.6, ry: 2, class: "pupil" }) : svg("path", { d: now === "hungry" ? "M1 6q3-3 6 0" : `M0 4q3.500 ${now === "happy" ? 5 : 3} 7 0`, class: "line" }));
    }
    const mouth = open ? face.at(-1) : null;
    if (level >= 3 && now !== "asleep") face.push(svg("path", { d: "M-4-2.500a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4-2.500h-1M3-2.500a4 4 0 1 0 8 0a4 4 0 1 0-8 0", class: "line" }));
    if (level >= 10) face.push(svg("path", { d: "M-5-9l-1-9 4 4 3-6 3 6 4-4-1 9z", class: "crown" })); else if (level >= 6) face.push(svg("path", { d: "M-9-8h18v-2h-4v-9h-10v9h-4z", class: "hat" }));
    const head = svg("g", {}, ...face), wide = Math.ceil(count * size * 1.22 + 26), picture = svg("svg", { width: wide, height: high, viewBox: `0 0 ${wide} ${high}`, "aria-hidden": "true" }, ...balls, head);
    body = { key, balls, head, mouth, picture, wide };
    node.replaceChildren(picture);
    node.dataset.mood = now;
  }
  const bounce = joy > 0 && !reduced() ? Math.abs(Math.sin(time * 9)) * 5 : 0;
  body.balls.forEach((ball, i) => {
    const last = i === count - 1, cx = (10 + i * gap).toFixed(2), cy = (high - size - 1 - Math.sin((i / (count - 1)) * Math.PI) * hump * 15 - (last ? (now === "asleep" ? 1 : 7) + bounce * 0.6 : 0)).toFixed(2);
    ball.setAttribute("cx", cx);
    ball.setAttribute("cy", cy);
    if (last) body.head.setAttribute("transform", `translate(${cx} ${cy})`);
  });
  body.mouth?.setAttribute("ry", (1 + 2 * Math.abs(Math.sin(time * 14))).toFixed(2));
  body.picture.style.transform = way < 0 ? "scaleX(-1)" : "";
  node.style.transform = `translateX(${x.toFixed(1)}px)`;
  if (!node.title) label();
}
