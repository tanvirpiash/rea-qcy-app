import { describe, expect, test } from "bun:test";

import { cycleFormChanged } from "../cycleDraft";

const opened = { periodDays: 5, cycleDays: 28, startCalendar: "20261001", reminder: true };

describe("cycleFormChanged", () => {
  test("the form as opened has nothing to lose", () => {
    expect(cycleFormChanged({ ...opened }, opened)).toBe(false);
  });

  test("each field counts", () => {
    expect(cycleFormChanged({ ...opened, periodDays: 6 }, opened)).toBe(true);
    expect(cycleFormChanged({ ...opened, cycleDays: 30 }, opened)).toBe(true);
    expect(cycleFormChanged({ ...opened, startCalendar: "20261002" }, opened)).toBe(true);
    expect(cycleFormChanged({ ...opened, reminder: false }, opened)).toBe(true);
  });
});
