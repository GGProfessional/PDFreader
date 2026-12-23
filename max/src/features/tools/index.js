/* PDF tools: everything that makes a new PDF, or other files, from the open one. The original is never changed. */
import "./style.css";
import { addIcons, app, command, on, openMenu, runCommand } from "../../core/api.js";

const pages = () => import("./pages.js"), stamp = () => import("./stamp.js"), shrink = () => import("./shrink.js"), secure = () => import("./secure.js"), convert = () => import("./convert.js");

const more = [];
export default {
  setup() {
    addIcons({
      "tools-grid": ["M4 4h6.500v7H4zM13.500 4H20v7h-6.500zM4 14h6.500v6H4zM13.500 14H20v6h-6.500z"], "tools-merge": ["M5 4v5c0 3 7 3 7 7v4M19 4v5c0 3-7 3-7 7M9 17l3 3 3-3"], "tools-split": ["M12 4v5c0 4-7 3-7 7v4M12 9c0 4 7 3 7 7v4M2.500 17.500 5 20l2.500-2.500M16.500 17.500 19 20l2.500-2.500"],
      "tools-crop": ["M7 2.500V17h14.500M2.500 7H17v14.500"], "tools-out": ["M13 4H5v16h14v-9M14 10l6-6M15.500 4H20v4.500"], "tools-small": ["M4.500 9.500h5v-5M19.500 14.500h-5v5M14.500 4.500v5h5M9.500 19.500v-5h-5"], "tools-drop": ["M12 3.500c4 5 6 7.500 6 10.500a6 6 0 0 1-12 0c0-3 2-5.500 6-10.500z"],
      "tools-number": ["M5 3.500h14v17H5zM10.500 16.500 12 15v0M10 15.500l2-1.500v4"], "tools-lock": ["M6 10.500h12v9H6zM8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500M12 14v2.500"], "tools-unlock": ["M6 10.500h12v9H6zM8.500 10.500V8a3.500 3.500 0 0 1 6.800-1.200M12 14v2.500"], "tools-compare": ["M3.500 5h7v14h-7zM13.500 5h7v14h-7zM5.500 9h3M5.500 12h3M15.500 9h3M15.500 15h3"],
      "tools-picture": ["M4 5h16v14H4zM4 16l4.500-4.500 4 4L15 13l5 4.500M14.500 9.500h.01"], "tools-info": ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M12 11v5.500M12 7.800v.01"], "tools-clean": ["M14 4.500 19.500 10 10 19.500H6.500L3.500 16.500zM9 9.500l5.500 5.500M10 19.500h10"], "tools-clip": ["m18 11-6.500 6.500a4 4 0 0 1-5.700-5.700L13 4.700a2.700 2.700 0 0 1 3.800 3.800l-7 7a1.300 1.300 0 0 1-1.900-1.900L14 7.500"],
      "tools-turn-left": ["M4.500 12a7.500 7.500 0 1 0 2.300-5.400L4.500 9M4.500 4v5h5"], "tools-book": ["M12 6.500C10 5 7 4.500 3.500 4.800v13.500c3.500-.300 6.500.200 8.500 1.700 2-1.500 5-2 8.500-1.700V4.800C17 4.500 14 5 12 6.500zM12 6.500V20"],
    });
    const t = (id, title, label, icon, load, name, extra = {}) => ({ id: `tools-${id}`, title, label, icon, group: "PDF tools", run: async () => { await (await load())[name](); }, ...extra });
    const main = [
      t("organise", "Organize pages", "Organize", "tools-grid", () => import("./organise.js"), "organise", { keys: "Ctrl+Shift+O", keywords: "organise reorder move delete rotate duplicate insert blank page order" }),
      t("merge", "Merge PDFs", "Merge", "tools-merge", pages, "merge", { when: "always", keywords: "join combine append" }),
      t("split", "Split into several files", "Split up", "tools-split", pages, "split", { keywords: "divide chapters separate" }),
      t("extract", "Extract pages", "Extract", "tools-out", pages, "extractPages", { keywords: "take out new file" }),
      t("crop", "Crop with a rectangle", "Crop", "tools-crop", pages, "cropDraw", { keywords: "trim cut" }),
      t("compress", "Compress", "Compress", "tools-small", shrink, "compress", { keywords: "smaller size reduce shrink optimise" }),
      t("watermark", "Add a watermark", "Watermark", "tools-drop", stamp, "watermark", { keywords: "draft stamp logo" }),
      t("numbers", "Add page numbers", "Page numbers", "tools-number", stamp, "pageNumbers"),
      t("compare", "Compare two PDFs", "Compare", "tools-compare", () => import("./compare.js"), "compare", { keywords: "difference diff changes versions" }),
      t("lock", "Lock with a password", "Lock", "tools-lock", secure, "lock", { keywords: "protect encrypt security" }),
      t("images", "Pages to pictures", "To pictures", "tools-picture", convert, "toImages", { keywords: "png jpg jpeg webp export convert" }),
      t("from-images", "Pictures to PDF", "From pictures", "plus", convert, "imagesToPdf", { when: "always", keywords: "png jpg jpeg photo convert" }),
    ].map((item, i) => ({ ...item, ribbon: "tools", order: i + 1 }));
    more.push(
      t("delete", "Delete pages", "", "trash", pages, "removePages", { keywords: "remove" }), t("rotate", "Rotate pages in the file", "", "rotate", pages, "rotatePages"), t("reverse", "Reverse the page order", "", "undo", pages, "reversePages"), t("interleave", "Combine two-sided scans", "", "copy", pages, "interleave", { when: "always", keywords: "interleave odd even front back" }), null,
      t("crop-margins", "Crop by margins", "", "tools-crop", pages, "cropMargins", { keywords: "trim cut" }), t("resize", "Change the paper size", "", "fit", pages, "resizePages", { keywords: "a4 letter scale" }), t("per-sheet", "Several pages per sheet", "", "tools-grid", pages, "pagesPerSheet", { keywords: "n-up 2 4 6 9" }), t("booklet", "Booklet", "", "tools-book", pages, "booklet", { keywords: "fold print imposition" }), null,
      t("header", "Header and footer", "", "text", stamp, "headerFooter"), t("bates", "Bates numbers", "", "tools-number", stamp, "bates", { keywords: "legal evidence numbering" }), t("gray", "Turn gray", "", "theme", shrink, "grayPages", { keywords: "grey grayscale black white" }), null,
      t("text", "Save as text", "", "text", convert, "toText", { keywords: "export txt convert" }), t("markdown", "Save as Markdown", "", "text", convert, "toMarkdown", { keywords: "export md convert" }), t("html", "Save as a web page", "", "text", convert, "toHtml", { keywords: "export html convert" }), t("extract-images", "Take out all pictures", "", "tools-picture", convert, "extractImages", { keywords: "extract images photos" }), t("from-text", "Text or Markdown to PDF", "", "plus", convert, "textToPdf", { when: "always", keywords: "txt md convert write" }), null,
      t("properties", "Document properties", "", "tools-info", secure, "properties", { keys: "Ctrl+I", keywords: "info fonts size version metadata" }), t("details", "Edit title and author", "", "pen", secure, "details", { keywords: "metadata subject keywords" }), t("clean", "Remove hidden data", "", "tools-clean", secure, "cleanHidden", { keywords: "metadata privacy javascript sanitize" }), t("attachments", "Attached files", "", "tools-clip", secure, "attachments", { keywords: "embedded attach" }), t("unlock", "Remove the password", "", "tools-unlock", secure, "unlock", { keywords: "unlock decrypt" }), t("repair", "Repair", "", "settings", secure, "repair", { keywords: "fix damaged rewrite" }),
    );
    command(...main, ...more.filter(Boolean), { id: "tools-more", title: "More PDF tools", label: "More tools", group: "PDF tools", icon: "more", ribbon: "tools", order: 40, when: "always", quiet: true, run: async (from) => {
      const usable = more.filter((item) => !item || item.when === "always" || app.doc).filter((item, i, list) => item || (list[i - 1] && list.slice(i).some(Boolean)));
      openMenu(from instanceof Element ? from : document.getElementById("palette-open"), usable.map((item) => item && [item.title, () => runCommand(item.id), item.keys]));
    } });
    on("open-other", async (files) => { const usable = files.filter((file) => /^image\//.test(file.type) || /\.(txt|md|markdown)$/i.test(file.name)); if (usable.length) (await convert()).convertDropped(usable).catch((error) => console.error(error)); });
  },
};
