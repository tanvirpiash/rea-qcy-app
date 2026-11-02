import { afterAll, describe, expect, test } from "bun:test";

import {
  addDays,
  calendarRange,
  dayOfWeek,
  DEFAULT_WEEK_START,
  fromCalendar,
  last8Weeks,
  WEEK_STARTS,
  type WeekStart,
  weekOf,
  weekOrder,
} from "../calendar";

const daysApart = (from: string, to: string) => calendarRange(from, to).length - 1;

describe("the week start is a choice", () => {
  test("any day, and Saturday by default", () => {
    expect(WEEK_STARTS).toEqual([6, 0, 1, 2, 3, 4, 5]);
    expect(DEFAULT_WEEK_START).toBe(6);
  });

  test("the order a week is shown in", () => {
    expect(weekOrder(6)).toEqual([6, 0, 1, 2, 3, 4, 5]);
    expect(weekOrder(0)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(weekOrder(1)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  // Fri 30 Oct, Sat 31 Oct, Sun 1 Nov and Mon 2 Nov 2026.
  const boundaries: [WeekStart, string, string, string, number][] = [
    [6, "20261030", "20261024", "20261030", 6],
    [6, "20261031", "20261031", "20261106", 0],
    [6, "20261101", "20261031", "20261106", 1],
    [6, "20261102", "20261031", "20261106", 2],
    [0, "20261030", "20261025", "20261031", 5],
    [0, "20261031", "20261025", "20261031", 6],
    [0, "20261101", "20261101", "20261107", 0],
    [0, "20261102", "20261101", "20261107", 1],
    [1, "20261030", "20261026", "20261101", 4],
    [1, "20261031", "20261026", "20261101", 5],
    [1, "20261101", "20261026", "20261101", 6],
    [1, "20261102", "20261102", "20261108", 0],
  ];

  test.each(boundaries)("week start %d: %s", (weekStart, day, from, to, position) => {
    expect(weekOf(day, weekStart)).toEqual({ from, to });
    expect(dayOfWeek(day, weekStart)).toBe(position);
  });

  test("the four days really are Friday to Monday", () => {
    expect(
      ["20261030", "20261031", "20261101", "20261102"].map((day) => fromCalendar(day).getDay()),
    ).toEqual([5, 6, 0, 1]);
  });

  test.each([
    [6 as const, "20261226", "20270101", "20270102", "20270108"],
    [0 as const, "20261227", "20270102", "20270103", "20270109"],
    [1 as const, "20261228", "20270103", "20270104", "20270110"],
  ])("week start %d across months and years", (weekStart, from, to, nextFrom, nextTo) => {
    // 1 Jan 2027 is a Friday.
    expect(weekOf("20270101", weekStart)).toEqual({ from, to });
    expect(weekOf(addDays(to, 1), weekStart)).toEqual({ from: nextFrom, to: nextTo });
  });

  test.each(WEEK_STARTS.map((start) => [start]))(
    "week start %d: the eight week list stays on it, newest last",
    (weekStart) => {
      const weeks = last8Weeks("20261030", weekStart);
      expect(weeks).toHaveLength(8);
      expect(weeks.at(-1)).toEqual(weekOf("20261030", weekStart));
      expect(weeks.every((week) => fromCalendar(week.from).getDay() === weekStart)).toBe(true);
      expect(weeks.every((week) => daysApart(week.from, week.to) === 6)).toBe(true);
    },
  );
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
    const week = weekOf(day, 6);
    expect(week.from).toBe(from);
    expect(fromCalendar(week.from).getDay()).toBe(6);
    expect(calendarRange(week.from, week.to)).toHaveLength(7);
    expect(addDays(week.from, 6)).toBe(week.to);
  });
});
