/** Cycle screens: month grid, upcoming dates, validation and the watch payload's start time. */

import {
  addDays,
  type Calendar,
  type CycleConfig,
  cycleDayAt,
  type CycleDay,
  daysBetween,
  dayOfWeek,
  fromCalendar,
  toCalendar,
  type WeekStart,
} from "@/health";
import type { Gender } from "@/store/profileModel";

/** Cycle tracking follows the profile. The data is kept either way. */
export const cycleAvailable = (gender: Gender): boolean => gender === "female";

export const PERIOD_RANGE = { min: 3, max: 8 } as const;
export const CYCLE_RANGE = { min: 24, max: 40 } as const;

export interface CycleDraft {
  periodDays: number;
  cycleDays: number;
  startCalendar: Calendar;
}

export const DEFAULT_DRAFT = (today: Calendar): CycleDraft => ({
  periodDays: 5,
  cycleDays: 28,
  startCalendar: today,
});

export type CycleProblem = "period" | "cycle" | "future" | "overlap";

/** A start in the future predicts nothing, and a period must fit inside its cycle. */
export function validateCycle(draft: CycleDraft, today: Calendar): CycleProblem | null {
  const { periodDays, cycleDays, startCalendar } = draft;
  if (periodDays < PERIOD_RANGE.min || periodDays > PERIOD_RANGE.max) return "period";
  if (cycleDays < CYCLE_RANGE.min || cycleDays > CYCLE_RANGE.max) return "cycle";
  if (startCalendar > today) return "future";
  return periodDays >= cycleDays ? "overlap" : null;
}

/** Local midnight of the day, epoch seconds: `getSeconds` in local-data.md 8. */
export const localMidnightSeconds = (calendar: Calendar): number =>
  Math.floor(fromCalendar(calendar).getTime() / 1000);

export interface MonthCell {
  calendar: Calendar;
  /** Outside the shown month: a leading or trailing day. */
  outside: boolean;
}

/** Six rows of seven days from `weekStart`, always the same height so paging does not jump. */
export function monthGrid(year: number, monthIndex: number, weekStart: WeekStart): MonthCell[] {
  const first = toCalendar(new Date(year, monthIndex, 1));
  const start = addDays(first, -dayOfWeek(first, weekStart));
  return Array.from({ length: 42 }, (_, i) => {
    const calendar = addDays(start, i);
    return { calendar, outside: fromCalendar(calendar).getMonth() !== monthIndex };
  });
}

export function shiftMonth(year: number, monthIndex: number, by: number) {
  const d = new Date(year, monthIndex + by, 1);
  return { year: d.getFullYear(), monthIndex: d.getMonth() };
}

/** The nearest month inside `min` to `max`, so a picked month never opens with every day disabled. */
export function clampMonth(year: number, monthIndex: number, min: Calendar, max: Calendar) {
  const key = (y: number, m: number) => y * 12 + m;
  const edge = (calendar: Calendar) => ({
    year: Number(calendar.slice(0, 4)),
    monthIndex: Number(calendar.slice(4, 6)) - 1,
  });
  const low = edge(min);
  const high = edge(max);
  if (key(year, monthIndex) < key(low.year, low.monthIndex)) return low;
  if (key(year, monthIndex) > key(high.year, high.monthIndex)) return high;
  return { year, monthIndex };
}

/** Cycle number of a day, 0 for the recorded one. */
const cycleIndex = (config: CycleConfig, calendar: Calendar): number =>
  Math.floor(daysBetween(config.start, calendar) / config.cycleDays);

export interface CycleOutlook {
  /** 1-based day of the current cycle. */
  cycleDay: number;
  nextPeriod: Calendar;
  daysToNextPeriod: number;
  nextFertile: Calendar;
  ovulation: Calendar;
}

/** Null before the first recorded day. Dates repeat from the two lengths, nothing is learned. */
export function cycleOutlook(config: CycleConfig, today: Calendar): CycleOutlook | null {
  const day = cycleDayAt(config, today);
  if (!day) return null;
  const index = cycleIndex(config, today);
  const cycleStart = addDays(config.start, index * config.cycleDays);
  const nextPeriod = addDays(cycleStart, config.cycleDays);
  const fertile = addDays(cycleStart, config.cycleDays - 19);
  const nextFertile = fertile >= today ? fertile : addDays(fertile, config.cycleDays);
  return {
    cycleDay: daysBetween(cycleStart, today) + 1,
    nextPeriod,
    daysToNextPeriod: daysBetween(today, nextPeriod),
    nextFertile,
    ovulation: addDays(nextPeriod, -14),
  };
}

export const CYCLE_DAY_LABEL: Record<CycleDay["type"], string> = {
  menstrual: "Period",
  fertile: "Fertile",
  safe: "Low chance",
};
