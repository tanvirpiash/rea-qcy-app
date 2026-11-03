import { describe, expect, test } from "bun:test";

import { bmiCategory, checkTodayGoal, heartRateState, maxHeartRate } from "@/health";

import {
  bentoRows,
  dragTarget,
  customisableCards,
  hiddenCards,
  keepUnavailable,
  hideCard,
  moveCard,
  showCard,
  visibleCards,
} from "../cards";
import { TODAY_CARDS } from "@/store/settingsModel";
import { clampMonth, cycleOutlook, localMidnightSeconds, monthGrid, validateCycle } from "../cycle";
import { weekdayLetter } from "../format";
import { ageLabel, clockLabel, formatMinutes, heightText, weightText } from "../format";
import { activeMinutes, heartNow, recentNight, summaryForToday, todayActivity } from "../today";
import { temperature, weatherKind, weatherView } from "../weatherView";

describe("format", () => {
  test("minutes", () => {
    expect(formatMinutes(440)).toBe("7h 20m");
    expect(formatMinutes(120)).toBe("2h");
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(null)).toBe("--");
  });
  test("clock", () => {
    expect(clockLabel(0, true)).toBe("00:00");
    expect(clockLabel(0, false)).toBe("12:00 am");
    expect(clockLabel(13 * 60 + 5, false)).toBe("1:05 pm");
  });
  test("units", () => {
    expect(weightText(70, "imperial")).toBe("154.3 lb");
    expect(heightText(180, "imperial")).toBe(`5'11"`);
  });
  test("age", () => {
    expect(ageLabel(0, 30_000)).toBe("Just now");
    expect(ageLabel(0, 3_600_000 * 25)).toBe("Yesterday");
  });
});

describe("cards", () => {
  test("half cards pair, full cards close the row", () => {
    expect(bentoRows(["rings", "heart", "sleep", "cycle", "spo2"])).toEqual([
      ["rings"],
      ["heart", "sleep"],
      ["cycle"],
      ["spo2"],
    ]);
    expect(bentoRows(["heart", "rings", "sleep"])).toEqual([["heart"], ["rings"], ["sleep"]]);
  });
  test("move, hide and show", () => {
    expect(moveCard(["heart", "sleep", "spo2"], 0, 2)).toEqual(["sleep", "spo2", "heart"]);
    expect(moveCard(["heart", "sleep"], 1, 9)).toEqual(["heart", "sleep"]);
    expect(hideCard(["heart", "sleep"], "heart")).toEqual(["sleep"]);
    expect(showCard(["sleep"], "heart")).toEqual(["sleep", "heart"]);
    expect(showCard(["sleep"], "sleep")).toEqual(["sleep"]);
    expect(hiddenCards(["rings", "heart", "sleep", "spo2", "stress", "cycle"], "female")).toEqual([
      "watchStatus",
      "budsControl",
      "weather",
    ]);
  });
  test("only cards that can show are shown", () => {
    const all = ["rings", "budsControl", "weather", "cycle"] as const;
    expect(visibleCards(all, { watchBound: true, budsBound: false, gender: "female" })).toEqual([
      "rings",
      "weather",
      "cycle",
    ]);
    expect(visibleCards(all, { watchBound: false, budsBound: true, gender: "female" })).toEqual([
      "budsControl",
      "weather",
      "cycle",
    ]);
  });
  test("the watch card follows the watch, before the buds card by default", () => {
    const all = ["rings", "watchStatus", "budsControl"] as const;
    expect(visibleCards(all, { watchBound: true, budsBound: true, gender: "male" })).toEqual([
      ...all,
    ]);
    expect(visibleCards(all, { watchBound: false, budsBound: true, gender: "male" })).toEqual([
      "budsControl",
    ]);
    expect(TODAY_CARDS.slice(0, 3)).toEqual(["rings", "watchStatus", "budsControl"]);
    expect(bentoRows(all)).toEqual([["rings"], ["watchStatus"], ["budsControl"]]);
  });

  test("the cycle card follows the profile", () => {
    const all = ["rings", "cycle", "weather"] as const;
    const state = { watchBound: true, budsBound: false };
    expect(visibleCards(all, { ...state, gender: "male" })).toEqual(["rings", "weather"]);
    expect(visibleCards(all, { ...state, gender: "female" })).toEqual([...all]);
    expect(customisableCards(all, "male")).toEqual(["rings", "weather"]);
    expect(customisableCards(all, "female")).toEqual([...all]);
    expect(hiddenCards(["rings"], "male")).not.toContain("cycle");
    expect(hiddenCards(["rings"], "female")).toContain("cycle");
  });
  test("customising a male profile keeps the stored cycle card, so it can come back", () => {
    const stored = ["rings", "cycle", "weather"] as const;
    expect(keepUnavailable(["weather", "rings"], stored, "male")).toEqual([
      "weather",
      "cycle",
      "rings",
    ]);
    expect(keepUnavailable(["rings"], ["rings"], "male")).toEqual(["rings"]);
    expect(keepUnavailable(["rings", "cycle"], stored, "male")).toEqual(["rings", "cycle"]);
    expect(keepUnavailable(["rings"], stored, "female")).toEqual(["rings"]);
  });
  test("drag rounds to a row and clamps", () => {
    expect(dragTarget(1, 70, 56, 4)).toBe(2);
    expect(dragTarget(1, -500, 56, 4)).toBe(0);
    expect(dragTarget(1, 500, 56, 4)).toBe(3);
  });
});

