/**
 * Week and month views read SQL aggregates, day views read raw samples. Both routes run the same
 * saved samples here, through the real SQL, and every number on screen must come out the same.
 */

import { beforeEach, describe, expect, test } from "bun:test";

import { createTestDb } from "@/db/__tests__/bunDb";
import { HealthRepository, type LocalTime } from "@/db/repositories/health";
import { activityFromDays, hrBandEdges, STRESS_BAND_EDGES, vitalSummary } from "@/health";

import {
  caloriesView,
  heartView,
  type MetricView,
  spo2View,
  stepsView,
  stressView,
  type ViewContext,
} from "../metricView";
import { periodOf } from "../period";

const utc: LocalTime = (t) => {
  const d = new Date(t * 1000);
  return {
    calendar: d.toISOString().slice(0, 10).replaceAll("-", ""),
    minute: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
};

const START = Date.UTC(2026, 9, 1) / 1000;
const today = "20261102";

/** A fixed pseudo-random stream, so a failure repeats. */
function numbers(seed: number) {
  let state = seed;
  return (from: number, to: number) => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return from + (state % (to - from + 1));
  };
}

const ctx = (kind: ViewContext["kind"], maxHeartRate?: number): ViewContext => ({
  kind,
  period: periodOf(kind, "20261015", 6),
  today,
  units: "metric",
  clock24h: true,
  maxHeartRate,
});

/** Everything shown. `format` is a function, the same one on both routes. */
const shown = (view: MetricView) => {
  const { format: _format, ...chart } = view.chart as { format?: unknown };
  return { ...view, chart };
};

let health: HealthRepository;

beforeEach(async () => {
  health = new HealthRepository(await createTestDb(), utc);
  const next = numbers(7);
  const heart = [];
  const oxygen = [];
  const stress = [];
  const steps = [];
  // Two months with whole days left out, so gaps and partial days are both covered.
  for (let minute = 0; minute < 60 * 24 * 60; minute += next(1, 9)) {
    const time = START + minute * 60;
    if (Math.floor(minute / 1440) % 6 === 4) continue;
    heart.push({ time, rate: next(45, 195) });
    oxygen.push({ time, value: next(85, 100) });
    stress.push({ time, value: next(1, 100) });
    steps.push({
      time,
      steps: next(0, 120),
      calories: next(0, 900) / 100,
      distance: next(0, 9000) / 100,
    });
  }
  await health.saveHeartRates(heart);
  await health.saveOxygen(oxygen);
  await health.saveStress(stress);
  await health.saveSteps(steps);
});

describe.each(["week", "month"] as const)("%s from SQL equals the raw samples", (kind) => {
  const range = () => ctx(kind).period;

  test("heart rate, including the bands, at more than one maximum", async () => {
    for (const max of [undefined, 150, 200]) {
      const { from, to } = range();
      const rows = await health.heartRateDays(from, to, hrBandEdges(max));
      const view = heartView(vitalSummary(rows, from, to), ctx(kind, max));
      expect(view.shares.length).toBe(6);
      expect(shown(view)).toEqual(
        shown(heartView(await health.heartRates(from, to), ctx(kind, max))),
      );
    }
  });

  test("blood oxygen", async () => {
    const { from, to } = range();
    const view = spo2View(vitalSummary(await health.oxygenDays(from, to), from, to), ctx(kind));
    expect(view.empty).toBe(false);
    expect(shown(view)).toEqual(shown(spo2View(await health.oxygen(from, to), ctx(kind))));
  });

  test("stress, including the bands", async () => {
    const { from, to } = range();
    const rows = await health.stressDays(from, to, STRESS_BAND_EDGES);
    const view = stressView(vitalSummary(rows, from, to), ctx(kind));
    expect(view.shares.length).toBe(4);
    expect(shown(view)).toEqual(shown(stressView(await health.stress(from, to), ctx(kind))));
  });

  test("steps and calories, with today's total applied the same way", async () => {
    const { from, to } = range();
    const days = activityFromDays(await health.activityDays(from, to), from, to);
    const rows = await health.steps(from, to);
    const todayTotal = { steps: 123456, calories: 999.5, distance: 12.3 };
    for (const view of [stepsView, caloriesView]) {
      const a = view({ days, todayTotal }, ctx(kind));
      const b = view({ rows, todayTotal }, ctx(kind));
      expect(a.hero).toEqual(b.hero);
      expect(a.stats).toEqual(b.stats);
      expect(a.readings).toEqual(b.readings);
      expect(a.empty).toBe(b.empty);
      // Float sums can differ in the last bits by order of addition. Nothing shows them.
      const values = (v: MetricView) => (v.chart.type === "bar" ? v.chart.data : []);
      values(a).forEach((d, i) => {
        const other = values(b)[i]!;
        expect(d.label).toBe(other.label);
        expect(d.value).toBeCloseTo(other.value, 6);
      });
    }
  });
});

test("an empty range is empty on both routes", async () => {
  const period = { from: "20250101", to: "20250107" };
  const week: ViewContext = { ...ctx("week"), period };
  const rows = await health.heartRateDays(period.from, period.to, hrBandEdges());
  expect(rows).toEqual([]);
  expect(shown(heartView(vitalSummary(rows, period.from, period.to), week))).toEqual(
    shown(heartView([], week)),
  );
});
