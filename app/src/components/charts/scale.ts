/** Chart geometry. Pure, tested, no React Native. */

export interface Domain {
  min: number;
  max: number;
}

export function niceStep(span: number, count: number): number {
  const rough = span / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

/** Rounded outward. `zero` anchors the baseline, bars must. An empty or flat series still draws. */
export function niceDomain(
  values: number[],
  options: { zero?: boolean; ticks?: number } = {},
): Domain {
  const count = options.ticks ?? 3;
  const present = values.filter(Number.isFinite);
  if (present.length === 0) return { min: 0, max: 1 };
  let min = options.zero ? Math.min(0, ...present) : Math.min(...present);
  let max = Math.max(...present);
  if (min === max) {
    max += 1;
    if (!options.zero) min -= 1;
  }
  const step = niceStep(max - min, count);
  return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step };
}

export function ticks(domain: Domain, count = 3): number[] {
  const step = niceStep(domain.max - domain.min, count);
  const out: number[] = [];
  for (let v = domain.min; v <= domain.max + step / 1000; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

export const scale = (value: number, from: Domain, toMin: number, toMax: number): number =>
  from.max === from.min
    ? toMin
    : toMin + ((value - from.min) / (from.max - from.min)) * (toMax - toMin);

/** Centre of slot `index` of `count`, for bars. */
export const slotCenter = (index: number, count: number, width: number): number =>
  ((index + 0.5) / Math.max(1, count)) * width;

/** Which slot a touch at `x` falls in, clamped. */
export const slotAt = (x: number, count: number, width: number): number =>
  Math.min(count - 1, Math.max(0, Math.floor((x / Math.max(1, width)) * count)));

/** Nearest point by x, skipping gaps. -1 for no data. */
export function nearestPoint(
  x: number,
  points: readonly { x: number; y: number | null }[],
): number {
  let best = -1;
  let distance = Infinity;
  points.forEach((point, index) => {
    if (point.y === null) return;
    const d = Math.abs(point.x - x);
    if (d < distance) {
      distance = d;
      best = index;
    }
  });
  return best;
}

export interface Pt {
  x: number;
  y: number;
}

/** Monotone cubic through the points: it never overshoots, so a peak reads true. */
export function smoothPath(points: readonly Pt[]): string {
  const n = points.length;
  if (n === 0) return "";
  const first = points[0]!;
  if (n === 1) return `M${first.x} ${first.y}`;
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1]!.x - points[i]!.x;
    slopes.push(dx === 0 ? 0 : (points[i + 1]!.y - points[i]!.y) / dx);
  }
  const tangent = points.map((_, i) => {
    if (i === 0) return slopes[0]!;
    if (i === n - 1) return slopes[n - 2]!;
    const a = slopes[i - 1]!;
    const b = slopes[i]!;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  let d = `M${first.x} ${first.y}`;
  for (let i = 0; i < n - 1; i++) {
    const p = points[i]!;
    const q = points[i + 1]!;
    const third = (q.x - p.x) / 3;
    d += `C${p.x + third} ${p.y + tangent[i]! * third} ${q.x - third} ${q.y - tangent[i + 1]! * third} ${q.x} ${q.y}`;
  }
  return d;
}

/** Splits at nulls: a gap in the data stays a gap in the line. */
export function segments<T extends { y: number | null }>(
  points: readonly T[],
): (T & { y: number })[][] {
  const out: (T & { y: number })[][] = [];
  let run: (T & { y: number })[] = [];
  for (const point of points) {
    if (point.y === null) {
      if (run.length > 0) out.push(run);
      run = [];
    } else {
      run.push(point as T & { y: number });
    }
  }
  if (run.length > 0) out.push(run);
  return out;
}

/** Bar with a 4 px rounded data end, anchored flat on the baseline. */
export function roundedTopBar(x: number, y: number, width: number, height: number, r = 4): string {
  const radius = Math.min(r, width / 2, height);
  const bottom = y + height;
  return (
    `M${x} ${bottom}V${y + radius}Q${x} ${y} ${x + radius} ${y}` +
    `H${x + width - radius}Q${x + width} ${y} ${x + width} ${y + radius}V${bottom}Z`
  );
}

/** Indices that get an x label, so labels never collide: first, last, even steps between. */
export function labelIndices(count: number, width: number, labelWidth = 44): number[] {
  if (count <= 0) return [];
  const fit = Math.max(2, Math.floor(width / labelWidth));
  if (count <= fit) return Array.from({ length: count }, (_, i) => i);
  const step = (count - 1) / (fit - 1);
  return Array.from({ length: fit }, (_, i) => Math.round(i * step));
}