describe("today", () => {
  const minute = (steps: number) => ({ steps, calories: 1, distanceM: 1 });
  test("active minutes count minutes with steps", () => {
    expect(activeMinutes([minute(10), minute(0), minute(5)])).toBe(2);
  });
  test("nothing yet is null, not zero", () => {
    expect(todayActivity(null, null, [])).toBeNull();
    expect(todayActivity(null, undefined, [])).toBeNull();
  });
  test("the furthest ahead source wins", () => {
    const stored = { calendar: "x", steps: 500, calories: 10, distanceM: 400 };
    expect(todayActivity(null, stored, [minute(100)])?.steps).toBe(500);
    const live = { steps: 900, calories: 20, distance: 700 };
    expect(todayActivity(live, stored, [])).toEqual({ steps: 900, calories: 20, distance: 0.7 });
  });
  test("yesterday's summary is not today's", () => {
    expect(summaryForToday("x", "20261102", "20261102")).toBe("x");
    expect(summaryForToday("x", "20261102", "20261103")).toBeNull();
    expect(summaryForToday("x", null, "20261102")).toBeNull();
    expect(summaryForToday(null, "20261102", "20261102")).toBeNull();
  });
  test("the newer heart reading wins", () => {
    const stored = { rate: 60, time: 100, calendar: "x", minute: 1 };
    expect(heartNow({ rate: 90, time: 200 }, stored)?.rate).toBe(90);
    expect(heartNow({ rate: 90, time: 50 }, stored)?.rate).toBe(60);
    expect(heartNow(null, null)).toBeNull();
  });
  test("old nights and naps do not count as recent", () => {
    const night = {
      start: 0,
      end: 10,
      calendar: "20261101",
      totalMinutes: 400,
      deepMinutes: 0,
      lightMinutes: 0,
      remMinutes: 0,
      awakeMinutes: 0,
      awakeCount: 0,
      isNap: false,
      stages: [],
    };
    expect(recentNight([night], "20261102")).toBe(night);
    expect(recentNight([night], "20261120")).toBeNull();
    expect(recentNight([{ ...night, isNap: true }], "20261102")).toBeNull();
  });
});

describe("cycle", () => {
  test("validation", () => {
    const ok = { periodDays: 5, cycleDays: 28, startCalendar: "20261001" };
    expect(validateCycle(ok, "20261102")).toBeNull();
    expect(validateCycle({ ...ok, periodDays: 9 }, "20261102")).toBe("period");
    expect(validateCycle({ ...ok, cycleDays: 20 }, "20261102")).toBe("cycle");
    expect(validateCycle({ ...ok, startCalendar: "20261201" }, "20261102")).toBe("future");
  });
  test("grid is six weeks from Saturday", () => {
    const grid = monthGrid(2026, 10, 6);
    expect(grid).toHaveLength(42);
    expect(grid[0]!.calendar).toBe("20261031");
    expect(grid[0]!.outside).toBe(true);
    expect(grid[1]!.outside).toBe(false);
    expect(grid[41]!.outside).toBe(true);
    expect(grid.slice(0, 7).map((cell) => weekdayLetter(cell.calendar))).toEqual([
      "S",
      "S",
      "M",
      "T",
      "W",
      "T",
      "F",
    ]);
  });
  test("a month starting on Saturday has no leading days", () => {
    // 1 Aug 2026 is a Saturday.
    expect(monthGrid(2026, 7, 6)[0]).toEqual({ calendar: "20260801", outside: false });
  });
  test("a picked month stays inside the limits", () => {
    const [min, max] = ["19060101", "20261101"];
    expect(clampMonth(2000, 5, min, max)).toEqual({ year: 2000, monthIndex: 5 });
    expect(clampMonth(2026, 11, min, max)).toEqual({ year: 2026, monthIndex: 10 });
    expect(clampMonth(2026, 10, min, max)).toEqual({ year: 2026, monthIndex: 10 });
    expect(clampMonth(1905, 11, min, max)).toEqual({ year: 1906, monthIndex: 0 });
  });
  test("the grid follows the chosen start", () => {
    // 1 Nov 2026 is a Sunday.
    expect(monthGrid(2026, 10, 0)[0]).toEqual({ calendar: "20261101", outside: false });
    const monday = monthGrid(2026, 10, 1);
    expect(monday[0]).toEqual({ calendar: "20261026", outside: true });
    expect(monday.slice(0, 7).map((cell) => weekdayLetter(cell.calendar))).toEqual([
      "M",
      "T",
      "W",
      "T",
      "F",
      "S",
      "S",
    ]);
    expect(monday).toHaveLength(42);
  });
  test("outlook projects from an old start", () => {
    const config = { start: "20260101", periodDays: 5, cycleDays: 28 };
    const out = cycleOutlook(config, "20260130")!;
    expect(out.cycleDay).toBe(2);
    expect(out.nextPeriod).toBe("20260226");
    expect(out.daysToNextPeriod).toBe(27);
    expect(out.ovulation).toBe("20260212");
    expect(cycleOutlook(config, "20251231")).toBeNull();
  });
  test("midnight seconds are local", () => {
    const seconds = localMidnightSeconds("20261102");
    expect(new Date(seconds * 1000).getHours()).toBe(0);
  });
});

