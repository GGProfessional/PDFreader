/* What is new in this version. Only things that are really in this copy of the app are listed. */
import { commands, dialog, el, getCommand, plural, runCommand, toast } from "../../core/api.js";

// [heading, [[command that must exist, sentence], ...]]
const NEWS = {
  "1.0.0": ["This is the first version of Folio Max: Folio with everything added.", [
    ["Reading", [["reading-layout", "Six page layouts"], ["reading-tint", "page colors for day and night"], ["reading-reader", "a reader view with only the text"], ["reading-aloud", "reading aloud"], ["reading-speed", "a speed reader"], ["reading-present", "presenting"], ["toggle-split", "split view"]]],
    ["Marking up", [["markup-highlight", "Highlights and underlines"], ["markup-ink", "a pen"], ["markup-shapes", "shapes"], ["markup-stamps", "stamps"], ["markup-sign", "signatures"], ["markup-measuring", "measuring"], ["markup-redact", "removing text for good"]]],
    ["PDF tools", [["tools-merge", "Merge and split"], ["tools-organise", "move pages around"], ["tools-compress", "compress"], ["tools-compare", "compare two versions"], ["tools-lock", "passwords"], ["tools-booklet", "booklets"], ["tools-from-images", "pictures to PDF"]]],
    ["Scans", [["scan-recognise", "Turn scans into text"], ["scan-clean", "straighten and clean them"], ["scan-table", "copy tables into a spreadsheet"], ["scan-code", "read QR codes"]]],
    ["Studying", [["study-summary", "Summaries"], ["study-quiz", "quizzes"], ["study-cards", "flashcards that come back when you need them"], ["study-map", "a concept map"], ["study-search-all", "search in all your files"]]],
    ["Library", [["home", "Covers, tags and collections"], ["panel-notes", "notes"], ["library-stats", "reading statistics"], ["workspace-save", "workspaces"], ["library-backup", "one backup for everything"]]],
    ["Play", [["play-book", "A 3D book"], ["play-galaxy", "a flight through all pages"], ["play-bricks", "brick breaker"], ["play-wordsearch", "word search"], ["play-worm", "a bookworm that grows as you read"]]],
  ]],
};
const sentence = (list) => { const parts = list.filter(([id]) => getCommand(id)).map(([, text]) => text); return parts.length ? `${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}.` : ""; };
const capital = (text) => text[0].toUpperCase() + text.slice(1);

export async function showNews(version) {
  const [lead, groups] = NEWS[version] ?? ["", []];
  const rows = groups.map(([title, list]) => [title, sentence(list)]).filter(([, text]) => text);
  const next = await dialog({
    title: `What’s new in version ${version}`, wide: true, className: "guide-news",
    body: [el("p", { textContent: lead }), el("dl", {}, ...rows.map(([title, text]) => el("div", {}, el("dt", { textContent: title }), el("dd", { textContent: capital(text) })))), el("p", { className: "note", textContent: `${plural(commands().length, "command")} in all. Everything runs on this computer; nothing is uploaded.` })],
    actions: [["Take the tour", "guide-tour"], ["See everything it can do", "guide-browse"], ["Done", null, { primary: true }]],
  });
  if (next) runCommand(next);
}
export const tellNews = (version) => toast(`Folio Max is now version ${version}.`, { action: ["What’s new", () => runCommand("guide-news")], ms: 9000 });
