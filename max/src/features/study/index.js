/* Study tools: searching, finding what matters, and learning it. All of it is worked out on this computer by counting and comparing words. */
import { addIcons, app, command, currentSelection, found, idle, on, openPanel, outlineFallback, paletteSource, panel, selectionAction, statusItem } from "../../core/api.js";
import "./style.css";

addIcons({
  study: ["M3.500 9 12 5l8.500 4L12 13zM7 11v5c2.500 2.500 7.500 2.500 10 0v-5M20.500 9v6"], summary: ["M5 5h14M5 9h14M5 13h9M5 17h6", "M17 14.500l1 2.200 2.300.800-2.300.800-1 2.200-1-2.200-2.300-.800 2.300-.800z"],
  ask: ["M4.500 5h15v11h-8l-4 3.500V16h-3zM10 9a2 2 0 1 1 2.500 1.900c-.400.100-.500.400-.500.900M12 13.800h.01"], quiz: ["M4 6.500l1.500 1.500L8 5M4 13.500l1.500 1.500L8 12M11 6.500h9M11 13.500h9M11 19h6"], cards: ["M8 4.500h12v10H8zM16 17.500v2H4v-10h2"],
  cloud: ["M7.500 18a4 4 0 0 1-.300-8A5.500 5.500 0 0 1 17.500 9a4.500 4.500 0 0 1-.500 9z"], graph: ["M4 7a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0M15 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 17a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0M9 6.700l6-.500M7.800 9l5 6M16.500 8l-1.500 6.500"],
  facts: ["M4.500 12.500 12 5h6.500v6.500L11 19zM15.500 8.500h.01"], stats: ["M4.500 19.500h15M7 16v-4M11 16V6M15 16V9M19 16v-2"], word: ["M4 17 8 6l4 11M5.500 13h5M14 14.500a2.700 2.700 0 1 0 5.400 0a2.700 2.700 0 1 0-5.400 0M19.400 11.500V17.500"],
});
const section = (name) => async (argument) => { await openPanel("study"); (await import("./study.js")).showSection(name, argument); };
const cards = () => import("./cards.js");

export default {
  setup() {
    let search = null, study = null;
    panel(
      { id: "search", title: "Search", icon: "search", side: "left", order: 4, when: "always", keywords: "find all matches results regex fuzzy", async mount(root) { search = await import("./search.js"); search.mount(root); }, show: () => search.show() },
      { id: "study", title: "Study", icon: "study", side: "right", order: 20, async mount(root) { study = await import("./study.js"); study.mount(root); }, show: () => study.show() },
    );
    command(
      { id: "study-summary", title: "Summarize this file", label: "Summary", group: "Study", icon: "summary", ribbon: "study", order: 1, keywords: "summarise abstract short key sentences tldr", run: section("summary") },
      { id: "study-ask", title: "Ask this file a question", label: "Ask", group: "Study", icon: "ask", ribbon: "study", order: 2, keys: "Ctrl+Shift+A", keywords: "question answer find passage", run: section("ask") },
      { id: "study-terms", title: "Key terms", group: "Study", icon: "facts", ribbon: "study", order: 3, keywords: "keywords topics", run: section("terms") },
      { id: "study-quiz", title: "Quiz me on this file", label: "Quiz", group: "Study", icon: "quiz", ribbon: "study", order: 4, keywords: "test questions exam", run: section("quiz") },
      { id: "study-cards", title: "Flashcards of this file", label: "Flashcards", group: "Study", icon: "cards", ribbon: "study", order: 5, keywords: "deck anki spaced repetition", run: section("cards") },
      { id: "study-review", title: "Practice the flashcards that are due", label: "Practice", group: "Study", icon: "cards", ribbon: "study", order: 6, when: "always", keywords: "practise review anki spaced repetition", run: async () => (await cards()).review() },
      { id: "study-import", title: "Add flashcards from a file", group: "Study", icon: "cards", when: "always", keywords: "import csv anki deck table", run: async () => (await cards()).importCards() },
      { id: "study-export-anki", title: "Save all flashcards for Anki", group: "Study", icon: "cards", when: "always", keywords: "export deck", run: async () => (await cards()).exportAll("anki") },
      { id: "study-export-csv", title: "Save all flashcards as a table (CSV)", group: "Study", icon: "cards", when: "always", keywords: "export excel spreadsheet", run: async () => (await cards()).exportAll("csv") },
      { id: "study-cloud", title: "Word cloud", group: "Study", icon: "cloud", ribbon: "study", order: 7, run: async () => (await import("./cloud.js")).openCloud() },
      { id: "study-map", title: "Concept map", group: "Study", icon: "graph", ribbon: "study", order: 8, keywords: "graph network mind map", run: async () => (await import("./map.js")).openMap() },
      { id: "study-facts", title: "Find dates, amounts, links and abbreviations", label: "Facts", group: "Study", icon: "facts", ribbon: "study", order: 9, keywords: "email phone doi citation acronym abbreviation extract", run: section("facts") },
      { id: "study-stats", title: "Statistics of the text", label: "Text statistics", group: "Study", icon: "stats", ribbon: "study", order: 10, keywords: "word count reading time readability", run: section("stats") },
      { id: "study-word", title: "Look up a word in this file", label: "Word lookup", group: "Study", icon: "word", ribbon: "study", order: 11, keywords: "concordance frequency", run: () => section("word")(currentSelection()?.text) },
      { id: "study-search-all", title: "Search all your files", label: "Search all files", group: "Search", icon: "search", ribbon: "study", order: 12, when: "always", keys: "Ctrl+Shift+F", keywords: "library everywhere", run: async () => { const text = currentSelection()?.text ?? ""; (await import("./search.js")).openWith(text, "all"); } },
    );
    selectionAction(
      { id: "study-card", title: "Make a flashcard", icon: "cards", order: 40, run: async (selection) => (await cards()).fromSelection(selection) },
      { id: "study-word", title: "Look up this word", icon: "word", order: 42, when: ({ text }) => !/\s/.test(text), run: ({ text }) => section("word")(text) },
      { id: "study-search", title: "Search for this in all your files", icon: "search", order: 43, when: ({ text }) => text.length < 200, run: async ({ text }) => (await import("./search.js")).openWith(text, "all") },
    );
    paletteSource((query) => (query.length < 3 || /^\d+$/.test(query) ? [] : [
      ...(app.tab ? [{ title: `Search for “${query}” in this file`, hint: "Search", icon: "search", run: async () => (await import("./search.js")).openWith(query) }, { title: `Ask this file: ${query}`, hint: "Study", icon: "ask", run: () => section("ask")(query) }] : []),
      { title: `Search for “${query}” in all your files`, hint: "Search", icon: "search", run: async () => (await import("./search.js")).openWith(query, "all") },
    ]));
    outlineFallback(async (doc) => (await import("./outline.js")).makeOutline(doc));
    on("card-add", async (card) => (await cards()).addCard(card));
    let marks = null;
    on("find-change", () => { if (found.hits.length && !marks) marks = import("./marks.js").then((m) => m.draw()); });
    const due = statusItem({ id: "study-due", title: "Practice these flashcards now", run: async () => (await cards()).review() });
    on("ready", () => setTimeout(async () => { await idle(); (await cards()).showDue(due); }, 1500));
  },
};
