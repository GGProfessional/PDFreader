/* Comparing two lists of words. */

/** The shortest edit script (Myers). Returns [[type, aStart, aEnd, bStart, bEnd], ...] with type "same" | "gone" | "new"; null if they differ too much. */
export function diff(a, b, limit = 4000) {
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const n = endA - start, m = endB - start, max = Math.min(n + m, limit), middle = max + 1;
  const reach = new Int32Array(2 * max + 3), trace = [];
  let found = n + m === 0 ? 0 : -1;
  if (found < 0) search: for (let d = 0; d <= max; d++) {
    trace.push(reach.slice(middle - d - 1, middle + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && reach[middle + k - 1] < reach[middle + k + 1]) ? reach[middle + k + 1] : reach[middle + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[start + x] === b[start + y]) { x++; y++; }
      reach[middle + k] = x;
      if (x >= n && y >= m) { found = d; break search; }
    }
  }
  if (found < 0) return null;
  const steps = [];
  const add = (type, a0, a1, b0, b1) => { if (a0 === a1 && b0 === b1) return; const last = steps.at(-1); if (last && last[0] === type && last[1] === a1 && last[3] === b1) { last[1] = a0; last[3] = b0; } else steps.push([type, a0, a1, b0, b1]); };
  add("same", endA, a.length, endB, b.length);
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const before = trace[d], at = (k) => before[k + d + 1], k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1)), from = down ? k + 1 : k - 1, px = at(from), py = px - from;
    const mx = down ? px : px + 1, my = down ? py + 1 : py;
    add("same", start + mx, start + x, start + my, start + y);
    if (down) add("new", start + px, start + px, start + py, start + my); else add("gone", start + px, start + mx, start + py, start + py);
    x = px; y = py;
  }
  add("same", start, start + x, start, start + y);
  add("same", 0, start, 0, start);
  return steps.reverse();
}
/** Pairs the pages of two documents, so that an added page does not shift all that follow. texts: lists of word lists. Returns [[a or null, b or null], ...] */
export function pair(one, two) {
  if (one.length * two.length > 250000) return Array.from({ length: Math.max(one.length, two.length) }, (_, i) => [i < one.length ? i : null, i < two.length ? i : null]);
  const bags = [one, two].map((list) => list.map((words) => { const bag = new Map(); for (const word of words) bag.set(word, (bag.get(word) ?? 0) + 1); return bag; }));
  const like = (i, j) => { const [a, b] = [bags[0][i], bags[1][j]]; let same = 0; for (const [word, n] of a) same += Math.min(n, b.get(word) ?? 0); const total = one[i].length + two[j].length; return total ? (2 * same) / total : 0.6; };
  const w = two.length + 1, best = new Float64Array((one.length + 1) * w), way = new Uint8Array(best.length);
  for (let i = one.length; i >= 0; i--) for (let j = two.length; j >= 0; j--) {
    if (i === one.length && j === two.length) continue;
    let top = -1, choice = 0;
    if (i < one.length && j < two.length) { const s = like(i, j); top = best[(i + 1) * w + j + 1] + (s > 0.25 ? s : -0.01) + (i === j ? 0.001 : 0); choice = 1; }
    if (i < one.length && best[(i + 1) * w + j] > top) { top = best[(i + 1) * w + j]; choice = 2; }
    if (j < two.length && best[i * w + j + 1] > top) { top = best[i * w + j + 1]; choice = 3; }
    best[i * w + j] = top; way[i * w + j] = choice;
  }
  const pairs = [];
  for (let i = 0, j = 0; i < one.length || j < two.length;) { const c = way[i * w + j]; if (c === 1) pairs.push([i++, j++]); else if (c === 2) pairs.push([i++, null]); else pairs.push([null, j++]); }
  return pairs;
}
