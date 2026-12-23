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
  const read = (known) => lib.PDFDocument.load(bytes, { updateMetadata: false, ...(known !== undefined ? { password: known } : {}) });
  const pdf = await read(password).catch((error) => { if (password === undefined && /encrypted/i.test(error.message)) return read(""); throw error; }); // files that only ask for limits open without a password
  // Leftovers of the old file structure. They would say that an unlocked copy is still encrypted.
  const type = lib.PDFName.of("Type"), old = ["XRef", "ObjStm"].map((name) => lib.PDFName.of(name));
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) if (object instanceof lib.PDFStream ? old.includes(object.dict.get(type)) : object instanceof lib.PDFInvalidObject && /\/Type\s*\/XRef/.test(String.fromCharCode(...object.data.subarray(0, 2000)))) pdf.context.delete(ref);
  return { lib, pdf };
}
const formChanged = (doc) => doc.pdf.annotationStorage.size > 0;
export const hasChanges = (doc) => formChanged(doc) || hooks.some((hook) => hook.needed(doc));
/** The document as it looks now: form entries and annotations included. Returns bytes. */
export async function exportPdf(doc = app.doc) {
  let bytes = formChanged(doc) ? await doc.pdf.saveDocument() : await doc.bytes();
  const needed = hooks.filter((hook) => hook.needed(doc));
  if (!needed.length || doc.pdf.isPureXfa) return bytes; // the pages of an interactive (XFA) form are not in the file, so nothing can be put on them
  const { lib, pdf } = await editPdf(bytes, doc.password);
  for (const hook of needed) await hook.run({ pdf, lib, doc });
  if (doc.password !== undefined) pdf.encrypt({ userPassword: doc.password, ownerPassword: doc.password }); // a copy of a locked file stays locked
  return pdf.save();
}
export async function saveCopy(doc = app.doc) { saveFile(await exportPdf(doc), doc.name, "application/pdf"); }
