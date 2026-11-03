import { expect, test } from "bun:test";

import type { LiveMinute, MotionSummary } from "../../protocols/watch";
import { LiveSteps } from "../liveSteps";

const summary = (steps: number, distance: number, calories: number): MotionSummary => ({
  calorieSum: 0,
  heartRate: 0,
  heartRateTime: 0,
  details: [],
  steps,
  distance,
  calories,
});

/** 2026-11-02 15:24:01 UTC, when the watch's summary said 556 steps, 446 m, 17 kcal. */
const READ_AT = Date.UTC(2026, 10, 2, 15, 24, 1) / 1000;
const at = (minute: number, second: number) => READ_AT - 1 + minute * 60 + second;

const live = (timestamp: number, step: number, distance: number, calorie: number) =>
  ({ timestamp, step, distance, calorie }) as LiveMinute;

const day = () => "20261102";

test("adds the minutes after the summary's own, each counted at its latest value", () => {
  const steps = new LiveSteps();
  steps.reset(summary(556, 446, 17), READ_AT, "20261102");
  // The minute the summary was read in is already partly in it.
  expect(steps.add(live(at(0, 50), 100, 81, 4), day)).toBeNull();
  // Pushes from the 2026-11-03 log, 15:25 to 15:26.
  expect(steps.add(live(at(1, 10), 51, 41, 2), day)?.steps).toBe(607);
  expect(steps.add(live(at(1, 40), 101, 80, 3), day)?.steps).toBe(657);
  const after = steps.add(live(at(1, 59), 152, 119, 5), day)!;
  expect([after.steps, after.distance, after.calories]).toEqual([708, 565, 22]);
  expect(steps.add(live(at(2, 30), 50, 39, 2), day)?.steps).toBe(758);
});

test("a new sync starts again from its summary", () => {
  const steps = new LiveSteps();
  steps.reset(summary(556, 446, 17), READ_AT, "20261102");
  steps.add(live(at(1, 59), 152, 119, 5), day);
  steps.reset(summary(1033, 821, 33), READ_AT + 600, "20261102");
  expect(steps.add(live(at(11, 20), 10, 8, 0), day)?.steps).toBe(1043);
});

test("nothing before a sync, after clearing, or from another day", () => {
  const steps = new LiveSteps();
  expect(steps.add(live(at(1, 0), 10, 8, 0), day)).toBeNull();
  steps.reset(summary(556, 446, 17), READ_AT, "20261102");
  expect(steps.add(live(at(1, 0), 10, 8, 0), () => "20261103")).toBeNull();
  steps.clear();
  expect(steps.add(live(at(1, 0), 10, 8, 0), day)).toBeNull();
});
