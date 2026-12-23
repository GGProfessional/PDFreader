/* The study panel: one tool at a time, chosen at the top. */
import { app, copyText, debounce, el, emit, emptyNote, isOpen, on, parsePages, plural, prefs, saveFile } from "../../core/api.js";
import { engine, failed, NO_TEXT, prepare } from "./client.js";
import { columns, jump, searchFor, toCsv } from "./common.js";

const SECTIONS = [["summary", "Summary"], ["ask", "Ask"], ["terms", "Key terms"], ["quiz", "Quiz"], ["cards", "Flashcards"], ["facts", "Facts"], ["stats", "Statistics"], ["word", "Word"]];
const nav = el("nav", { className: "study-nav", "aria-label": "Study tools" });
const content = el("div", { className: "study-body" });
let current = SECTIONS.some(([id]) => id === prefs.get("study-section")) ? prefs.get("study-section") : "summary", shownFor = null, ticket = 0;

export function mount(root) { root.append(nav, content); }
export function show() { if (shownFor !== `${app.doc?.id}/${current}`) draw(); }
export function showSection(name, argument) { current = name; prefs.set("study-section", name); draw(argument); }
on("tab-change", ({ tab }) => { if (tab && isOpen("study")) show(); else shownFor = null; });
on("index-ready", ({ doc, cached }) => { if (!cached && doc === app.doc && isOpen("study") && shownFor?.startsWith(doc.id) && content.dataset.empty) draw(); });

async function draw(argument) {
  const { doc } = app;
  if (!doc) return;
  shownFor = `${doc.id}/${current}`;
  const now = ++ticket;
  nav.replaceChildren(...SECTIONS.map(([id, label]) => el("button", { "aria-pressed": id === current, textContent: label, onclick: () => showSection(id) })));
  const root = el("div", { className: `study-section study-in-${current}` });
  content.replaceChildren(root);
  delete content.dataset.empty;
  if (current === "cards") return (await import("./cards.js")).section(root);
  root.append(el("p", { className: "note", textContent: "Reading the file…" }));
  try {
    const { words } = await prepare(doc);
    if (now !== ticket) return;
    root.replaceChildren();
    if (!words) { content.dataset.empty = "1"; return root.append(emptyNote("No text", NO_TEXT)); }
    await sections[current](root, doc, argument);
  } catch (error) { if (now === ticket) { root.replaceChildren(emptyNote("That did not work", "Try again, or open the file again.")); if (!error?.closed) console.error(error); } }
}

