/** Percent helpers shared by the band and zone splits. */

/** Share of samples per band, whole-number percentages that total 100. */
export function bandPercents(bandOfSample: number[], bandCount: number): number[] {
  const counts = Array.from({ length: bandCount }, () => 0);
  for (const band of bandOfSample) counts[band]!++;
  return largestRemainderPercents(counts, bandOfSample.length);
}

/** Largest-remainder rounding to a total of 100. */
export function largestRemainderPercents(counts: number[], total: number): number[] {
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((count) => (count / total) * 100);
  const out = exact.map(Math.floor);
  const target = Math.round(exact.reduce((a, b) => a + b, 0));
  let missing = target - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { index } of order) {
    if (missing <= 0) break;
    out[index]!++;
    missing--;
  }
  return out;
}

export interface BasicStats {
  avg: number;
  min: number;
  max: number;
}

/** Rounded mean. All zero for no data. */
export function basicStats(values: number[]): BasicStats {
  if (values.length === 0) return { avg: 0, min: 0, max: 0 };
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { avg: Math.round(sum / values.length), min, max };
}
