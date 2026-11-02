import { describe, expect, test } from "bun:test";

import type { SleepSessionRow } from "@/db/repositories/health";

import {
  caloriesView,
  heartView,
  isMetricKey,
  mainSleep,
  sleepView,
  spo2View,
  stepsView,
  stressView,
  type ViewContext,
} from "../metricView";
import { canGoForward, periodLabel, periodOf, shiftAnchor } from "../period";

const today = "20261102";
const ctx = (kind: ViewContext["kind"], anchor = today): ViewContext => ({
  kind,
  period: periodOf(kind, anchor, 6),
  today,
  units: "metric",
  clock24h: true,
});
const colors = { deep: "d", light: "l", rem: "r", awake: "a" };

const step = (calendar: string, minute: number, steps: number) => ({
  calendar,
  minute,
  steps,
  calories: steps / 20,
  distanceM: steps * 0.7,
});

describe("activity", () => {
  test("a day with no rows is empty, not zero", () => {
    const view = stepsView({ rows: [], todayTotal: null }, ctx("day"));
    expect(view.empty).toBe(true);
    expect(view.hero.value).toBe("--");
  });

  test("day buckets by hour and totals the hero", () => {
    const view = stepsView(
      { rows: [step(today, 61, 100), step(today, 62, 50), step(today, 600, 25)], todayTotal: null },
      ctx("day"),
    );
    expect(view.hero.number).toBe(175);
    expect(view.chart.type === "bar" && view.chart.data[1]!.value).toBe(150);
    expect(view.readings[10]!.value).toBe("25");
  });

  test("the watch summary beats partly synced minutes, never lowers them", () => {
    const rows = [step(today, 60, 100)];
    expect(
      stepsView({ rows, todayTotal: { steps: 900, calories: 40, distance: 0.6 } }, ctx("day")).hero
        .number,
    ).toBe(900);
    expect(
      stepsView({ rows, todayTotal: { steps: 50, calories: 1, distance: 0 } }, ctx("day")).hero
        .number,
    ).toBe(100);
  });

  test("week adds a daily average over active days only", () => {
    const rows = [step("20261101", 60, 1000), step("20261102", 60, 3000)];
    const view = stepsView({ rows, todayTotal: null }, ctx("week"));
    expect(view.stats[0]).toEqual({ label: "Daily average", value: "2,000", unit: "steps" });
    expect(view.readings).toHaveLength(7);
  });

  test("calories share the template", () => {
    const view = caloriesView({ rows: [step(today, 60, 2000)], todayTotal: null }, ctx("day"));
    expect(view.hero).toMatchObject({ number: 100, unit: "kcal" });
  });

  test("imperial distance", () => {
    const view = stepsView(
      { rows: [step(today, 60, 2000)], todayTotal: null },
      { ...ctx("day"), units: "imperial" },
    );
    expect(view.stats.find((s) => s.label === "Distance")).toEqual({
      label: "Distance",
      value: "0.87",
      unit: "mi",
    });
  });
});

