/**
 * Heart rate, stress, SpO2. All computed on the phone from stored samples.
 * DERIVED: the vendor computes history on its server with unpublished formulas; band edges come
 * from its screens and the rest is defined here (local-data.md section 7).
 */

import { type Calendar, calendarRange } from "./calendar";
import { type BasicStats, bandPercents, basicStats, largestRemainderPercents } from "./percent";

export interface DaySample {
  calendar: Calendar;
  value: number;
}

export interface DayRange extends BasicStats {
  calendar: Calendar;
  count: number;
}

/** DERIVED. One entry per day in the range, count 0 for a day without samples. */
export function dailyRangeSeries(samples: DaySample[], from: Calendar, to: Calendar): DayRange[] {
  const byDay = new Map<Calendar, number[]>();
  for (const s of samples) {
    const list = byDay.get(s.calendar);
    if (list) list.push(s.value);
    else byDay.set(s.calendar, [s.value]);
  }
  return calendarRange(from, to).map((calendar) => {
    const values = byDay.get(calendar) ?? [];
    return { calendar, count: values.length, ...basicStats(values) };
  });
}

/** One day of samples as SQL reduced it. */
export interface DayAggregate {
  calendar: Calendar;
  count: number;
  sum: number;
  min: number;
  max: number;
  /** Samples per band. */
  bands: number[];
}

/** A week or month from `DayAggregate`s: what the raw samples would give, without loading them. */
export interface VitalSummary {
  days: DayRange[];
  /** Percent per band over the whole range. */
  bands: number[];
}

/** DERIVED. The same numbers as `dailyRangeSeries` and `bandPercents` on the samples. */
export function vitalSummary(rows: DayAggregate[], from: Calendar, to: Calendar): VitalSummary {
  const byDay = new Map(rows.map((row) => [row.calendar, row]));
  const days = calendarRange(from, to).map((calendar) => {
    const row = byDay.get(calendar);
    if (!row) return { calendar, count: 0, avg: 0, min: 0, max: 0 };
    const { count, min, max } = row;
    return { calendar, count, avg: Math.round(row.sum / count), min, max };
  });
  const counts = rows.reduce<number[]>(
    (sum, row) => row.bands.map((n, band) => (sum[band] ?? 0) + n),
    [],
  );
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return { days, bands: largestRemainderPercents(counts, total) };
}

/** DERIVED. Week or month headline numbers: mean of the daily means, overall min and max. */
export function rangeSummary(days: DayRange[]): BasicStats {
  const present = days.filter((d) => d.count > 0);
  if (present.length === 0) return { avg: 0, min: 0, max: 0 };
  return {
    avg: Math.round(present.reduce((sum, d) => sum + d.avg, 0) / present.length),
    min: Math.min(...present.map((d) => d.min)),
    max: Math.max(...present.map((d) => d.max)),
  };
}

/** Age 26: what a person with no profile yet gets. */
export const DEFAULT_MAX_HEART_RATE = 194;

export const maxHeartRate = (age: number): number => 220 - age;

/** Upper edge of each band but the last, as a share of the person's maximum. */
const HR_SHARES = [0.5, 0.6, 0.7, 0.8, 0.9];

export type HeartRateState = "rest" | "warmup" | "fatBurn" | "cardio" | "anaerobic" | "limit";
const HR_STATES: HeartRateState[] = ["rest", "warmup", "fatBurn", "cardio", "anaerobic", "limit"];

/** Lowest rate of each band but the first, so SQL can count bands the same way. */
export const hrBandEdges = (maxRate: number = DEFAULT_MAX_HEART_RATE): number[] =>
  HR_SHARES.map((share) => Math.ceil(maxRate * share));

const bandOf = (value: number, edges: readonly number[]): number => {
  const index = edges.findIndex((edge) => value < edge);
  return index === -1 ? edges.length : index;
};

const hrBand = (rate: number, maxRate: number): number => bandOf(rate, hrBandEdges(maxRate));

export const heartRateState = (
  rate: number,
  maxRate: number = DEFAULT_MAX_HEART_RATE,
): HeartRateState => HR_STATES[hrBand(rate, maxRate)]!;

export interface HeartRateDay extends BasicStats {
  /** Percent per band, resting first, six entries. */
  bands: number[];
}

export const heartRateDay = (
  rates: number[],
  maxRate: number = DEFAULT_MAX_HEART_RATE,
): HeartRateDay => ({
  ...basicStats(rates),
  bands: bandPercents(
    rates.map((rate) => hrBand(rate, maxRate)),
    6,
  ),
});

export const STRESS_BAND_EDGES: readonly number[] = [30, 60, 80];

const stressBand = (value: number): number => bandOf(value, STRESS_BAND_EDGES);

export interface StressDay extends BasicStats {
  /** Percent for easy, normal, medium, high. */
  bands: number[];
}

export function stressDay(values: number[]): StressDay {
  return { ...basicStats(values), bands: bandPercents(values.map(stressBand), 4) };
}

export type StressLevel = "easy" | "normal" | "medium" | "high";

export const stressLevel = (value: number): StressLevel =>
  (["easy", "normal", "medium", "high"] as const)[stressBand(value)]!;

export const oxygenDay = (values: number[]): BasicStats => basicStats(values);

/** Keeps samples from the last `hours` before `now`, for the dashboard trend cards. DERIVED. */
export const lastHours = <T extends { time: number }>(
  samples: T[],
  hours: number,
  now: number,
): T[] => samples.filter((s) => s.time > now - hours * 3600 && s.time <= now);
