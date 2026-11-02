import { describe, expect, test } from "bun:test";

import type { WatchClient } from "../../protocols/watch";
import { WatchTimeoutError } from "../../protocols/watch";
import { DEFAULT_PROFILE } from "../../store/profileModel";
import { type AppSettings, DEFAULT_SETTINGS } from "../../store/settingsModel";
import {
  adoptWatchValues,
  type AppliedConfig,
  type DesiredInputs,
  readWatchConfig,
  reconcile,
  WATCH_CONFIG,
} from "../watchConfig";

const inputs = (settings: Partial<AppSettings> = {}): DesiredInputs => ({
  settings: { ...DEFAULT_SETTINGS, ...settings },
  profile: DEFAULT_PROFILE,
  currentYear: 2026,
});

const dnd = {
  allDay: false,
  timing: true,
  fromHour: 21,
  fromMinute: 30,
  toHour: 6,
  toMinute: 15,
  closeVibration: true,
  closeMessageRemind: true,
};

/** Answers every read. A value of `fail` rejects that read. */
function reader(overrides: Record<string, unknown> = {}): WatchClient {
  const values: Record<string, unknown> = {
    queryContinuousHeartRate: false,
    queryHighestRemind: { enable: true, limit: 150 },
    queryLowestRemind: { enable: true, limit: 45 },
    queryContinuousBloodOxygen: true,
    queryAutoOxygenInterval: 0,
    queryAutoStress: true,
    queryAutoStressInterval: 30,
    getActivityRemind: {
      enable: true,
      intervalMinutes: 60,
      fromHour: 9,
      fromMinute: 0,
      toHour: 18,
      toMinute: 30,
      cycle: 127,
    },
    queryDoNotDisturb: dnd,
    getScreenAutoLightState: false,
    queryScreenOnDuration: 15,
    queryDeviceCurrentLanguage: 2,
    ...overrides,
  };
  return new Proxy({} as WatchClient, {
    get: (_, name) => async () => {
      const value = values[String(name)];
      if (value instanceof Error) throw value;
      return value;
    },
  });
}

const read = (client: WatchClient, input: DesiredInputs, applied: AppliedConfig = {}) =>
  readWatchConfig(client, input, applied, new Set(), () => {});

/** The applied map of a session where the phone's values were accepted. */
const inStep = (input: DesiredInputs): AppliedConfig =>
  Object.fromEntries(WATCH_CONFIG.map((c) => [c.name, JSON.stringify(c.value(input))]));

describe("first session", () => {
  test("takes the watch's values over the product defaults", async () => {
    const { changes } = await read(reader(), inputs());
    expect(changes).toMatchObject({
      autoRateCheck: false,
      maxHeart: 150,
      minHeart: 45,
      moodPressureInterval: 30,
      sedentaryStartMinute: 540,
      sedentaryEndMinute: 1110,
      disturbOpen: true,
      disturbStartMinute: 1290,
      disturbEndMinute: 375,
      handBrightScreen: false,
      offScreenTime: 15,
      watchLanguage: 2,
    });
  });

  test("sends nothing for an adopted value", async () => {
    const input = inputs();
    const { changes, applied } = await read(reader(), input);
    const after = { ...input, settings: { ...input.settings, ...changes } };
    const sent: string[] = [];
    const client = new Proxy({} as WatchClient, {
      get: (_, name) => async () => void sent.push(String(name)),
    });
    await reconcile(client, after, applied, () => {});
    const readable = ["setContinuousHeartRate", "setDoNotDisturb", "setScreenAutoLight"];
    expect(sent.filter((name) => readable.includes(name))).toEqual([]);
    // No read exists for these, so they still go out.
    expect(sent).toContain("setLengthUnits");
    expect(sent).toContain("setTimeDisplay");
  });

  test("a failed read pushes nothing, and a later change still goes out", async () => {
    const input = inputs();
    const { changes, applied } = await read(
      reader({ queryContinuousHeartRate: new Error("x") }),
      input,
    );
    expect(changes.autoRateCheck).toBeUndefined();
    const next = await reconcile(
      new Proxy({} as WatchClient, {
        get: (_, name) => async () => {
          if (name === "setContinuousHeartRate") throw new Error("must not send");
        },
      }),
      input,
      applied,
      (name) => expect(name).not.toBe("continuousHeartRate"),
    );
    const changed = { ...input, settings: { ...input.settings, autoRateCheck: false } };
    const sent: unknown[] = [];
    await reconcile(
      new Proxy({} as WatchClient, {
        get: (_, name) => async (value: unknown) => {
          if (name === "setContinuousHeartRate") sent.push(value);
        },
      }),
      changed,
      next,
      () => {},
    );
    expect(sent).toEqual([false]);
  });

  test("an interval or limit of 0 keeps the local value", async () => {
    const { changes } = await read(
      reader({
        queryHighestRemind: { enable: false, limit: 0 },
        queryScreenOnDuration: 0,
        queryAutoStressInterval: 0,
      }),
      inputs(),
    );
    expect(changes.maxHeart).toBeUndefined();
    expect(changes.offScreenTime).toBeUndefined();
    expect(changes.moodPressureInterval).toBeUndefined();
  });

  test("all-day do not disturb reads as a full-day schedule", async () => {
    const { changes } = await read(
      reader({ queryDoNotDisturb: { ...dnd, allDay: true, timing: false } }),
      inputs({ disturbOpen: false }),
    );
    expect(changes).toMatchObject({
      disturbOpen: true,
      disturbStartMinute: 0,
      disturbEndMinute: 1439,
    });
  });
});

describe("later sessions", () => {
  test("adopts a value changed on the watch while the app was away", async () => {
    const input = inputs({ autoRateCheck: true });
    const { changes, conflicts } = await read(reader(), input, inStep(input));
    expect(changes.autoRateCheck).toBe(false);
    expect(conflicts).toEqual([]);
  });

  test("a change waiting on the phone wins and is reported", async () => {
    const input = inputs({ handBrightScreen: true });
    const applied = { ...inStep(input), raiseToWake: "null" };
    const { changes, conflicts } = await read(reader(), input, applied);
    expect(changes.handBrightScreen).toBeUndefined();
    expect(conflicts).toContain("raiseToWake");
  });

  test("timeouts are reported and a skipped read is not attempted", async () => {
    const input = inputs();
    const applied = inStep(input);
    const first = await read(
      reader({ getActivityRemind: new WatchTimeoutError("read") }),
      input,
      applied,
    );
    expect(first.unanswered).toEqual(["sedentary"]);
    const second = await readWatchConfig(
      reader({ getActivityRemind: new Error("must not be called") }),
      input,
      applied,
      new Set(["sedentary"]),
      () => expect.unreachable(),
    );
    expect(second.unanswered).toEqual([]);
  });
});

describe("adoptWatchValues", () => {
  test("marks a pushed value as already on the watch", () => {
    const input = inputs({ autoRateCheck: true });
    const next = adoptWatchValues(input, { autoRateCheck: false }, inStep(input));
    expect(next.continuousHeartRate).toBe("false");
  });

  test("leaves an item alone when the phone has an unsent change to it", () => {
    const input = inputs({ disturbOpen: true });
    const applied = { ...inStep(input), doNotDisturb: "stale" };
    const next = adoptWatchValues(input, { disturbStartMinute: 60 }, applied);
    expect(next.doNotDisturb).toBe("stale");
  });
});
