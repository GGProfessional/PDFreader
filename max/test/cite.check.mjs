// Checks the cite feature: the styles against published examples, the file formats, and the whole thing in a browser.
// Usage: node test/cite.check.mjs [--dir dist] [--port 5418] [--shots folder]
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts, rgb } from "@cantoo/pdf-lib";
import { browse } from "./browser.mjs";
import { mixed } from "./fixtures.mjs";
import { nameLine, parseName, parseNames } from "../src/features/cite/names.js";
import { byAuthor, html, inText, plain, reference, sentenceCase, STYLES, titleCase, withLetters } from "../src/features/cite/styles.js";
import { readBibtex, readRis, toBibtex, toCsl, toRis } from "../src/features/cite/formats.js";
import { cleanItem } from "../src/features/cite/item.js";
import { splitEntries } from "../src/features/cite/entries.js";
import { citationAt } from "../src/features/cite/intext.js";

const option = (name, fallback) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback; };
const shots = option("--shots", "");
let bad = 0, good = 0;
const check = (label, ok, info = "") => { if (!ok) bad++; else good++; if (!ok || info !== "") console.log(`${ok ? "ok  " : "FAIL"} ${label}${info === "" ? "" : `: ${typeof info === "string" ? info : JSON.stringify(info)}`}`); };
const same = (label, got, want) => check(label, got === want, got === want ? "" : `\n     got  ${got}\n     want ${want}`);
const people = (...names) => names.map(parseName);
const make = (type, authors, rest) => cleanItem({ type, authors: people(...authors), ...rest, editors: people(...(rest.editors ?? [])) });

/* ---- Styles. The wanted texts are the examples of the style guides themselves, or follow them exactly. */
const star = (text) => text.replace(/[\uE000\uE001]/g, "*");
const storybooks = make("article", ["Grady, J. S.", "Her, M.", "Moreno, G.", "Perez, C.", "Yelinek, J."], { title: "Emotions in storybooks: A comparison of storybooks that represent ethnic and racial groups in the United States", container: "Psychology of Popular Media Culture", year: "2019", volume: "8", issue: "3", pages: "207-217", doi: "https://doi.org/10.1037/ppm0000185" });
same("APA article", star(reference(storybooks, "apa")), "Grady, J. S., Her, M., Moreno, G., Perez, C., & Yelinek, J. (2019). Emotions in storybooks: A comparison of storybooks that represent ethnic and racial groups in the United States. *Psychology of Popular Media Culture*, *8*(3), 207–217. https://doi.org/10.1037/ppm0000185");
same("APA in text", inText(storybooks, "apa", { page: "210" }), "(Grady et al., 2019, p. 210)");
const prejudice = make("book", ["Jackson, L. M."], { title: "The psychology of prejudice: From attitudes to social action", year: "2019", edition: "2nd", publisher: "American Psychological Association", doi: "10.1037/0000168-000" });
same("APA book", star(reference(prejudice, "apa")), "Jackson, L. M. (2019). *The psychology of prejudice: From attitudes to social action* (2nd ed.). American Psychological Association. https://doi.org/10.1037/0000168-000");
const culinary = make("chapter", ["Aron, L.", "Botella, M.", "Lubart, T."], { title: "Culinary arts: Talent and their development", year: "2019", editors: ["Subotnik, R. F.", "Olszewski-Kubilius, P.", "Worrell, F. C."], container: "The psychology of high performance: Developing human potential into domain-specific talent", pages: "345–359", publisher: "American Psychological Association", doi: "10.1037/0000120-016" });
same("APA chapter", star(reference(culinary, "apa")), "Aron, L., Botella, M., & Lubart, T. (2019). Culinary arts: Talent and their development. In R. F. Subotnik, P. Olszewski-Kubilius, & F. C. Worrell (Eds.), *The psychology of high performance: Developing human potential into domain-specific talent* (pp. 345–359). American Psychological Association. https://doi.org/10.1037/0000120-016");
const harris = make("thesis", ["Harris, L."], { title: "Instructional leadership perceptions and practices of elementary school leaders", year: "2014", publisher: "University of Virginia" });
same("APA unpublished thesis", star(reference(harris, "apa")), "Harris, L. (2014). *Instructional leadership perceptions and practices of elementary school leaders* [Unpublished doctoral dissertation]. University of Virginia.");
const many = make("article", Array.from({ length: 21 }, (_, n) => `Name${String.fromCharCode(65 + n)}, A.`), { title: "Many hands", container: "Work", year: "2020" });
check("APA: 21 authors are cut to 19 and the last", reference(many, "apa").includes("NameS, A., … NameU, A. (2020)") && !reference(many, "apa").includes("NameT"));
const king = make("book", ["King, Martin Luther, Jr."], { title: "Why we can’t wait", year: "1964", publisher: "Harper & Row" });
same("APA: Jr.", star(reference(king, "apa")), "King, M. L., Jr. (1964). *Why we can’t wait*. Harper & Row.");
const who = make("report", ["World Health Organization"], { title: "World report on ageing and health", year: "2015", publisher: "World Health Organization" });
same("APA: the publisher is the author", star(reference(who, "apa")), "World Health Organization. (2015). *World report on ageing and health*.");
const nobody = make("article", [], { title: "What is it?", container: "Magazine", year: "" });
same("APA: no author, no date", star(reference(nobody, "apa")), "What is it? (n.d.). *Magazine*.");
same("APA in text: no author", inText({ ...nobody, year: "2001" }, "apa"), "(“What is it,” 2001)");
const sartre = make("book", ["Sartre, Jean-Paul", "van der Berg, Anna"], { title: "On names", year: "1950", publisher: "Gallimard" });
same("APA: hyphens and particles", star(reference(sartre, "apa")), "Sartre, J.-P., & van der Berg, A. (1950). *On names*. Gallimard.");
same("APA in text: two", `${inText(sartre, "apa")} ${inText(sartre, "apa", { narrative: true, page: "3-5" })}`, "(Sartre & van der Berg, 1950) Sartre and van der Berg (1950, pp. 3–5)");
const attention = make("preprint", ["Ashish Vaswani", "Noam Shazeer", "Niki Parmar", "Jakob Uszkoreit", "Llion Jones", "Aidan N. Gomez", "Łukasz Kaiser", "Illia Polosukhin"], { title: "Attention is all you need", year: "2017", arxiv: "1706.03762" });
check("APA preprint", star(reference(attention, "apa")).endsWith("Kaiser, Ł., & Polosukhin, I. (2017). *Attention is all you need* (arXiv:1706.03762). arXiv. https://doi.org/10.48550/arXiv.1706.03762"));

