import { beforeEach, describe, expect, mock, test } from "bun:test";

import { dbShape } from "@/__tests__/moduleShapes";
import type { Gender } from "@/store/profileModel";

const sent: unknown[][] = [];
const row = { startCalendar: "20261001", periodDays: 5, cycleDays: 28, reminder: true };
let gender: Gender = "male";
let profileHydrated = true;

mock.module("@/devices", () => ({
  getDeviceManager: async () => ({
    watch: {
      setMenstrual: async (...args: unknown[]) => void sent.push(args),
    },
  }),
}));
mock.module("@/db", () => ({
  ...dbShape,
  getRepos: async () => ({ menstrual: { save: async () => {}, get: async () => row } }),
}));
mock.module("@/store/persist", () => ({
  resetsWithDatabase: () => undefined,
  settingsTableStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
}));
mock.module("@/store/profile", () => ({
  useProfileStore: {
    getState: () => ({ gender }),
    persist: {
      hasHydrated: () => profileHydrated,
      rehydrate: async () => {
        profileHydrated = true;
      },
    },
  },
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

  test("a reconnect with no screen open reads the profile before deciding", async () => {
    gender = "male";
    await saveCycle(row);
    gender = "female";
    profileHydrated = false;
    await flushCycle();
    expect(profileHydrated).toBe(true);
    expect(sent).toHaveLength(1);
  });

  test("a female profile sends on save", async () => {
    gender = "female";
    expect(await saveCycle(row)).toBe(true);
    expect(sent).toHaveLength(1);
  });
});
