import { describe, expect, test } from "bun:test";

import { bandPercents, basicStats, largestRemainderPercents } from "../percent";
import {
  dailyRangeSeries,
  heartRateDay,
  heartRateState,
  lastHours,
  rangeSummary,
  stressDay,
  stressLevel,
} from "../vitals";

describe("band percents", () => {
  test("whole percentages that total 100", () => {
    expect(bandPercents([0, 1, 2], 3)).toEqual([34, 33, 33]);
  });

  test("empty is all zero", () => {
    expect(bandPercents([], 4)).toEqual([0, 0, 0, 0]);
  });

  test("always totals 100", () => {
    const total = bandPercents([0, 0, 1, 2, 2, 2, 3], 4).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(100, 8);
  });
});

test("basicStats rounds the mean", () => {
  expect(basicStats([60, 61])).toEqual({ avg: 61, min: 60, max: 61 });
  expect(basicStats([])).toEqual({ avg: 0, min: 0, max: 0 });
});

test("largest remainder totals 100", () => {
  expect(largestRemainderPercents([1, 1, 1], 3)).toEqual([34, 33, 33]);
  expect(largestRemainderPercents([0, 0], 0)).toEqual([0, 0]);
});

describe("heart rate", () => {
  test("labels and percentages share one set of bands", () => {
    expect(heartRateState(96)).toBe("rest");
    expect(heartRateState(97)).toBe("warmup");
    expect(heartRateState(175)).toBe("limit");
    const { bands } = heartRateDay([96, 97, 116, 117, 135, 136, 155, 156, 174, 175]);
    expect(bands).toEqual([10, 20, 20, 20, 20, 10]);
  });
});

test("stress bands", () => {
  expect(stressLevel(29)).toBe("easy");
  expect(stressLevel(30)).toBe("normal");
  expect(stressLevel(60)).toBe("medium");
  expect(stressLevel(80)).toBe("high");
  expect(stressDay([10, 40, 70, 90]).bands).toEqual([25, 25, 25, 25]);
});

test("daily series fills gaps and summary skips them", () => {
  const days = dailyRangeSeries(
    [
      { calendar: "20260101", value: 60 },
      { calendar: "20260101", value: 80 },
      { calendar: "20260103", value: 90 },
    ],
    "20260101",
    "20260103",
  );
  expect(days.map((d) => d.count)).toEqual([2, 0, 1]);
  expect(rangeSummary(days)).toEqual({ avg: 80, min: 60, max: 90 });
});

test("lastHours is a half-open window", () => {
  const samples = [{ time: 100 }, { time: 3600 }, { time: 7200 }];
  expect(lastHours(samples, 1, 7200)).toEqual([{ time: 7200 }]);
});
