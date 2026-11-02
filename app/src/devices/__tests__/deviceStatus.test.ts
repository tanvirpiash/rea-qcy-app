import { describe, expect, test } from "bun:test";

import type { DeviceStatus } from "../../../modules/qcy-native/types";
import { loadBundledPanel } from "../../protocols/buds/panel";
import {
  ancCommand,
  ancStatus,
  buildDeviceStatus,
  type BudsInputs,
  sameStatus,
  STATUS_MIN_GAP_MS,
  StatusThrottle,
  type WatchInputs,
  withLastKnown,
} from "../deviceStatus";

const today = "20261102";
const anc = loadBundledPanel().anc!;

const watch: WatchInputs = {
  name: "Active GT",
  phase: "connected",
  battery: 72,
  charging: false,
  steps: 4210,
  stepGoal: 8000,
  heartRate: 71,
  lastSyncAt: 1000,
};

const emptyWatch: WatchInputs = {
  ...watch,
  battery: null,
  steps: null,
  stepGoal: null,
  heartRate: null,
  lastSyncAt: null,
};

const bud = (percent: number, charging = false) => ({ percent, charging, available: true });
const absent = { percent: 0, charging: false, available: false };

const buds: BudsInputs = {
  name: "Buds ANC",
  phase: "connected",
  colorIndex: 2,
  left: bud(80),
  right: bud(78, true),
  box: bud(60),
  anc: null,
  ancState: null,
};

describe("building the status", () => {
  test("only what is bound", () => {
    expect(buildDeviceStatus({ today, watch: null, buds: null })).toEqual({});
    const only = buildDeviceStatus({ today, watch, buds: null });
    expect(only.watch).toBeDefined();
    expect(only.buds).toBeUndefined();
  });

  test("everything known", () => {
    expect(buildDeviceStatus({ today, watch, buds })).toEqual({
      watch: {
        name: "Active GT",
        connection: "connected",
        battery: { percent: 72 },
        steps: 4210,
        stepsDay: today,
        stepGoal: 8000,
        heartRate: 71,
        lastSyncAt: 1000,
      },
      buds: {
        name: "Buds ANC",
        connection: "connected",
        colorIndex: 2,
        left: { percent: 80 },
        right: { percent: 78, charging: true },
        case: { percent: 60 },
      },
    });
  });

  test("missing values are left out, never zero", () => {
    expect(buildDeviceStatus({ today, watch: emptyWatch, buds: null }).watch).toEqual({
      name: "Active GT",
      connection: "connected",
    });
  });

  test("a heart rate or goal of zero means no reading", () => {
    const status = buildDeviceStatus({
      today,
      watch: { ...watch, heartRate: 0, stepGoal: 0 },
      buds: null,
    });
    expect(status.watch?.heartRate).toBeUndefined();
    expect(status.watch?.stepGoal).toBeUndefined();
  });

  test("zero steps is a real count", () => {
    const status = buildDeviceStatus({ today, watch: { ...watch, steps: 0 }, buds: null });
    expect(status.watch?.steps).toBe(0);
  });

  test("a bud the device does not report is left out", () => {
    const status = buildDeviceStatus({
      today,
      watch: null,
      buds: { ...buds, right: absent, box: absent, colorIndex: null },
    });
    expect(status.buds).toEqual({
      name: "Buds ANC",
      connection: "connected",
      left: { percent: 80 },
    });
  });

  test("percent stays in range", () => {
    const status = buildDeviceStatus({ today, watch: { ...watch, battery: 130 }, buds: null });
    expect(status.watch?.battery?.percent).toBe(100);
  });

  test("phases collapse to three states", () => {
    const connection = (phase: WatchInputs["phase"]) =>
      buildDeviceStatus({ today, watch: { ...watch, phase }, buds: null }).watch?.connection;
    expect(connection("connected")).toBe("connected");
    expect(connection("connecting")).toBe("connecting");
    expect(connection("awaitingConfirm")).toBe("connecting");
    expect(connection("restarting")).toBe("connecting");
    expect(connection("disconnected")).toBe("disconnected");
  });

  test("charging is not claimed for a device out of reach", () => {
    const status = buildDeviceStatus({
      today,
      watch: { ...watch, phase: "disconnected", charging: true },
      buds: { ...buds, phase: "disconnected" },
    });
    expect(status.watch?.battery).toEqual({ percent: 72 });
    expect(status.buds?.right).toEqual({ percent: 78 });
  });
});

