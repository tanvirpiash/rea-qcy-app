import { describe, expect, test } from "bun:test";

import {
  checkTodayGoal,
  dailyActivitySeries,
  displayCalories,
  displayDistance,
  goalProgress,
  hourBuckets,
  rangeActivity,
  rollupDay,
} from "../activity";

const row = (calendar: string, minute: number, steps: number) => ({
  calendar,
  minute,
  steps,
  calories: steps / 20,
  distanceM: steps * 0.7,
});

test("rollup sums and converts metres to km", () => {
  expect(rollupDay([row("20260101", 0, 1000), row("20260101", 1, 1000)])).toEqual({
    steps: 2000,
    calories: 100,
    distance: 1.4,
  });
});

test("hour buckets are 24 and split on the hour", () => {
  const buckets = hourBuckets([row("d", 59, 10), row("d", 60, 20), row("d", 1439, 30)]);
  expect(buckets).toHaveLength(24);
  expect(buckets[0]!.steps).toBe(10);
  expect(buckets[1]!.steps).toBe(20);
  expect(buckets[23]!.steps).toBe(30);
});

test("range mean skips empty days", () => {
  const days = dailyActivitySeries(
    [row("20260101", 0, 100), row("20260103", 0, 300)],
    "20260101",
    "20260103",
  );
  expect(days).toHaveLength(3);
  expect(rangeActivity(days)).toMatchObject({ steps: 400, avgSteps: 200 });
});

test("display rounding", () => {
  expect(displayCalories(12.96)).toBe(13);
  expect(displayDistance(1.239)).toBe("1.24");
});

test("goal progress clamps", () => {
  expect(goalProgress(5, 10)).toBe(0.5);
  expect(goalProgress(50, 10)).toBe(1);
  expect(goalProgress(5, 0)).toBe(0);
});

describe("checkTodayGoal", () => {
  const goals = { steps: 100, calories: 10, distance: 1 };
  const off = { steps: false, calories: false, distance: false };

  test("reports one metric per call in vendor order", () => {
    const first = checkTodayGoal({ steps: 100, calories: 10, distance: 0 }, goals, off);
    expect(first.reached).toBe("steps");
    const second = checkTodayGoal({ steps: 100, calories: 10, distance: 0 }, goals, first.flags);
    expect(second.reached).toBe("calories");
    expect(
      checkTodayGoal({ steps: 100, calories: 10, distance: 0 }, goals, second.flags).reached,
    ).toBeNull();
  });

  test("re-arms below target", () => {
    const below = checkTodayGoal({ steps: 0, calories: 0, distance: 0 }, goals, {
      ...off,
      steps: true,
    });
    expect(below.flags.steps).toBe(false);
  });
});
