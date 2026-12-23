/*
 * The text of a document, kept in memory in a form that can be searched at once.
 *
 * For every page: raw   the text with "\n" at line ends
 *                 fold  the same in lower case, without accents, with words joined again that a line break split
 * Searching is a plain string search over `fold`, so a query on thousands of pages takes milliseconds.
 */
const isLetter = /\p{L}/u;
/** Folds text for searching. With `map`, also returns the position in the original text of every folded character. */
export function fold(text, withMap = false, matchCase = false) {
  let out = "";
  const map = withMap ? [] : null;
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const code = text.charCodeAt(i);
    let piece;
    if (code === 10 || code === 32 || code === 9 || code === 160 || code === 13) {
      if (out === "" || out.endsWith(" ")) continue;
      piece = " ";
    } else if (code === 0xad) continue;
    else if (code === 45 && text.charCodeAt(i + 1) === 10 && i > 0 && isLetter.test(text[i - 1]) && isLetter.test(text[i + 2] ?? "")) { i++; continue; } // "exam-\nple"
    else if (code < 128) piece = !matchCase && code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : text[i];
    else if (code === 0x2019 || code === 0x2018) piece = "'";
    else if (code === 0x201c || code === 0x201d) piece = '"';
    else if (code === 0x2013 || code === 0x2014 || code === 0x2010 || code === 0x2011) piece = "-";
    else {
      piece = text[i].normalize("NFKD").replace(/\p{M}/gu, "");
      if (!matchCase) piece = piece.toLowerCase();
    }
    out += piece;
    if (map) for (let k = 0; k < piece.length; k++) map.push(i);
  }
  return map ? { text: out, map } : out;
}

const wordChar = /[\p{L}\p{N}_]/u;
export class TextIndex {
  constructor(count) {
    this.count = count;
    this.pages = new Array(count).fill(null); // raw text
    this.folds = new Array(count).fill(null);
    this.maps = new Array(count).fill(null); // position in fold -> position in raw
    this.done = 0;
    this.waiting = new Map();
    this.ready = new Promise((resolve) => { this.finish = resolve; });
  }
  set(n, raw) {
    if (this.pages[n - 1] === null) this.done++;
    this.pages[n - 1] = raw;
    const { text, map } = fold(raw, true);
    this.folds[n - 1] = text;
    this.maps[n - 1] = raw.length < 65536 ? Uint16Array.from(map) : Uint32Array.from(map);
    this.waiting.get(n)?.forEach((resolve) => resolve(raw));
    this.waiting.delete(n);
    if (this.done === this.count) this.finish(this);
  }
  has(n) { return this.pages[n - 1] !== null; }
  /** The raw text of a page, as soon as it is known. */
  page(n) {
    if (this.has(n)) return Promise.resolve(this.pages[n - 1]);
    return new Promise((resolve) => { if (!this.waiting.has(n)) this.waiting.set(n, []); this.waiting.get(n).push(resolve); });
  }
  get complete() { return this.done === this.count; }
  /** The whole text. Wait for `ready` first if you need every page. */
  text(separator = "\n\n") { return this.pages.map((page) => page ?? "").join(separator); }

  /**
   * Finds every match. Returns [{ page, start, end }], positions in the raw text of the page (end is exclusive).
   * options: matchCase, wholeWord, regex, limit, pages (a list of page numbers)
   */
  search(query, { matchCase = false, wholeWord = false, regex = false, limit = Infinity, pages = null } = {}) {
    const hits = [];
    if (!query) return hits;
    let pattern = null, needle = "";
    if (regex) pattern = new RegExp(query, matchCase ? "gu" : "giu"); // may throw a SyntaxError
    else { needle = fold(query, false, matchCase).trim(); if (!needle) return hits; }
    const folds = matchCase && !regex ? this.pages.map((raw) => (raw === null ? null : fold(raw, false, true))) : this.folds;
    const list = pages ?? folds.keys().map((i) => i + 1);
    for (const n of list) {
      const raw = this.pages[n - 1];
      if (raw === null) continue;
      if (pattern) {
        for (const match of raw.matchAll(pattern)) {
          if (!match[0]) continue;
          hits.push({ page: n, start: match.index, end: match.index + match[0].length });
          if (hits.length >= limit) return hits;
        }
        continue;
      }
      const text = folds[n - 1];
      let at = text.indexOf(needle);
      if (at < 0) continue;
      const map = matchCase ? fold(raw, true, true).map : this.maps[n - 1];
      for (; at >= 0; at = text.indexOf(needle, at + needle.length)) {
        const end = at + needle.length;
        if (wholeWord && ((at > 0 && wordChar.test(text[at - 1])) || (end < text.length && wordChar.test(text[end])))) continue;
        hits.push({ page: n, start: map[at], end: map[end - 1] + 1 });
        if (hits.length >= limit) return hits;
      }
    }
    return hits;
  }
  /** Some text around a match: { before, match, after }, on one line. */
  context({ page, start, end }, size = 48) {
    const raw = this.pages[page - 1] ?? "";
    const from = Math.max(0, start - size), to = Math.min(raw.length, end + size * 1.6);
    const line = (s) => s.replace(/\s+/g, " ");
    return { before: (from ? "…" : "") + line(raw.slice(from, start)), match: line(raw.slice(start, end)), after: line(raw.slice(end, to)) + (to < raw.length ? "…" : "") };
  }
}
/** Turns PDF.js text items into raw page text. */
export const rawText = (items) => { let out = ""; for (const item of items) { if (item.str === undefined) continue; out += item.str; if (item.hasEOL) out += "\n"; } return out; };

/** A position in the raw text -> the position PDF.js uses, which does not count line ends. */
export function withoutBreaks(raw, positions) {
  let breaks = 0, at = 0;
  return positions.map((position) => { // positions have to be in order
    for (; at < position; at++) if (raw.charCodeAt(at) === 10) breaks++;
    return position - breaks;
  });
}
