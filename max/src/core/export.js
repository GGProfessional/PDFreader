/*
 * Making new PDFs. pdf-lib is loaded when it is needed.
 *
 * exportHook(async ({ pdf, lib, doc }) => { ... }) lets a feature add its things (annotations, for example) to a copy that is saved or printed.
 *   pdf: PDFDocument of pdf-lib; lib: the pdf-lib module.   exportHook(fn, (doc) => true if there is something to add)
 */
import { app } from "./docs.js";
import { saveFile } from "./files.js";

let library;
export const pdfLib = () => (library ??= import("@cantoo/pdf-lib"));
const hooks = [];
export const exportHook = (run, needed = () => true, order = 50) => { hooks.push({ run, needed, order }); hooks.sort((a, b) => a.order - b.order); };

/** Opens the bytes with pdf-lib. Locked files need their password. */
export async function editPdf(bytes, password) {
  const lib = await pdfLib();
  const pdf = await lib.PDFDocument.load(bytes, { updateMetadata: false, ...(password !== undefined ? { password } : {}) });
  return { lib, pdf };
}
const formChanged = (doc) => doc.pdf.annotationStorage.size > 0;
export const hasChanges = (doc) => formChanged(doc) || hooks.some((hook) => hook.needed(doc));
/** The document as it looks now: form entries and annotations included. Returns bytes. */
export async function exportPdf(doc = app.doc) {
  let bytes = formChanged(doc) ? await doc.pdf.saveDocument() : await doc.bytes();
  const needed = hooks.filter((hook) => hook.needed(doc));
  if (!needed.length) return bytes;
  const { lib, pdf } = await editPdf(bytes, doc.password);
  for (const hook of needed) await hook.run({ pdf, lib, doc });
  return pdf.save();
}
export async function saveCopy(doc = app.doc) { saveFile(await exportPdf(doc), doc.name, "application/pdf"); }
