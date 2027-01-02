/* One quiet tip at a time: in the status bar while reading, and in the same place on the library screen. */
import { $, app, el, getCommand, getSetting, keysOf, on, openMenu, prefs, runCommand, statusItem, toast } from "../../core/api.js";
import { loaded, used } from "./used.js";
import { attempt } from "./attempt.js";

// [command, text]. {key} is the shortcut that the command has now; a tip that needs one is left out when there is none.
const TIPS = [
  ["palette", "{key} finds any command, page or file. A few letters are enough."],
  ["guide-new", "Not sure what to try? “Show me something new” picks something you have not used yet."],
  ["guide-sample", "The sample PDF is there to be scribbled on, cut up and filled in."],
  ["shortcuts", "Press {key} to see every shortcut, and click one to change it."],
  ["theme-next", "Press {key} to go through the themes. There are twelve."],
  ["reading-tint", "Page color changes the paper, not the file. Try sepia in the evening."],
  ["notes-daily", "Today’s note is a page for whatever you are reading today."],
  ["tools-merge", "You can merge PDFs without opening them first."],
  ["reading-timer", "The focus timer counts the reading minutes and tells you when to take a break."],
  ["library-backup", "One backup file holds your notes, highlights and bookmarks."],
  ["toggle-split", "{key} puts two files, or two places in one file, side by side."],
  ["bookmark", "Press {key} to bookmark the page you are on."],
  ["zen", "Press {key} to hide everything but the page, and again to bring it back."],
  ["go-back", "Followed a link? {key} takes you back to where you were."],
  ["page-go", "Press {key}, type a page number and press Enter."],
  ["fit-width", "Press {key} to fit the page to the window."],
  ["reading-reader", "Small print? Reader view sets the text again, in the size you like."],
  ["reading-aloud", "Read aloud speaks the page and marks each word as it goes."],
  ["reading-speed", "The speed reader shows one word at a time, so that your eyes can rest in one place."],
  ["reading-crop", "Press {key} to crop wide margins away. The file stays as it is."],
  ["reading-dark-pages", "Press {key} for dark pages at night."],
  ["markup-highlight", "Select some text and a small bar appears with everything you can do with it."],
  ["markup-sign", "Draw your signature once, then put it on any page."],
  ["scan-snip", "{key} snips a part of the page as a picture or as text."],
  ["scan-table", "A table on a page can go straight into a spreadsheet."],
  ["scan-recognise", "A scan without text? Recognize it, then search and copy as usual."],
  ["study-quiz", "Study makes a quiz from the file you are reading."],
  ["study-ask", "Ask the file a question and it shows the passages that fit."],
  ["study-search-all", "{key} searches all your files at once."],
  ["tools-organise", "Organize pages: drag them around, turn them, or take them out."],
  ["tools-compress", "Too large to send? Compress makes a smaller copy."],
  ["play-surprise", "Enough reading for now? “Surprise me” is in the Play group."],
  ["play-book", "Any PDF can be a 3D book with pages that turn."],
];
const MINUTES = 12;
let shown = null, timer = 0;
const textOf = ([id, text]) => { const key = keysOf(getCommand(id))[0]; return text.includes("{key}") && !key ? null : text.replace("{key}", key); };
const usable = () => TIPS.filter((tip) => getCommand(tip[0]) && textOf(tip) && (app.tab || getCommand(tip[0]).when === "always"));
function choose() {
  const list = usable().filter((tip) => tip !== shown), before = prefs.get("guide-tips-seen", []);
  if (!list.length) return null;
  // First the ones about things that were never used, then the ones that were not shown for the longest time.
  const age = ([id]) => before.indexOf(id);
  list.sort((a, b) => used.has(a[0]) - used.has(b[0]) || age(a) - age(b));
  prefs.set("guide-tips-seen", [...before.filter((id) => id !== list[0][0]), list[0][0]].slice(-TIPS.length));
  return list[0];
}
const inStatus = statusItem({ id: "guide-tip", side: "left", title: "A tip. Click for more.", run: () => menu(inStatus) });
const atHome = el("button", { type: "button", title: "A tip. Click for more.", onclick: () => menu(atHome) });
const strip = el("div", { className: "guide-strip" }, atHome);
$("status").before(strip);

function draw() {
  const text = shown ? `Tip: ${textOf(shown) ?? ""}` : "";
  inStatus.textContent = atHome.textContent = text;
  strip.hidden = !text;
}
function next() {
  clearTimeout(timer);
  shown = getSetting("guide-tips") ? choose() : null;
  draw();
  if (shown) timer = setTimeout(next, MINUTES * 60e3);
}
function menu(from) {
  const item = getCommand(shown?.[0]);
  openMenu(from, [item && [`Try it: ${item.title}`, () => attempt(item)], ["Another tip", next], ["Everything it can do", () => runCommand("guide-browse")], null,
    ["Turn tips off", () => { prefs.set("guide-tips", false); next(); toast("Tips are off. You can turn them on again in Settings.", { undo: () => { prefs.set("guide-tips", true); next(); } }); }]]);
}
/** Shows or hides the tip, as the setting says. */
export async function refresh() { await loaded; next(); }
on("tab-change", () => { if (shown && !usable().includes(shown)) next(); });
on("commands-change", () => { if (shown) draw(); });
