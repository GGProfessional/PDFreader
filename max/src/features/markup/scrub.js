/* Takes text out of the places of a PDF that nobody sees on its pages: bookmarks, comments, form entries, link addresses, names, attachments. */
import { fold } from "../../core/api.js";
import { squash } from "./letters.js";

const EMPTY = new Set(["Contents", "RC", "V", "DV", "TU", "RV", "Subj", "URI", "JS", "Alt", "ActualText", "E", "CA", "AC"]);
const KEEP = new Set(["DA", "DS", "ID", "M", "CreationDate", "ModDate", "Lang", "Registry", "Ordering", "CharSet", "NM"]); // technical, and needed as they are
const FILES = new Set(["FileAttachment", "RichMedia", "Screen", "Movie", "Sound", "3D"]);
/**
 * pdf: the document. phrases: what has to go, as from squash(). whole: longer passages; a bookmark that is a part of one goes too. names: single words that have to go.
 * Returns how many places were cleaned. Throws if one of the phrases is still there afterwards.
 */
export function scrub(pdf, lib, phrases, whole = [], names = []) {
  const { PDFName, PDFArray, PDFDict, PDFRef, PDFStream, PDFRawStream, PDFString, PDFHexString } = lib, { context } = pdf, name = (text) => PDFName.of(text);
  const isText = (value) => value instanceof PDFString || value instanceof PDFHexString;
  const read = (value) => { try { return value.decodeText(); } catch { try { return value.asString(); } catch { return ""; } } };
  // Short names only count as a word of their own: “Rose” is not in “prosecute”.
  const longer = [...phrases, ...names.map(squash).filter((word) => word.length > 5)], short = names.map((word) => fold(word)).filter((word) => squash(word).length <= 5);
  const bad = (text) => { const now = squash(text); if (!now) return false; return longer.some((phrase) => now.includes(phrase)) || (short.length > 0 && fold(text).split(/[^\p{L}\p{M}\p{N}'’._@/-]+|[-._/]/u).some((word) => short.includes(word))); };
  // Addresses write some letters as %20 and the like.
  const says = (text) => { if (bad(text)) return true; if (!text.includes("%")) return false; try { return bad(decodeURIComponent(text)); } catch { return false; } };
  const named = new Map(), other = (text) => { if (!named.has(text)) named.set(text, `removed-${named.size + 1}`); return named.get(text); };
  const partOf = (text) => { const now = squash(text); return now.length > 5 && /\s|\d/.test(text.trim()) && whole.some((phrase) => phrase.includes(now)); };
  let count = 0;

  /** Cleans one dictionary with everything that is written inside it. Resolves with true if something was found. */
  const cleanDict = (dict) => {
    let found = false;
    for (const key of ["Metadata", "PieceInfo", "EF"]) if (dict.has(name(key))) { const value = dict.lookup(name(key)); if (key !== "Metadata" || value instanceof PDFStream) dict.delete(name(key)); }
    const type = dict.get(name("Subtype")), title = dict.has(name("Title")) && dict.has(name("Parent"));
    for (const [key, value] of [...dict.entries()]) {
      const label = key.decodeText();
      if (KEEP.has(label)) continue;
      if (isText(value)) {
        const text = read(value);
        if (!says(text) && !(title && label === "Title" && partOf(text))) continue;
        found = true;
        dict.set(key, PDFHexString.fromText(label === "Title" && title ? "Removed" : EMPTY.has(label) ? "" : other(text)));
      } else if (value instanceof PDFName) { if (["Dest", "D", "V", "DV", "AS"].includes(label) && says(value.decodeText())) { found = true; dict.set(key, name(other(value.decodeText()))); } } else if (value instanceof PDFDict) found = cleanDict(value) || found; else if (value instanceof PDFArray) found = cleanArray(value) || found;
      else if (value instanceof PDFRef && ["V", "DV", "RC", "RV", "JS", "Contents", "Title"].includes(label)) {
        const target = context.lookup(value);
        if (isText(target)) { if (says(read(target))) { found = true; context.assign(value, PDFHexString.fromText("")); } } else if (target instanceof PDFStream && label !== "Contents") {
          let text = "";
          try { text = new TextDecoder("latin1").decode(target instanceof PDFRawStream ? lib.decodePDFRawStream(target).decode() : target.getUnencodedContents()).replaceAll("\0", ""); } catch { /* not readable: it goes */ }
          if (!text || says(text)) { found = true; dict.delete(key); }
        }
      }
    }
    // Names that are keys: old named destinations, and the states of buttons.
    for (const label of ["Dests", "N", "D", "R"]) {
      const inner = dict.get(name(label)) && dict.lookup(name(label));
      if (inner instanceof PDFDict && !(inner instanceof PDFStream)) for (const [key, value] of [...inner.entries()]) if (says(key.decodeText())) { found = true; inner.delete(key); inner.set(name(other(key.decodeText())), value); }
    }
    if (found) {
      // What a form field or a text note looks like is drawn from its text, so it has to go as well.
      const bare = (field) => { if (!(field instanceof PDFDict)) return; field.delete(name("AP")); const kids = field.lookup(name("Kids")); if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) bare(kids.lookup(i)); };
      if (["/Widget", "/FreeText"].includes(String(type)) || dict.has(name("FT"))) bare(dict);
      count++;
    }
    return found;
  };
  const cleanArray = (list) => {
    if (String(list.size() ? list.get(0) : "") === "/Indexed") return false; // the text in it is colours
    let found = false;
    for (let i = 0; i < list.size(); i++) {
      const value = list.get(i);
      if (isText(value)) { if (says(read(value))) { found = true; list.set(i, PDFHexString.fromText(other(read(value)))); } } else if (value instanceof PDFDict) found = cleanDict(value) || found; else if (value instanceof PDFArray) found = cleanArray(value) || found;
    }
    return found;
  };
  // Files that hang on a page
  for (const page of pdf.getPages()) {
    const notes = page.node.lookup(name("Annots"));
    if (!(notes instanceof PDFArray)) continue;
    const left = notes.asArray().filter((ref) => { const note = context.lookup(ref); return !(note instanceof PDFDict && FILES.has(String(note.get(name("Subtype"))).slice(1))); });
    if (left.length < notes.size()) page.node.set(name("Annots"), context.obj(left));
  }
  const every = () => { for (const [, object] of context.enumerateIndirectObjects()) if (object instanceof PDFStream) cleanDict(object.dict); else if (object instanceof PDFDict) cleanDict(object); else if (object instanceof PDFArray) cleanArray(object); };
  every();
  const cleaned = count;
  count = 0;
  every();
  if (count) throw new Error("Text is left in a hidden place");
  return cleaned;
}
