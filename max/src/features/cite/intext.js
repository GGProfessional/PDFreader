/* Finds the citation at a position in the text of a page, and the entries of the reference list it means. */
const fold = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‐‑]/g, "-").replace(/’/g, "'").toLowerCase();
const YEAR = /\b((?:1[6-9]|20)\d{2})([a-z])?\b/g;
const PARTICLE = "(?:(?:[Vv]an|[Vv]on|der|den|de|la|le|du|di|da|del|[Tt]en|[Tt]er|al|el)[\\s-]+){0,3}";
const WORD = `${PARTICLE}\\p{Lu}[\\p{L}'’‐-]+`;

function byNumber(inside, offset, position, labels) {
  const parts = [];
  for (const match of inside.matchAll(/(\d{1,4})(?:\s*[-‐–—]\s*(\d{1,4}))?/g)) {
    const from = Number(match[1]), to = match[2] ? Number(match[2]) : from;
    if (to < from || to - from > 60) continue;
    parts.push({ start: offset + match.index, end: offset + match.index + match[0].length, list: Array.from({ length: to - from + 1 }, (_, n) => labels.get(String(from + n))).filter(Boolean) });
  }
  const under = parts.find(({ start, end }) => position >= start && position <= end);
  const chosen = under ?? { start: parts[0]?.start, end: parts.at(-1)?.end, list: parts.flatMap(({ list }) => list) };
  return chosen.list.length ? { start: chosen.start, end: chosen.end, entries: chosen.list.slice(0, 6), more: Math.max(0, chosen.list.length - 6) } : null;
}
/** The entries that begin with the first name and have the year. */
function byName(names, year, letter, entries) {
  const words = [...names.matchAll(new RegExp(WORD, "gu"))].map(([word]) => fold(word)).filter((word) => !/^(?:see|e\.g|in|the|and|also|cf|as|by|for|from|of)$/.test(word));
  if (!words.length) return [];
  const right = entries.filter((entry) => { const text = (entry.folded ??= fold(entry.text)); return text.includes(year) && words.some((word) => text.slice(0, word.length + 30).includes(word)); });
  const starts = right.filter(({ folded }) => folded.startsWith(words[0]) || folded.startsWith(words[0].replace(/^(?:van|von|der|den|de|la|le|du|di|da|del|ten|ter|al|el)[\s-]+/, "")));
  let found = starts.length ? starts : right.filter(({ folded }) => folded.slice(0, 60).includes(words[0]));
  if (letter && found.some(({ folded }) => folded.includes(year + letter))) found = found.filter(({ folded }) => folded.includes(year + letter));
  if (found.length > 1 && words[1]) { const both = found.filter(({ folded }) => folded.slice(0, 200).includes(words[1])); if (both.length) found = both; }
  return found;
}
/** Resolves with { start, end, entries, more } or null. raised: the text at the position is a small raised number. */
export function citationAt(text, position, entries, { raised = null } = {}) {
  if (!entries.length) return null;
  const labels = new Map(entries.filter(({ label }) => label).map((entry) => [entry.label, entry]));
  const numeric = labels.size > 0 && labels.has("1") | labels.has("2");
  if (raised && numeric) return byNumber(text.slice(raised.start, raised.end), raised.start, position, labels);
  const covers = (match) => position >= match.index && position <= match.index + match[0].length;
  for (const match of text.matchAll(/\[([^[\]]{1,120})\]/g)) {
    if (!covers(match)) continue;
    if (numeric && /^\s*\d{1,4}\s*(?:[-‐–—,;]|\d|\s|(?:p{1,2}|ch|sec|fig|eq|th)\.?\s?|$)/i.test(match[1])) return byNumber(match[1].replace(/,?\s*\b(?:p{1,2}|ch|sec|fig|eq|th)\b.*$/i, ""), match.index + 1, position, labels);
    if (labels.size && !numeric) {
      let at = match.index + 1;
      const parts = match[1].split(/[,;]/).map((part) => { const start = at; at += part.length + 1; return { start, end: start + part.length, entry: labels.get(part.trim()) }; }).filter(({ entry }) => entry);
      const under = parts.find(({ start, end }) => position >= start && position <= end);
      const list = under ? [under] : parts;
      if (list.length) return { start: list[0].start, end: list.at(-1).end, entries: list.map(({ entry }) => entry).slice(0, 6), more: 0 };
    }
  }
  if (numeric) { // (12) in lists with numbers
    for (const match of text.matchAll(/\((\d{1,3}(?:\s*[-‐–—,]\s*\d{1,3})*)\)/g)) if (covers(match) && !/(?:eq|equation|eqs|step|item|case|fig|figure)\.?\s*$/i.test(text.slice(0, match.index))) return byNumber(match[1], match.index + 1, position, labels);
    return null;
  }
  if (labels.size) return null;
  // Jackson (2019), Smith and Jones (2019, p. 4), Smith et al. (2019)
  const told = new RegExp(`(${WORD}(?:(?:,\\s+|,?\\s+(?:and|&)\\s+)${WORD}){0,3}(?:,?\\s+et\\s+al\\.?)?(?:['’]s?)?)\\s*[([]((?:1[6-9]|20)\\d{2})([a-z])?(?:[,;:][^()]{0,60})?[)\\]]`, "gu");
  for (const match of text.matchAll(told)) if (covers(match)) { const found = byName(match[1].replace(/['’]s?$/, ""), match[2], match[3], entries); if (found.length) return { start: match.index, end: match.index + match[0].length, entries: found.slice(0, 4), more: 0 }; }
  // (Smith, 2019; Jones & Doe, 2018a, 2020)
  for (const match of text.matchAll(/[([]([^()[\]]{4,400})[)\]]/g)) {
    if (!covers(match)) continue;
    let at = match.index + 1;
    const all = [];
    for (const part of match[1].split(";")) {
      const start = at;
      at += part.length + 1;
      const years = [...part.matchAll(YEAR)];
      if (!years.length) continue;
      const names = part.slice(0, years[0].index);
      const near = position >= start && position <= start + part.length;
      let wanted = years;
      if (near && years.length > 1) { const one = years.find((year) => position >= start + year.index && position <= start + year.index + year[0].length); if (one) wanted = [one]; }
      const found = wanted.flatMap((year) => byName(names, year[1], year[2], entries));
      if (found.length && near) return { start, end: start + part.length, entries: [...new Set(found)].slice(0, 4), more: 0 };
      all.push(...found);
    }
    if (all.length && (position === match.index || position >= match.index + match[0].length - 1)) return { start: match.index, end: match.index + match[0].length, entries: [...new Set(all)].slice(0, 6), more: 0 };
  }
  return null;
}
