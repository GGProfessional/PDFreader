/* Passwords, document details, hidden data and attached files. */
import { app, dialog, el, emptyNote, formatSize, formBox, iconButton, openBytes, pickFiles, plural, saveFile, toast, working } from "../../core/api.js";
import { blobBytes, each, edit, finish, problem, toBytes, transform } from "./engine.js";

export async function lock() {
  const { doc } = app;
  const v = await formBox({ title: doc.password !== undefined ? "Change the password" : "Lock with a password", submit: "Lock", intro: "The copy is encrypted (AES-256). Nobody can open it without the password, and nobody can recover the password, so keep it safe.", fields: [
    { name: "password", label: "Password", type: "password" }, { name: "again", label: "Password again", type: "password" },
    { name: "limit", label: "Ask readers not to print, copy or change", type: "checkbox", hint: "Only a request. Some programs ignore it." },
  ], check: (now) => (!now.password ? "Enter a password." : now.password !== now.again ? "The two passwords are not the same." : new TextEncoder().encode(now.password).length > 127 ? "This password is too long." : null) });
  if (!v) return;
  const owner = v.limit ? [...crypto.getRandomValues(new Uint8Array(18))].map((n) => n.toString(36)).join("") : v.password;
  return transform("Locking…", "locked", () => ({ lock: { userPassword: v.password, ownerPassword: owner, ...(v.limit ? { permissions: { printing: false, copying: false, modifying: false, annotating: false, fillingForms: false, documentAssembly: false, contentAccessibility: true } } : {}) }, message: "Locked. Press Ctrl+S to save this copy. The original is still open to everyone." }));
}
export async function unlock() {
  const { doc } = app;
  const allowed = await doc.pdf.getPermissions().catch(() => null);
  if (doc.password === undefined && !allowed) return toast("This file has no password.");
  return working("Unlocking…", async () => {
    let work;
    try { work = await edit(doc); } catch { throw problem("The lock of this file could not be removed."); }
    const tab = await openBytes(await toBytes({ ...work, doc }), `${doc.baseName} (unlocked).pdf`, { secret: doc.locked });
    if (tab) toast("This copy opens without a password. Press Ctrl+S to save it.");
    return tab;
  });
}
export const repair = () => transform("Repairing…", "repaired", (work) => { if (!work.pdf.getPageCount()) throw problem("No pages could be found in this file."); return { message: "The file was written again from scratch. Press Ctrl+S to save it." }; });

const when = (value) => { try { return value ? value.toLocaleString() : ""; } catch { return ""; } };
const read = (pdf, name) => { try { return pdf[`get${name}`]() ?? ""; } catch { return ""; } };
export async function details() {
  const { doc } = app;
  const { pdf, lib } = await edit(doc);
  const v = await formBox({ title: "Title, author and other details", submit: "Make a copy with these", fields: [
    ...["Title", "Author", "Subject", "Keywords"].map((name) => ({ name, label: name, value: read(pdf, name) })),
    { name: "Creator", label: "Made with", value: read(pdf, "Creator") },
  ] });
  if (!v) return;
  const { PDFName, PDFHexString, PDFDict } = lib;
  const work = { pdf, lib, doc };
  let info = pdf.context.lookup(pdf.context.trailerInfo.Info);
  if (!(info instanceof PDFDict)) { info = pdf.context.obj({}); pdf.context.trailerInfo.Info = pdf.context.register(info); }
  for (const [name, value] of Object.entries(v)) value.trim() ? info.set(PDFName.of(name), PDFHexString.fromText(value.trim())) : info.delete(PDFName.of(name));
  pdf.catalog.delete(PDFName.of("Metadata")); // the second set of the same details would now be wrong
  if (v.Title.trim()) pdf.setTitle(v.Title.trim(), { showInWindowTitleBar: true });
  return finish(work, "details");
}

