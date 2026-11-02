/**
 * Heart rate, stress, SpO2. All computed on the phone from stored samples.
 * DERIVED: the vendor computes history on its server with unpublished formulas; band edges come
 * from its screens and the rest is defined here (local-data.md section 7).
 */

import { type Calendar, calendarRange } from "./calendar";
import { type BasicStats, bandPercents, basicStats } from "./percent";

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

const hrBand = (rate: number, maxRate: number): number => {
  const index = HR_SHARES.findIndex((share) => rate < Math.ceil(maxRate * share));
  return index === -1 ? HR_SHARES.length : index;
};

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

const stressBand = (v: number): number => (v < 30 ? 0 : v < 60 ? 1 : v < 80 ? 2 : 3);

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
