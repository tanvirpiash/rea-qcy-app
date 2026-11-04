import { describe, expect, test } from "bun:test";

import {
  cleanPhone,
  clockText,
  dateFormatExample,
  dateFormatLabel,
  intervalOptions,
  intervalText,
  freeSlot,
  lastSyncText,
  syncAgeText,
  minuteText,
  realAlarms,
  removeAlarm,
  repeatText,
  upsertAlarm,
  weekDays,
} from "../format";
import { WEEK_CYCLE } from "../../../protocols/watch/commands/alarms";

const alarm = (index: number) => ({ index, hour: 7, minute: 0, cycle: 0, enable: true });

describe("time text", () => {
  test("follows the hour format", () => {
    expect(clockText(7, 5, true)).toBe("07:05");
    expect(clockText(0, 5, false)).toBe("12:05 AM");
    expect(clockText(13, 0, false)).toBe("1:00 PM");
    expect(minuteText(1439, true)).toBe("23:59");
  });
});

describe("repeat text", () => {
  test("names the common cycles", () => {
    expect(repeatText(0, 6)).toBe("Once");
    expect(repeatText(127, 6)).toBe("Every day");
    expect(repeatText(62, 6)).toBe("Weekdays");
    expect(repeatText(1 | 64, 6)).toBe("Sat, Sun");
  });

  test("days read from the chosen start, with the watch's bits unchanged", () => {
    const names = (start: 0 | 1 | 6) => weekDays(start).map((day) => day.name);
    expect(names(6)).toEqual(["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]);
    expect(names(0)).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(names(1)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    const mask = WEEK_CYCLE.fri | WEEK_CYCLE.mon | WEEK_CYCLE.sat;
    expect(repeatText(mask, 6)).toBe("Sat, Mon, Fri");
    expect(repeatText(mask, 0)).toBe("Mon, Fri, Sat");
    expect(repeatText(mask, 1)).toBe("Mon, Fri, Sat");
    expect(repeatText(WEEK_CYCLE.sun | WEEK_CYCLE.sat, 1)).toBe("Sat, Sun");
    expect(repeatText(WEEK_CYCLE.sun | WEEK_CYCLE.sat, 0)).toBe("Sun, Sat");
  });

  test("the start never moves a bit, and Weekdays is always Monday to Friday", () => {
    expect(WEEK_CYCLE).toMatchObject({ sun: 1, mon: 2, fri: 32, sat: 64, workdays: 62 });
    for (const start of [6, 0, 1] as const) {
      const bits = Object.fromEntries(weekDays(start).map((day) => [day.name, day.bit]));
      expect(bits).toEqual({ Sun: 1, Mon: 2, Tue: 4, Wed: 8, Thu: 16, Fri: 32, Sat: 64 });
      expect(repeatText(WEEK_CYCLE.workdays, start)).toBe("Weekdays");
    }
  });
});

describe("alarm slots", () => {
  test("a freed slot is reused and six do not fit", () => {
    expect(freeSlot([alarm(1), alarm(3)], 5)).toBe(2);
    expect(freeSlot([1, 2, 3, 4, 5].map(alarm), 5)).toBeNull();
  });

  test("editing keeps the slot and the order", () => {
    const edited = upsertAlarm([alarm(1), alarm(2)], { ...alarm(1), hour: 9 });
    expect(edited.map((a) => [a.index, a.hour])).toEqual([
      [1, 9],
      [2, 7],
    ]);
    expect(removeAlarm(edited, 1).map((a) => a.index)).toEqual([2]);
  });

  test("empty slots from the watch are not alarms", () => {
    const empty = { index: 4, hour: 0, minute: 0, cycle: 0, enable: false };
    expect(realAlarms([alarm(1), empty]).map((a) => a.index)).toEqual([1]);
  });
});

describe("other", () => {
  test("sync age", () => {
    expect(lastSyncText(null, 0)).toBe("Not synced yet");
    expect(lastSyncText(0, 30_000)).toBe("Synced just now");
    expect(lastSyncText(0, 5 * 60_000)).toBe("Synced 5 min ago");
    expect(lastSyncText(0, 3 * 3_600_000)).toBe("Synced 3 h ago");
    expect(syncAgeText(null, 0)).toBe("Never");
    expect(syncAgeText(0, 30_000)).toBe("Just now");
    expect(syncAgeText(0, 5 * 60_000)).toBe("5 min ago");
    expect(syncAgeText(0, 2 * 86_400_000)).toBe("2 d ago");
  });

  test("phone numbers keep digits and plus", () => {
    expect(cleanPhone("+880 (17) 12-34")).toBe("+880171234");
  });
});

describe("hidden settings", () => {
  test("interval text", () => {
    expect(intervalText(10)).toBe("10 min");
    expect(intervalText(60)).toBe("1 hour");
    expect(intervalText(240)).toBe("4 hours");
    expect(intervalText(90)).toBe("90 min");
  });

  test("a watch value outside the list is still offered", () => {
    expect(intervalOptions([10, 30, 60], 5)).toEqual([5, 10, 30, 60]);
    expect(intervalOptions([10, 30, 60], 30)).toEqual([10, 30, 60]);
    expect(intervalOptions([10, 30], 0)).toEqual([10, 30]);
  });

  test("date format examples", () => {
    // Wednesday 4 November 2026.
    const date = new Date(2026, 10, 4);
    expect(dateFormatExample("yyyyMmDd", date)).toBe("2026-11-04");
    expect(dateFormatExample("ddMmYyyy", date)).toBe("04-11-2026");
    expect(dateFormatExample("mmDdYyyy", date)).toBe("11-04-2026");
    expect(dateFormatExample("mmDdE", date)).toBe("11-04 Wed");
    expect(dateFormatLabel("ddMmYyyy", date)).toBe("Day first (04-11-2026)");
  });

  test("sedentary weekdays read in the week's order", () => {
    expect(repeatText(WEEK_CYCLE.workdays, 6)).toBe("Weekdays");
    expect(repeatText(WEEK_CYCLE.sat | WEEK_CYCLE.sun, 6)).toBe("Sat, Sun");
    expect(repeatText(WEEK_CYCLE.sat | WEEK_CYCLE.sun, 1)).toBe("Sat, Sun");
    expect(repeatText(WEEK_CYCLE.sun | WEEK_CYCLE.mon, 1)).toBe("Mon, Sun");
  });
});