describe("weather", () => {
  test("kinds", () => {
    expect(weatherKind("100")).toBe("clear");
    expect(weatherKind("153")).toBe("partly");
    expect(weatherKind("302")).toBe("storm");
    expect(weatherKind("305")).toBe("rain");
    expect(weatherKind("401")).toBe("snow");
    expect(weatherKind(undefined)).toBe("unknown");
  });
  test("temperature", () => {
    expect(temperature("32", false)).toBe("32°");
    expect(temperature("20", true)).toBe("68°");
    expect(temperature(undefined, false)).toBeNull();
  });
  test("no conditions, no view", () => {
    expect(weatherView(null, { fahrenheit: false, nowMs: 0 })).toBeNull();
    expect(weatherView({ nowWeather: {} }, { fahrenheit: false, nowMs: 0 })).toBeNull();
    const damaged = { nowWeather: { temp: "20" }, weather: [{ tempMax: "30" }] } as never;
    expect(weatherView(damaged, { fahrenheit: false, nowMs: 0 })?.days).toEqual([]);
  });
  test("hours are sorted, past ones dropped, unknown facts left out", () => {
    const nowMs = Date.parse("2026-11-02T12:30+06:00");
    const view = weatherView(
      {
        nowWeather: {
          temp: "30",
          text: "Cloudy",
          icon: "101",
          humidity: "55",
          weatherHour: [
            { fxTime: "2026-11-02T18:00+06:00", temp: "29", icon: "153", text: "" },
            { fxTime: "2026-11-02T13:00+06:00", temp: "31", icon: "101", text: "" },
            { fxTime: "2026-11-02T03:00+06:00", temp: "20", icon: "101", text: "" },
          ],
        },
        weather: [
          { fxDate: "2026-11-02", tempMax: "33", tempMin: "25", iconDay: "101", textDay: "Cloudy" },
        ],
      },
      { fahrenheit: false, nowMs },
    )!;
    expect(view.hours.map((h) => h.label)).toEqual(["13:00", "18:00"]);
    expect(view.high).toBe("33°");
    expect(view.days[0]!.label).toBe("Today");
    expect(view.facts).toEqual([{ label: "Humidity", value: "55%" }]);
  });
});

describe("health calculations", () => {
  test("BMI bands are the WHO ones", () => {
    expect(bmiCategory(18)).toBe("underweight");
    expect(bmiCategory(18.5)).toBe("normal");
    expect(bmiCategory(24.9)).toBe("normal");
    expect(bmiCategory(25)).toBe("overweight");
    expect(bmiCategory(29.9)).toBe("overweight");
    expect(bmiCategory(30)).toBe("obesity");
  });

  test("heart bands follow the person's age, not one fixed age", () => {
    expect(heartRateState(100)).toBe("warmup");
    // 110 is light work at 26, and already cardio-range effort for a 70 year old.
    expect(heartRateState(110, maxHeartRate(26))).toBe("warmup");
    expect(heartRateState(110, maxHeartRate(70))).toBe("cardio");
  });

  test("a new day starts clean even if the first sync is already past the goal", () => {
    const goals = { steps: 1000, calories: 0, distance: 0 };
    const today = { steps: 5000, calories: 0, distance: 0 };
    const yesterday = { steps: true, calories: false, distance: false, day: "20260101" };
    expect(checkTodayGoal(today, goals, yesterday, "20260102").reached).toBe("steps");
    const done = checkTodayGoal(today, goals, yesterday, "20260102").flags;
    expect(checkTodayGoal(today, goals, done, "20260102").reached).toBeNull();
  });
});
