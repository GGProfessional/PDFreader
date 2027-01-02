/*
 * The text of a document, kept in memory in a form that can be searched at once.
 *
 * For every page: raw   the text with "\n" at line ends
 *                 fold  the same in lower case, without accents, with words joined again that a line break split
 * Searching is a plain string search over `fold`, so a query on thousands of pages takes milliseconds.
 */
const isLetter = /\p{L}/u;
const NONE = [];
const folded = [new Map(), new Map()]; // character code -> codes of its folded form; [without case, with case]
/** The folded form of one character that is not plain ASCII. */
function foldRare(code, matchCase) {
  const known = folded[matchCase ? 1 : 0];
  let codes = known.get(code);
  if (codes) return codes;
  if (code === 0xad) codes = NONE; // soft hyphen
  else if (code === 0x2019 || code === 0x2018) codes = [39];
  else if (code === 0x201c || code === 0x201d) codes = [34];
  else if (code >= 0x2010 && code <= 0x2014) codes = [45];
  else {
    let text = String.fromCharCode(code).normalize("NFKD").replace(/\p{M}/gu, "");
    if (!matchCase) text = text.toLowerCase();
    codes = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
  }
  known.set(code, codes);
  return codes;
}
/** Folds text for searching. With `withMap`, also returns the position in the original text of every folded character. */
export function fold(text, withMap = false, matchCase = false) {
  const n = text.length;
  let codes = new Uint16Array(n + 32), map = n < 65536 ? new Uint16Array(n + 32) : new Uint32Array(n + 32), size = 0;
  const put = (code, i) => {
    if (size === codes.length) { // rare: some characters become several
      const more = [new Uint16Array(size * 2), new map.constructor(size * 2)];
      more[0].set(codes);
      more[1].set(map);
      [codes, map] = more;
    }
    codes[size] = code;
    map[size++] = i;
  };
  for (let i = 0; i < n; i++) {
    const code = text.charCodeAt(i);
    if (code === 32 || code === 10 || code === 9 || code === 160 || code === 13) {
      if (size && codes[size - 1] !== 32) put(32, i);
    } else if (code === 45 && text.charCodeAt(i + 1) === 10 && i > 0 && isLetter.test(text[i - 1]) && isLetter.test(text[i + 2] ?? "")) i++; // "exam-\nple"
    else if (code < 128) put(!matchCase && code >= 65 && code <= 90 ? code + 32 : code, i);
    else for (const piece of foldRare(code, matchCase)) put(piece, i);
  }
  let out = "";
  for (let at = 0; at < size; at += 8192) out += String.fromCharCode.apply(null, codes.subarray(at, Math.min(size, at + 8192)));
  return withMap ? { text: out, map: map.slice(0, size) } : out;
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
    this.ready = new Promise((resolve, reject) => { this.finish = resolve; this.fail = reject; }); // fails if the file closes first
  }
  set(n, raw) {
    if (this.pages[n - 1] === null) this.done++;
    this.pages[n - 1] = raw;
    this.folds[n - 1] = null;
    this.waiting.get(n)?.forEach((resolve) => resolve(raw));
    this.waiting.delete(n);
    if (this.done === this.count) this.finish(this);
  }
  /** Makes a page ready for searching. A search does this by itself; doing it earlier makes the first search faster. */
  prepare(n) {
    const raw = this.pages[n - 1];
    if (raw === null || this.folds[n - 1] !== null) return;
    const { text, map } = fold(raw, true);
    this.folds[n - 1] = text;
    this.maps[n - 1] = map;
  }
  has(n) { return this.pages[n - 1] !== null; }
  /** The raw text of a page, as soon as it is known. */
  page(n) {
    if (this.has(n)) return Promise.resolve(this.pages[n - 1]);
    return new Promise((resolve, reject) => { if (!this.waiting.has(n)) this.waiting.set(n, []); this.waiting.get(n).push(resolve); this.ready.catch(reject); });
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
    const list = pages ?? this.pages.keys().map((i) => i + 1);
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
      if (!matchCase) this.prepare(n);
      const exact = matchCase ? fold(raw, true, true) : null;
      const text = exact ? exact.text : this.folds[n - 1];
      let at = text.indexOf(needle);
      if (at < 0) continue;
      const map = exact ? exact.map : this.maps[n - 1];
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