const taiwan = make("article", ["Keng, Shao-Hsun", "Lin, Chun-Hung", "Orazem, Peter F."], { title: "Expanding College Access in Taiwan, 1978–2014: Effects on Graduate Quality and Income Inequality", container: "Journal of Human Capital", year: "2017", volume: "11", issue: "1", pages: "1-34", doi: "10.1086/690235" });
same("Chicago article", star(reference(taiwan, "chicago")), "Keng, Shao-Hsun, Chun-Hung Lin, and Peter F. Orazem. 2017. “Expanding College Access in Taiwan, 1978–2014: Effects on Graduate Quality and Income Inequality.” *Journal of Human Capital* 11 (1): 1–34. https://doi.org/10.1086/690235.");
same("Chicago in text", inText(taiwan, "chicago", { page: "9–10" }), "(Keng, Lin, and Orazem 2017, 9–10)");
same("Chicago in text: four", inText(storybooks, "chicago"), "(Grady et al. 2019)");
const curious = make("book", ["Grazer, Brian", "Fishman, Charles"], { title: "A Curious Mind: The Secret to a Bigger Life", year: "2015", place: "New York", publisher: "Simon & Schuster" });
same("Chicago book", star(reference(curious, "chicago")), "Grazer, Brian, and Charles Fishman. 2015. *A Curious Mind: The Secret to a Bigger Life*. New York: Simon & Schuster.");
const walking = make("chapter", ["Thoreau, Henry David"], { title: "Walking", container: "The Making of the American Essay", editors: ["D’Agata, John"], pages: "167-195", year: "2016", place: "Minneapolis", publisher: "Graywolf Press" });
same("Chicago chapter", star(reference(walking, "chicago")), "Thoreau, Henry David. 2016. “Walking.” In *The Making of the American Essay*, edited by John D’Agata, 167–95. Minneapolis: Graywolf Press.");
const lear = make("thesis", ["Rutz, Cynthia Lillian"], { title: "King Lear and Its Folktale Analogues", year: "2013", publisher: "University of Chicago" });
same("Chicago thesis", star(reference(lear, "chicago")), "Rutz, Cynthia Lillian. 2013. “King Lear and Its Folktale Analogues.” PhD diss., University of Chicago.");
for (const [from, to] of [["3-10", "3–10"], ["71-72", "71–72"], ["100-104", "100–104"], ["1100-1113", "1100–1113"], ["101-108", "101–8"], ["808-833", "808–33"], ["1103-1104", "1103–4"], ["321-328", "321–28"], ["498-532", "498–532"], ["1087-1089", "1087–89"], ["1496-1500", "1496–500"], ["11564-11615", "11564–615"], ["12991-13001", "12991–3001"]]) check(`Chicago pages ${from}`, reference({ ...taiwan, pages: from }, "chicago").includes(`: ${to}. `), reference({ ...taiwan, pages: from }, "chicago").includes(`: ${to}. `) ? "" : reference({ ...taiwan, pages: from }, "chicago"));

same("MLA three authors", star(reference(taiwan, "mla")), "Keng, Shao-Hsun, et al. “Expanding College Access in Taiwan, 1978–2014: Effects on Graduate Quality and Income Inequality.” *Journal of Human Capital*, vol. 11, no. 1, 2017, pp. 1–34, https://doi.org/10.1086/690235.");
same("MLA two authors", star(reference(curious, "mla")), "Grazer, Brian, and Charles Fishman. *A Curious Mind: The Secret to a Bigger Life*. Simon & Schuster, 2015.");
same("MLA chapter", star(reference(walking, "mla")), "Thoreau, Henry David. “Walking.” *The Making of the American Essay*, edited by John D’Agata, Graywolf Press, 2016, pp. 167–95.");
same("MLA in text", `${inText(curious, "mla", { page: "12" })} ${inText(taiwan, "mla", { page: "3" })}`, "(Grazer and Fishman 12) (Keng et al. 3)");
check("MLA pages", reference({ ...taiwan, pages: "103-104" }, "mla").includes("pp. 103–04") && reference({ ...taiwan, pages: "923-1003" }, "mla").includes("pp. 923–1003") && reference({ ...taiwan, pages: "395-401" }, "mla").includes("pp. 395–401"));

