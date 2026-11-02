import { expect, test } from "bun:test";

import {
  addDays,
  calendarRange,
  last12Months,
  last14Days,
  last8Weeks,
  monthOf,
  weekOf,
} from "../calendar";
import { cycleCalendar, cycleDayAt, fiveDayForecast, todayPhase } from "../menstrual";
import { bmi, bmiCategory } from "../bmi";

const config = { start: "20260101", periodDays: 5, cycleDays: 28 };

test("cycle layout: menstrual wins, ten fertile days around ovulation", () => {
  const days = cycleCalendar(config, "20260101", "20260128");
  expect(days).toHaveLength(28);
  expect(days.slice(0, 5).every((d) => d.type === "menstrual")).toBe(true);
  expect(days[5]!.type).toBe("safe");
  expect(days[8]!.type).toBe("safe");
  expect(days[9]!.type).toBe("fertile");
  expect(days[18]!.type).toBe("fertile");
  expect(days[19]!.type).toBe("safe");
  // A long period overlaps the fertile window and wins.
  expect(cycleDayAt({ start: "20260101", periodDays: 8, cycleDays: 24 }, "20260106")?.type).toBe(
    "menstrual",
  );
});

test("any later date is predicted, however old the start", () => {
  expect(cycleDayAt(config, "20260129")).toMatchObject({ type: "menstrual", forecast: true });
  expect(cycleDayAt(config, "20290101")?.forecast).toBe(true);
  expect(cycleDayAt(config, "20251231")).toBeNull();
});

test("forecast is today to today plus five", () => {
  const days = fiveDayForecast(config, "20260103");
  expect(days).toHaveLength(6);
  expect(days[0]!.calendar).toBe("20260103");
  expect(fiveDayForecast({ ...config, cycleDays: 0 }, "20260103")).toEqual([]);
});

test("today phase", () => {
  expect(todayPhase(config, "20260102")).toBe("period");
  expect(todayPhase(config, "20260129")).toBe("forecast");
  expect(todayPhase(config, "20260110")).toBe("ovulation");
  expect(todayPhase(config, "20260107")).toBe("security");
});

test("bmi", () => {
  expect(bmi(170, 65)).toBeCloseTo(22.49, 2);
  expect(bmi(0, 65)).toBe(0);
  expect(bmiCategory(18.4)).toBe("underweight");
  expect(bmiCategory(18.5)).toBe("normal");
  expect(bmiCategory(25)).toBe("overweight");
  expect(bmiCategory(30.1)).toBe("obesity");
});

test("calendar helpers", () => {
  expect(addDays("20261231", 1)).toBe("20270101");
  expect(addDays("20240228", 1)).toBe("20240229");
  expect(calendarRange("20260130", "20260202")).toHaveLength(4);
  // 2026-11-02 is a Monday.
  expect(weekOf("20261102", 6)).toEqual({ from: "20261031", to: "20261106" });
  expect(monthOf("20240210")).toEqual({ from: "20240201", to: "20240229" });
  expect(last14Days("20261102")).toHaveLength(14);
  expect(last14Days("20261102").at(-1)).toBe("20261102");
  expect(last8Weeks("20261102", 6).at(-1)!.from).toBe("20261031");
  expect(last12Months("20261102")[0]!.from).toBe("20251201");
});
