import { describe, expect, test } from "bun:test";

import {
  cleanPhone,
  clockText,
  freeSlot,
  lastSyncText,
  minuteText,
  realAlarms,
  removeAlarm,
  repeatText,
  upsertAlarm,
  WEEK_DAYS,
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
    expect(repeatText(0)).toBe("Once");
    expect(repeatText(127)).toBe("Every day");
    expect(repeatText(62)).toBe("Weekdays");
    expect(repeatText(1 | 64)).toBe("Sat, Sun");
  });

  test("days read in week order, Saturday first, with the watch's bits unchanged", () => {
    expect(WEEK_DAYS.map((day) => day.name)).toEqual([
      "Sat",
      "Sun",
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
    ]);
    expect(repeatText(WEEK_CYCLE.fri | WEEK_CYCLE.mon | WEEK_CYCLE.sat)).toBe("Sat, Mon, Fri");
    expect(WEEK_CYCLE).toMatchObject({ sun: 1, mon: 2, fri: 32, sat: 64, workdays: 62 });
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
  });

  test("phone numbers keep digits and plus", () => {
    expect(cleanPhone("+880 (17) 12-34")).toBe("+880171234");
  });
});
