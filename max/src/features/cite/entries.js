/*
 * Splits the lines of a reference list into its entries. Works on plain data:
 * a line is { page, text, x, right, y, size, column }, in reading order.
 * An entry is { label, text, page, x, y, end: { page, y } }; label is "12" or "Smi19", or "" in a list by author.
 */
const YEAR = /\b(?:1[6-9]|20)\d{2}[a-z]?\b/;
const NAME = /^(?:(?:van|von|der|den|de|la|le|du|di|da|del|della|ten|ter|al|el)[\s-]+){0,3}\p{Lu}[\p{L}'’‐-]+(?:[\s-]\p{Lu}?[\p{L}'’‐-]+){0,3},?\s+(?:\p{Lu}[.,\s-]|\p{Lu}{1,3}[.,]|\p{Lu}\p{Ll}+)/u;
const add = (text, more) => (/\p{L}[-‐]$/u.test(text) && /^\p{Ll}/u.test(more) ? text.slice(0, -1) + more : /[-‐–/]$/.test(text) && !/\s[-‐–]$/.test(text) ? text + more : `${text} ${more}`);

export function splitEntries(lines) {
  const used = lines.filter(({ text }) => text.trim());
  if (!used.length) return [];
  const bracket = /^\[\s*([^\]\s][^\]]{0,18}?)\s*\]\s*/, point = /^(\d{1,3})\s*[.)]\s+(?=\D)/, bare = /^(\d{1,3})\s+(?=[\p{Lu}“"])/u;
  const count = (pattern) => used.reduce((n, { text }) => n + pattern.test(text), 0);
  const starts = [];
  if (count(bracket) >= 2) {
    let alphabetic = null;
    used.forEach(({ text }, i) => { const label = bracket.exec(text)?.[1]; if (!label) return; alphabetic ??= !/^\d+$/.test(label); if (alphabetic ? /\d/.test(label) || /^\p{Lu}/u.test(label) : /^\d+$/.test(label) && !starts.some((start) => start[1] === label)) starts.push([i, label, bracket]); });
  } else {
    for (const pattern of [point, bare]) { // the numbers have to follow each other
      let next = 1;
      starts.length = 0;
      used.forEach(({ text }, i) => { const n = Number(pattern.exec(text)?.[1]); if (n === next) { starts.push([i, String(n), pattern]); next++; } });
      if (starts.length >= 2) break;
    }
  }
  if (starts.length < 2) {
    starts.length = 0;
    const left = new Map(); // the left edge of each column
    const place = ({ page, column }) => `${page} ${column}`;
    for (const line of used) left.set(place(line), Math.min(left.get(place(line)) ?? Infinity, line.x));
    const deeper = used.map((line) => line.x - left.get(place(line)));
    const hanging = deeper.filter((d) => d > 5 && d < 70).length > used.length * 0.2;
    const gaps = used.slice(1).map((line, i) => (place(line) === place(used[i]) ? used[i].y - line.y : 0)).filter((gap) => gap > 0).sort((a, b) => a - b);
    const usual = gaps[Math.floor(gaps.length / 4)] ?? 0;
    used.forEach((line, i) => {
      const before = used[i - 1];
      const soon = `${line.text} ${used[i + 1]?.text ?? ""} ${used[i + 2]?.text ?? ""}`;
      const ended = !before || /[.)\]…]$|\d$|(?:doi|https?:)\S*$/i.test(before.text);
      const apart = before && place(before) === place(line) && usual && before.y - line.y > usual * 1.25;
      const first = hanging ? deeper[i] <= 5 && !/^\p{Ll}/u.test(line.text.replace(/^(?:van|von|de[rn]?|la|le|du|di|da|del|ten|ter|al|el)\b/, "X")) : (apart && ended) || (ended && NAME.test(line.text) && YEAR.test(soon));
      if (first || !i) starts.push([i, "", null]);
    });
  }
  return starts.map(([from, label, pattern], n) => {
    const part = used.slice(from, starts[n + 1]?.[0] ?? used.length), [start] = part, last = part.at(-1);
    const text = part.slice(1).reduce((all, line) => add(all, line.text.trim()), pattern ? start.text.replace(pattern, "") : start.text).trim();
    return { label, text: text.slice(0, 1500), page: start.page, x: start.x, y: start.y + start.size, end: { page: last.page, y: last.y } };
  }).filter(({ text }) => text.length > 3).slice(0, 5000);
}