describe("ANC", () => {
  test("offers only the panel's modes, in button order", () => {
    expect(ancStatus(anc, null).ancModes).toEqual(["noiseCanceling", "transparency", "normal"]);
    const noTransparency = { ...anc, modes: anc.modes.filter((m) => m.key !== "transparency") };
    expect(ancStatus(noTransparency, null).ancModes).toEqual(["noiseCanceling", "normal"]);
  });

  test("no panel, no ANC", () => {
    expect(ancStatus(null, null)).toEqual({});
  });

  test("the current mode comes from the report", () => {
    const mode = anc.modes.find((m) => m.key === "transparency")!;
    const command = mode.defaultCmd;
    const state = {
      mode: (command >> 16) & 0xff,
      sub: (command >> 8) & 0xff,
      value: command & 0xff,
      composite: command,
    };
    expect(ancStatus(anc, state).anc).toBe("transparency");
    expect(ancCommand(anc, "transparency")).toBe(command);
  });

  test("a mode the panel lacks has no command", () => {
    expect(ancCommand(null, "normal")).toBeNull();
    expect(ancCommand({ ...anc, modes: [] }, "normal")).toBeNull();
  });
});

describe("last known values", () => {
  const before: DeviceStatus = {
    watch: {
      name: "Active GT",
      connection: "connected",
      battery: { percent: 50, charging: true },
      steps: 900,
      stepsDay: today,
      heartRate: 70,
      lastSyncAt: 5,
    },
    buds: {
      name: "Buds ANC",
      connection: "connected",
      left: { percent: 40, charging: true },
      right: { percent: 41 },
      case: { percent: 42 },
      anc: "transparency",
    },
  };

  const offline = (): DeviceStatus => ({
    watch: { name: "Active GT", connection: "disconnected" },
    buds: { name: "Buds ANC", connection: "disconnected" },
  });

  test("fills a disconnected device, without the charging mark", () => {
    const status = withLastKnown(offline(), before, today);
    expect(status.watch).toEqual({
      name: "Active GT",
      connection: "disconnected",
      battery: { percent: 50 },
      steps: 900,
      stepsDay: today,
      heartRate: 70,
      lastSyncAt: 5,
    });
    expect(status.buds).toEqual({
      name: "Buds ANC",
      connection: "disconnected",
      left: { percent: 40 },
      right: { percent: 41 },
      case: { percent: 42 },
      anc: "transparency",
    });
  });

  test("yesterday's steps are not today's", () => {
    const status = withLastKnown(offline(), before, "20261103");
    expect(status.watch?.steps).toBeUndefined();
    expect(status.watch?.stepsDay).toBeUndefined();
    expect(status.watch?.heartRate).toBe(70);
  });

  test("newer values win", () => {
    const next: DeviceStatus = {
      watch: { name: "Active GT", connection: "connecting", battery: { percent: 30 } },
    };
    expect(withLastKnown(next, before, today).watch?.battery?.percent).toBe(30);
  });

  test("a connected device reports for itself", () => {
    const next: DeviceStatus = { watch: { name: "Active GT", connection: "connected" } };
    expect(withLastKnown(next, before, today).watch).toEqual(next.watch!);
  });

  test("an unbound device stays gone", () => {
    expect(withLastKnown({}, before, today)).toEqual({});
  });

  test("nothing to fill from", () => {
    expect(withLastKnown(offline(), null, today)).toEqual(offline());
  });
});

