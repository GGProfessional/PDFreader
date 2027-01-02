/* Looks at a small grey picture of a page before it is read: is anything on it, do the lines run across or along it, and how crooked are they? */

/** Ink is what is clearly darker than its surroundings, so shadows and yellowed paper do not count. Returns the points as [xs, ys]. */
function inkOf({ width, height, grey }) {
  const row = width + 1, sums = new Float64Array(row * (height + 1)), reach = Math.max(6, Math.round(Math.max(width, height) / 45));
  for (let y = 0; y < height; y++) for (let x = 0, sum = 0; x < width; x++) sums[(y + 1) * row + x + 1] = sums[y * row + x + 1] + (sum += grey[y * width + x]);
  const xs = [], ys = [], edge = Math.round(Math.min(width, height) * 0.03); // dark borders of a scanner do not count
  for (let y = edge; y < height - edge; y++) {
    const top = Math.max(0, y - reach), bottom = Math.min(height, y + reach + 1);
    for (let x = edge; x < width - edge; x++) {
      const left = Math.max(0, x - reach), right = Math.min(width, x + reach + 1);
      const mean = (sums[bottom * row + right] - sums[top * row + right] - sums[bottom * row + left] + sums[top * row + left]) / ((bottom - top) * (right - left));
      const value = grey[y * width + x];
      if (value < mean * 0.8 && mean - value > 18) { xs.push(x); ys.push(y); }
    }
  }
  return [xs, ys];
}
/** How evenly the ink falls into lines when the page is turned back by `degrees`. `along` runs with the lines, `down` across them. */
function scorer(along, down, length, height) {
  const step = Math.ceil(along.length / 30000) || 1;
  return (degrees) => {
    const t = Math.tan((degrees * Math.PI) / 180), rows = new Float32Array(height + 2 * length);
    for (let i = 0; i < along.length; i += step) rows[Math.round(down[i] - along[i] * t + length)]++;
    let sum = 0;
    for (let i = 1; i < rows.length; i++) sum += (rows[i] - rows[i - 1]) ** 2;
    return sum * height;
  };
}
function bestAngle(score) {
  let best = 0, top = score(0) * 1.03; // straight pages stay untouched
  const search = (from, to, by) => { for (let a = from; a <= to + 1e-9; a += by) { const s = score(a); if (s > top) { top = s; best = a; } } };
  search(-10, 10, 0.5);
  if (!best) search(-0.5, 0.5, 0.1); else search(best - 0.4, best + 0.4, 0.1);
  return { angle: Math.abs(best) < 0.08 ? 0 : best, top };
}
/**
 * picture: { width, height, grey: one byte per pixel }, about 900 pixels long. Returns
 *   ink       how many points of ink there are
 *   sideways  true if the lines run from top to bottom
 *   angle     how far the page is turned clockwise from straight (or from exactly sideways), in degrees
 *   lines     where most text is, as [from, to] across the lines, 0..1. A sample of it tells which way is up.
 */
export function analyse(picture) {
  const { width, height } = picture, [xs, ys] = inkOf(picture);
  if (xs.length < 300) return { ink: xs.length, sideways: false, angle: 0, lines: [0, 1], sure: 0 };
  const across = bestAngle(scorer(xs, ys, width, height));
  // Seen from the side, x runs down the lines. A clockwise turn moves them the other way.
  const along = bestAngle(scorer(ys, xs.map((x) => width - 1 - x), height, width));
  const sideways = along.top > across.top;
  const values = sideways ? xs : ys, size = sideways ? width : height, counts = new Uint32Array(size);
  for (const value of values) counts[value]++;
  const reach = Math.max(30, Math.round(Math.max(width, height) * 0.1));
  let sum = 0, most = -1, at = 0;
  for (let i = 0; i < size; i++) { sum += Math.min(counts[i], Math.max(width, height) * 0.3) - (i >= reach ? Math.min(counts[i - reach], Math.max(width, height) * 0.3) : 0); if (sum > most) { most = sum; at = i; } }
  return { ink: xs.length, sideways, angle: (sideways ? along : across).angle, lines: [Math.max(0, at - reach) / size, (at + 1) / size], sure: Math.max(along.top, across.top) / Math.max(1, Math.min(along.top, across.top)) };
}
