/**
 * Sleep. The vendor computes every sleep aggregate on its server and the formulas are not in the
 * APK. Everything here is DERIVED from local-data.md section 7, a rebuild choice. The reference
 * ranges are standard adult guidance, chosen by the owner, not the vendor's.
 * No star level: nothing in the app defines one.
 */

export interface SleepNight {
  /** Epoch seconds. */
  start: number;
  end: number;
  totalMinutes: number;
  deepMinutes: number;
  lightMinutes: number;
  remMinutes: number;
  awakeMinutes: number;
}

export type SleepStatus = "low" | "normal" | "high";

export interface SleepProportions {
  deep: number;
  light: number;
  rem: number;
  awake: number;
}

/** DERIVED. Share of time in bed; local-data.md notes the denominator is a guess. */
export function sleepProportions(
  n: Pick<SleepNight, "deepMinutes" | "lightMinutes" | "remMinutes" | "awakeMinutes">,
): SleepProportions {
  const all = n.deepMinutes + n.lightMinutes + n.remMinutes + n.awakeMinutes;
  if (all === 0) return { deep: 0, light: 0, rem: 0, awake: 0 };
  const share = (minutes: number) => Math.round((minutes / all) * 1000) / 10;
  return {
    deep: share(n.deepMinutes),
    light: share(n.lightMinutes),
    rem: share(n.remMinutes),
    awake: share(n.awakeMinutes),
  };
}

const inRange = (value: number, low: number, high: number): SleepStatus =>
  value < low ? "low" : value > high ? "high" : "normal";

export interface SleepStatuses {
  duration: SleepStatus;
  deep: SleepStatus;
  light: SleepStatus;
  rem: SleepStatus;
  awake: SleepStatus;
}

/** Standard adult guidance. Shares are percentages, light is what the other stages leave. */
export const SLEEP_RANGES = {
  durationHours: { low: 7, high: 9 },
  deep: { low: 13, high: 23 },
  light: { low: 50, high: 60 },
  rem: { low: 20, high: 25 },
  /** Under this. */
  awakeBelow: 10,
} as const;

/**
 * With no REM reported its minutes count as light, so light alone would always read high. Light
 * then gets the two ranges added together. REM never truly reads 0 on a watch that measures it.
 */
export const lightRange = (p: Pick<SleepProportions, "rem">): { low: number; high: number } => {
  const { light, rem } = SLEEP_RANGES;
  return p.rem > 0 ? light : { low: light.low + rem.low, high: light.high + rem.high };
};

/**
 * DERIVED, for status labels only. Shares compare as whole percentages, the way the screen shows
 * them, so 12.6% shown as 13% is not called low against "13–23%".
 */
export function sleepStatuses(totalMinutes: number, p: SleepProportions): SleepStatuses {
  const { durationHours, deep, rem, awakeBelow } = SLEEP_RANGES;
  const light = lightRange(p);
  return {
    duration: inRange(totalMinutes, durationHours.low * 60, durationHours.high * 60),
    deep: inRange(Math.round(p.deep), deep.low, deep.high),
    light: inRange(Math.round(p.light), light.low, light.high),
    rem: inRange(Math.round(p.rem), rem.low, rem.high),
    awake: Math.round(p.awake) < awakeBelow ? "normal" : "high",
  };
}

/** DERIVED. Circular mean of minutes of day, so 23:30 and 00:30 average to 00:00. Null if empty. */
export function circularMeanMinutes(minutes: number[]): number | null {
  if (minutes.length === 0) return null;
  let x = 0;
  let y = 0;
  for (const m of minutes) {
    const angle = (m / 1440) * 2 * Math.PI;
    x += Math.cos(angle);
    y += Math.sin(angle);
  }
  if (Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9) return null;
  const mean = (Math.atan2(y, x) / (2 * Math.PI)) * 1440;
  return Math.round((mean + 1440) % 1440) % 1440;
}

export interface SleepAverages {
  nights: number;
  totalMinutes: number;
  deepMinutes: number;
  lightMinutes: number;
  remMinutes: number;
  awakeMinutes: number;
  proportions: SleepProportions;
  /** Minute of day, null with no nights. */
  beginMinute: number | null;
  endMinute: number | null;
}

/** DERIVED. Mean over nights with a main sleep, naps excluded by the caller. */
export function sleepAverages(
  nights: SleepNight[],
  minuteOfDay: (epochSeconds: number) => number,
): SleepAverages {
  const n = nights.length;
  const mean = (pick: (s: SleepNight) => number) =>
    n === 0 ? 0 : Math.round(nights.reduce((sum, s) => sum + pick(s), 0) / n);
  const averages = {
    deepMinutes: mean((s) => s.deepMinutes),
    lightMinutes: mean((s) => s.lightMinutes),
    remMinutes: mean((s) => s.remMinutes),
    awakeMinutes: mean((s) => s.awakeMinutes),
  };
  return {
    nights: n,
    totalMinutes: mean((s) => s.totalMinutes),
    ...averages,
    proportions: sleepProportions(averages),
    beginMinute: circularMeanMinutes(nights.map((s) => minuteOfDay(s.start))),
    endMinute: circularMeanMinutes(nights.map((s) => minuteOfDay(s.end))),
  };
}