/** Removes hidden data. Returns what was found: { info, scripts, files, links, comments }. */
export function clean({ pdf, lib, doc }, { info = true, scripts = true, files = false, links = false, comments = false }) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFStream } = lib, N = PDFName.of, { context, catalog } = pdf;
  const count = { info: 0, scripts: 0, files: 0, links: 0, comments: 0 };
  const names = catalog.lookup(N("Names"));
  const mine = new Set((doc?.saved.annotations ?? []).map((a) => String(a.id).replace(/[^\w-]/g, ""))); // marks made here stay
  if (info) {
    if (context.trailerInfo.Info) { count.info++; delete context.trailerInfo.Info; }
    for (const [, object] of context.enumerateIndirectObjects()) {
      const dict = object instanceof PDFStream ? object.dict : object;
      if (dict instanceof PDFDict) for (const name of ["Metadata", "PieceInfo", "LastModified"]) if (dict.get(N(name))) { dict.delete(N(name)); count.info++; }
    }
  }
  const isScript = (action) => { const dict = action instanceof PDFRef ? context.lookup(action) : action; return dict instanceof PDFDict && ["JavaScript", "Launch"].some((kind) => dict.lookup(N("S")) === N(kind)); };
  if (scripts) {
    if (names instanceof PDFDict && names.get(N("JavaScript"))) { names.delete(N("JavaScript")); count.scripts++; }
    const seen = new Set();
    const visit = (object) => {
      if (!object || seen.has(object)) return;
      seen.add(object);
      const dict = object instanceof PDFStream ? object.dict : object;
      if (dict instanceof PDFDict) {
        for (const name of ["A", "OpenAction", "Next"]) if (isScript(dict.get(N(name)))) { dict.delete(N(name)); count.scripts++; }
        const extra = dict.lookup(N("AA"));
        if (extra instanceof PDFDict) { dict.delete(N("AA")); count.scripts++; }
      }
      each(object, lib, (_, __, value) => { if (value && typeof value === "object" && !(value instanceof PDFRef)) visit(value); });
    };
    for (const [, object] of context.enumerateIndirectObjects()) visit(object);
  }
  if (files) {
    if (names instanceof PDFDict && names.get(N("EmbeddedFiles"))) { names.delete(N("EmbeddedFiles")); count.files++; }
    if (catalog.get(N("AF"))) { catalog.delete(N("AF")); count.files++; }
  }
  const drop = new Set([...(links ? ["Link"] : []), ...(files ? ["FileAttachment"] : [])]);
  for (const { node } of pdf.getPages()) {
    const list = node.lookup(N("Annots"));
    if (!(list instanceof PDFArray)) continue;
    node.set(N("Annots"), context.obj(list.asArray().filter((ref) => {
      const annot = context.lookup(ref), type = annot instanceof PDFDict ? annot.lookup(N("Subtype"))?.decodeText?.() : null;
      if (!type) return false;
      const gone = drop.has(type) || (comments && !["Link", "Widget", "FileAttachment"].includes(type) && !mine.has(annot.lookup(N("NM"))?.decodeText?.()));
      if (info && !gone && !["Link", "Widget"].includes(type)) for (const name of ["T", "M", "CreationDate"]) if (annot.get(N(name))) { annot.delete(N(name)); count.info++; }
      if (gone) { count[type === "Link" ? "links" : type === "FileAttachment" ? "files" : "comments"]++; if (ref instanceof PDFRef) context.delete(ref); }
      return !gone;
    })));
  }
  return count;
}
export async function cleanHidden() {
  const v = await formBox({ title: "Remove hidden data", submit: "Clean", intro: "Before you share a file, take out what it says about you. You get a clean copy.", fields: [
    { name: "info", label: "Author, dates, programs", type: "checkbox", value: true }, { name: "scripts", label: "Scripts and automatic actions", type: "checkbox", value: true }, { name: "files", label: "Attached files", type: "checkbox" }, { name: "links", label: "Links", type: "checkbox" }, { name: "comments", label: "Comments and drawings by others", type: "checkbox", hint: "Text and pictures on the pages stay, and so do marks made here." },
  ] });
  if (!v) return;
  return transform("Cleaning…", "clean", (work) => {
    const count = clean(work, v);
    const found = [count.info && "document details", count.scripts && plural(count.scripts, "script or action", "scripts or actions"), count.files && "attached files", count.links && plural(count.links, "link"), count.comments && plural(count.comments, "comment")].filter(Boolean);
    return { message: found.length ? `Removed: ${found.join(", ")}. Press Ctrl+S to save the clean copy.` : "Nothing hidden was found. This is a fresh copy.", };
  });
}

