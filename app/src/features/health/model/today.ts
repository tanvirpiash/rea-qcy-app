/** What the Today tiles show. Null means no data, which a tile shows as its empty state. */

import type { DailyTotal, HeartRateSample, SleepSessionRow } from "@/db/repositories/health";
import {
  type ActivityTotals,
  addDays,
  type Calendar,
  daysBetween,
  rollupDay,
  toCalendar,
} from "@/health";

export interface StepMinute {
  steps: number;
  calories: number;
  distanceM: number;
}

/** Samples are per minute, so a minute with steps is an active minute. DERIVED. */
export const activeMinutes = (rows: Pick<StepMinute, "steps">[]): number =>
  rows.reduce((sum, r) => sum + (r.steps > 0 ? 1 : 0), 0);

export interface LiveSummary {
  steps: number;
  calories: number;
  /** Metres. */
  distance: number;
}

/** The watch summary lives in memory, so after midnight it is still yesterday's until a sync. */
export function summaryForToday<T>(
  summary: T | null,
  lastSyncAt: number | null,
  today: Calendar,
): T | null {
  if (summary === null || lastSyncAt === null) return null;
  return toCalendar(new Date(lastSyncAt)) === today ? summary : null;
}

/**
 * Today's activity. The watch's own totals win, freshest first: the live summary, the stored
 * total, then a sum of the synced minutes. Null when nothing exists yet.
 */
export function todayActivity(
  live: LiveSummary | null,
  stored: DailyTotal | null | undefined,
  rows: StepMinute[],
): ActivityTotals | null {
  const summed = rows.length > 0 ? rollupDay(rows) : null;
  const candidates: ActivityTotals[] = [];
  if (live) {
    candidates.push({ steps: live.steps, calories: live.calories, distance: live.distance / 1000 });
  }
  if (stored) {
    candidates.push({
      steps: stored.steps,
      calories: stored.calories,
      distance: stored.distanceM / 1000,
    });
  }
  if (summed) candidates.push(summed);
  if (candidates.length === 0) return null;
  return candidates.reduce((best, c) => (c.steps > best.steps ? c : best));
}

export interface HeartNow {
  rate: number;
  /** Epoch seconds. */
  time: number;
}

/** The newer of the pushed reading and the stored one. */
export function heartNow(
  live: { rate: number; time: number } | null,
  latest: HeartRateSample | null | undefined,
): HeartNow | null {
  if (live && (!latest || live.time >= latest.time)) return live;
  return latest ? { rate: latest.rate, time: latest.time } : null;
}

const SLEEP_FRESH_DAYS = 6;

/** Most recent main sleep from the last 6 days. The tile stays honest about older nights. */
export function recentNight(sessions: SleepSessionRow[], today: Calendar): SleepSessionRow | null {
  let best: SleepSessionRow | null = null;
  for (const s of sessions) {
    if (s.isNap || daysBetween(s.calendar, today) > SLEEP_FRESH_DAYS) continue;
    if (!best || s.end > best.end) best = s;
  }
  return best;
}

export const sleepWindow = (today: Calendar) => ({
  from: addDays(today, -SLEEP_FRESH_DAYS),
  to: today,
});
