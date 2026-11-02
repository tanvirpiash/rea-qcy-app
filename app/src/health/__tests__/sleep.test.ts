import { describe, expect, test } from "bun:test";

import {
  circularMeanMinutes,
  lightRange,
  SLEEP_RANGES,
  sleepAverages,
  sleepProportions,
  sleepStatuses,
} from "../sleep";

describe("circular mean", () => {
  test("averages across midnight", () => {
    expect(circularMeanMinutes([1410, 30])).toBe(0);
    expect(circularMeanMinutes([1380, 1410, 1440 - 1, 30])).toBeGreaterThan(1380);
  });

  test("plain values", () => {
    expect(circularMeanMinutes([400, 440])).toBe(420);
  });

  test("empty and exactly opposite have no mean", () => {
    expect(circularMeanMinutes([])).toBeNull();
    expect(circularMeanMinutes([0, 720])).toBeNull();
  });
});

test("proportions use all stages as denominator", () => {
  expect(
    sleepProportions({ deepMinutes: 100, lightMinutes: 200, remMinutes: 50, awakeMinutes: 50 }),
  ).toEqual({
    deep: 25,
    light: 50,
    rem: 12.5,
    awake: 12.5,
  });
  expect(
    sleepProportions({ deepMinutes: 0, lightMinutes: 0, remMinutes: 0, awakeMinutes: 0 }).deep,
  ).toBe(0);
});

describe("statuses follow standard adult guidance", () => {
  const typical = { deep: 18, light: 55, rem: 22, awake: 5 };

  test("the ranges themselves", () => {
    expect(SLEEP_RANGES).toEqual({
      durationHours: { low: 7, high: 9 },
      deep: { low: 13, high: 23 },
      light: { low: 50, high: 60 },
      rem: { low: 20, high: 25 },
      awakeBelow: 10,
    });
  });

  test("a typical night is normal throughout", () => {
    expect(sleepStatuses(480, typical)).toEqual({
      duration: "normal",
      deep: "normal",
      light: "normal",
      rem: "normal",
      awake: "normal",
    });
  });

  test("duration runs 7 to 9 hours, both ends included", () => {
    expect(sleepStatuses(419, typical).duration).toBe("low");
    expect(sleepStatuses(420, typical).duration).toBe("normal");
    expect(sleepStatuses(540, typical).duration).toBe("normal");
    expect(sleepStatuses(541, typical).duration).toBe("high");
  });

  test("stage edges", () => {
    const at = (share: Partial<typeof typical>) => sleepStatuses(480, { ...typical, ...share });
    expect(at({ deep: 12 }).deep).toBe("low");
    expect(at({ deep: 13 }).deep).toBe("normal");
    expect(at({ deep: 23 }).deep).toBe("normal");
    expect(at({ deep: 24 }).deep).toBe("high");
    expect(at({ rem: 19 }).rem).toBe("low");
    expect(at({ rem: 25 }).rem).toBe("normal");
    expect(at({ rem: 26 }).rem).toBe("high");
    expect(at({ light: 49 }).light).toBe("low");
    expect(at({ light: 60 }).light).toBe("normal");
    expect(at({ light: 61 }).light).toBe("high");
    expect(at({ awake: 9 }).awake).toBe("normal");
    expect(at({ awake: 10 }).awake).toBe("high");
  });

  test("the label agrees with the rounded percentage on screen", () => {
    expect(sleepStatuses(480, { ...typical, deep: 12.6 }).deep).toBe("normal");
    expect(sleepStatuses(480, { ...typical, deep: 12.4 }).deep).toBe("low");
  });

  test("with no REM reported, light carries the REM range too", () => {
    expect(lightRange({ rem: 0 })).toEqual({ low: 70, high: 85 });
    expect(lightRange({ rem: 22 })).toEqual({ low: 50, high: 60 });
    expect(sleepStatuses(480, { deep: 18, light: 77, rem: 0, awake: 5 }).light).toBe("normal");
    expect(sleepStatuses(480, { deep: 8, light: 87, rem: 0, awake: 5 }).light).toBe("high");
  });
});

test("averages over nights", () => {
  const night = (start: number, end: number, total: number) => ({
    start,
    end,
    totalMinutes: total,
    deepMinutes: 60,
    lightMinutes: total - 60,
    remMinutes: 0,
    awakeMinutes: 10,
  });
  const result = sleepAverages([night(1410, 420, 400), night(30, 440, 500)], (m) => m);
  expect(result.nights).toBe(2);
  expect(result.totalMinutes).toBe(450);
  expect(result.beginMinute).toBe(0);
  expect(result.endMinute).toBe(430);
  expect(sleepAverages([], (m) => m).beginMinute).toBeNull();
});
