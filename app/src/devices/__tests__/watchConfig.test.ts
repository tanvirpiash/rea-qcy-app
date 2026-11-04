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
  subscribeWatchSettings,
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
    queryHeartRateInterval: 30,
    queryBloodOxygenLowestRemind: { enable: true, limit: 85 },
    getActivityRemind: {
      enable: true,
      intervalMinutes: 60,
      fromHour: 9,
      fromMinute: 0,
      toHour: 18,
      toMinute: 30,
      cycle: 62,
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
      sedentaryDays: 62,
      heartRateInterval: 30,
      alertHighHeartRate: true,
      alertLowHeartRate: true,
      oxygenLowAlert: true,
      oxygenLowLimit: 85,
      disturbAllDay: false,
      disturbOpen: true,
      disturbStartMinute: 1290,
      disturbEndMinute: 375,
      handBrightScreen: false,
      offScreenTime: 15,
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

  test("all-day do not disturb with a real window adopts both", async () => {
    const { changes } = await read(
      reader({ queryDoNotDisturb: { ...dnd, allDay: true } }),
      inputs({ disturbOpen: false }),
    );
    expect(changes).toMatchObject({
      disturbAllDay: true,
      disturbOpen: true,
      disturbStartMinute: 1290,
      disturbEndMinute: 375,
    });
  });

  test("all-day do not disturb over the whole day keeps the saved schedule", async () => {
    const wholeDay = { ...dnd, allDay: true, fromHour: 0, fromMinute: 0, toHour: 23, toMinute: 59 };
    const { changes } = await read(
      reader({ queryDoNotDisturb: wholeDay }),
      inputs({ disturbOpen: true, disturbStartMinute: 1320 }),
    );
    expect(changes.disturbAllDay).toBe(true);
    expect(changes.disturbOpen).toBeUndefined();
    expect(changes.disturbStartMinute).toBeUndefined();
  });

  test("high and low heart-rate alerts read separately", async () => {
    const { changes } = await read(
      reader({ queryHighestRemind: { enable: false, limit: 140 } }),
      inputs({ alertHighHeartRate: true, alertLowHeartRate: false }),
    );
    expect(changes).toMatchObject({
      alertHighHeartRate: false,
      maxHeart: 140,
      alertLowHeartRate: true,
      minHeart: 45,
    });
  });

  test("an undocumented SpO2 limit and a missing day set keep the local values", async () => {
    const { changes } = await read(
      reader({
        queryBloodOxygenLowestRemind: { enable: false, limit: 0 },
        getActivityRemind: {
          enable: false,
          intervalMinutes: 60,
          fromHour: 9,
          fromMinute: 0,
          toHour: 18,
          toMinute: 0,
          cycle: 0,
        },
      }),
      inputs({ oxygenLowAlert: true, sedentaryDays: 62 }),
    );
    expect(changes.oxygenLowAlert).toBe(false);
    expect(changes.oxygenLowLimit).toBeUndefined();
    expect(changes.sedentaryDays).toBeUndefined();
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

/** Records every client call as [name, ...args]. */
function recorder() {
  const calls: unknown[][] = [];
  const client = new Proxy({} as WatchClient, {
    get:
      (_, name) =>
      async (...args: unknown[]) =>
        void calls.push([String(name), ...args]),
  });
  return { client, calls };
}

const sendAll = async (settings: Partial<AppSettings>) => {
  const { client, calls } = recorder();
  await reconcile(client, inputs(settings), {}, () => {});
  return calls;
};

const callOf = (calls: unknown[][], name: string) => calls.find((c) => c[0] === name);

describe("hidden features on the wire", () => {
  test("do not disturb now sets the all-day flag and keeps the schedule", async () => {
    const calls = await sendAll({
      disturbAllDay: true,
      disturbOpen: true,
      disturbStartMinute: 1320,
      disturbEndMinute: 420,
    });
    expect(callOf(calls, "setDoNotDisturb")?.[1]).toEqual({
      allDay: true,
      timing: true,
      fromHour: 22,
      fromMinute: 0,
      toHour: 7,
      toMinute: 0,
      closeVibration: true,
      closeMessageRemind: true,
    });
  });

  test("high and low alerts go out with their own switches", async () => {
    const calls = await sendAll({
      alertHighHeartRate: false,
      alertLowHeartRate: true,
      maxHeart: 150,
      minHeart: 45,
    });
    expect(callOf(calls, "setHighestRemind")?.[1]).toEqual({ enable: false, limit: 150 });
    expect(callOf(calls, "setLowestRemind")?.[1]).toEqual({ enable: true, limit: 45 });
  });

  test("the heart-rate interval goes out only while auto heart rate is on", async () => {
    const off = await sendAll({ autoRateCheck: false, heartRateInterval: 30 });
    expect(callOf(off, "setHeartRateInterval")).toBeUndefined();
    const on = await sendAll({ autoRateCheck: true, heartRateInterval: 30 });
    expect(callOf(on, "setHeartRateInterval")).toEqual(["setHeartRateInterval", true, 30]);
  });

  test("measuring intervals for SpO2 and stress", async () => {
    const calls = await sendAll({
      oxygenOpen: true,
      oxygenInterval: 60,
      moodPressureOpen: true,
      moodPressureInterval: 120,
    });
    expect(callOf(calls, "setAutoOxygenInterval")).toEqual(["setAutoOxygenInterval", 60]);
    expect(callOf(calls, "setStressMonitoring")).toEqual(["setStressMonitoring", true, 120]);
  });

  test("sedentary reminder days", async () => {
    const calls = await sendAll({ sedentaryDays: 62 });
    expect(callOf(calls, "setActivityRemind")?.[1]).toMatchObject({ cycle: 62 });
  });

  test("date format", async () => {
    const calls = await sendAll({ clock24h: true, dateFormat: "ddMmYyyy" });
    expect(callOf(calls, "setTimeDisplay")).toEqual(["setTimeDisplay", 2, 3]);
  });

  test("phone left behind is sent only once chosen", async () => {
    expect(
      callOf(await sendAll({ disconnectRemind: null }), "setDisconnectRemind"),
    ).toBeUndefined();
    expect(callOf(await sendAll({ disconnectRemind: true }), "setDisconnectRemind")).toEqual([
      "setDisconnectRemind",
      true,
    ]);
    expect(callOf(await sendAll({ disconnectRemind: false }), "setDisconnectRemind")).toEqual([
      "setDisconnectRemind",
      false,
    ]);
  });

  test("low SpO2 alert", async () => {
    const calls = await sendAll({ oxygenLowAlert: true, oxygenLowLimit: 80 });
    expect(callOf(calls, "setBloodOxygenLowestRemind")?.[1]).toEqual({ enable: true, limit: 80 });
  });
});

describe("subscribeWatchSettings", () => {
  const subscribed = () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    const client = {
      on: (name: string, listener: (payload: unknown) => void) => listeners.set(name, listener),
    } as unknown as WatchClient;
    const adopted: Partial<AppSettings>[] = [];
    subscribeWatchSettings(client, (changes) => adopted.push(changes));
    return { emit: (name: string, payload: unknown) => listeners.get(name)!(payload), adopted };
  };

  test("each heart-rate alert changes only its own switch", () => {
    const { emit, adopted } = subscribed();
    emit("heartRateLowestRemind", { enable: true, limit: 50 });
    emit("heartRateHighestRemind", { enable: false, limit: 0 });
    expect(adopted).toEqual([
      { alertLowHeartRate: true, minHeart: 50 },
      { alertHighHeartRate: false },
    ]);
  });

  test("the watch's own do not disturb toggle", () => {
    const { emit, adopted } = subscribed();
    emit("doNotDisturb", {
      ...dnd,
      allDay: true,
      fromHour: 0,
      fromMinute: 0,
      toHour: 0,
      toMinute: 0,
    });
    expect(adopted).toEqual([{ disturbAllDay: true }]);
  });

  test("heart-rate interval and SpO2 alert pushes", () => {
    const { emit, adopted } = subscribed();
    emit("heartRateInterval", { minutes: 60 });
    emit("bloodOxygenLowestRemind", { enable: true, limit: 90 });
    expect(adopted).toEqual([
      { heartRateInterval: 60 },
      { oxygenLowAlert: true, oxygenLowLimit: 90 },
    ]);
  });
});