const franklin = make("chapter", ["Franklin, A.W."], { title: "Management of the problem", year: "2012", editors: ["Smith, S.M."], container: "The maltreatment of children", place: "Lancaster", publisher: "MTP", pages: "83-95" });
same("Harvard chapter", star(reference(franklin, "harvard")), "Franklin, A.W. (2012) ‘Management of the problem’, in S.M. Smith (ed.) *The maltreatment of children*. Lancaster: MTP, pp. 83–95.");
const tree = make("article", ["Smith, John R.", "Jones, Ann"], { title: "Trees in towns", container: "Urban Studies", year: "2019", volume: "12", issue: "3", pages: "1-20", doi: "10.1000/xyz" });
same("Harvard article", star(reference(tree, "harvard")), "Smith, J.R. and Jones, A. (2019) ‘Trees in towns’, *Urban Studies*, 12(3), pp. 1–20. Available at: https://doi.org/10.1000/xyz.");
same("Harvard: four authors", star(reference(storybooks, "harvard")).slice(0, 31), "Grady, J.S. *et al.* (2019) ‘Em");
same("Harvard in text", star(`${inText(tree, "harvard", { page: "4" })} ${inText(storybooks, "harvard")}`), "(Smith and Jones, 2019, p. 4) (Grady *et al.*, 2019)");

const robot = make("book", ["Klaus, B.", "Horn, P."], { title: "Robot Vision", year: "1986", place: "Cambridge, MA, USA", publisher: "MIT Press" });
same("IEEE book", star(reference(robot, "ieee")), "B. Klaus and P. Horn, *Robot Vision*. Cambridge, MA, USA: MIT Press, 1986.");
const stein = make("chapter", ["Stein, L."], { title: "Random patterns", container: "Computers and You", editors: ["Brake, J. S."], place: "New York, NY, USA", publisher: "Wiley", year: "1994", pages: "55-70" });
same("IEEE chapter", star(reference(stein, "ieee")), "L. Stein, “Random patterns,” in *Computers and You*, J. S. Brake, Ed. New York, NY, USA: Wiley, 1994, pp. 55–70.");
same("IEEE article", star(reference({ ...tree, month: 3 }, "ieee")), "J. R. Smith and A. Jones, “Trees in towns,” *Urban Studies*, vol. 12, no. 3, pp. 1–20, Mar. 2019, doi: 10.1000/xyz.");
same("IEEE preprint", star(reference(attention, "ieee")), "A. Vaswani *et al.*, “Attention is all you need,” 2017, *arXiv:1706.03762*.");
same("IEEE in text", inText(tree, "ieee", { number: 3, page: "4" }), "[3, p. 4]");

const halpern = make("article", ["Halpern SD", "Ubel PA", "Caplan AL"], { title: "Solid-organ transplantation in HIV-infected patients", container: "N Engl J Med", year: "2002", volume: "347", issue: "4", pages: "284-287" });
same("Vancouver article", reference(halpern, "vancouver"), "Halpern SD, Ubel PA, Caplan AL. Solid-organ transplantation in HIV-infected patients. N Engl J Med. 2002;347(4):284-7.");
const rose = make("article", ["Rose ME", "Huerbin MB", "Melick J", "Marion DW", "Palmer AM", "Schiding JK", "Kochanek PM"], { title: "Regulation of interstitial excitatory amino acid concentrations after cortical contusion injury", container: "Brain Res", year: "2002", volume: "935", issue: "1-2", pages: "40-46" });
same("Vancouver: more than six", reference(rose, "vancouver"), "Rose ME, Huerbin MB, Melick J, Marion DW, Palmer AM, Schiding JK, et al. Regulation of interstitial excitatory amino acid concentrations after cortical contusion injury. Brain Res. 2002;935(1-2):40-6.");
const murray = make("book", ["Murray PR", "Rosenthal KS", "Kobayashi GS", "Pfaller MA"], { title: "Medical microbiology", edition: "4", place: "St. Louis", publisher: "Mosby", year: "2002" });
same("Vancouver book", reference(murray, "vancouver"), "Murray PR, Rosenthal KS, Kobayashi GS, Pfaller MA. Medical microbiology. 4th ed. St. Louis: Mosby; 2002.");
const tumor = make("chapter", ["Meltzer PS", "Kallioniemi A", "Trent JM"], { title: "Chromosome alterations in human solid tumors", editors: ["Vogelstein B", "Kinzler KW"], container: "The genetic basis of human cancer", place: "New York", publisher: "McGraw-Hill", year: "2002", pages: "93-113" });
same("Vancouver chapter", reference(tumor, "vancouver"), "Meltzer PS, Kallioniemi A, Trent JM. Chromosome alterations in human solid tumors. In: Vogelstein B, Kinzler KW, editors. The genetic basis of human cancer. New York: McGraw-Hill; 2002. p. 93-113.");
const infant = make("thesis", ["Borkowski MM"], { title: "Infant sleep and feeding: a telephone survey of Hispanic Americans", place: "Mount Pleasant (MI)", publisher: "Central Michigan University", year: "2002" });
same("Vancouver thesis", reference(infant, "vancouver"), "Borkowski MM. Infant sleep and feeding: a telephone survey of Hispanic Americans [dissertation]. Mount Pleasant (MI): Central Michigan University; 2002.");