const sections = {
  async summary(root, doc) {
    let count = Math.min(25, Math.max(2, Number(prefs.get("study-length", 6)) || 6)), text = "";
    const out = el("ol", { className: "study-summary" });
    const slider = el("input", { type: "range", min: 2, max: 25, value: count, "aria-label": "Length of the summary" });
    const range = el("input", { type: "text", placeholder: `all ${doc.pages}`, "aria-label": "Pages to summarize, for example 5-20" });
    const label = el("output");
    const error = el("p", { className: "error" });
    const under = el("div", { className: "row study-wrap" }, el("button", { className: "button", textContent: "Copy", onclick: () => copyText(text) }), el("button", { className: "button", textContent: "Add to notes", onclick: () => emit("note-add", { text: `Summary of ${doc.baseName}\n\n${text}`, doc, page: 1 }) }));
    const run = async () => {
      const pages = range.value.trim() ? parsePages(range.value, doc.pages) : null;
      error.textContent = range.value.trim() && !pages ? `Enter pages between 1 and ${doc.pages}, such as 1-5, 8.` : "";
      if (error.textContent) return;
      const { sentences } = await engine(doc, "summary", { count, pages });
      label.textContent = plural(sentences.length, "sentence"); // a short file may have fewer than asked for
      for (const node of under.children) node.disabled = !sentences.length;
      text = sentences.map((s) => s.text).join(" ");
      out.replaceChildren(...sentences.map((s) => el("li", {}, el("button", { title: "Show this sentence in the file", onclick: () => jump(s, doc) }, s.text, " ", el("small", { textContent: `p. ${s.page}` })))));
      if (!sentences.length) out.replaceChildren(el("li", {}, "There are no full sentences on these pages."));
    };
    const later = debounce(() => run().catch(failed), 120);
    slider.oninput = () => { count = Number(slider.value); prefs.set("study-length", count); label.textContent = plural(count, "sentence"); later(); };
    range.oninput = debounce(() => run().catch(failed), 350);
    root.append(el("label", { className: "study-control" }, el("span", { textContent: "Length" }), slider, label), el("label", { className: "study-control" }, el("span", { textContent: "Pages" }), range), error, out, under,
      el("p", { className: "note", textContent: "These are the file's own sentences, chosen because their words matter most in it. Click one to see it in place." }));
    await run();
  },

  async terms(root, doc) {
    const list = await engine(doc, "terms", { count: 60 });
    if (!list.length) return root.append(emptyNote("No key terms", "This file is too short to tell."));
    const top = list[0].count;
    root.append(el("p", { className: "note", textContent: "The words and phrases that this file uses most. Click one to find it." }),
      el("div", { className: "study-terms" }, ...list.map(({ text, count }) => el("button", { onclick: () => searchFor(text), style: { "--share": `${Math.max(3, (count / top) * 100)}%` } }, el("span", { textContent: text }), el("small", { textContent: count.toLocaleString("en") })))),
      el("div", { className: "row study-wrap" }, el("button", { className: "button", textContent: "Copy", onclick: () => copyText(list.map((t) => t.text).join("\n")) }), el("button", { className: "button", textContent: "Save as a table", onclick: () => saveFile(toCsv([["Term", "Count"], ...list.map((t) => [t.text, t.count])]), `${doc.baseName} terms.csv`, "text/csv") })));
  },

  async ask(root, doc, question = "") {
    const field = el("input", { type: "text", placeholder: "When was the study published?", "aria-label": "Your question", value: typeof question === "string" ? question : "" });
    const out = el("div", { className: "study-answers", "aria-live": "polite" });
    const run = async () => {
      if (!field.value.trim()) return;
      const { passages, missing } = await engine(doc, "ask", { question: field.value });
      out.replaceChildren(...(missing.length ? [el("p", { className: "note", textContent: `Not in this file: ${missing.join(", ")}` })] : []),
        ...passages.map((hit) => el("blockquote", {}, el("p", {}, hit.before ? `${hit.before} ` : "", el("mark", { textContent: hit.text }), hit.after ? ` ${hit.after}` : ""), el("div", { className: "row" }, el("button", { className: "study-link", textContent: `Page ${hit.page}`, onclick: () => jump(hit, doc) }), el("button", { className: "study-link", textContent: "Copy", onclick: () => copyText(`${hit.text} (${doc.baseName}, page ${hit.page})`) })))));
      if (!passages.length) out.append(emptyNote("Nothing found", "No passage has these words. Try other words for the same thing."));
    };
    root.append(el("form", { className: "row", onsubmit: (e) => { e.preventDefault(); run().catch(failed); } }, field, el("button", { className: "button primary", textContent: "Find" })),
      el("p", { className: "note", textContent: "Shows the passages of this file that fit your question best. It finds text; it does not write an answer." }), out);
    if (field.value) await run();
    field.focus();
  },

  async quiz(root, doc) {
    let questions = [], at = 0, score = 0;
    const kept = doc.saved.data.study?.quizBest, best = Number.isInteger(kept) && kept >= 0 && kept <= 100 ? kept : undefined;
    const begin = async () => {
      questions = await engine(doc, "quiz", { count: 10 });
      at = score = 0;
      if (questions.length) ask(); else root.replaceChildren(emptyNote("No questions", "This file has too few full sentences to make a quiz from."));
    };
    const ask = () => {
      const q = questions[at];
      const gap = el("b", { className: "study-gap", textContent: "          " });
      const under = el("div", { className: "row study-wrap" });
      const answers = el("div", { className: "study-options", role: "group", "aria-label": "Answers" }, ...q.options.map((option, i) => el("button", { onclick: (e) => answer(option, e.currentTarget) }, el("kbd", { textContent: i + 1 }), el("span", { textContent: option }))));
      const answer = (option, button) => {
        const good = option === q.answer;
        if (good) score++;
        gap.textContent = q.answer;
        gap.classList.add("shown");
        for (const other of answers.children) { other.disabled = true; if (other.lastChild.textContent === q.answer) other.classList.add("good"); }
        if (!good) button.classList.add("wrong");
        const next = el("button", { className: "button primary", textContent: at + 1 < questions.length ? "Next question" : "See the result", onclick: () => { at++; if (at < questions.length) ask(); else finish(); } });
        under.replaceChildren(el("strong", { role: "status", textContent: good ? "Right" : "Not quite" }), next, el("button", { className: "study-link", textContent: `Page ${q.page}`, onclick: () => jump(q, doc) }), !good && el("button", { className: "study-link", textContent: "Make a flashcard", onclick: () => emit("card-add", { front: `${q.before}_____${q.after}`, back: q.answer, doc, page: q.page }) }));
        next.focus();
      };
      root.onkeydown = (e) => { const i = Number(e.key) - 1; if (answers.children[i] && !answers.children[i].disabled) { e.preventDefault(); e.stopPropagation(); answers.children[i].click(); } };
      root.replaceChildren(el("div", { className: "study-progress" }, el("progress", { max: questions.length, value: at, "aria-label": "Progress" }), el("small", { textContent: `${at + 1} of ${questions.length}` })), el("p", { className: "study-question" }, q.before, gap, q.after), answers, under);
      answers.firstChild.focus({ preventScroll: true });
    };
    const finish = () => {
      root.onkeydown = null;
      const data = doc.saved.data.study = doc.saved.data.study && typeof doc.saved.data.study === "object" ? doc.saved.data.study : {};
      if (!(data.quizBest <= 100)) delete data.quizBest;
      const share = Math.round((score / questions.length) * 100);
      if (!(data.quizBest >= share)) { data.quizBest = share; doc.changed("data"); }
      root.replaceChildren(el("h3", { textContent: `${score} of ${questions.length} right` }), el("p", { textContent: score === questions.length ? "Every single one. Well done." : `Your best in this file: ${data.quizBest}%` }), el("button", { className: "button primary", textContent: "New questions", onclick: () => begin().catch(failed) }));
      root.lastChild.focus();
      if (score === questions.length) emit("celebrate", { text: "Perfect quiz" });
    };
    root.append(el("p", { textContent: "Ten sentences from this file, each with a gap. Pick what belongs there." }), ...(best !== undefined ? [el("p", { className: "note", textContent: `Your best so far: ${best}%` })] : []), el("button", { className: "button primary", textContent: "Start the quiz", onclick: () => begin().catch(failed) }));
  },

  async facts(root, doc) {
    const [facts, short] = await Promise.all([engine(doc, "facts"), engine(doc, "acronyms")]);
    const KINDS = [["date", "Dates"], ["money", "Money"], ["email", "Email addresses"], ["link", "Web addresses"], ["phone", "Phone numbers"], ["doi", "DOIs"], ["citation", "Citations"]];
    const rows = [["Kind", "Text", "Times", "First page"], ...short.map((s) => ["Abbreviation", s.long ? `${s.short}: ${s.long}` : s.short, s.count ?? 1, s.page]), ...KINDS.flatMap(([kind, label]) => facts[kind].map((f) => [label, f.text, f.count, f.page]))];
    if (rows.length === 1) return root.append(emptyNote("Nothing found", "No abbreviations, dates, amounts, addresses or citations were found in this file."));
    const group = (label, items, line) => items.length > 0 && el("details", { open: true }, el("summary", {}, label, " ", el("small", { textContent: items.length }), el("button", { className: "study-link", textContent: "Copy", "aria-label": `Copy: ${label}`, onclick: (e) => { e.preventDefault(); copyText(items.map((item) => (item.short ? `${item.short}\t${item.long}` : item.text)).join("\n")); } })),
      el("div", { className: "study-list" }, ...items.slice(0, 200).map((item) => el("div", { className: "item" }, el("button", { className: "go", title: "Show it in the file", onclick: () => jump(item, doc) }, line(item), el("small", { textContent: item.count > 1 ? `${item.count}×, p. ${item.page}` : `p. ${item.page}` }))))), items.length > 200 && el("p", { className: "note", textContent: `The first 200 of ${items.length}. Save the table to get them all.` }));
    root.append(el("button", { className: "button", textContent: "Save everything as a table", onclick: () => saveFile(toCsv(rows), `${doc.baseName} facts.csv`, "text/csv") }),
      ...[group("Abbreviations", short, (item) => el("span", {}, el("strong", { textContent: item.short }), item.long ? ` ${item.long}` : el("small", { textContent: " not explained in the file" }))), ...KINDS.map(([kind, label]) => group(label, facts[kind], (item) => el("span", { textContent: item.text })))].filter(Boolean));
  },

  async stats(root, doc) {
    const s = await engine(doc, "stats");
    const time = s.minutes < 1 ? "Less than a minute" : s.minutes < 90 ? `${Math.round(s.minutes)} min` : `${Math.floor(s.minutes / 60)} h ${Math.round(s.minutes % 60)} min`;
    const level = s.ease === null ? null : s.ease >= 80 ? "Easy" : s.ease >= 60 ? "Plain English" : s.ease >= 45 ? "Fairly hard" : s.ease >= 30 ? "Hard" : "Very hard";
    const line = (label, value, hint) => [el("dt", {}, label, hint && el("small", { textContent: hint })), el("dd", { textContent: value })];
    root.append(el("dl", { className: "study-numbers" }, ...line("Words", s.words.toLocaleString("en")), ...line("Reading time", time, "At 238 words a minute"), ...line("Sentences", s.sentences.toLocaleString("en")), ...line("Different words", s.unique.toLocaleString("en")), ...(s.sentences ? line("Words in a sentence", s.perSentence.toFixed(1)) : []), ...line("Letters in a word", s.letters.toFixed(1)),
      ...(level ? line("Readability", level, `Flesch score ${Math.round(s.ease)}. Higher is easier`) : [])));
    if (doc.pages > 1) root.append(el("h3", { textContent: "Words on each page" }), columns(s.perPage, { label: "Click a column to go to the page.", unit: "words", onpick: (page) => app.view.goTo(page) }));
    if (s.longest.length) root.append(el("h3", { textContent: "Longest words" }), el("div", { className: "study-chips" }, ...s.longest.map((w) => el("button", { textContent: w, onclick: () => searchFor(w) }))));
    const others = [...app.docs.values()].filter((other) => other !== doc);
    if (others.length) {
      const pick = el("select", { "aria-label": "Compare with" }, el("option", { value: "", textContent: "Choose an open file" }), ...others.map((other) => el("option", { value: other.id, textContent: other.name })));
      const out = el("div");
      pick.onchange = async () => {
        const other = app.docs.get(pick.value);
        if (!other) return out.replaceChildren();
        out.replaceChildren(el("p", { className: "note", textContent: "Comparing…" }));
        try {
          await prepare(other);
          const c = await engine(doc, "compare", { other: other.id });
          const chips = (title, list) => [el("h3", { textContent: title }), el("div", { className: "study-chips" }, ...(list.length ? list.map((w) => el("button", { textContent: w, onclick: () => searchFor(w) })) : [el("small", { textContent: "None" })]))];
          out.replaceChildren(el("p", { textContent: `${c.shared.toLocaleString("en")} of ${c.total.toLocaleString("en")} words are in both files.` }), ...chips("Common to both", c.both), ...chips("Only in this file", c.onlyA), ...chips(`Only in ${other.baseName}`, c.onlyB));
        } catch (error) { failed(error); }
      };
      root.append(el("h3", { textContent: "Compare the words with another file" }), pick, out);
    }
  },

  async word(root, doc, asked = "") {
    const field = el("input", { type: "text", placeholder: "A word", "aria-label": "Word to look up", value: typeof asked === "string" ? asked.split(/\s/)[0] ?? "" : "" });
    const out = el("div", { className: "study-section" });
    const run = async () => {
      if (!field.value.trim()) return;
      const w = await engine(doc, "word", { word: field.value });
      if (!w?.count) return out.replaceChildren(emptyNote("Not in this file", `“${field.value}” does not appear here.`));
      out.replaceChildren(el("p", {}, el("strong", { textContent: plural(w.count, "time") }), ` on ${plural(w.perPage.filter(Boolean).length, "page")}`),
        w.forms.length > 1 ? el("p", { className: "note", textContent: `Written as ${w.forms.map(([form, n]) => `${form} (${n})`).join(", ")}` }) : "",
        doc.pages > 1 ? columns(w.perPage, { label: "Where it appears. Click a column to go there.", unit: "times", onpick: (page) => { const next = w.perPage.findIndex((n, i) => n && i + 1 >= page); app.view.goTo(next < 0 ? page : next + 1); } }) : "",
        ...(w.near.length ? [el("h3", { textContent: "Often close to it" }), el("div", { className: "study-chips" }, ...w.near.map(([other, n]) => el("button", { title: `${n} times`, textContent: other, onclick: () => { field.value = other; run().catch(failed); } })))] : []),
        el("h3", { textContent: "In context" }), el("div", { className: "study-kwic" }, ...w.lines.map((hit) => el("button", { title: `Page ${hit.page}`, onclick: () => jump(hit, doc) }, el("span", { className: /\s$/.test(hit.before) ? "gap" : "" }, el("bdi", { textContent: hit.before })), el("b", { textContent: hit.text }), el("span", { textContent: hit.after })))),
        w.count > w.lines.length ? el("p", { className: "note", textContent: `The first ${w.lines.length} are shown.` }) : "");
    };
    root.append(el("form", { className: "row", onsubmit: (e) => { e.preventDefault(); run().catch(failed); } }, field, el("button", { className: "button primary", textContent: "Look up" })), out);
    if (field.value) await run(); else field.focus();
  },
};
