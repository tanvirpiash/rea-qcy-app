/** EQ curve maths and selection. Pure, so the graph, editor and tests agree. */

import type { EqBand, EqState } from "@/protocols/buds/eq";
import type { PanelEqLayout, PanelEqPreset } from "@/protocols/buds/panel";

export interface SavedEqPreset {
  id: string;
  name: string;
  gains: number[];
}

/** What is applied: one of the panel presets, or a custom curve. */
export type EqSelection = { kind: "preset"; id: number } | { kind: "custom"; gains: number[] };

/** Custom gains are whole dB, as in the vendor's editor. */
export const EQ_STEP_DB = 1;

const FS = 44100;

export function clampGain(gain: number, eq: Pick<PanelEqLayout, "minDb" | "maxDb">): number {
  return Math.min(eq.maxDb, Math.max(eq.minDb, gain));
}

export function snapGain(gain: number, eq: Pick<PanelEqLayout, "minDb" | "maxDb">): number {
  return clampGain(Math.round(gain / EQ_STEP_DB) * EQ_STEP_DB, eq);
}

/** Magnitude in dB of an RBJ peaking biquad at `hz`. */
export function peakingDb(band: Pick<EqBand, "frequencyHz" | "gainDb" | "q">, hz: number): number {
  const w0 = (2 * Math.PI * band.frequencyHz) / FS;
  const alpha = Math.sin(w0) / (2 * band.q);
  const a = 10 ** (band.gainDb / 40);
  const cosW0 = Math.cos(w0);
  const w = (2 * Math.PI * hz) / FS;
  const [c1, s1, c2, s2] = [Math.cos(w), -Math.sin(w), Math.cos(2 * w), -Math.sin(2 * w)];
  const numRe = 1 + alpha * a - 2 * cosW0 * c1 + (1 - alpha * a) * c2;
  const numIm = -2 * cosW0 * s1 + (1 - alpha * a) * s2;
  const denRe = 1 + alpha / a - 2 * cosW0 * c1 + (1 - alpha / a) * c2;
  const denIm = -2 * cosW0 * s1 + (1 - alpha / a) * s2;
  return 10 * Math.log10((numRe ** 2 + numIm ** 2) / (denRe ** 2 + denIm ** 2));
}

/**
 * Preset bands are parametric and do not sit on the 10 custom frequencies, so the curve shows their
 * summed response there. Same idea as the vendor's preset-to-custom seed.
 */
export function responseAt(bands: readonly EqBand[], frequencies: readonly number[]): number[] {
  return frequencies.map((hz) =>
    bands.reduce((sum, band) => (band.frequencyHz > 0 ? sum + peakingDb(band, hz) : sum), 0),
  );
}

/** Whole-dB gains on the panel frequencies, for a device or preset band list. */
export function gainsFromBands(
  bands: readonly EqBand[],
  eq: Pick<PanelEqLayout, "frequencies" | "minDb" | "maxDb">,
): number[] {
  const direct = eq.frequencies.map((hz) => bands.find((band) => band.frequencyHz === hz)?.gainDb);
  const values = direct.every((gain) => gain !== undefined)
    ? direct
    : responseAt(bands, eq.frequencies);
  return values.map((gain) => snapGain(gain, eq));
}

const CUSTOM_INDEXES = new Set([128, 255]);

/** Null until the device has reported an EQ, or for a state the panel does not describe. */
export function eqSelectionFrom(
  state: Pick<EqState, "index" | "bands"> | null,
  eq: Pick<PanelEqLayout, "frequencies" | "minDb" | "maxDb" | "presets">,
): EqSelection | null {
  if (!state) return null;
  if (eq.presets.some((preset) => preset.id === state.index)) {
    return { kind: "preset", id: state.index };
  }
  if (CUSTOM_INDEXES.has(state.index) && state.bands.length > 0) {
    return { kind: "custom", gains: gainsFromBands(state.bands, eq) };
  }
  return null;
}

/** The curve to draw for a selection. */
export function gainsForSelection(
  selection: EqSelection | null,
  eq: Pick<PanelEqLayout, "frequencies" | "minDb" | "maxDb" | "presets" | "defaultGains">,
  lastCustom: readonly number[] | null,
): number[] {
  if (selection?.kind === "custom") return selection.gains;
  if (selection?.kind === "preset") {
    const preset: PanelEqPreset | undefined = eq.presets.find((row) => row.id === selection.id);
    if (preset) return gainsFromBands(preset.bands, eq);
  }
  const fallback = lastCustom?.length === eq.frequencies.length ? lastCustom : eq.defaultGains;
  return eq.frequencies.map((_, i) => clampGain(fallback[i] ?? 0, eq));
}

export const sameGains = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((gain, i) => gain === b[i]);

/** The saved preset whose curve this is, for highlighting its chip. */
export function matchSavedPreset(
  selection: EqSelection | null,
  saved: readonly SavedEqPreset[],
): SavedEqPreset | null {
  if (selection?.kind !== "custom") return null;
  return saved.find((preset) => sameGains(preset.gains, selection.gains)) ?? null;
}

export const frequencyLabel = (hz: number): string =>
  hz >= 1000 ? `${hz % 1000 === 0 ? hz / 1000 : (hz / 1000).toFixed(1)}k` : String(hz);

export interface EqGraphSize {
  width: number;
  height: number;
  /** Space kept clear left and right of the first and last node. */
  padX: number;
  padY: number;
}

export function bandX(index: number, count: number, size: EqGraphSize): number {
  const inner = size.width - size.padX * 2;
  return size.padX + (count <= 1 ? inner / 2 : (index * inner) / (count - 1));
}

export function gainY(gain: number, maxDb: number, size: EqGraphSize): number {
  const inner = size.height - size.padY * 2;
  return size.padY + ((maxDb - gain) / (maxDb * 2)) * inner;
}

export function gainFromY(y: number, maxDb: number, size: EqGraphSize): number {
  const inner = size.height - size.padY * 2;
  return maxDb - ((y - size.padY) / inner) * (maxDb * 2);
}

export function nearestBand(x: number, count: number, size: EqGraphSize): number {
  const inner = size.width - size.padX * 2;
  const ratio = count <= 1 ? 0 : (x - size.padX) / (inner / (count - 1));
  return Math.min(count - 1, Math.max(0, Math.round(ratio)));
}

/** Smooth line through the nodes, Catmull-Rom as cubic Beziers. */
export function curvePath(points: readonly { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))]!;
  const n = (value: number) => Number(value.toFixed(2));
  let d = `M${n(at(0).x)} ${n(at(0).y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C${n(c1.x)} ${n(c1.y)} ${n(c2.x)} ${n(c2.y)} ${n(p2.x)} ${n(p2.y)}`;
  }
  return d;
}