/* ---- Properties */
const paper = (w, h) => { const [a, b] = [Math.min(w, h), Math.max(w, h)]; const name = { A3: [842, 1191], A4: [595, 842], A5: [420, 595], Letter: [612, 792], Legal: [612, 1008] }; const found = Object.entries(name).find(([, [x, y]]) => Math.abs(a - x) < 3 && Math.abs(b - y) < 3)?.[0]; return `${Math.round((w / 72) * 25.4)} × ${Math.round((h / 72) * 25.4)} mm${found ? ` (${found}${w > h ? ", wide" : ""})` : ""}`; };
export function fontsOf({ pdf, lib }) {
  const { PDFName, PDFDict, PDFArray } = lib, N = PDFName.of, fonts = new Map();
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict) || object.lookup(N("Type")) !== N("Font")) continue;
    const type = object.lookup(N("Subtype"))?.decodeText?.() ?? "";
    if (/^CIDFont/.test(type)) continue;
    const inner = object.lookup(N("DescendantFonts")), real = inner instanceof PDFArray ? inner.lookup(0) : object;
    const about = real instanceof PDFDict ? real.lookup(N("FontDescriptor")) : null;
    const inside = type === "Type3" || (about instanceof PDFDict && ["FontFile", "FontFile2", "FontFile3"].some((name) => about.get(N(name))));
    const name = (object.lookup(N("BaseFont"))?.decodeText?.() ?? "Drawn font").replace(/^[A-Z]{6}\+/, "");
    fonts.set(name, { name, inside: inside || fonts.get(name)?.inside });
  }
  return [...fonts.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export async function properties() {
  const { doc } = app;
  const work = await working("Reading the file…", () => edit(doc)).catch(() => null);
  const { info } = await doc.pdf.getMetadata().catch(() => ({ info: {} }));
  const allowed = await doc.pdf.getPermissions().catch(() => null);
  const sizes = new Map();
  if (work) for (const page of work.pdf.getPages()) { const { width, height } = page.getCropBox(), turned = page.getRotation().angle % 180; const label = turned ? paper(height, width) : paper(width, height); sizes.set(label, (sizes.get(label) ?? 0) + 1); }
  const day = (name) => { try { return when(work?.pdf[name]()); } catch { return ""; } };
  const may = (flag) => !allowed || allowed.has(flag);
  const rows = [
    ["File", doc.name], ["Size", formatSize(doc.size)], ["Pages", doc.pages.toLocaleString("en")], ["Paper", [...sizes].map(([label, n]) => (sizes.size > 1 ? `${label}: ${plural(n, "page")}` : label)).slice(0, 8).join("\n")],
    ["Title", info.Title], ["Author", info.Author], ["Subject", info.Subject], ["Keywords", info.Keywords], ["Made with", info.Creator], ["PDF made by", info.Producer], ["Created", day("getCreationDate")], ["Changed", day("getModificationDate")], ["PDF version", info.PDFFormatVersion],
    ["Password", doc.password !== undefined ? "Needed to open it" : allowed ? "Not needed to open it, but it asks for limits" : "None"], ["Printing", may(4) ? "Allowed" : "Not wanted by the author"], ["Copying text", may(16) ? "Allowed" : "Not wanted by the author"],
    ["Form", info.IsAcroFormPresent || info.IsXFAPresent ? "Yes" : "No"], ["Digital signatures", info.IsSignaturesPresent ? "Yes (not checked here)" : "None"],
  ].filter(([, value]) => value);
  const fonts = work ? fontsOf(work) : [];
  const list = el("dl", { className: "tools-facts" }, ...rows.flatMap(([name, value]) => [el("dt", { textContent: name }), el("dd", { textContent: value })]), el("dt", { textContent: `Fonts (${fonts.length})` }), el("dd", {}, ...(fonts.length ? fonts.slice(0, 200).map(({ name, inside }) => el("div", {}, name, el("small", { textContent: inside ? "  in the file" : "  not in the file" }))) : ["None"])));
  return dialog({ title: "Document properties", wide: true, body: list, actions: [["Edit the details", () => { details(); return true; }], ["Close", null, { primary: true }]] });
}

/* ---- Attached files */
export async function attachments() {
  const { doc } = app;
  const work = await edit(doc);
  let files = [];
  try { files = work.pdf.getAttachments(); } catch (error) { console.warn(error); }
  const list = files.length ? el("div", { className: "tools-files" }, ...files.map((file) => el("div", { className: "item" }, el("span", { className: "go" }, el("span", { textContent: file.name }), el("small", { textContent: formatSize(file.data.length) })), iconButton("save", `Save ${file.name}`, () => saveFile(file.data, file.name, "application/octet-stream"), { type: "button" })))) : emptyNote("No attached files", "You can put any file inside this PDF.");
  const choice = await dialog({ title: "Attached files", body: [list, files.length > 0 && el("p", { className: "note", textContent: "An attached file can be harmful. Open it only if you trust who sent it." })].filter(Boolean), actions: [["Attach a file", "add"], ["Close", null, { primary: true }]] });
  if (choice !== "add") return;
  const added = await pickFiles("", true);
  if (!added.length) return;
  for (const file of added) await work.pdf.attach(await blobBytes(file), file.name, { mimeType: file.type || "application/octet-stream", modificationDate: new Date(file.lastModified) });
  return finish({ ...work, doc }, "with files");
}
