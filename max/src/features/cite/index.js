/* Citing: references for the open PDF and for the whole library, the reference list inside a PDF, and its figures and tables. All offline. */
import { $, addIcons, app, command, getSetting, on, selectionAction, setting, toast } from "../../core/api.js";
import { STYLES } from "./styles.js";
import "./style.css";

addIcons({
  cite: ["M5 16.500c2.500-.500 4-2.500 4-5.500V7H4.500v5H9M13.500 16.500c2.500-.500 4-2.500 4-5.500V7H13v5h4.500"], "cite-books": ["M5 4.500h11a2.500 2.500 0 0 1 2.500 2.500v12.500h-11A2.500 2.500 0 0 1 5 17zM5 17a2.500 2.500 0 0 1 2.500-2.500h11M8.500 8h6"],
  "cite-refs": ["M5 5.500v3M4 5.500h1M8.500 7h11.500M4 11.500h2L4 14.500h2M8.500 13h11.500M4 18h2v2.500H4M8.500 19h7"], "cite-figure": ["M4 4.500h16v11H4zM6.500 13l3.500-4 3 3 2-2 3 3M7 19h10"],
});
const edit = () => import("./edit.js"), group = "Cite";

export default {
  setup() {
    setting(
      { key: "cite-style", group, label: "Style of references", type: "select", options: STYLES, value: "apa" },
      { key: "cite-hover", group, label: "Show the reference or figure when the pointer rests on its mention", type: "checkbox", value: true },
    );
    command(
      { id: "cite-this", title: "Cite this PDF", label: "Cite", group, icon: "cite", ribbon: "study", order: 30, keywords: "reference citation apa mla chicago harvard ieee vancouver bibtex ris doi", run: async () => (await edit()).citePdf() },
      { id: "cite-list", title: "Bibliography of all your PDFs", label: "Bibliography", group, icon: "cite-books", ribbon: "study", order: 31, when: "always", keywords: "references works cited list export import bibtex bib ris zotero mendeley csl", run: async () => (await import("./bibliography.js")).openBibliography() },
      { id: "cite-references", title: "References in this PDF", label: "References", group, icon: "cite-refs", ribbon: "study", order: 32, keywords: "reference list sources literature works cited", run: async () => (await import("./reflist.js")).openReferences() },
      { id: "cite-figures", title: "Figures and tables in this PDF", label: "Figures", group, icon: "cite-figure", ribbon: "study", order: 33, keywords: "pictures charts images list of figures tables", run: async () => (await import("./figures.js")).openFigures() },
      { id: "cite-copy", title: "Copy the reference of this PDF", group, icon: "copy", keywords: "citation bibliography", run: async () => {
        const [{ detailsOf }, { reference, plain }, { capitalsNow, copyRich, styleNow }, { runCommand }] = await Promise.all([import("./data.js"), import("./styles.js"), import("./common.js"), import("../../core/api.js")]);
        const { item, checked } = await detailsOf(app.doc), text = reference(item, styleNow(), { capitals: capitalsNow() });
        await copyRich([text]);
        toast(`Copied: ${plain(text).slice(0, 90)}${plain(text).length > 90 ? "…" : ""}`, checked ? {} : { action: ["Check the details", () => runCommand("cite-this")] });
      } },
    );
    selectionAction({ id: "cite-quote", title: "Copy with citation", icon: "cite", order: 45, run: async (selection) => (await import("./quote.js")).copyQuote(selection) });
    on("open-other", async (files) => { const usable = files.filter(({ name }) => /\.(?:bib|bibtex|ris)$/i.test(name)); if (usable.length) { const list = await import("./bibliography.js"); await list.importFiles(usable); await list.openBibliography(); } });

    // The card for citations: nothing happens until the pointer rests on text.
    let timer;
    $("views").addEventListener("pointermove", (event) => {
      clearTimeout(timer);
      if (event.buttons || event.pointerType === "touch" || !event.target.closest?.(".textLayer")) return;
      timer = setTimeout(async () => { if (getSetting("cite-hover") && event.target.isConnected) (await import("./hover.js")).rest(event); }, 180);
    }, { passive: true });
    $("views").addEventListener("pointerdown", () => clearTimeout(timer), { passive: true });
  },
};
