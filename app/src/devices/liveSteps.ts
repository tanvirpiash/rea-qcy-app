import type { LiveMinute, MotionSummary } from "../protocols/watch";

/**
 * Today's totals between syncs, from the minutes the watch pushes while you move.
 *
 * Each push holds the minute's running count, and the summary equals the sum of the minutes' final
 * counts (2026-11-03 log: 1033 steps, 821 m, the ten minutes of a walk). A summary read part way
 * into a minute already holds that minute's steps so far, and a push can't say which of them came
 * after, so that minute is left to the next sync. The total is never too high and never drops
 * when the sync lands, at worst a few seconds of steps behind.
 */
export class LiveSteps {
  private base: { summary: MotionSummary; minute: number; day: string } | null = null;
  private readonly minutes = new Map<number, LiveMinute>();

  /** A sync read this summary at `readAt` (epoch seconds), on `day`. */
  reset(summary: MotionSummary, readAt: number, day: string): void {
    this.base = { summary, minute: minuteOf(readAt), day };
    this.minutes.clear();
  }

  clear(): void {
    this.base = null;
    this.minutes.clear();
  }

  /** The summary with this push counted, or null when it adds nothing to show. */
  add(live: LiveMinute, dayOf: (epochSeconds: number) => string): MotionSummary | null {
    const base = this.base;
    if (!base) return null;
    const minute = minuteOf(live.timestamp);
    if (minute <= base.minute || dayOf(minute) !== base.day) return null;
    this.minutes.set(minute, live);
    let { steps, distance, calories } = base.summary;
    for (const m of this.minutes.values()) {
      steps += m.step;
      distance += m.distance;
      calories += m.calorie;
    }
    return { ...base.summary, steps, distance, calories };
  }
}

const minuteOf = (epochSeconds: number) => Math.floor(epochSeconds / 60) * 60;