const samples = [storybooks, prejudice, culinary, harris, king, who, nobody, sartre, attention, taiwan, curious, walking, lear, franklin, tree, robot, stein, halpern, tumor, make("webpage", ["Bouman, Katie"], { title: "How a picture is made", container: "Site", url: "https://example.com/a", accessed: "2024-03-05", year: "2016", month: 11, day: 2 }), make("report", [], { title: "Alone" }), make("book", [], { editors: ["Ann Lee"], title: "Edited", year: "2001" })];
for (const item of samples) for (const [style] of STYLES) { const text = plain(reference(item, style)); if (/undefined|null|\[object|\.\.|,,|, \.| ,|\(\)|‘’|“”|\s\s|false/.test(text) || !/[.\w/]$/.test(text)) check(`clean text ${style}`, false, text); }
same("APA web page", star(reference(samples.at(-3), "apa")), "Bouman, K. (2016, November 2). *How a picture is made*. Site. https://example.com/a");
same("Harvard web page", star(reference(samples.at(-3), "harvard")), "Bouman, K. (2016) *How a picture is made*. Site. Available at: https://example.com/a (Accessed: 5 March 2024).");
same("Markup in a title stays text", html(reference(make("book", ["Ann Lee"], { title: "<b>x</b>", year: "2001" }), "apa")), "Lee, A. (2001). <i>&lt;b&gt;x&lt;/b&gt;</i>.");
same("Sentence case", sentenceCase("The Structure of DNA: A Review of mRNA in Mice"), "The structure of DNA: A review of mRNA in mice");
same("Sentence case leaves sentences alone", sentenceCase("Expanding college access in Taiwan"), "Expanding college access in Taiwan");
same("Title case", titleCase("the structure of DNA: a review of life in the sea"), "The Structure of DNA: A Review of Life in the Sea");
const twins = withLetters([make("book", ["Ann Lee"], { title: "Zoo", year: "2001" }), make("book", ["Ann Lee"], { title: "Ark", year: "2001" }), make("book", ["Bo Lee"], { title: "Ark", year: "2001" })], "apa");
same("Letters for the same year", twins.map((item) => inText(item, "apa")).join(" "), "(Lee, 2001b) (Lee, 2001a) (Lee, 2001)");
check("Sorted by author", [taiwan, storybooks, curious, attention].sort(byAuthor).map((item) => item.authors[0].family).join() === "Grady,Grazer,Keng,Vaswani");

/* ---- Names */
for (const [text, want] of [["Guido van Rossum", "van Rossum, Guido"], ["Beethoven, Ludwig van", "van Beethoven, Ludwig"], ["Martin Luther King Jr.", "King, Martin Luther, Jr."], ["King, Jr., Martin Luther", "King, Martin Luther, Jr."], ["Smith JA", "Smith, JA"], ["José Ortega y Gasset", "Ortega y Gasset, José"], ["Quoc Le", "Le, Quoc"], ["World Health Organization", "World Health Organization"], ["{Jane Smith}", "{Jane Smith}"]]) same(`name ${text}`, nameLine(parseName(text)), want);
for (const [text, want] of [["A. Smith, B. Jones and C. Doe", "Smith, A.|Jones, B.|Doe, C."], ["Smith JA, Jones B, de la Cruz M", "Smith, JA|Jones, B|de la Cruz, M"], ["Smith, A., Jones, B. C., & van Dyk, D.", "Smith, A.|Jones, B. C.|van Dyk, D."], ["Smith, Ann and Jones, Bob", "Smith, Ann|Jones, Bob"], ["John Smith, Jr., Ann Lee", "Smith, John, Jr.|Lee, Ann"]]) same(`names ${text}`, parseNames(text).map(nameLine).join("|"), want);

/* ---- Files */
const comparable = (item) => { const { accessed, type, ...rest } = item; return JSON.stringify(Object.entries({ ...rest, pages: item.pages }).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))); };
const back = readBibtex(toBibtex(samples));
check("BibTeX comes back the same", back.length === samples.length && samples.every((item, n) => comparable(item) === comparable(back[n])), samples.map((item, n) => (comparable(item) === comparable(back[n] ?? {}) ? "" : `\n${comparable(item)}\n${comparable(back[n] ?? {})}`)).join(""));
const ris = readRis(toRis(samples));
check("RIS comes back the same", ris.length === samples.length && samples.every((item, n) => comparable(item) === comparable(ris[n])), samples.map((item, n) => (comparable(item) === comparable(ris[n] ?? {}) ? "" : `\n${comparable(item)}\n${comparable(ris[n] ?? {})}`)).join(""));
check("CSL-JSON", (() => { const list = JSON.parse(toCsl(samples)); return list.length === samples.length && new Set(list.map(({ id }) => id)).size === list.length && list[0].issued["date-parts"][0][0] === 2019 && list[0].author[1].family === "Her"; })());
const bib = readBibtex(String.raw`% a comment, with an @ in it
@string{jmlr = "Journal of Machine " # {Learning}}
@comment{ignored @article{x, title={no}} }
@Article{mueller2001, author = {M{\"u}ller, J{\"o}rg and van der Berg, Anna and {The {ATLAS} Collaboration} and others}, title = "The {DNA} of \emph{caf\'e} \& {\ss}tra{\ss}e -- part~1", journal = jmlr, year = 2001, month = mar, pages = {12--34}, doi = {https://doi.org/10.1000/a_b}, }
@broken{oops, title = {never closed
@book(knuth, author="Donald E. Knuth", title={The Art}, publisher={Addison--Wesley}, year={1997}, edition={3rd})`);
check("BibTeX with accents, macros and damage", bib.length === 2 && bib[0].authors.map(nameLine).join("|") === "Müller, Jörg|van der Berg, Anna|The ATLAS Collaboration" && bib[0].title === "The DNA of café & ßtraße – part 1" && bib[0].container === "Journal of Machine Learning" && bib[0].month === 3 && bib[0].pages === "12-34" && bib[0].doi === "10.1000/a_b" && bib[1].authors[0].family === "Knuth", bib.length === 2 && bib[0].authors.length === 3 && bib[0].title.startsWith("The DNA of café") ? "" : bib);
check("Bad values are refused", (() => { const item = cleanItem({ type: "x", title: ["no"], doi: "javascript:1", url: "javascript:alert(1)", month: 13, authors: [{ family: { a: 1 } }, "x"] }); return item.type === "report" && !item.title && !item.doi && !item.url && !item.month && !item.authors.length; })());