describe("vitals", () => {
  const hr = (calendar: string, minute: number, rate: number) => ({
    time: minute,
    calendar,
    minute,
    rate,
  });

  test("heart day: latest reading in the hero, bands over the day", () => {
    const view = heartView([hr(today, 60, 60), hr(today, 120, 180)], ctx("day"));
    expect(view.hero).toMatchObject({ value: "180", caption: "02:00 · Limit, high" });
    expect(view.shares.map((s) => s.percent)).toEqual([50, 0, 0, 0, 0, 50]);
    expect(view.stats.map((s) => s.value)).toEqual(["120", "60", "180"]);
  });

  test("heart week is a range chart, with gaps as null", () => {
    const view = heartView([hr("20261102", 1, 70), hr("20261102", 2, 90)], ctx("week"));
    expect(view.chart.type).toBe("range");
    if (view.chart.type === "range") {
      expect(view.chart.data.map((d) => d.label)).toEqual([
        "Sat",
        "Sun",
        "Mon",
        "Tue",
        "Wed",
        "Thu",
        "Fri",
      ]);
      expect(view.chart.data[2]).toMatchObject({ min: 70, max: 90 });
      expect(view.chart.data[0]).toMatchObject({ min: null, max: null });
    }
    expect(view.readings[0]).toBeNull();
    expect(view.readings[2]!.value).toBe("70–90");
  });

  test("the hour repeated when clocks go back never runs the line backwards", () => {
    const view = heartView(
      [hr(today, 90, 70), hr(today, 119, 71), hr(today, 60, 72), hr(today, 150, 73)],
      ctx("day"),
    );
    expect(view.chart.type === "line" && view.chart.data.map((p) => p.x)).toEqual([
      90, 119, 119, 150,
    ]);
    expect(view.chart.type === "line" && view.chart.data[2]!.label).toBe("01:00");
  });

  test("no heart samples: empty with no shares or stats", () => {
    const view = heartView([], ctx("day"));
    expect(view).toMatchObject({ empty: true, shares: [], stats: [] });
  });

  const v = (calendar: string, minute: number, value: number) => ({
    time: minute,
    calendar,
    minute,
    value,
  });

  test("spo2 month plots the mean on a fixed axis", () => {
    const view = spo2View([v("20261102", 1, 96), v("20261102", 2, 98)], ctx("month"));
    expect(view.chart.type).toBe("bar");
    if (view.chart.type === "bar") {
      expect(view.chart.domain).toEqual({ min: 70, max: 100 });
      expect(view.chart.data[1]!.value).toBe(97);
    }
  });

  test("stress names the level and splits four bands", () => {
    const view = stressView([v(today, 10, 20), v(today, 20, 85)], ctx("day"));
    expect(view.hero.caption).toBe("00:20 · High");
    expect(view.shares.map((s) => s.percent)).toEqual([50, 0, 0, 50]);
  });

  test("samples outside the period are ignored", () => {
    expect(stressView([v("20261030", 10, 20)], ctx("day")).empty).toBe(true);
  });
});

describe("sleep", () => {
  const session = (calendar: string, over: Partial<SleepSessionRow> = {}): SleepSessionRow => ({
    start: 1_000_000,
    end: 1_000_000 + 8 * 3600,
    calendar,
    totalMinutes: 420,
    deepMinutes: 120,
    lightMinutes: 300,
    remMinutes: 0,
    awakeMinutes: 60,
    awakeCount: 2,
    isNap: false,
    stages: [{ type: 1, start: 1_000_000, end: 1_000_000 + 3600 }],
    ...over,
  });

  test("mainSleep takes the longest non-nap of the day", () => {
    const short = session(today, { totalMinutes: 200, start: 1 });
    const long = session(today, { totalMinutes: 500, start: 2 });
    const nap = session(today, { totalMinutes: 600, isNap: true, start: 3 });
    expect(mainSleep([short, long, nap], today)?.start).toBe(2);
  });

  test("day view hides REM when the watch reported none", () => {
    const view = sleepView([session(today)], ctx("day"), colors);
    expect(view.hero.value).toBe("7h");
    expect(view.shares.map((s) => s.label)).toEqual(["Deep", "Light", "Awake"]);
    expect(view.chart.type).toBe("stages");
  });

  test("REM shows when present", () => {
    const view = sleepView([session(today, { remMinutes: 60 })], ctx("day"), colors);
    expect(view.shares.map((s) => s.label)).toContain("REM");
  });

  test("a day of naps only is not empty and has no invented night", () => {
    const view = sleepView(
      [session(today, { isNap: true, totalMinutes: 40, stages: [] })],
      ctx("day"),
      colors,
    );
    expect(view).toMatchObject({ empty: false, hero: { value: "40m", caption: "Naps only" } });
    expect(view.naps).toHaveLength(1);
  });

  test("week stacks stages and rates the average", () => {
    const view = sleepView([session("20261102")], ctx("week"), colors);
    expect(view.hero.caption).toBe("Average per night");
    if (view.chart.type === "bar") {
      expect(view.chart.data[2]!.segments!.map((s) => s.color)).toEqual(["d", "l", "r", "a"]);
      expect(view.chart.data[0]!.segments).toEqual([]);
    }
    expect(view.statusRows.map((r) => r.label)).toEqual(["Duration", "Deep", "Light", "Awake"]);
    expect(view.statusRows[0]!.status).toBe("normal");
    expect(view.statusRows.map((r) => r.reference)).toEqual([
      "7–9 h",
      "13–23%",
      "70–85%, with REM",
      "under 10%",
    ]);
  });

  test("a watch that reports REM gets the REM row and the plain light range", () => {
    const view = sleepView([session("20261102", { remMinutes: 60 })], ctx("week"), colors);
    expect(view.statusRows.map((r) => [r.label, r.reference])).toEqual([
      ["Duration", "7–9 h"],
      ["Deep", "13–23%"],
      ["Light", "50–60%"],
      ["REM", "20–25%"],
      ["Awake", "under 10%"],
    ]);
  });

  test("empty week", () => {
    expect(sleepView([], ctx("week"), colors)).toMatchObject({ empty: true, statusRows: [] });
  });
});

