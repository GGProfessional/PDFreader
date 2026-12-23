/* Scans: text recognition, snips, tables, codes, colours and page clean-up. The work itself is in the other files, loaded on first use. */
import "./style.css";
import { addIcons, app, command, db, getSetting, on, runCommand, setting, toast } from "../../core/api.js";

addIcons({
  "scan-text": ["M4 8.500V4.500h4M16 4.500h4v4M20 15.500v4h-4M8 19.500H4v-4", "M8.500 9h7M12 9v6.500"],
  "scan-save": ["M6 3.500h8l4 4v5M14 3.500v4h4M6 3.500v17h5", "M14 16.500a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0M18.300 18.300l2.200 2.200"],
  "scan-snip": ["M7 3.500V17h13.500M3.500 7H17v13.500"],
  "scan-table": ["M4 5h16v14H4zM4 10h16M4 14.500h16M10 5v14M15 5v14"],
  "scan-code": ["M4.500 4.500h5v5h-5zM14.500 4.500h5v5h-5zM4.500 14.500h5v5h-5z", "M14.500 14.500h2v2h-2zM19.500 14.500v.010M19.500 19.500h-2.500M14.500 19.500v.010"],
  "scan-colour": ["m11.500 8.500 4 4M13.500 6.500 10 10l-5.500 5.500v4h4L14 14l3.500-3.500M13.500 6.500l1.700-1.700a2.600 2.600 0 0 1 4 4L17.500 10.500z"],
  "scan-clean": ["M12 3.500l1.500 4.500 4.500 1.500-4.500 1.500L12 15.500 10.500 11 6 9.500 10.500 8zM18 15l.800 2.200L21 18l-2.200.800L18 21l-.800-2.200L15 18l2.200-.800zM5 15v4M3 17h4"],
});

const actions = () => import("./actions.js");
let known = new Set(); // documents with recognised text
command(
  { id: "scan-recognise", title: "Recognize text in a scan", label: "Recognize text", group: "Scans", icon: "scan-text", keys: "Ctrl+Shift+R", ribbon: "tools", order: 70, keywords: "ocr recognise searchable image", run: async () => (await actions()).recogniseForm() },
  { id: "scan-recognise-page", title: "Recognize the text on this page", group: "Scans", icon: "scan-text", keywords: "ocr recognise", run: async () => (await actions()).recognise([app.view.page]) },
  { id: "scan-recognise-all", title: "Recognize all pages without text", group: "Scans", icon: "scan-text", keywords: "ocr recognise", run: async () => (await actions()).recogniseMissing() },
  { id: "scan-forget", title: "Remove the recognized text", group: "Scans", icon: "trash", keywords: "ocr", when: () => known.has(app.doc?.id), run: async () => (await actions()).removeRecognised() },
  { id: "scan-save", title: "Save as a searchable PDF", label: "Searchable PDF", group: "Scans", icon: "scan-save", ribbon: "tools", order: 71, keywords: "ocr", run: async () => (await actions()).saveSearchable() },
  { id: "scan-clean", title: "Clean up a scan", label: "Clean scan", group: "Scans", icon: "scan-clean", ribbon: "tools", order: 72, keywords: "deskew straighten shadow contrast", run: async () => (await import("./clean.js")).cleanForm() },
  { id: "scan-snip", title: "Snip a part of the page", label: "Snip", group: "Scans", icon: "scan-snip", keys: "Ctrl+Shift+X", ribbon: "tools", order: 73, keywords: "screenshot capture crop copy image text", checked: () => document.getElementById("views").dataset.tool === "scan-snip", run: async () => (await import("./snip.js")).start("scan-snip") },
  { id: "scan-page-image", title: "Copy this page as a picture", group: "Scans", icon: "copy", keywords: "screenshot picture", run: async () => (await import("./snip.js")).copyPage() },
  { id: "scan-table", title: "Copy a table into a spreadsheet", label: "Table", group: "Scans", icon: "scan-table", ribbon: "tools", order: 74, keywords: "csv excel xlsx extract", checked: () => document.getElementById("views").dataset.tool === "scan-table", run: async () => (await import("./snip.js")).start("scan-table") },
  { id: "scan-table-find", title: "Find the table on this page", group: "Scans", icon: "scan-table", keywords: "csv excel xlsx extract", run: async () => (await import("./table.js")).findTable() },
  { id: "scan-code", title: "Read the QR codes on this page", label: "QR code", group: "Scans", icon: "scan-code", ribbon: "tools", order: 75, keywords: "barcode qr", run: async () => (await import("./codes.js")).readPage() },
  { id: "scan-colour", title: "Pick a color from the page", label: "Pick color", group: "Scans", icon: "scan-colour", ribbon: "tools", order: 76, keywords: "colour hex rgb eyedropper", checked: () => document.getElementById("views").dataset.tool === "scan-colour", run: async () => (await import("./colour.js")).start() },
);
setting({ key: "scan-offer", group: "Scans", label: "Offer to recognize text when a scan is opened", type: "checkbox", value: true });

/* Text that was recognised earlier comes back with the document. */
on("doc-open", async ({ doc }) => {
  const record = await db.get("scan", doc.id).catch(() => null);
  if (record && !doc.closed) (await import("./record.js")).attach(doc, record);
});
on("scan-change", ({ doc, pages }) => { known = new Set(known); if (pages) known.add(doc.id); else known.delete(doc.id); });
on("index-ready", async ({ doc }) => {
  if (known.has(doc.id)) return (await import("./record.js")).refreshTexts(doc);
  if (doc.scanOffered || !doc.index.complete || doc.index.pages.some((page) => page.trim())) return;
  doc.scanOffered = true;
  if (!getSetting("scan-offer") || (await db.get("scan", doc.id).catch(() => null)) || !(await (await actions()).looksLikeScan(doc)) || app.doc !== doc) return;
  toast("This looks like a scan, so its text cannot be searched or copied yet.", { action: ["Recognize the text", () => { if (app.doc === doc) runCommand("scan-recognise-all"); }], ms: 12000 });
});
export default { setup() {} };
