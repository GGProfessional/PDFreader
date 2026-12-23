/* The lines of a page with their places, read from the PDF itself. */
const cache = new WeakMap(); // doc -> Map of page -> promise
const KEEP = 60;
/** Resolves with { width, height, base: [x, y], columns, lines: [{ page, text, x, right, y, size, column }] }, in reading order. */
export function pageLines(doc, n) {
  if (!cache.has(doc)) cache.set(doc, new Map());
  const pages = cache.get(doc);
  if (!pages.has(n)) { pages.set(n, read(doc, n).catch(() => ({ width: 1, height: 1, base: [0, 0], columns: 1, lines: [] }))); if (pages.size > KEEP) pages.delete(pages.keys().next().value); }
  return pages.get(n);
}
async function read(doc, n) {
  const page = await doc.pdf.getPage(n);
  const { items } = await page.getTextContent();
  const [left, bottom, right, top] = page.view;
  const width = right - left, height = top - bottom, middle = left + width / 2;
  const parts = [];
  let now = null;
  for (const item of items) {
    if (item.str === undefined) continue;
    const [a, b, c, d, x, y] = item.transform, size = Math.hypot(c, d);
    if (Math.abs(b) > Math.abs(a) * 0.2 || !size) { now = null; continue; } // turned text, such as a stamp in the margin
    if (item.str.trim()) {
      const gap = now ? x - now.right : 0;
      if (now && Math.abs(y - now.y) < Math.max(size, now.size) * 0.55 && gap > -now.size && gap < now.size * 1.6) {
        const small = size < now.size * 0.8;
        if (gap > Math.min(size, now.size) * 0.17 && !/\s$/.test(now.text) && !/^\s/.test(item.str)) { now.text += " "; now.runs.push({ text: " ", size: 0 }); }
        now.text += item.str;
        now.runs.push({ text: item.str, size, raised: small && y > now.y + now.size * 0.12 });
        if (size > now.size) { now.size = size; now.y = y; }
        now.right = Math.max(now.right, x + item.width);
      } else parts.push((now = { page: n, text: item.str, x, right: x + item.width, y, size, runs: [{ text: item.str, size, raised: false }] }));
    } else if (now && item.str && item.width < now.size * 1.6) { now.text += " "; now.runs.push({ text: " ", size: 0 }); }
    if (item.hasEOL) now = null;
  }
  // Two columns: many lines keep to the left half, and many to the right half.
  const leftSide = parts.filter((line) => line.right < middle + 6 && line.x < middle - width * 0.15).length, rightSide = parts.filter((line) => line.x > middle - 12).length;
  const columns = leftSide > 6 && rightSide > 6 && (leftSide + rightSide) > parts.length * 0.6 ? 2 : 1;
  for (const line of parts) line.column = columns === 2 && line.x > middle - 12 ? 1 : 0;
  parts.sort((a, b) => a.column - b.column || b.y - a.y || a.x - b.x);
  const lines = [];
  for (const line of parts) { // parts that stand on one line, such as "[1]" and the text after it
    const before = lines.at(-1);
    if (before && before.column === line.column && Math.abs(before.y - line.y) < Math.max(before.size, line.size) * 0.35) {
      const [first, second] = before.x <= line.x ? [before, line] : [line, before];
      Object.assign(before, { text: `${first.text.trimEnd()} ${second.text.trimStart()}`, x: first.x, right: Math.max(before.right, line.right), size: Math.max(before.size, line.size), runs: [...first.runs, { text: " ", size: 0 }, ...second.runs] });
    } else lines.push(line);
  }
  for (const line of lines) line.text = line.text.replace(/\s+/g, " ").trim();
  return { width, height, base: [left, bottom], columns, lines };
}
/** Without page numbers and the lines that are repeated at the top and bottom of pages. */
export async function bodyLines(doc, n) {
  const here = await pageLines(doc, n), edge = here.height * 0.085, bare = (text) => text.replace(/\d+/g, "").trim().toLowerCase();
  const near = [n - 2, n - 1, n + 1, n + 2].filter((k) => k > 0 && k <= doc.pages);
  let repeated = null;
  const out = [];
  for (const line of here.lines) {
    const y = line.y - here.base[1];
    if (y < edge || y > here.height - edge) {
      if (/^[\divxlc\s|–-]{1,9}$/i.test(line.text)) continue;
      repeated ??= new Set((await Promise.all(near.map((k) => pageLines(doc, k)))).flatMap((other) => other.lines.filter((l) => { const at = l.y - other.base[1]; return at < edge || at > other.height - edge; }).map((l) => bare(l.text))));
      if (repeated.has(bare(line.text))) continue;
    }
    out.push(line);
  }
  return out;
}
