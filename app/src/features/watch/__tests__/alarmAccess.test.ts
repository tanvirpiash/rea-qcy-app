import { describe, expect, test } from "bun:test";

import type { Alarm } from "../../../protocols/watch/commands/alarms";
import { addAlarm, alarmAccess, setAlarmEnabled } from "../alarmAccess";

const alarm = (index: number, enable = true): Alarm => ({
  index,
  hour: 7,
  minute: 0,
  cycle: 0,
  enable,
});

describe("alarmAccess", () => {
  test("nothing can change until a read has worked", () => {
    expect(alarmAccess(true, "idle").editable).toBe(false);
    expect(alarmAccess(true, "reading").editable).toBe(false);
    expect(alarmAccess(true, "failed").editable).toBe(false);
    expect(alarmAccess(true, "done").editable).toBe(true);
  });

  test("offline stays read-only, with no read in progress and no failure to report", () => {
    expect(alarmAccess(false, "done")).toEqual({ editable: false, reading: false, failed: false });
    expect(alarmAccess(false, "failed")).toEqual({
      editable: false,
      reading: false,
      failed: false,
    });
  });

  test("a screen that has not started its read counts as reading, so No alarms does not flash", () => {
    expect(alarmAccess(true, "idle").reading).toBe(true);
  });
});

describe("addAlarm", () => {
  test("takes the slot that is free now, not the one the draft was opened with", () => {
    expect(addAlarm([alarm(1), alarm(2)], alarm(1), 5).map((a) => a.index)).toEqual([1, 2, 3]);
  });

  test("full: the same list comes back", () => {
    const list = [alarm(1), alarm(2)];
    expect(addAlarm(list, alarm(9), 2)).toBe(list);
  });
});

describe("setAlarmEnabled", () => {
  test("changes that alarm's switch only", () => {
    const next = setAlarmEnabled([alarm(1), alarm(2)], 2, false);
    expect(next.map((a) => a.enable)).toEqual([true, false]);
  });
});
