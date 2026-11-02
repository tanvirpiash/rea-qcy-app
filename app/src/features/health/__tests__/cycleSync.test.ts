import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { Gender } from "@/store/profileModel";

const sent: unknown[][] = [];
const row = { startCalendar: "20261001", periodDays: 5, cycleDays: 28, reminder: true };
let gender: Gender = "male";

mock.module("@/devices", () => ({
  getDeviceManager: async () => ({
    watch: {
      setMenstrual: async (...args: unknown[]) => void sent.push(args),
    },
  }),
}));
mock.module("@/db", () => ({
  getRepos: async () => ({ menstrual: { save: async () => {}, get: async () => row } }),
}));
mock.module("@/store/persist", () => ({
  settingsTableStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
}));
mock.module("@/store/profile", () => ({
  useProfileStore: { getState: () => ({ gender }) },
}));

const { flushCycle, saveCycle } = await import("../cycleSync");

describe("cycle sync follows the profile", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  test("a male profile saves here and sends nothing, and it goes out once female", async () => {
    gender = "male";
    expect(await saveCycle(row)).toBe(false);
    await flushCycle();
    expect(sent).toHaveLength(0);

    gender = "female";
    await flushCycle();
    expect(sent).toHaveLength(1);
  });

  test("a female profile sends on save", async () => {
    gender = "female";
    expect(await saveCycle(row)).toBe(true);
    expect(sent).toHaveLength(1);
  });
});
