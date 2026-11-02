/** Steps and goals, from stored minute samples. Ranges are DERIVED (local-data.md 7). */

import type { Calendar } from "./calendar";
import { calendarRange } from "./calendar";

export interface StepRow {
  calendar: Calendar;
  /** Minutes since local midnight. */
  minute: number;
  steps: number;
  /** kcal. */
  calories: number;
  distanceM: number;
}

export interface ActivityTotals {
  steps: number;
  calories: number;
  /** km. */
  distance: number;
}

export function rollupDay(
  rows: Pick<StepRow, "steps" | "calories" | "distanceM">[],
): ActivityTotals {
  let steps = 0;
  let calories = 0;
  let meters = 0;
  for (const r of rows) {
    steps += r.steps;
    calories += r.calories;
    meters += r.distanceM;
  }
  return { steps, calories, distance: meters / 1000 };
}

export interface HourBucket extends ActivityTotals {
  /** 0..23. */
  hour: number;
}

/** 24 buckets. */
export function hourBuckets(rows: StepRow[]): HourBucket[] {
  const hours = Array.from({ length: 24 }, (): StepRow[] => []);
  for (const row of rows) hours[Math.min(23, Math.floor(row.minute / 60))]!.push(row);
  return hours.map((list, hour) => ({ hour, ...rollupDay(list) }));
}

export interface DayActivity extends ActivityTotals {
  calendar: Calendar;
}

/** DERIVED. One entry per day. */
export function dailyActivitySeries(rows: StepRow[], from: Calendar, to: Calendar): DayActivity[] {
  const byDay = new Map<Calendar, StepRow[]>();
  for (const row of rows) {
    const list = byDay.get(row.calendar);
    if (list) list.push(row);
    else byDay.set(row.calendar, [row]);
  }
  return calendarRange(from, to).map((calendar) => ({
    calendar,
    ...rollupDay(byDay.get(calendar) ?? []),
  }));
}

/** DERIVED. The same series from one summed row per day, so history stays out of JS. */
export function activityFromDays(
  rows: { calendar: Calendar; steps: number; calories: number; distanceM: number }[],
  from: Calendar,
  to: Calendar,
): DayActivity[] {
  const byDay = new Map(rows.map((row) => [row.calendar, row]));
  return calendarRange(from, to).map((calendar) => {
    const row = byDay.get(calendar);
    return {
      calendar,
      steps: row?.steps ?? 0,
      calories: row?.calories ?? 0,
      distance: (row?.distanceM ?? 0) / 1000,
    };
  });
}

export interface RangeActivity extends ActivityTotals {
  /** Mean over days with steps. */
  avgSteps: number;
}

/** DERIVED. */
export function rangeActivity(days: DayActivity[]): RangeActivity {
  const active = days.filter((d) => d.steps > 0);
  const steps = days.reduce((sum, d) => sum + d.steps, 0);
  return {
    steps,
    calories: days.reduce((sum, d) => sum + d.calories, 0),
    distance: days.reduce((sum, d) => sum + d.distance, 0),
    avgSteps: active.length === 0 ? 0 : Math.round(steps / active.length),
  };
}

export const displayCalories = (kcal: number): number => Math.round(kcal);

export const displayDistance = (km: number): string => km.toFixed(2);

/** 0..1, for rings. */
export const goalProgress = (value: number, goal: number): number =>
  goal <= 0 ? 0 : Math.min(1, Math.max(0, value / goal));

export type GoalMetric = "steps" | "calories" | "distance";

export interface GoalFlags {
  steps: boolean;
  calories: boolean;
  distance: boolean;
  /** The day these belong to. */
  day?: Calendar;
}

export interface GoalCheck {
  /** At most one per call, so celebrations do not stack. */
  reached: GoalMetric | null;
  flags: GoalFlags;
}

/**
 * Reports a goal once a day, or again after the value dropped below it. A new `day` starts clean:
 * the value never visibly drops if the first sync of the day already brings it past the goal.
 */
export function checkTodayGoal(
  today: ActivityTotals,
  goals: ActivityTotals,
  flags: GoalFlags,
  day?: Calendar,
): GoalCheck {
  const fresh = day !== undefined && flags.day !== day;
  const next: GoalFlags = fresh
    ? { steps: false, calories: false, distance: false, day }
    : { ...flags };
  let reached: GoalMetric | null = null;
  for (const metric of ["steps", "calories", "distance"] as const) {
    const hit = goals[metric] > 0 && today[metric] >= goals[metric];
    if (!hit) next[metric] = false;
    else if (!next[metric] && reached === null) {
      next[metric] = true;
      reached = metric;
    }
  }
  return { reached, flags: next };
}