describe("period", () => {
  test("month shift never skips a short month", () => {
    expect(shiftAnchor("month", "20260331", -1)).toBe("20260201");
  });

  test("cannot page into the future, can page into a part-gone week", () => {
    expect(canGoForward("day", today, today, 6)).toBe(false);
    expect(canGoForward("day", "20261101", today, 6)).toBe(true);
    expect(canGoForward("week", today, today, 6)).toBe(false);
    expect(canGoForward("month", "20261015", today, 6)).toBe(true);
  });

  test("a week follows the chosen start", () => {
    // 2 Nov 2026 is a Monday.
    expect(periodOf("week", today, 6)).toEqual({ from: "20261031", to: "20261106" });
    expect(periodOf("week", today, 0)).toEqual({ from: "20261101", to: "20261107" });
    expect(periodOf("week", today, 1)).toEqual({ from: "20261102", to: "20261108" });
  });

  test("forward paging opens on the chosen week's first day", () => {
    // Saturday 7 Nov: a Saturday week has just begun, a Monday week is still running.
    expect(canGoForward("week", "20261031", "20261107", 6)).toBe(true);
    expect(canGoForward("week", "20261102", "20261107", 1)).toBe(false);
  });

  test("labels", () => {
    expect(periodLabel("day", today, today, 6)).toBe("Today");
    expect(periodLabel("week", today, today, 6)).toBe("This week");
    expect(periodLabel("month", today, today, 6)).toBe("Nov 2026");
  });

  test("weeks page Saturday to Friday", () => {
    expect(periodOf("week", today, 6)).toEqual({ from: "20261031", to: "20261106" });
    expect(periodLabel("week", "20261030", today, 6)).toBe("24 Oct – 30 Oct");
    // The last Friday is last week, the Saturday before today is this week.
    expect(canGoForward("week", "20261030", today, 6)).toBe(true);
    expect(canGoForward("week", "20261031", today, 6)).toBe(false);
    expect(periodLabel("week", "20261031", today, 6)).toBe("This week");
    expect(shiftAnchor("week", "20261031", -1)).toBe("20261024");
  });

  test("the same day pages with the chosen start", () => {
    // Today is Monday 2 Nov 2026.
    expect(periodOf("week", today, 0)).toEqual({ from: "20261101", to: "20261107" });
    expect(periodOf("week", today, 1)).toEqual({ from: "20261102", to: "20261108" });
    expect(periodLabel("week", "20261101", today, 0)).toBe("This week");
    expect(periodLabel("week", "20261101", today, 1)).toBe("26 Oct – 1 Nov");
    expect(canGoForward("week", "20261101", today, 1)).toBe(true);
    expect(canGoForward("week", "20261102", today, 1)).toBe(false);
    expect(canGoForward("week", "20261101", today, 0)).toBe(false);
  });

  test("a day and a month ignore the start", () => {
    expect(periodOf("day", today, 1)).toEqual(periodOf("day", today, 6));
    expect(periodOf("month", today, 1)).toEqual(periodOf("month", today, 6));
  });

  test("isMetricKey rejects unknown and removed metrics", () => {
    expect(isMetricKey("spo2")).toBe(true);
    expect(isMetricKey("bloodPressure")).toBe(false);
    expect(isMetricKey(undefined)).toBe(false);
  });
});

test("a night split in two counts as one night", () => {
  const session = (start: number, minutes: number): SleepSessionRow => ({
    start,
    end: start + minutes * 60,
    calendar: "20260103",
    totalMinutes: minutes,
    deepMinutes: 0,
    lightMinutes: minutes,
    remMinutes: 0,
    awakeMinutes: 0,
    awakeCount: 0,
    isNap: false,
    stages: [],
  });
  const view = sleepView(
    [session(1000, 300), session(30_000, 60)],
    {
      kind: "week",
      period: { from: "20260101", to: "20260107" },
      today: "20260107",
      units: "metric",
      clock24h: true,
    },
    { deep: "a", light: "b", rem: "c", awake: "d" },
  );
  expect(view.stats.find((s) => s.label === "Nights")?.value).toBe("1");
});
