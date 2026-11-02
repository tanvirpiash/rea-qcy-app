/**
 * Cycle prediction. Every date is computed directly from the last period and the two lengths, so
 * an old start date keeps predicting correctly with no list of generated cycles.
 */

import { addDays, type Calendar, calendarRange, daysBetween } from "./calendar";

export type CycleDayType = "menstrual" | "fertile" | "safe";

export interface CycleDay {
  calendar: Calendar;
  type: CycleDayType;
  /** Beyond the recorded cycle. */
  forecast: boolean;
}

export interface CycleConfig {
  start: Calendar;
  periodDays: number;
  cycleDays: number;
}

/** Ovulation is 14 days before the next period; the fertile window opens 5 days before it. */
const FERTILE_WINDOW_DAYS = 10;

export function cycleDayAt(config: CycleConfig, calendar: Calendar): CycleDay | null {
  const { start, periodDays, cycleDays } = config;
  if (!start || !periodDays || !cycleDays) return null;
  const elapsed = daysBetween(start, calendar);
  if (elapsed < 0) return null;
  const day = elapsed % cycleDays;
  const fertileStart = cycleDays - 19;
  const type: CycleDayType =
    day < periodDays
      ? "menstrual"
      : day >= fertileStart && day < fertileStart + FERTILE_WINDOW_DAYS
        ? "fertile"
        : "safe";
  return { calendar, type, forecast: elapsed >= cycleDays };
}

export const cycleCalendar = (config: CycleConfig, from: Calendar, to: Calendar): CycleDay[] =>
  calendarRange(from, to).flatMap((calendar) => cycleDayAt(config, calendar) ?? []);

/** Today plus the next five days, for the Today tile. */
export const fiveDayForecast = (config: CycleConfig, today: Calendar): CycleDay[] =>
  cycleCalendar(config, today, addDays(today, 5));

export type TodayPhase = "period" | "forecast" | "ovulation" | "security";

export function todayPhase(config: CycleConfig, today: Calendar): TodayPhase | null {
  const day = cycleDayAt(config, today);
  if (!day) return null;
  if (day.type === "menstrual") return day.forecast ? "forecast" : "period";
  return day.type === "fertile" ? "ovulation" : "security";
}