describe("change detection", () => {
  const a: DeviceStatus = { watch: { name: "x", connection: "connected", steps: 1 } };

  test("same values in any key order are the same", () => {
    const b: DeviceStatus = { watch: { steps: 1, connection: "connected", name: "x" } };
    expect(sameStatus(a, b)).toBe(true);
  });

  test("an undefined key is an absent key", () => {
    const b: DeviceStatus = { watch: { ...a.watch!, heartRate: undefined } };
    expect(sameStatus(a, b)).toBe(true);
  });

  test("any shown value differs", () => {
    expect(sameStatus(a, { watch: { ...a.watch!, steps: 2 } })).toBe(false);
    expect(sameStatus(a, { watch: { ...a.watch!, connection: "connecting" } })).toBe(false);
    expect(sameStatus(a, {})).toBe(false);
    expect(sameStatus(a, null)).toBe(false);
  });
});

describe("throttle", () => {
  function harness() {
    const sent: DeviceStatus[] = [];
    const clock = { now: 100_000 };
    const timers: { run(): void; at: number; live: boolean }[] = [];
    const throttle = new StatusThrottle({
      send: (status) => void sent.push(status),
      now: () => clock.now,
      setTimer: (run, ms) => {
        const timer = { run, at: clock.now + ms, live: true };
        timers.push(timer);
        return timer;
      },
      clearTimer: (timer) => {
        (timer as (typeof timers)[number]).live = false;
      },
    });
    const advance = (ms: number) => {
      clock.now += ms;
      for (const timer of timers.splice(0)) {
        if (timer.live && timer.at <= clock.now) timer.run();
        else if (timer.live) timers.push(timer);
      }
    };
    return { sent, clock, timers, throttle, advance };
  }

  const steps = (value: number): DeviceStatus => ({
    watch: { name: "x", connection: "connected", steps: value },
  });

  test("the first change goes out at once", () => {
    const { sent, throttle } = harness();
    throttle.push(steps(1));
    expect(sent).toEqual([steps(1)]);
  });

  test("the same status is never sent twice", () => {
    const { sent, throttle, advance } = harness();
    throttle.push(steps(1));
    advance(STATUS_MIN_GAP_MS * 2);
    throttle.push(steps(1));
    expect(sent).toHaveLength(1);
  });

  test("a burst sends the first and the last, the gap apart", () => {
    const { sent, throttle, advance } = harness();
    throttle.push(steps(1));
    for (let i = 2; i < 50; i++) {
      advance(50);
      throttle.push(steps(i));
    }
    expect(sent).toHaveLength(1);
    advance(STATUS_MIN_GAP_MS);
    expect(sent).toEqual([steps(1), steps(49)]);
  });

  test("never more often than the gap, however long it runs", () => {
    const { sent, throttle, advance } = harness();
    for (let i = 0; i < 1000; i++) {
      throttle.push(steps(i));
      advance(100);
    }
    expect(sent.length).toBeLessThanOrEqual(21);
  });

  test("a change after the gap goes out at once", () => {
    const { sent, throttle, advance } = harness();
    throttle.push(steps(1));
    advance(STATUS_MIN_GAP_MS);
    throttle.push(steps(2));
    expect(sent).toEqual([steps(1), steps(2)]);
  });

  test("going back to what is shown cancels the held change", () => {
    const { sent, throttle, advance } = harness();
    throttle.push(steps(1));
    advance(100);
    throttle.push(steps(2));
    throttle.push(steps(1));
    advance(STATUS_MIN_GAP_MS);
    expect(sent).toEqual([steps(1)]);
  });

  test("a service start counts as sent", () => {
    const { sent, throttle, advance } = harness();
    throttle.markSent(steps(1));
    throttle.push(steps(1));
    expect(sent).toEqual([]);
    throttle.push(steps(2));
    expect(sent).toEqual([]);
    advance(STATUS_MIN_GAP_MS);
    expect(sent).toEqual([steps(2)]);
  });

  test("a reset drops what was held and forgets what was shown", () => {
    const { sent, throttle, advance } = harness();
    throttle.push(steps(1));
    advance(10);
    throttle.push(steps(2));
    throttle.reset();
    advance(STATUS_MIN_GAP_MS);
    expect(sent).toEqual([steps(1)]);
    throttle.push(steps(1));
    expect(sent).toEqual([steps(1), steps(1)]);
  });
});