/* ---- Reference lists and in-text citations, from lines of text */
const lines = (text, x = 60) => text.split("\n").map((line, n) => ({ page: 1, text: line.trim(), x: x + (line.startsWith("  ") ? 18 : 0), y: 700 - n * 14, size: 10, right: 520, column: 0 }));
let list = splitEntries(lines("[1] A. Smith, “One,” 2001.\n  Second line, 2002.\n[2] B. Jones. Two. 2003.\n[3] C. Doe. Three. [4] is not a start.\n[4] D. Four. 1999."));
check("list with [1]", list.length === 4 && list[0].text.endsWith("Second line, 2002.") && list[3].label === "4", list.length === 4 ? "" : list);
list = splitEntries(lines("1. Smith A. One. J Med.\n  2001;12:3.\n2. Jones B. Two. 1999.\n  12. is a page\n3. Doe C. Three. 2005."));
check("list with 1.", list.length === 3 && list[1].text.includes("12. is a page"), list.length === 3 ? "" : list);
list = splitEntries(lines("Grady, J. S., & Her, M. (2019). Emotions in story-\n  books. Journal, 8(3), 207.\nJackson, L. M. (2019a). Prejudice.\nJackson, L. M. (2019b). More of\n  it. Publisher.\nvan der Berg, A. (1950). Names."));
check("list with hanging lines", list.length === 4 && list[0].text.includes("in storybooks. Journal"), list.length === 4 ? "" : list);
const at = (text, word, where = list) => (citationAt(text, text.indexOf(word) + 1, where)?.entries ?? []).map((entry) => entry.text.slice(0, 22)).join("|");
same("in text (Smith & Jones, 2019)", at("as shown (Grady & Her, 2019; van der Berg, 1950, p. 4) here", "Grady"), "Grady, J. S., & Her, M");
same("in text: second of two", at("as shown (Grady & Her, 2019; van der Berg, 1950, p. 4) here", "1950"), "van der Berg, A. (1950");
same("in text: with a letter", at("says Jackson (2019b) that", "2019b"), "Jackson, L. M. (2019b)");
same("in text: not a citation", at("in the year (about 2019) he", "2019") + at("Section (see 2019)", "see"), "");
const numbered = splitEntries(lines("[1] One. 2001.\n[2] Two. 2002.\n[3] Three. 2003.\n[4] Four. 2004."));
same("in text [2-4]", at("see [1, 2–4] now", "2–", numbered), "Two. 2002.|Three. 2003.|Four. 2004.");
same("in text [12] of a list with 4", at("see [12] now", "12", numbered), "");
if (process.argv.includes("--quick")) { console.log(`${good} checks passed, ${bad} failed`); process.exit(bad ? 1 : 0); }

