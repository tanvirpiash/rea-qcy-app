import { afterAll, describe, expect, test } from "bun:test";

import {
  addDays,
  calendarRange,
  dayOfWeek,
  fromCalendar,
  last8Weeks,
  WEEK_ORDER,
  WEEK_START,
  weekOf,
} from "../calendar";

describe("weeks run Saturday to Friday", () => {
  test("one constant sets the start", () => {
    expect(WEEK_START).toBe(6);
    expect(WEEK_ORDER).toEqual([6, 0, 1, 2, 3, 4, 5]);
  });

  test("the Friday and Saturday boundary", () => {
    // 2026-10-30 is a Friday, the 31st a Saturday.
    expect(fromCalendar("20261030").getDay()).toBe(5);
    expect(fromCalendar("20261031").getDay()).toBe(6);
    expect(weekOf("20261030")).toEqual({ from: "20261024", to: "20261030" });
    expect(weekOf("20261031")).toEqual({ from: "20261031", to: "20261106" });
    expect(dayOfWeek("20261031")).toBe(0);
    expect(dayOfWeek("20261030")).toBe(6);
  });

  test("across months and years", () => {
    // 1 Jan 2027 is a Friday.
    expect(weekOf("20270101")).toEqual({ from: "20261226", to: "20270101" });
    expect(weekOf("20270102")).toEqual({ from: "20270102", to: "20270108" });
  });

  test("the eight week list stays on Saturdays, newest last", () => {
    const weeks = last8Weeks("20261030");
    expect(weeks.at(-1)).toEqual({ from: "20261024", to: "20261030" });
    expect(weeks.every((week) => fromCalendar(week.from).getDay() === 6)).toBe(true);
    expect(weeks.every((week) => fromCalendar(week.to).getDay() === 5)).toBe(true);
  });
});

describe("daylight saving", () => {
  const original = process.env.TZ;
  afterAll(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  test("the zone really changes under the test", () => {
    process.env.TZ = "America/New_York";
    const before = new Date(2026, 9, 31, 12).getTimezoneOffset();
    expect(new Date(2026, 10, 2, 12).getTimezoneOffset()).toBe(before + 60);
  });

  const zones: [string, string, string][] = [
    // The clocks go back on Sunday 1 Nov 2026, the second day of this week: a 25 hour day.
    ["America/New_York", "20261102", "20261031"],
    // Forward on Sunday 8 Mar 2026, a 23 hour day.
    ["America/New_York", "20260309", "20260307"],
    // Havana skips midnight itself on Sunday 8 Mar 2026, so that day has no 00:00.
    ["America/Havana", "20260309", "20260307"],
    // London changes on Sunday 29 Mar 2026.
    ["Europe/London", "20260401", "20260328"],
  ];

  test.each(zones)("%s: the week of %s", (zone, day, from) => {
    process.env.TZ = zone;
    const week = weekOf(day);
    expect(week.from).toBe(from);
    expect(fromCalendar(week.from).getDay()).toBe(6);
    expect(calendarRange(week.from, week.to)).toHaveLength(7);
    expect(addDays(week.from, 6)).toBe(week.to);
  });
});