/* ---- In the browser, with two made-up papers */
const folder = mkdtempSync(join(tmpdir(), "cite-"));
const path = (name, bytes) => { writeFileSync(join(folder, name), bytes); return join(folder, name); };
const FILLER = "The lamps were counted every night and the results were written down by hand before the harbour closed for the winter season.";
async function paper({ columns, title, authors, top, body, refs, hanging, info }) {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.TimesRoman), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  if (info) { pdf.setTitle(info.title); pdf.setAuthor(info.author); }
  const wide = columns === 2 ? 232 : 475, lefts = columns === 2 ? [60, 303] : [60];
  let page, y, column = -1, bottom = 70;
  const newPage = () => { page = pdf.addPage([595, 842]); page.drawText("Harbour Studies", { x: 60, y: 815, size: 8, font }); page.drawText(String(pdf.getPageCount()), { x: 290, y: 30, size: 9, font }); column = 0; y = 780; };
  const next = () => { if (++column >= lefts.length) newPage(); else y = pdf.getPageCount() === 1 ? 620 : 780; };
  newPage();
  page.drawText(top, { x: 60, y: 795, size: 9, font });
  for (const line of title) { page.drawText(line, { x: 60, y: y - 20, size: 20, font: bold }); y -= 24; }
  y -= 24;
  let x = 60;
  for (const [name, note] of authors) { page.drawText(name, { x, y, size: 12, font }); x += font.widthOfTextAtSize(name, 12); if (note) { page.drawText(note, { x, y: y + 4, size: 7, font }); x += font.widthOfTextAtSize(note, 7); } }
  page.drawText("Department of Lamps, University of the Harbour", { x: 60, y: y - 16, size: 9, font });
  if (columns === 2) { page.drawText("Lanterns matter", { x: 60, y: 650, size: 10.5, font }); page.drawText("3", { x: 61 + font.widthOfTextAtSize("Lanterns matter", 10.5), y: 654, size: 6, font }); }
  y = 620;
  const write = (text, size, face = font, indent = 0) => {
    let line = "", first = true;
    const put = () => { if (y < bottom) next(); page.drawText(line, { x: lefts[column] + (first ? 0 : indent), y, size, font: face }); y -= size * 1.25; line = ""; first = false; };
    for (const word of text.split(" ")) { const more = line ? `${line} ${word}` : word; if (face.widthOfTextAtSize(more, size) > wide - (first ? 0 : indent) && line) { put(); line = word; } else line = more; }
    if (line) put();
  };
  for (const part of body) {
    if (part.figure) { if (y < bottom + 190) next(); y -= 10; page.drawRectangle({ x: lefts[column] + 30, y: y - 120, width: 150, height: 120, color: rgb(0.2, 0.4, 0.8) }); page.drawText("axis", { x: lefts[column] + 90, y: y - 132, size: 7, font }); y -= 150; write(part.figure, 9); y -= 14; } else if (part.table) { if (y < bottom + 120) next(); y -= 10; write(part.table, 9); for (const row of [["Year", "Lamps"], ["2017", "120"], ["2018", "340"]]) { row.forEach((cell, c) => page.drawText(cell, { x: lefts[column] + c * 90, y: y - 6, size: 10, font })); y -= 15; } y -= 16; } else if (part.head) { y -= 8; write(part.head, 13, bold); y -= 3; } else { write(part, 10.5); y -= 6; }
  }
  y -= 10;
  write("References", 13, bold);
  for (const ref of refs) { write(ref, 9.5, font, hanging); y -= 2; }
  y -= 12;
  write("Appendix A", 13, bold);
  write("Some extra 2001 words that are not a reference.", 10);
  return pdf.save();
}
const long = Array.from({ length: 7 }, () => FILLER).join(" ");
const one = path("lamps.pdf", await paper({ columns: 1, title: ["Lamps on the Wall: Light and", "Safety in Small Harbours"], authors: [["Anna van der Berg", "1"], [", John R. Smith", "2,*"], [" and Mei-Ling Chen", "1"]], top: "Harbour Studies 12 (2019) 101–104      https://doi.org/10.1234/hs.2019.007",
  body: [{ head: "Abstract" }, FILLER, { head: "1. Introduction" }, "Lamps keep people safe (Grady & Her, 2019; Müller, 2001). As Jackson (2018b) says, Figure 1 shows the wall and Table 1 has the numbers.", long, long, { figure: "Figure 1. The wall of the harbour in the evening light." }, long, long, long, { table: "Table 1. Lamps by year" }, long, long, long, long, long, long], hanging: 18,
  refs: ["Grady, J. S., & Her, M. (2019). Emotions in harbour books: A comparison of books that represent lamps and walls. Psychology of Popular Media Culture, 8(3), 207–217. https://doi.org/10.1037/ppm0000185", "Jackson, L. M. (2018a). The psychology of lamps. Harbour Press.", "Jackson, L. M. (2018b). The psychology of walls, with a long title that needs more than one line to be written down in full. Harbour Press.", "Müller, J. (2001). Licht und Mauer. Hafenverlag."] }));
const two = path("numbered.pdf", await paper({ columns: 2, title: ["What Lanterns Tell Us"], authors: [["Li Wei, Quoc Le", ""]], top: "Proceedings of the 9th Conference on Lanterns, Bergen, 2021", info: { title: "What Lanterns Tell Us", author: "Li Wei and Quoc Le" },
  body: [{ head: "1 Introduction" }, "Lanterns are old [1, 3]. They were studied in many places [2–4], see Fig. 1 for one of them.", long, { figure: "Fig. 1: A lantern." }, long, long, long, long, long, long, long], hanging: 16,
  refs: ["[1] A. Smith, “One lantern in a town with many walls and few people,” J. Lamps, vol. 1, 2001.", "[2] B. Jones, Two Lanterns. Oslo, Norway: Harbour Press, 2003.", "[3] C. Doe and D. Roe, “Three lanterns,” in Proc. Lamps, 2010, pp. 1–5.", "[4] E. Four, “Four lanterns,” Ph.D. dissertation, Univ. Harbour, 2015."] }));

const { page, open, errors, close } = await browse({ dir: option("--dir", "dist"), port: Number(option("--port", "5418")) });
const run = (id) => page.evaluate((name) => { folio.runCommand(name); }, id);
const shot = async (name, themes = ["Paper", "Ink", "Contrast"]) => { if (!shots) return; for (const theme of themes) { await page.evaluate((t) => folio.setTheme(t), theme); await page.waitForTimeout(200); await page.screenshot({ path: join(shots, `${name}-${theme}.png`) }); } };
const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
const download = async (action) => { const [file] = await Promise.all([page.waitForEvent("download"), action()]); return [file.suggestedFilename(), readFileSync(await file.path(), "utf8")]; };
const indexed = () => page.waitForFunction(() => folio.app.doc.index.complete);
/** Rests the pointer on the first place with these words in the text layer. */
const wordBox = (words) => page.evaluate((text) => {
  for (const layer of document.querySelectorAll(".view-box[data-slot=full] .textLayer")) {
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) { const at = node.data.indexOf(text); if (at < 0) continue; const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + text.length); const box = range.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }
  }
  return null;
}, words);
const restOn = async (words) => { await page.mouse.move(3, 300); await page.waitForTimeout(300); const at = await wordBox(words); await page.mouse.move(at.x - 2, at.y); await page.mouse.move(at.x, at.y); return at; };
const cardText = async () => { await page.waitForSelector(".cite-card:not([hidden])", { timeout: 5000 }); return (await page.locator(".cite-card").innerText()).replace(/\s+/g, " "); };
try {
  await open(one);
  await indexed();
  // Details and the window
  await run("cite-this");
  await page.waitForSelector(".cite-result");
  const value = (name) => page.locator(`.cite-edit [name=${name}]`).inputValue();
  same("guess: title", await value("title"), "Lamps on the Wall: Light and Safety in Small Harbours");
  same("guess: authors", await value("authors"), "van der Berg, Anna\nSmith, John R.\nChen, Mei-Ling");
  same("guess: the rest", [await value("container"), await value("volume"), await value("year"), await value("pages"), await value("doi")].join(" | "), "Harbour Studies | 12 | 2019 | 101-104 | 10.1234/hs.2019.007");
  same("reference in the window", await page.locator(".cite-result").innerText(), "van der Berg, A., Smith, J. R., & Chen, M.-L. (2019). Lamps on the Wall: Light and Safety in Small Harbours. Harbour Studies, 12, 101–104. https://doi.org/10.1234/hs.2019.007");
  await shot("cite");
  await page.locator(".cite-check input").check();
  check("sentence case", (await page.locator(".cite-result").innerText()).includes("Lamps on the wall: Light and safety"));
  await page.locator(".cite-check input").uncheck();
  await page.locator(".cite-edit [name=issue]").fill("4");
  check("the reference follows the form", (await page.locator(".cite-result").innerText()).includes("12(4), 101"));
  await page.locator(".cite-edit [name=doi]").fill("nonsense");
  check("a wrong DOI is explained", /DOI should look like/.test(await page.locator(".cite-edit .error").innerText()));
  await page.locator(".cite-edit [name=doi]").fill("https://doi.org/10.1234/hs.2019.007");
  await page.locator("button", { hasText: "Copy the reference" }).click();
  await page.waitForFunction(() => /copied/.test(document.querySelector(".cite-out [role=status]").textContent));
  const copied = await page.evaluate(async () => { const [item] = await navigator.clipboard.read(); return { types: item.types, html: await (await item.getType("text/html")).text() }; });
  check("copy keeps the italics", copied.types.includes("text/plain") && /<i>Harbour Studies<\/i>/.test(copied.html));
  const [bibName, bibFile] = await download(() => page.locator("button", { hasText: "Save .bib" }).click());
  check("export of one", bibName === "lamps.bib" && bibFile.startsWith("@article{berg2019lamps,"), bibName);
  await page.locator("dialog footer .primary").click();
  await page.waitForFunction(() => folio.app.doc.saved.data.cite?.checked && folio.app.doc.saved.data.cite.item.issue === "4");
  await page.evaluate(() => { folio.app.doc.history.undo(); });
  check("undo", await page.evaluate(() => folio.app.doc.saved.data.cite.checked === false && !folio.app.doc.saved.data.cite.item.issue));
  await page.evaluate(() => { folio.app.doc.history.redo(); });
  // Copy with citation
  await page.evaluate(() => { const span = [...document.querySelectorAll(".view-box[data-slot=full] .textLayer span")].find((node) => node.textContent.startsWith("The lamps were counted")); const range = document.createRange(); range.selectNodeContents(span); getSelection().removeAllRanges(); getSelection().addRange(range); });
  await page.locator("#pop button[aria-label='More for this text']").click();
  await page.locator("#menu button", { hasText: "Copy with citation" }).click();
  await page.waitForSelector(".toast");
  const quote = await clipboard();
  check("copy with citation", /^“The lamps were counted .*” \(van der Berg et al\., 2019, p\. 101\)\.$/.test(quote), quote.slice(-60));
  await page.evaluate(() => getSelection().removeAllRanges());
  // Cards
  await restOn("Grady");
  same("card: first of two", (await cardText()).slice(0, 34), "Grady, J. S., & Her, M. (2019). Em");
  await shot("card");
  await restOn("2001).");
  same("card: name with an accent", (await cardText()).slice(0, 17), "Müller, J. (2001)");
  const place = await restOn("2018b");
  same("card: the year with its letter", (await cardText()).slice(0, 22), "Jackson, L. M. (2018b)");
  await page.mouse.click(place.x, place.y);
  await page.waitForSelector(".cite-flash");
  check("a click goes to the entry", Number(await page.locator("#page-input").inputValue()) >= 3, `page ${await page.locator("#page-input").inputValue()}`);
  await shot("flash", ["Paper"]);
  await page.evaluate(() => folio.app.view.goTo(1));
  await page.waitForTimeout(400);
  await restOn("Figure 1");
  check("card: figure", /^Figure 1 The wall of the harbour/.test(await cardText()) && (await page.locator(".cite-card canvas").count()) === 1);
  await shot("card-figure", ["Paper", "Ink"]);
  await restOn("keep people");
  await page.waitForTimeout(500);
  check("no card on ordinary text", await page.locator(".cite-card").isHidden());
  // Lists
  await run("cite-references");
  await page.waitForSelector(".cite-entry");
  const found = await page.locator(".cite-entry span").allInnerTexts();
  check("reference list", found.length === 4 && found[3] === "Müller, J. (2001). Licht und Mauer. Hafenverlag.", found.length === 4 ? "" : found);
  await shot("references");
  await page.keyboard.press("Escape");
  await run("cite-figures");
  await page.waitForFunction(() => document.querySelectorAll(".cite-frame canvas").length === 2);
  check("figures and tables", (await page.locator(".cite-figure strong").allInnerTexts()).join() === "Figure 1,Table 1");
  const blue = await page.evaluate(() => { const canvas = document.querySelector(".cite-frame canvas"), { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height); let n = 0; for (let i = 0; i < data.length; i += 4) n += data[i] < 80 && data[i + 2] > 180; return n / (data.length / 4); });
  check("the picture shows the figure and little else", blue > 0.35, blue.toFixed(2));
  await shot("figures");
  await page.keyboard.press("Escape");

  await open(two);
  await indexed();
  await restOn("[2–4]");
  const range = await cardText();
  check("card: [2–4] in two columns", ["Two Lanterns", "“Three lanterns,”", "“Four lanterns,” Ph.D."].every((t) => range.includes(t)) && !range.includes("extra"), range.slice(0, 60));
  await shot("card-range", ["Ink"]);
  const raised = await page.evaluate(() => { const span = [...document.querySelectorAll(".view-box[data-slot=full] .textLayer span")].find((node) => node.textContent === "3"), box = span.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
  await page.mouse.move(3, 300);
  await page.waitForTimeout(300);
  await page.mouse.move(raised.x, raised.y);
  check("card: a small raised number", (await cardText()).includes("Three lanterns"));
  await restOn("Fig. 1 for");
  check("card: Fig. 1", (await cardText()).startsWith("Figure 1 A lantern."));
  await run("cite-this");
  await page.waitForSelector(".cite-result");
  same("guess: conference paper", [await value("title"), await value("authors"), await value("container"), await value("year")].join(" | "), "What Lanterns Tell Us | Wei, Li\nLe, Quoc | Proceedings of the 9th Conference on Lanterns, Bergen, 2021 | 2021");
  await page.keyboard.press("Escape");
  await open(path("mixed.pdf", await mixed()));
  // Bibliography
  await run("cite-list");
  await page.waitForSelector(".cite-row");
  check("every PDF is in the list", (await page.locator(".cite-row").count()) === 3, (await page.locator(".cite-row p").allInnerTexts()).join(" / "));
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".cite-bar button", { hasText: "Add…" }).click().then(() => page.locator("#menu button", { hasText: "Import" }).click())]);
  await chooser.setFiles([path("more.bib", toBibtex([storybooks, prejudice, { ...twins[0], letter: undefined }, { ...twins[1], letter: undefined }])), path("more.ris", toRis([halpern, storybooks]))]);
  await page.waitForFunction(() => document.querySelectorAll(".cite-row").length === 8);
  check("import leaves out what is there twice", /5 references added, 1 already/.test((await page.locator(".toast").allInnerTexts()).join(" ")), (await page.locator(".toast").allInnerTexts()).join(" "));
  check("letters in the list", (await page.locator(".cite-rows").innerText()).includes("(2001a). Ark"));
  await shot("bibliography");
  await page.locator(".cite-bar select").first().selectOption("ieee");
  await page.waitForFunction(() => document.querySelector(".cite-row p").textContent.startsWith("[1]"));
  await page.locator(".cite-row > input").nth(1).uncheck();
  check("numbers have no gaps", /^\[2\]/.test(await page.locator(".cite-row p").nth(2).innerText()) && /^7 of 8/.test(await page.locator(".cite-under [role=status]").innerText()));
  await page.locator(".cite-bar button.primary").click();
  await page.waitForFunction(() => [...document.querySelectorAll(".toast")].some((node) => /7 references copied/.test(node.textContent)));
  check("copy the list", (await clipboard()).split("\n\n").length === 7);
  const save = async (label) => { await page.locator(".cite-bar button", { hasText: "Save as…" }).click(); return download(() => page.locator("#menu button", { hasText: label }).click()); };
  const [, bibAll] = await save("BibTeX"), [, risAll] = await save("RIS"), [, textAll] = await save("Text");
  check("save the list", readBibtex(bibAll).length === 7 && readRis(risAll).length === 7 && textAll.split("\r\n\r\n").length === 7);
  await page.locator(".cite-bar input[type=search]").fill("halpern");
  check("filter", (await page.locator(".cite-row").count()) === 1);
  await page.locator(".cite-row button[aria-label='Remove from the list']").click();
  await page.locator(".cite-bar input[type=search]").fill("");
  await page.waitForFunction(() => document.querySelectorAll(".cite-row").length === 7);
  await page.locator(".cite-row", { hasText: "Annual Lantern Study" }).locator("button[aria-label='Change the details']").click();
  await page.locator(".cite-edit [name=authors]").fill("Ann Lee\n{Lamp Society}");
  await page.locator("dialog footer .primary").click();
  await page.waitForFunction(() => /A. Lee and Lamp Society/.test(document.querySelector(".cite-rows").textContent));
  check("details changed from the list are saved with the PDF", await page.evaluate(() => folio.app.doc.saved.data.cite.item.authors[1].literal === "Lamp Society"));
  await page.evaluate(() => folio.prefs.set("cite-style", "apa"));
} catch (error) { bad++; console.log("FAIL", String(error).split("\n").slice(0, 6).join(" ")); if (shots) await page.screenshot({ path: join(shots, "failure.png") }); }
check("no errors in the page", errors.length === 0, errors.slice(0, 4).join(" | "));
await close();
console.log(`${good} checks passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
