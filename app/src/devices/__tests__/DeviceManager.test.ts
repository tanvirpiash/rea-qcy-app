import { beforeEach, describe, expect, test } from "bun:test";

import type { BleCentral, GattLink, ScanResult } from "../../ble/types";
import { nullWireLog } from "../../ble/types";
import { createTestDb } from "../../db/__tests__/bunDb";
import { createRepositories, type Repositories } from "../../db/repositories";
import type { BudsClient, BudsSnapshot } from "../../protocols/buds";
import { loadBundledPanel } from "../../protocols/buds/panel";
import type { WatchClient } from "../../protocols/watch";
import { initialDeviceState, useDeviceStore } from "../../store/device";
import { useBudsStore } from "../../store/buds";
import { DEFAULT_PROFILE } from "../../store/profileModel";
import { type AppSettings, DEFAULT_SETTINGS } from "../../store/settingsModel";
import { initialWatchState, useWatchStore } from "../../store/watch";
import { WatchTimeoutError } from "../../protocols/watch";
import {
  AlreadyBoundError,
  DeviceManager,
  PERIODIC_SYNC_MS,
  RECONNECT_WAKE_MS,
} from "../DeviceManager";
import { Backoff, ConnectDeadlineError, ConnectionSupervisor, retryUntilDone } from "../supervisor";
import type { NativeBridge } from "../nativeBridge";
import type { DeviceStatus } from "../../../modules/qcy-native/types";

const TIME_DEBOUNCE = 5;
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeWatch {
  listeners = new Map<string, ((payload: never) => void)[]>();
  state = "disconnected";
  connects = 0;
  failConnect = false;
  sent: unknown[] = [];
  disposed = false;

  get isReady() {
    return this.state === "ready";
  }
  on(name: string, listener: (payload: never) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
    return () => {};
  }
  emit(name: string, payload: unknown) {
    for (const listener of this.listeners.get(name) ?? []) listener(payload as never);
  }
  setState(state: string) {
    this.state = state;
    this.emit("connectionState", state);
  }
  async connect() {
    this.connects++;
    if (this.failConnect) throw new Error("unreachable");
    this.setState("ready");
    return { accountStatus: 0, restarted: false };
  }
  bind() {
    return this.connect();
  }
  async disconnect() {
    this.setState("disconnected");
  }
  async dispose() {
    this.disposed = true;
    this.setState("disconnected");
  }
  failTime = false;
  async syncTime() {
    if (this.failTime) throw new Error("no answer");
    this.record("time");
  }
  alive = 0;
  async checkAlive() {
    this.alive++;
  }
  record(name: string, value?: unknown) {
    this.sent.push(value === undefined ? name : [name, value]);
  }
  /** What the fake reports, for the settings it can read. */
  reads: { continuousHeartRate?: boolean } = {};
  async queryContinuousHeartRate() {
    if (this.reads.continuousHeartRate === undefined) throw new Error("no read");
    return this.reads.continuousHeartRate;
  }
  /** 0 follows the phone, 2 is English. */
  language = 0;
  async queryDeviceCurrentLanguage() {
    return this.language;
  }
  async setLanguage(v: number) {
    this.language = v;
    this.record("language", v);
  }
  async sendFindPhoneSwitchStatus(on: boolean) {
    this.record("findPhoneSwitch", on);
  }
  async setSmsReplyEnable() {}
  async getDeviceInfo() {
    return { systemVersion: "V1" };
  }
  async setUserPhysicalInfo(p: unknown) {
    this.record("profile", p);
  }
  failOn: string | null = null;
  async setStressMonitoring() {
    if (this.failOn === "stress") throw new Error("no");
    this.record("stress");
  }
  async setContinuousHeartRate(v: boolean) {
    this.record("hr", v);
  }
  async setActivityRemind() {}
  async setLengthUnits(v: number) {
    if (this.failOn === "units") throw new Error("no");
    this.record("units", v);
  }
  async setTemperatureUnit() {}
  async setTimeDisplay() {}
  async setHighestRemind() {}
  async setLowestRemind() {}
  async setContinuousBloodOxygen() {}
  async setAutoOxygenInterval() {}
  async setDoNotDisturb() {}
  async setScreenAutoLight() {}
  async notifyMissedCall(display: string, number: string) {
    this.record("missed", [display, number]);
  }
  async getBatteryInfo() {
    return { percents: 88, status: 0 };
  }
  async setMotionGoal(g: unknown) {
    this.record("goal", g);
  }
  async getMotionSummaryData() {
    this.record("summary");
    return {
      steps: 100,
      calories: 5,
      distance: 70,
      details: [],
      calorieSum: 0,
      heartRate: 0,
      heartRateTime: 0,
    };
  }
  async syncFitness() {
    return {
      steps: [],
      heartRates: [{ time: 1000, rate: 70, max: 0, min: 0, resting: 0, dynamic: 0, avg: 0 }],
      oxygen: [],
      frameCount: 1,
      failedFrames: [],
      complete: true,
      nextCursor: 900,
    };
  }
  async syncSleep() {
    return { rows: [], sessions: [], nextCursor: 901 };
  }
  async syncStress() {
    return { samples: [{ timestamp: 1000, stress: 40 }], nextCursor: 902 };
  }
  async sendMessage(m: unknown) {
    this.record("message", m);
  }
  async notifyIncomingCall(display: string, number: string) {
    this.record("call", [display, number]);
  }
  async notifyHangup() {
    this.record("hangup");
  }
  async setMusicPlayInfo(i: unknown) {
    this.record("music", i);
  }
  async pushWeather(today: unknown) {
    this.record("weather", today);
  }
  async setTodayWeather(today: unknown) {
    this.record("todayWeather", today);
  }
  async setAtmospherePressure(p: number) {
    this.record("pressure", p);
  }
}

class FakeBuds {
  listeners = new Map<string, ((value: never) => void)[]>();
  phase = "idle";
  lastBaseMasterGainDb = -6;
  on(name: string, listener: (value: never) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
    return () => {};
  }
  emit(name: string, value: unknown) {
    for (const listener of this.listeners.get(name) ?? []) listener(value as never);
  }
  snapshot() {
    return {
      phase: this.phase,
      battery: { left: { percent: 80, available: true }, right: { percent: 60, available: true } },
      firmware: { left: "1.2", right: "" },
    } as unknown as BudsSnapshot;
  }
  async connect() {
    this.phase = "ready";
    this.emit("phase", "ready");
  }
  async disconnect() {
    this.phase = "disconnected";
    this.emit("phase", "disconnected");
  }
  disposed = false;
  async dispose() {
    this.disposed = true;
    await this.disconnect();
  }
}

function fakeNative() {
  const listeners = new Map<string, (event: never) => void>();
  const log: unknown[] = [];
  const service = {
    running: false,
    startFailures: 0,
    stored: null as DeviceStatus | null,
  };
  const periodicWake: (number | null)[] = [];
  const wakeLock: (number | "release")[] = [];
  const volume = { volume: 5, max: 15 };
  const readyConfig: unknown[] = [];
  const linkUp: boolean[] = [];
  const native: NativeBridge = {
    budsReady: {
      configure: async (config) => void readyConfig.push(config),
      setLinkUp: (up) => void linkUp.push(up),
    },
    foregroundService: {
      start: async (status) => {
        if (service.startFailures > 0) {
          service.startFailures--;
          throw new Error("ERR_FGS_START_NOT_ALLOWED");
        }
        service.running = true;
        log.push(["start", status]);
      },
      stop: async () => {
        service.running = false;
        log.push("stop");
      },
      isRunning: () => service.running,
      setStatus: async (status) => void log.push(["status", status]),
      getStatus: () => service.stored,
      setBoundDevice: async () => {},
      setAutoStartEnabled: async () => {},
      holdWakeLock: async (ms) => void wakeLock.push(ms),
      setPeriodicWake: async (interval: number | null) => {
        periodicWake.push(interval);
      },
      releaseWakeLock: async () => void wakeLock.push("release"),
    },
    notifications: { setFilter: async (filter) => void log.push(["filter", filter]) },
    calls: {
      end: async () => {
        log.push("endCall");
        return true;
      },
      answer: async () => {},
    },
    sms: { send: async (n, text) => void log.push(["sms", n, text]) },
    media: {
      isPlaying: () => true,
      getSession: () => ({
        package: "p",
        title: "T",
        artist: "A",
        album: null,
        durationMs: null,
        positionMs: null,
        playing: true,
      }),
      command: async (c) => void log.push(["media", c]),
      getVolume: () => volume,
      setVolume: async (v) => void log.push(["volume", v]),
    },
    classicBluetooth: {
      getAdapterState: () => "on",
      getBondedDevices: async () => [],
      getBondState: async () => "none",
      createBond: async (a) => {
        log.push(["bond", a]);
        return { started: true, transport: "bredr" };
      },
      removeBond: async (a) => {
        log.push(["unbond", a]);
        return "requested";
      },
      connectProfiles: async () => ({ a2dp: "requested", hfp: "requested" }),
    },
    findPhone: {
      start: async (ms) => void log.push(["ring", ms]),
      stop: async () => void log.push("stopRing"),
    },
    addListener: (event, listener) => {
      listeners.set(event, listener as (event: never) => void);
      return { remove() {} };
    },
  };
  const fire = (event: string, payload: unknown) => listeners.get(event)?.(payload as never);
  return { native, fire, log, service, listeners, periodicWake, wakeLock, readyConfig, linkUp };
}

const scan = (
  manufacturer: [number, number[]][],
  id = "AA:AA",
  name: string | null = "x",
): ScanResult => ({
  id,
  name,
  rssi: -50,
  manufacturerData: new Map(manufacturer.map(([c, bytes]) => [c, Uint8Array.from(bytes)])),
  serviceUuids: [],
});

/** Model 0xBAF4 at bytes 0-1, battery at byte 3. */
const watchAdvert = (model = 0xbaf4) =>
  scan([[0x521c, [model >> 8, model & 0xff, 0, 77, 0, 0, 0, 0, 0, 0]]]);

const foundWatch = {
  kind: "watch" as const,
  id: "WW",
  name: "GT",
  rssi: -50,
  battery: 50,
  classicMac: null,
  otherMac: null,
  colorIndex: null,
  seenAt: 0,
};
const foundBuds = {
  ...foundWatch,
  kind: "buds" as const,
  id: "BB",
  classicMac: "CC:CC",
  otherMac: "DD:DD",
  colorIndex: 1,
};

interface Harness {
  manager: DeviceManager;
  watch: FakeWatch;
  buds: FakeBuds;
  repos: Repositories;
  native: ReturnType<typeof fakeNative>;
  settings: AppSettings;
  scanResult: ((r: ScanResult) => void) | null;
  weather: { value: unknown; calls: boolean[] };
  anc: number[];
  /** Calls to `flushCycle`, and how many of them fail. */
  cycle: { flushes: number; failures: number };
  /** What `calendarOf` answers: the day under the phone's current zone. */
  day: string;
}

async function harness(overrides: Partial<AppSettings> = {}): Promise<Harness> {
  const repos = createRepositories(await createTestDb());
  const native = fakeNative();
  const watch = new FakeWatch();
  const buds = new FakeBuds();
  const settings: AppSettings = { ...DEFAULT_SETTINGS, ...overrides };
  const weather = { value: null as unknown, calls: [] as boolean[] };
  const anc: number[] = [];
  const h: Harness = {
    manager: null as never,
    watch,
    buds,
    repos,
    native,
    settings,
    scanResult: null,
    weather,
    anc,
    cycle: { flushes: 0, failures: 0 },
    day: "20260101",
  };
  const central: BleCentral = {
    isPoweredOn: async () => true,
    startScan: (onResult) => {
      h.scanResult = onResult;
    },
    stopScan: () => {},
    link: (id) => ({ deviceId: id }) as GattLink,
  };
  h.manager = new DeviceManager({
    central,
    wireLog: nullWireLog,
    repos,
    native: native.native,
    settings: () => settings,
    updateSettings: (c) => Object.assign(settings, c),
    profile: () => DEFAULT_PROFILE,
    weather: async (_f, force) => {
      weather.calls.push(force);
      if (weather.value instanceof Error) throw weather.value;
      return weather.value as never;
    },
    budsPanel: async () => loadBundledPanel(),
    setAnc: (composite) => void anc.push(composite),
    flushCycle: async () => {
      h.cycle.flushes++;
      if (h.cycle.failures > 0) {
        h.cycle.failures--;
        throw new Error("watch went away");
      }
    },
    calendarOf: () => h.day,
    statusMinGapMs: 0,
    backoffDelays: [5, 10],
    adapterSettleMs: 0,
    timeChangeDebounceMs: TIME_DEBOUNCE,
    createWatch: () => watch as unknown as WatchClient,
    createBuds: () => buds as unknown as BudsClient,
  });
  return h;
}

beforeEach(() => {
  useDeviceStore.setState(initialDeviceState(), true);
  useWatchStore.setState(initialWatchState(), true);
  useBudsStore.setState({ snapshot: null, panel: loadBundledPanel() }, true);
});

test("backoff grows and caps", () => {
  const b = new Backoff([1, 2]);
  expect([b.next(), b.next(), b.next()]).toEqual([1, 2, 2]);
  b.reset();
  expect(b.next()).toBe(1);
});

describe("scan", () => {
  test("only the two models get through", async () => {
    const h = await harness();
    h.manager.startScan();
    h.scanResult!(watchAdvert());
    h.scanResult!(scan([[0x521c, [0xba, 0xf5, 0, 1, 0, 0, 0, 0, 0, 0]]], "BB"));
    h.scanResult!(scan([[0x004c, [1, 2, 3]]], "CC"));
    const { found } = useDeviceStore.getState();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "watch", id: "AA:AA", battery: 77 });
  });

  test("a repeat updates the entry instead of duplicating", async () => {
    const h = await harness();
    h.manager.startScan();
    h.scanResult!(watchAdvert());
    h.scanResult!(watchAdvert());
    expect(useDeviceStore.getState().found).toHaveLength(1);
  });
});

describe("bind and connect", () => {
  test("binding a watch persists it, starts the service, syncs", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    expect((await h.repos.devices.get("watch"))?.deviceId).toBe("WW");
    expect(h.native.service.running).toBe(true);
    expect(useDeviceStore.getState().watch).toMatchObject({ phase: "connected", battery: 88 });
    expect((await h.repos.devices.get("watch"))?.firmwareVersion).toBe("V1");
    expect(useWatchStore.getState().firmwareVersion).toBe("V1");
    expect(await h.repos.devices.cursors()).toMatchObject({
      fitness: 900,
      sleep: 901,
      stress: 902,
    });
    expect(await h.repos.health.heartRates("19700101", "19700101")).toHaveLength(1);
    expect(h.settings.watchUserId).toMatch(/^\d+$/);
    expect(h.watch.sent).toContainEqual(["findPhoneSwitch", true]);
  });

  test("a held back cycle change goes out on every session, with no screen open", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    expect(h.cycle.flushes).toBe(1);
    h.watch.setState("disconnected");
    await tick(30);
    expect(useDeviceStore.getState().watch.phase).toBe("connected");
    expect(h.cycle.flushes).toBe(2);
  });

  test("a failed cycle push does not cost the weather", async () => {
    const h = await harness();
    h.cycle.failures = 1;
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    expect(h.weather.calls).toEqual([false]);
  });

  test("reconcile sends only what changed, and retries what failed", async () => {
    const h = await harness();
    await h.manager.start();
    h.watch.failOn = "units";
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    expect(h.watch.sent).toContainEqual(["findPhoneSwitch", true]);
    h.watch.sent = [];
    h.watch.failOn = null;
    h.settings.autoRateCheck = !h.settings.autoRateCheck;
    await h.manager.reconcileWatch();
    expect(h.watch.sent).toEqual([
      ["units", 0],
      ["hr", h.settings.autoRateCheck],
    ]);
    h.watch.sent = [];
    await h.manager.reconcileWatch();
    expect(h.watch.sent).toEqual([]);
  });

  test("the first session keeps the watch's values and sends none of them back", async () => {
    const h = await harness({ autoRateCheck: true });
    await h.manager.start();
    h.watch.reads.continuousHeartRate = false;
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    expect(h.settings.autoRateCheck).toBe(false);
    expect(h.watch.sent).not.toContainEqual(["hr", true]);
    expect(h.watch.sent).not.toContainEqual(["hr", false]);
  });

  test("a change made on the watch reaches the store and is not sent back", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    h.watch.sent = [];
    const next = !h.settings.autoRateCheck;
    h.watch.emit("continuousHeartRate", { enable: next });
    await tick(5);
    expect(h.settings.autoRateCheck).toBe(next);
    await h.manager.reconcileWatch();
    expect(h.watch.sent).toEqual([]);
    h.settings.autoRateCheck = !next;
    await h.manager.reconcileWatch();
    expect(h.watch.sent).toEqual([["hr", !next]]);
  });

  test("each session sets the watch to English, unless it already is", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    expect(h.watch.sent).toContainEqual(["language", 2]);
    h.watch.sent = [];
    await h.manager.disconnect("watch");
    h.manager.reconnect("watch");
    await tick(10);
    expect(h.watch.sent).toContain("summary");
    expect(h.watch.sent).not.toContainEqual(["language", 2]);
  });

  test("only a reset that happened forgets what the watch was sent", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    expect(await h.repos.settings.get("watch.appliedConfig")).not.toBeNull();
    h.watch.emit("deviceReset", { success: false });
    await tick(5);
    expect(await h.repos.settings.get("watch.appliedConfig")).not.toBeNull();
    h.watch.emit("deviceReset", { success: true });
    await tick(5);
    expect(await h.repos.settings.get("watch.appliedConfig")).toBeNull();
  });

  test("a change made offline waits, survives the read-back and goes out on reconnect", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    const before = h.settings.autoRateCheck;
    h.watch.reads.continuousHeartRate = before;
    h.watch.failConnect = true;
    h.watch.setState("disconnected");
    h.watch.sent = [];

    h.settings.autoRateCheck = !before;
    await h.manager.reconcileWatch();
    expect(h.watch.sent).toEqual([]);

    h.watch.failConnect = false;
    h.manager.reconnect("watch");
    await tick(5);
    expect(h.settings.autoRateCheck).toBe(!before);
    expect(h.watch.sent).toContainEqual(["hr", !before]);
  });

  test("a second watch is refused", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await expect(h.manager.bindWatch(foundWatch)).rejects.toBeInstanceOf(AlreadyBoundError);
  });

  test("a failed bind leaves nothing behind", async () => {
    const h = await harness();
    h.watch.failConnect = true;
    await h.manager.start();
    await expect(h.manager.bindWatch(foundWatch)).rejects.toThrow("unreachable");
    expect(await h.repos.devices.get("watch")).toBeNull();
    expect(useDeviceStore.getState().watch.phase).toBe("unbound");
    expect(h.watch.disposed).toBe(true);
  });

  test("binding buds saves first and bonds classic with the advert MAC", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    expect(h.native.log).toContainEqual(["bond", "CC:CC"]);
    expect(useDeviceStore.getState().buds.phase).toBe("connected");
    h.buds.emit("battery", {});
    expect(useDeviceStore.getState().buds.battery).toBe(60);
    expect(useBudsStore.getState().snapshot).not.toBeNull();
  });

  test("start is idempotent and restores from the database", async () => {
    const h = await harness();
    await h.repos.devices.save({
      kind: "watch",
      deviceId: "WW",
      modelId: 47860,
      name: "GT",
      productName: "QCY Active GT",
      classicMac: null,
      otherMac: null,
      colorIndex: null,
      firmwareVersion: null,
      boundAt: 0,
      lastConnectedAt: null,
      lastBattery: 40,
    });
    await Promise.all([h.manager.start(), h.manager.start()]);
    await h.manager.start();
    await tick(5);
    await h.manager.start();
    await tick(5);
    expect(h.watch.connects).toBe(1);
    expect(h.native.listeners.size).toBeGreaterThan(0);
    expect(useDeviceStore.getState().lastSyncAt).not.toBeNull();
  });
});

describe("reconnect", () => {
  test("retries with backoff until it works, and resets after", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(2);
    h.watch.failConnect = true;
    const before = h.watch.connects;
    h.watch.setState("disconnected");
    expect(useDeviceStore.getState().watch.nextRetryAt).not.toBeNull();
    await tick(40);
    expect(h.watch.connects).toBeGreaterThanOrEqual(before + 2);
    h.watch.failConnect = false;
    await tick(30);
    expect(useDeviceStore.getState().watch.phase).toBe("connected");
    expect(useDeviceStore.getState().watch.nextRetryAt).toBeNull();
  });

  test("a user disconnect stays disconnected", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(2);
    await h.manager.disconnect("watch");
    const connects = h.watch.connects;
    await tick(25);
    expect(h.watch.connects).toBe(connects);
  });

  test("adapter off pauses, adapter on reconnects", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(2);
    h.native.fire("bluetoothAdapterState", { state: "off" });
    h.watch.setState("disconnected");
    const connects = h.watch.connects;
    await tick(25);
    expect(h.watch.connects).toBe(connects);
    h.native.fire("bluetoothAdapterState", { state: "on" });
    await tick(2);
    expect(h.watch.connects).toBe(connects + 1);
  });

  test("adapter off recovers even if the drop is never reported", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(2);
    expect(useDeviceStore.getState().watch.phase).toBe("connected");
    h.native.fire("bluetoothAdapterState", { state: "off" });
    expect(useDeviceStore.getState().watch.phase).toBe("disconnected");
    const connects = h.watch.connects;
    h.native.fire("bluetoothAdapterState", { state: "on" });
    await tick(2);
    expect(h.watch.connects).toBe(connects + 1);
  });
});

describe("service", () => {
  test("stops when the last device is unbound", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await h.manager.unbind("watch");
    expect(h.native.service.running).toBe(false);
    expect(h.native.log).toContain("stop");
    expect(h.native.log).toContainEqual(["unbond", "WW"]);
    expect(useDeviceStore.getState().watch.phase).toBe("unbound");
  });

  test("a refused start is retried on foreground", async () => {
    const h = await harness();
    h.native.service.startFailures = 1;
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    h.manager.onForeground();
    await tick(5);
    expect(h.native.service.running).toBe(true);
  });

  test("status carries state, battery and today's steps", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    const last = h.native.log.filter((e) => Array.isArray(e) && e[0] === "status").at(-1) as [
      string,
      DeviceStatus,
    ];
    expect(last[1].buds).toBeUndefined();
    expect(last[1].watch).toMatchObject({
      connection: "connected",
      battery: { percent: 88 },
      steps: 100,
      stepGoal: DEFAULT_SETTINGS.stepTask,
    });
  });
});

describe("phone bridge", () => {
  async function connected(overrides: Partial<AppSettings> = {}) {
    const h = await harness(overrides);
    await h.repos.notificationApps.seed([
      { package: "com.whatsapp", name: "WhatsApp", appType: 7, enabled: true },
    ]);
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    h.watch.sent = [];
    return h;
  }

  test("the native filter gets the enabled apps", async () => {
    const h = await connected({ notifyMessageSwitch: true });
    expect(h.native.log).toContainEqual([
      "filter",
      { enabled: true, packages: ["com.whatsapp"], allowOthers: false },
    ]);
  });

  test("notification uses the app type from the table", async () => {
    const h = await connected();
    h.native.fire("notificationPosted", {
      package: "com.whatsapp",
      title: "A",
      text: "hi",
      time: 0,
      key: "k",
    });
    expect(h.watch.sent).toEqual([
      [
        "message",
        { type: 7, title: "A", content: "hi", sourcePackage: "com.whatsapp", vibrate: true },
      ],
    ]);
  });

  test("unknown apps go out as other", async () => {
    const h = await connected();
    h.native.fire("notificationPosted", {
      package: "x.y",
      title: "A",
      text: "b",
      time: 0,
      key: "k",
    });
    expect(h.watch.sent).toHaveLength(1);
    expect((h.watch.sent[0] as [string, { type: number }])[1].type).toBe(4);
  });

  test("a notification with no title goes out under the app's label", async () => {
    const h = await connected();
    h.native.fire("notificationPosted", {
      package: "x.y",
      title: "",
      text: "b",
      appLabel: "Some app",
      time: 0,
      key: "k",
    });
    expect(h.watch.sent).toEqual([
      [
        "message",
        { type: 4, title: "Some app", content: "b", sourcePackage: "x.y", vibrate: true },
      ],
    ]);
  });

  test("a notification with neither title nor text is dropped", async () => {
    const h = await connected();
    h.native.fire("notificationPosted", {
      package: "x.y",
      title: " ",
      text: "",
      appLabel: "Some app",
      time: 0,
      key: "k",
    });
    expect(h.watch.sent).toEqual([]);
  });

  test("sms is type 3 with the contact as title", async () => {
    const h = await connected();
    h.native.fire("smsReceived", { number: "123", contactName: null, body: "yo", time: 0 });
    expect(h.watch.sent[0]).toMatchObject(["message", { type: 3, title: "123", content: "yo" }]);
  });

  test("call: ringing, then answered", async () => {
    const h = await connected();
    h.native.fire("callState", {
      state: "ringing",
      number: "123",
      contactName: "Bo",
      wasRinging: false,
    });
    h.native.fire("callState", {
      state: "offhook",
      number: "123",
      contactName: "Bo",
      wasRinging: true,
    });
    expect(h.watch.sent).toEqual([["call", ["Bo", "123"]], "hangup"]);
  });

  test("an unanswered call is reported as missed", async () => {
    const h = await connected();
    h.native.fire("callState", {
      state: "ringing",
      number: "123",
      contactName: "Bo",
      wasRinging: false,
    });
    h.native.fire("callState", {
      state: "idle",
      number: "123",
      contactName: "Bo",
      wasRinging: true,
    });
    expect(h.watch.sent).toContainEqual(["missed", ["Bo", "123"]]);
  });

  test("a call rejected on the watch is not missed", async () => {
    const h = await connected();
    h.native.fire("callState", {
      state: "ringing",
      number: "1",
      contactName: null,
      wasRinging: false,
    });
    h.watch.emit("incomingCallOperation", { operation: 1 });
    h.native.fire("callState", { state: "idle", number: "1", contactName: null, wasRinging: true });
    expect(h.watch.sent.some((e) => Array.isArray(e) && e[0] === "missed")).toBe(false);
  });

  test("the switch stops call and sms forwarding", async () => {
    const h = await connected({ callRemind: false, smsRemind: false });
    h.native.fire("callState", {
      state: "ringing",
      number: "1",
      contactName: null,
      wasRinging: false,
    });
    h.native.fire("smsReceived", { number: "1", contactName: null, body: "x", time: 0 });
    expect(h.watch.sent).toEqual([]);
  });

  test("a forwarded message holds the CPU until it is sent", async () => {
    const h = await connected();
    let finish = () => {};
    h.watch.sendMessage = () => new Promise<void>((resolve) => (finish = resolve));
    await tick(5);
    h.native.wakeLock.length = 0;
    h.native.fire("smsReceived", { number: "1", contactName: null, body: "x", time: 0 });
    expect(h.native.wakeLock).toHaveLength(1);
    expect(h.native.wakeLock[0]).not.toBe("release");
    finish();
    await tick(1);
    expect(h.native.wakeLock.at(-1)).toBe("release");
  });

  test("with no watch to send to, nothing holds the CPU", async () => {
    const h = await connected();
    await h.manager.disconnect("watch");
    await tick(1);
    h.native.wakeLock.length = 0;
    h.native.fire("smsReceived", { number: "1", contactName: null, body: "x", time: 0 });
    expect(h.native.wakeLock).toEqual([]);
  });

  test("a call delay holds the CPU, and an early end gives it back", async () => {
    const h = await connected({ callDelayEnabled: true, callDelaySeconds: 60 });
    await tick(5);
    h.native.wakeLock.length = 0;
    h.native.fire("callState", {
      state: "ringing",
      number: "1",
      contactName: null,
      wasRinging: false,
    });
    expect(h.native.wakeLock).toHaveLength(1);
    h.native.fire("callState", { state: "idle", number: "1", contactName: null, wasRinging: true });
    await tick(1);
    expect(h.native.wakeLock.at(-1)).toBe("release");
  });

  test("a delayed call is cancelled by an early end", async () => {
    const h = await connected({ callDelayEnabled: true, callDelaySeconds: 0.002 });
    h.native.fire("callState", {
      state: "ringing",
      number: "1",
      contactName: null,
      wasRinging: false,
    });
    h.native.fire("callState", {
      state: "offhook",
      number: null,
      contactName: null,
      wasRinging: true,
    });
    await tick(6);
    // The watch never heard of the call, so it needs no hangup either.
    expect(h.watch.sent).toEqual([]);
  });

  test("only a call the watch was told of is hung up on it", async () => {
    const h = await connected();
    h.native.fire("callState", {
      state: "offhook",
      number: "1",
      contactName: null,
      wasRinging: false,
    });
    h.native.fire("callState", {
      state: "idle",
      number: "1",
      contactName: null,
      wasRinging: false,
    });
    expect(h.watch.sent).not.toContain("hangup");
    h.native.fire("callState", {
      state: "ringing",
      number: "1",
      contactName: null,
      wasRinging: false,
    });
    h.native.fire("callState", {
      state: "offhook",
      number: "1",
      contactName: null,
      wasRinging: true,
    });
    h.native.fire("callState", {
      state: "idle",
      number: "1",
      contactName: null,
      wasRinging: false,
    });
    expect(h.watch.sent.filter((e) => e === "hangup")).toHaveLength(1);
  });

  test("watch can reject a call and reply by sms", async () => {
    const h = await connected();
    h.watch.emit("incomingCallReject", { number: "1", content: "busy" });
    await tick();
    expect(h.native.log).toContain("endCall");
    expect(h.native.log).toContainEqual(["sms", "1", "busy"]);
  });

  test("find phone respects the setting and the 30 s vendor limit", async () => {
    const h = await connected();
    h.watch.emit("findMyPhone", { ring: true });
    await tick();
    expect(h.native.log).toContainEqual(["ring", 30_000]);
    h.watch.emit("findMyPhone", { ring: false });
    await tick();
    expect(h.native.log).toContain("stopRing");
    useDeviceStore.setState(initialDeviceState(), true);
    const off = await connected({ findPhoneSwitch: false });
    off.watch.emit("findMyPhone", { ring: true });
    await tick();
    expect(off.native.log).not.toContainEqual(["ring", 30_000]);
  });

  test("media control and now playing", async () => {
    const h = await connected();
    h.watch.emit("musicDeviceControl", { control: 4, volume: 0 });
    h.watch.emit("musicDeviceControl", { control: 5, volume: 0 });
    await tick(2);
    expect(h.native.log).toContainEqual(["media", "next"]);
    expect(h.native.log).toContainEqual(["volume", 6]);
    expect(h.watch.sent[0]).toMatchObject(["music", { singer: "A", song: "T", playState: 3 }]);
  });

  test("now playing: bursts become one push, and an unchanged state is not sent again", async () => {
    const h = await connected();
    h.watch.sent = [];
    h.native.fire("mediaChanged", {});
    h.native.fire("volumeChanged", {});
    h.native.fire("mediaChanged", {});
    await tick(300);
    h.native.fire("mediaChanged", {});
    await tick(300);
    expect(h.watch.sent.filter((e) => Array.isArray(e) && e[0] === "music")).toHaveLength(1);
  });

  test("the watch asking or opening its music screen gets the state even if unchanged", async () => {
    const h = await connected();
    h.native.fire("mediaChanged", {});
    await tick(300);
    h.watch.sent = [];
    h.watch.emit("musicAppStatus", { status: 1 });
    h.watch.emit("musicDeviceControl", { control: 100, volume: 8 });
    await tick(700);
    expect(h.watch.sent.filter((e) => Array.isArray(e) && e[0] === "music")).toHaveLength(2);
  });

  test("weather: forced when the watch asks, skips the future call when absent", async () => {
    const h = await connected();
    h.weather.value = { today: { city: "x" }, future: null, pressure: 1012 };
    h.watch.emit("weatherDataRequired", {});
    await tick();
    expect(h.weather.calls.at(-1)).toBe(true);
    expect(h.watch.sent).toContainEqual(["todayWeather", { city: "x" }]);
    h.watch.emit("atmosPressureRequired", {});
    await tick();
    expect(h.watch.sent).toContainEqual(["pressure", 1012]);
  });

  test("weather: the watch asking again within a minute is answered by the last push", async () => {
    const h = await connected();
    h.weather.value = { today: { city: "x" }, future: null, pressure: 1012 };
    h.watch.emit("weatherDataRequired", {});
    await tick();
    const calls = h.weather.calls.length;
    h.watch.emit("weatherDataRequired", {});
    await tick();
    expect(h.weather.calls).toHaveLength(calls);
  });

  test("weather: a failed push is retried when asked, a good one is not", async () => {
    const h = await connected();
    h.weather.value = new Error("offline");
    await h.manager.pushWeather(true);
    h.weather.value = { today: { city: "x" }, future: null, pressure: 1012 };
    h.weather.calls.length = 0;
    h.manager.retryWeather();
    await tick();
    expect(h.weather.calls).toEqual([false]);
    expect(h.watch.sent).toContainEqual(["todayWeather", { city: "x" }]);
    h.manager.retryWeather();
    await tick();
    expect(h.weather.calls).toEqual([false]);
  });

  test("weather: a forced push waits for the one in flight instead of joining it", async () => {
    const h = await connected();
    h.weather.value = { today: { city: "x" }, future: null, pressure: 1012 };
    h.weather.calls.length = 0;
    const first = h.manager.pushWeather(false);
    const joined = h.manager.pushWeather(false);
    const forced = h.manager.pushWeather(true);
    await Promise.all([first, joined, forced]);
    expect(h.weather.calls).toEqual([false, true]);
  });

  test("weather failure does not touch the connection", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    await h.manager.pushWeather(true);
    expect(useDeviceStore.getState().watch.phase).toBe("connected");
  });
});

describe("periodic sync", () => {
  const connected = async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    return h;
  };

  test("live minutes raise today's steps and the notification's", async () => {
    const h = await connected();
    await h.manager.syncNow();
    expect(useWatchStore.getState().summary?.steps).toBe(100);
    const later = Math.floor(Date.now() / 1000) + 120;
    h.watch.emit("motionCurrentMinute", { timestamp: later, step: 40, distance: 30, calorie: 2 });
    expect(useWatchStore.getState().summary).toMatchObject({
      steps: 140,
      distance: 100,
      calories: 7,
    });
    h.watch.emit("motionCurrentMinute", {
      timestamp: later + 60,
      step: 50,
      distance: 40,
      calorie: 2,
    });
    expect(useWatchStore.getState().summary?.steps).toBe(190);
    await tick(5);
    const last = h.native.log.filter((e) => Array.isArray(e) && e[0] === "status").at(-1) as
      | [string, DeviceStatus]
      | undefined;
    expect(last?.[1].watch?.steps).toBe(190);
  });

  const drop = (h: Harness) => {
    h.watch.failConnect = true;
    h.watch.setState("disconnected");
  };
  /** As if the last attempt was long ago, which the sleeping CPU makes the normal case. */
  const longAgo = (h: Harness, kind: "watch" | "buds") => {
    const { supervisors } = h.manager as unknown as {
      supervisors: Record<string, { lastAttemptAt: number }>;
    };
    supervisors[kind]!.lastAttemptAt = Number.NEGATIVE_INFINITY;
  };

  test("the alarm stays on while the watch is wanted, faster when it is down", async () => {
    const h = await connected();
    expect(h.native.periodicWake.at(-1)).toBe(PERIODIC_SYNC_MS);
    drop(h);
    expect(h.native.periodicWake.at(-1)).toBe(RECONNECT_WAKE_MS.watch);
    await h.manager.disconnect("watch");
    expect(h.native.periodicWake.at(-1)).toBe(null);
  });

  test("repeated failures do not re-arm the alarm and push it back", async () => {
    const h = await connected();
    drop(h);
    const armed = h.native.periodicWake.length;
    await tick(30);
    expect(h.watch.connects).toBeGreaterThan(2);
    expect(h.native.periodicWake).toHaveLength(armed);
    await h.manager.disconnect("watch");
  });

  test("buds that are down get the slow alarm, and an up watch's sync interval wins", async () => {
    const h = await connected();
    expect(RECONNECT_WAKE_MS.buds).toBeGreaterThan(PERIODIC_SYNC_MS);
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    h.buds.phase = "connecting";
    h.buds.connect = async () => {
      throw new Error("in the case");
    };
    h.buds.emit("phase", "disconnected");
    expect(h.native.periodicWake.at(-1)).toBe(PERIODIC_SYNC_MS);
    await h.manager.disconnect("watch");
    expect(h.native.periodicWake.at(-1)).toBe(RECONNECT_WAKE_MS.buds);
    await h.manager.disconnect("buds");
    expect(h.native.periodicWake.at(-1)).toBe(null);
  });

  test("with Bluetooth off nothing can connect, so the alarm stops", async () => {
    const h = await connected();
    h.native.fire("bluetoothAdapterState", { state: "off" });
    await tick(1);
    expect(h.native.periodicWake.at(-1)).toBe(null);
  });

  test("a tick retries a device that is down, and keeps the CPU up for the attempt", async () => {
    const h = await connected();
    drop(h);
    await h.manager.disconnect("watch");
    h.manager.reconnect("watch");
    await tick(1);
    const before = h.watch.connects;
    longAgo(h, "watch");
    h.watch.failConnect = false;
    h.native.wakeLock.length = 0;
    h.native.fire("periodicTick", undefined);
    expect(h.watch.connects).toBe(before + 1);
    expect(typeof h.native.wakeLock[0]).toBe("number");
    await tick(5);
    expect(h.native.wakeLock.at(-1)).toBe("release");
  });

  test("a tick right after an attempt does not start another", async () => {
    const h = await connected();
    drop(h);
    await tick(8);
    const before = h.watch.connects;
    h.native.fire("periodicTick", undefined);
    expect(h.watch.connects).toBe(before);
    await h.manager.disconnect("watch");
  });

  test("a drop holds the CPU for the first retry", async () => {
    const h = await connected();
    h.native.wakeLock.length = 0;
    h.watch.setState("disconnected");
    expect(typeof h.native.wakeLock[0]).toBe("number");
  });

  test("a user disconnect holds nothing", async () => {
    const h = await connected();
    h.native.wakeLock.length = 0;
    await h.manager.disconnect("watch");
    expect(h.native.wakeLock.filter((entry) => entry !== "release")).toEqual([]);
  });

  test("a tick with nothing to do hands the wake lock straight back", async () => {
    const h = await connected();
    h.native.wakeLock.length = 0;
    h.native.fire("periodicTick", undefined);
    expect(h.native.wakeLock).toEqual(["release"]);
  });

  test("a tick during a sync leaves the sync's wake lock alone", async () => {
    const h = await connected();
    let finish = () => {};
    h.watch.syncSleep = () =>
      new Promise((resolve) => {
        finish = () => resolve({ rows: [], sessions: [], nextCursor: 901 });
      });
    const sync = h.manager.syncNow();
    await tick(1);
    h.native.wakeLock.length = 0;
    h.native.fire("periodicTick", undefined);
    expect(h.native.wakeLock).toHaveLength(1);
    expect(h.native.wakeLock[0]).not.toBe("release");
    finish();
    await sync;
    expect(h.native.wakeLock.at(-1)).toBe("release");
  });

  test("a service that restarts gets its alarm back", async () => {
    const h = await connected();
    h.native.periodicWake.length = 0;
    h.native.fire("serviceState", { running: false, error: null });
    h.native.fire("serviceState", { running: true, error: null });
    expect(h.native.periodicWake).toEqual([PERIODIC_SYNC_MS]);
  });

  test("a tick syncs only when no sync ran within the interval", async () => {
    const h = await connected();
    let syncs = 0;
    const real = h.manager.syncNow.bind(h.manager);
    h.manager.syncNow = () => {
      syncs++;
      return real();
    };
    h.native.fire("periodicTick", undefined);
    expect(syncs).toBe(0);
    (h.manager as unknown as { lastSync: number }).lastSync = Date.now() - PERIODIC_SYNC_MS;
    h.native.fire("periodicTick", undefined);
    expect(syncs).toBe(1);
  });
});

describe("native signs that a device is back", () => {
  const down = async () => {
    const h = await harness({ watchClassicMac: "WC:WC" });
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    h.watch.failConnect = true;
    h.watch.setState("disconnected");
    await tick(1);
    h.buds.phase = "disconnected";
    h.buds.emit("phase", "disconnected");
    await tick(1);
    let budsConnects = 0;
    h.buds.connect = async () => {
      budsConnects++;
      throw new Error("not yet");
    };
    return { h, budsConnects: () => budsConnects };
  };
  const stop = async (h: Harness) => {
    await h.manager.disconnect("watch");
    await h.manager.disconnect("buds");
  };

  test("buds adverts nudge the buds", async () => {
    const { h, budsConnects } = await down();
    h.native.fire("budsNearby", undefined);
    expect(budsConnects()).toBe(1);
    await stop(h);
  });

  test("a link on either address of a device nudges that device only", async () => {
    const { h, budsConnects } = await down();
    const before = h.watch.connects;
    h.native.fire("bluetoothLinkUp", { address: "WC:WC" });
    expect(h.watch.connects).toBe(before + 1);
    expect(budsConnects()).toBe(0);
    h.native.fire("bluetoothLinkUp", { address: "CC:CC" });
    expect(budsConnects()).toBe(1);
    expect(h.watch.connects).toBe(before + 1);
    await stop(h);
  });

  test("some other device's link is ignored", async () => {
    const { h, budsConnects } = await down();
    const before = h.watch.connects;
    h.native.fire("bluetoothLinkUp", { address: "00:00" });
    expect(h.watch.connects).toBe(before);
    expect(budsConnects()).toBe(0);
    await stop(h);
  });
});

describe("the phone's clock or zone changes", () => {
  const started = async () => {
    const h = await harness();
    await h.manager.start();
    return h;
  };
  const bound = async () => {
    const h = await started();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    h.watch.sent = [];
    return h;
  };
  const settled = () => tick(TIME_DEBOUNCE + 20);

  test("a burst sends the time once, and only after it settles", async () => {
    const h = await bound();
    h.native.fire("timeChanged", undefined);
    h.native.fire("timeChanged", undefined);
    expect(h.watch.sent).toEqual([]);
    await tick(1);
    h.native.fire("timeChanged", undefined);
    await settled();
    expect(h.watch.sent.filter((sent) => sent === "time")).toHaveLength(1);
  });

  test("the time reaches the watch before the totals are read", async () => {
    const h = await bound();
    h.native.fire("timeChanged", undefined);
    await settled();
    const sent = h.watch.sent;
    expect(sent.indexOf("time")).toBeGreaterThanOrEqual(0);
    expect(sent.indexOf("summary")).toBeGreaterThan(sent.indexOf("time"));
  });

  test("a sync already running does not stand in for the one after the time", async () => {
    const h = await bound();
    let finish = () => {};
    const blocked = new Promise<void>((resolve) => (finish = resolve));
    const read = h.watch.getMotionSummaryData.bind(h.watch);
    h.watch.getMotionSummaryData = async () => {
      h.watch.getMotionSummaryData = read;
      await blocked;
      return read();
    };
    const running = h.manager.syncNow();
    h.native.fire("timeChanged", undefined);
    await settled();
    expect(h.watch.sent).toEqual(["time"]);
    finish();
    await running;
    await settled();
    expect(h.watch.sent.filter((sent) => sent === "summary")).toHaveLength(2);
    expect(h.watch.sent.indexOf("summary", 2)).toBeGreaterThan(0);
  });

  test("a clock set backwards does not hold the next sync back", async () => {
    const h = await bound();
    const manager = h.manager as unknown as { lastSync: number; lastWeatherPush: number };
    manager.lastSync = Date.now() + 86_400_000;
    manager.lastWeatherPush = Date.now() + 86_400_000;
    h.watch.failTime = true;
    h.native.fire("timeChanged", undefined);
    await settled();
    h.watch.failTime = false;
    h.manager.onForeground();
    await tick(5);
    expect(h.watch.sent).toContain("summary");
    expect(manager.lastWeatherPush).toBe(Number.NEGATIVE_INFINITY);
  });

  test("without a ready watch nothing is sent, and the session sets the time itself", async () => {
    const h = await bound();
    h.watch.state = "disconnected";
    h.native.fire("timeChanged", undefined);
    await settled();
    expect(h.watch.sent).toEqual([]);
  });

  test("with no watch bound the event is harmless", async () => {
    const h = await started();
    h.native.fire("timeChanged", undefined);
    await settled();
    expect(useDeviceStore.getState().clockChanges).toBe(1);
  });

  test("a failed time sync stays quiet, and the next change tries again", async () => {
    const h = await bound();
    h.watch.failTime = true;
    h.native.fire("timeChanged", undefined);
    await settled();
    expect(h.watch.sent).toEqual([]);
    h.watch.failTime = false;
    h.native.fire("timeChanged", undefined);
    await settled();
    expect(h.watch.sent).toContain("time");
  });

  test("screens hear of it at once, whatever the watch is doing", async () => {
    const h = await bound();
    h.native.fire("timeChanged", undefined);
    expect(useDeviceStore.getState().clockChanges).toBe(1);
    expect(h.watch.sent).toEqual([]);
  });

  test("the summary keeps the day it was read on", async () => {
    const h = await bound();
    await h.manager.syncNow();
    expect(useWatchStore.getState().summaryDay).toBe("20260101");
    // The zone moved past midnight: the same timestamp now reads as the next day.
    h.day = "20260102";
    expect(useWatchStore.getState().summaryDay).toBe("20260101");
    h.native.fire("timeChanged", undefined);
    await settled();
    expect(useWatchStore.getState().summaryDay).toBe("20260102");
  });

  test("the notification drops steps from before the zone moved the day", async () => {
    const h = await bound();
    await h.manager.syncNow();
    h.watch.failTime = true;
    h.day = "20260102";
    h.native.log.length = 0;
    h.native.fire("timeChanged", undefined);
    await settled();
    const last = h.native.log.filter((e) => Array.isArray(e) && e[0] === "status").at(-1) as
      | [string, DeviceStatus]
      | undefined;
    expect(last?.[1].watch?.steps).toBeUndefined();
  });
});

test("before boot read the database, the service and stored device are left alone", async () => {
  const h = await harness();
  const log = h.native.log;
  useDeviceStore.setState({ loaded: false });
  await h.manager.updateService();
  expect(log).toEqual([]);
});

test("the EQ only writes settings when the base gain moved", async () => {
  const h = await harness();
  let writes = 0;
  const seen = h.settings;
  await h.manager.start();
  await h.manager.bindBuds(foundBuds);
  await tick(5);
  const update = (h.manager as unknown as { deps: { updateSettings(c: object): void } }).deps;
  const original = update.updateSettings;
  update.updateSettings = (c) => {
    writes++;
    original(c);
  };
  h.buds.emit("eq", {});
  h.buds.emit("eq", {});
  h.buds.emit("eq", {});
  expect(writes).toBe(1);
  expect(seen.budsBaseMasterGainDb).toBe(-6);
});

test("the client and the store get the same server panel", async () => {
  const h = await harness();
  let handed: unknown = null;
  (h.buds as unknown as { setPanel(p: unknown): void }).setPanel = (p) => {
    handed = p;
  };
  await h.manager.start();
  await h.manager.bindBuds(foundBuds);
  await tick(5);
  h.buds.emit("firmware", {});
  await tick(5);
  expect(handed).toBe(useBudsStore.getState().panel);
});

test("a drop during a connect attempt is retried", async () => {
  let up = false;
  let attempts = 0;
  const supervisor = new ConnectionSupervisor({
    connect: async () => {
      attempts++;
      if (attempts === 2) up = true;
    },
    isUp: () => up,
    canTry: () => true,
    onFailure: () => {},
    onRetry: () => {},
    now: Date.now,
    delays: [1],
  });
  supervisor.enable();
  await tick(10);
  expect(attempts).toBe(2);
  supervisor.disable();
});

test("each attempt says what started it", async () => {
  const reasons: (string | undefined)[] = [];
  let now = 1_000;
  const supervisor = new ConnectionSupervisor({
    connect: async () => {
      throw new Error("away");
    },
    isUp: () => false,
    canTry: () => true,
    onFailure: () => {},
    onRetry: () => {},
    onAttempt: (active, reason) => {
      if (active) reasons.push(reason);
    },
    now: () => now,
    delays: [1],
    timerRetries: 1,
  });
  supervisor.enable();
  await tick(10);
  supervisor.nudge("advert");
  await tick(10);
  now += 500;
  supervisor.retryIfDue(500);
  await tick(1);
  supervisor.disable();
  expect(reasons).toEqual(["start", "retry 1 after 0 s", "advert", "retry 1 after 0 s", "alarm"]);
});

describe("timerRetries", () => {
  const limited = (timerRetries?: number) => {
    const state = { attempts: 0, now: 1_000 };
    const supervisor = new ConnectionSupervisor({
      connect: async () => {
        state.attempts++;
        throw new Error("in the case");
      },
      isUp: () => false,
      canTry: () => true,
      onFailure: () => {},
      onRetry: () => {},
      now: () => state.now,
      delays: [1],
      ...(timerRetries === undefined ? {} : { timerRetries }),
    });
    return { state, supervisor };
  };

  test("stop after the burst, and leave the device seeking", async () => {
    const { state, supervisor } = limited(2);
    supervisor.enable();
    await tick(30);
    expect(state.attempts).toBe(3);
    expect(supervisor.seeking).toBe(true);
    supervisor.disable();
  });

  test("start a new burst on a nudge", async () => {
    const { state, supervisor } = limited(1);
    supervisor.enable();
    await tick(20);
    expect(state.attempts).toBe(2);
    supervisor.nudge();
    await tick(20);
    expect(state.attempts).toBe(4);
    supervisor.disable();
  });

  test("still let the alarm try", async () => {
    const { state, supervisor } = limited(0);
    supervisor.enable();
    await tick(10);
    expect(state.attempts).toBe(1);
    state.now += 500;
    supervisor.retryIfDue(500);
    await tick(10);
    expect(state.attempts).toBe(2);
    supervisor.disable();
  });

  test("never run out when left unset", async () => {
    const { state, supervisor } = limited();
    supervisor.enable();
    await tick(40);
    expect(state.attempts).toBeGreaterThan(5);
    supervisor.disable();
  });
});

describe("retryIfDue", () => {
  const counting = () => {
    const state = { attempts: 0, now: 1_000, active: [] as boolean[] };
    const supervisor = new ConnectionSupervisor({
      connect: async () => {
        state.attempts++;
        throw new Error("away");
      },
      isUp: () => false,
      canTry: () => true,
      onFailure: () => {},
      onRetry: () => {},
      onAttempt: (active) => state.active.push(active),
      now: () => state.now,
      delays: [100_000, 200_000],
    });
    return { state, supervisor };
  };

  test("waits out the gap, and reports the attempt's start and end", async () => {
    const { state, supervisor } = counting();
    supervisor.enable();
    await tick(1);
    expect(state.attempts).toBe(1);
    supervisor.retryIfDue(500);
    expect(state.attempts).toBe(1);
    state.now += 500;
    supervisor.retryIfDue(500);
    expect(state.attempts).toBe(2);
    await tick(1);
    expect(state.active).toEqual([true, false, true, false]);
    supervisor.disable();
  });

  test("keeps the backoff, unlike a nudge", async () => {
    const { state, supervisor } = counting();
    const retries: (number | null)[] = [];
    const options = (supervisor as unknown as { options: { onRetry(at: number | null): void } })
      .options;
    options.onRetry = (at) => void retries.push(at);
    supervisor.enable();
    await tick(1);
    state.now += 500;
    supervisor.retryIfDue(500);
    await tick(1);
    expect(retries.at(-1)).toBe(state.now + 200_000);
    supervisor.disable();
  });

  test("does nothing for a device nobody wants", () => {
    const { state, supervisor } = counting();
    supervisor.retryIfDue(0);
    expect(state.attempts).toBe(0);
  });

  test("an abandoned attempt reports its end once", async () => {
    const active: boolean[] = [];
    let fail: (error: Error) => void = () => {};
    const supervisor = new ConnectionSupervisor({
      connect: () => new Promise<void>((_, reject) => (fail = reject)),
      isUp: () => false,
      canTry: () => true,
      onFailure: () => {},
      onRetry: () => {},
      onAttempt: (value) => active.push(value),
      now: () => 0,
      delays: [100_000],
    });
    supervisor.enable();
    supervisor.disable();
    fail(new Error("late"));
    await tick(1);
    expect(active).toEqual([true, false]);
  });
});

test("a background start is retried on a capped backoff until it succeeds", async () => {
  const waits: number[] = [];
  const failures: unknown[] = [];
  let runs = 0;
  await retryUntilDone(
    async () => {
      runs++;
      if (runs < 4) throw new Error("database busy");
    },
    {
      delays: [1, 2],
      wait: async (ms) => void waits.push(ms),
      onFailure: (error) => failures.push(error),
    },
  );
  expect(runs).toBe(4);
  expect(waits).toEqual([1, 2, 2]);
  expect(failures).toHaveLength(3);
});

describe("a connect that hangs", () => {
  const hanging = (overrides: { deadlineMs?: number } = {}) => {
    const state = { attempts: 0, failures: [] as unknown[], hang: true };
    const supervisor = new ConnectionSupervisor({
      connect: () => {
        state.attempts++;
        return state.hang ? new Promise<void>(() => {}) : Promise.resolve();
      },
      isUp: () => false,
      canTry: () => true,
      onFailure: (error) => state.failures.push(error),
      onRetry: () => {},
      now: Date.now,
      delays: [1],
      ...overrides,
    });
    return { state, supervisor };
  };

  test("is given up on at the deadline and retried", async () => {
    const { state, supervisor } = hanging({ deadlineMs: 5 });
    supervisor.enable();
    await tick(30);
    expect(state.failures[0]).toBeInstanceOf(ConnectDeadlineError);
    expect(state.attempts).toBeGreaterThan(1);
    supervisor.disable();
  });

  test("can't block the next attempt once Bluetooth went off", async () => {
    const { state, supervisor } = hanging();
    supervisor.enable();
    supervisor.nudge();
    expect(state.attempts).toBe(1);
    supervisor.abort();
    state.hang = false;
    supervisor.nudge();
    expect(state.attempts).toBe(2);
    supervisor.disable();
  });
});

describe("ready monitor", () => {
  test("follows bind and unbind, and carries the setting", async () => {
    const h = await harness({ budsReadyNotify: false });
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    expect(h.native.readyConfig.at(-1)).toEqual({
      enabled: false,
      address: "BB",
      classicMac: "CC:CC",
    });
    await h.manager.unbind("buds");
    await tick(5);
    expect(h.native.readyConfig.at(-1)).toMatchObject({ address: null, classicMac: null });
  });

  test("native code hears the link state, so nothing fires while connected", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    expect(h.native.linkUp.at(-1)).toBe(true);
    await h.buds.disconnect();
    expect(h.native.linkUp.at(-1)).toBe(false);
  });
});

test("the ongoing notification only updates when its status changes", async () => {
  const h = await harness();
  await h.manager.start();
  await h.manager.bindWatch(foundWatch);
  await tick(5);
  const statuses = () => h.native.log.filter((e) => Array.isArray(e) && e[0] === "status").length;
  const before = statuses();
  await h.manager.updateService();
  await h.manager.updateService();
  expect(statuses()).toBe(before);
});

describe("notification status", () => {
  const statuses = (h: Harness) =>
    h.native.log
      .filter((e): e is [string, DeviceStatus] => Array.isArray(e) && e[0] === "status")
      .map(([, status]) => status);

  test("a disconnected device keeps the last values from before the restart", async () => {
    const h = await harness();
    h.native.service.stored = {
      watch: {
        name: "GT",
        connection: "connected",
        battery: { percent: 61, charging: true },
        steps: 500,
        stepsDay: "20260101",
        heartRate: 66,
      },
    };
    await h.repos.devices.save({
      kind: "watch",
      deviceId: "WW",
      modelId: 47860,
      name: "GT",
      productName: "QCY Active GT",
      classicMac: null,
      otherMac: null,
      colorIndex: null,
      firmwareVersion: null,
      boundAt: 1,
      lastConnectedAt: null,
      lastBattery: null,
    });
    h.watch.failConnect = true;
    await h.manager.start();
    const started = h.native.log.find((e) => Array.isArray(e) && e[0] === "start") as [
      string,
      DeviceStatus,
    ];
    expect(started[1].watch).toMatchObject({
      connection: "disconnected",
      battery: { percent: 61 },
      steps: 500,
      heartRate: 66,
    });
    expect(started[1].watch?.battery?.charging).toBeUndefined();
  });

  test("an EQ change never touches the notification", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    const before = statuses(h).length;
    h.buds.emit("eq", {});
    h.buds.emit("eq", {});
    await tick(5);
    expect(statuses(h)).toHaveLength(before);
  });

  test("the ANC button takes the screens' path with the panel's command", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    h.native.fire("notificationAction", { action: "anc", mode: "transparency" });
    const anc = useBudsStore.getState().panel.anc!;
    expect(h.anc).toEqual([anc.modes.find((m) => m.key === "transparency")!.defaultCmd]);
  });

  test("a button with its device gone does nothing", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    await h.buds.disconnect();
    h.native.fire("notificationAction", { action: "anc", mode: "normal" });
    h.native.fire("notificationAction", { action: "sync" });
    await tick(5);
    expect(h.anc).toEqual([]);
    expect(useDeviceStore.getState().syncing).toBe(false);
  });

  test("the sync button runs a sync", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    const before = useDeviceStore.getState().lastSyncAt;
    await tick(2);
    h.native.fire("notificationAction", { action: "sync" });
    await tick(5);
    expect(useDeviceStore.getState().lastSyncAt).toBeGreaterThan(before!);
  });
});

describe("state that must not stick", () => {
  test("a drop while the first bind is saving is not painted over with connected", async () => {
    const h = await harness();
    await h.manager.start();
    let finishSave = () => {};
    const { save } = h.repos.devices;
    h.repos.devices.save = async (device) => {
      await new Promise<void>((resolve) => (finishSave = resolve));
      await save.call(h.repos.devices, device);
    };
    const binding = h.manager.bindWatch(foundWatch);
    await tick(1);
    h.watch.setState("disconnected");
    const connects = h.watch.connects;
    finishSave();
    await binding;
    await tick(1);
    expect(h.watch.connects).toBe(connects + 1);
    expect(useDeviceStore.getState().watch.phase).toBe("connected");
  });

  test("isUp asks the client, not the store", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    // The store still says connected, as it would after a lost state event.
    h.watch.state = "disconnected";
    const connects = h.watch.connects;
    h.manager.onForeground();
    await tick(1);
    expect(h.watch.connects).toBe(connects + 1);
  });

  test("unbind waits for a running sync, so its cursors cannot outlive the watch", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    let finishFitness = () => {};
    const { syncFitness } = h.watch;
    h.watch.syncFitness = async () => {
      await new Promise<void>((resolve) => (finishFitness = resolve));
      return syncFitness.call(h.watch);
    };
    const syncing = h.manager.syncNow();
    await tick(1);
    const unbinding = h.manager.unbind("watch");
    await tick(1);
    finishFitness();
    await Promise.all([syncing, unbinding]);
    expect(await h.repos.devices.cursors()).toEqual({
      fitness: null,
      sleep: null,
      stress: null,
    });
  });

  test("a lost adapter event is noticed on foreground", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    h.watch.setState("disconnected");
    useDeviceStore.setState({ bluetooth: "off" });
    const connects = h.watch.connects;
    h.manager.onForeground();
    await tick(2);
    expect(useDeviceStore.getState().bluetooth).toBe("on");
    expect(h.watch.connects).toBeGreaterThan(connects);
  });

  test("the adapter going off unnoticed resets the sessions on foreground", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    h.native.native.classicBluetooth.getAdapterState = () => "off";
    h.manager.onForeground();
    await tick(1);
    expect(useDeviceStore.getState().bluetooth).toBe("off");
    expect(h.watch.disposed).toBe(true);
    expect(useDeviceStore.getState().watch.phase).toBe("disconnected");
  });

  test("a sync that times out makes the watch prove it is alive", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindWatch(foundWatch);
    await tick(5);
    h.watch.getMotionSummaryData = async () => {
      throw new WatchTimeoutError("summary");
    };
    await h.manager.syncNow();
    expect(h.watch.alive).toBe(1);
  });

  test("an adapter reset goes through dispose for the buds too, and stops their periodic state", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    h.native.fire("bluetoothAdapterState", { state: "off" });
    await tick(1);
    expect(h.buds.disposed).toBe(true);
    expect(h.native.linkUp.at(-1)).toBe(false);
  });
});

describe("supervisor edge cases", () => {
  const options = (connect: () => Promise<void>) => ({
    connect,
    isUp: () => false,
    canTry: () => true,
    failures: [] as unknown[],
    onFailure(error: unknown) {
      this.failures.push(error);
    },
    onRetry() {},
    now: () => 0,
    delays: [10_000],
  });

  test("disable abandons the attempt: a late failure is nobody's", async () => {
    let fail: (error: Error) => void = () => {};
    const o = options(() => new Promise<void>((_, reject) => (fail = reject)));
    const supervisor = new ConnectionSupervisor(o);
    supervisor.enable();
    supervisor.disable();
    fail(new Error("late"));
    await tick(1);
    expect(o.failures).toEqual([]);
  });

  test("enable right after disable starts a fresh attempt", async () => {
    let attempts = 0;
    const o = options(() => {
      attempts++;
      return new Promise<void>(() => {});
    });
    const supervisor = new ConnectionSupervisor(o);
    supervisor.enable();
    supervisor.disable();
    supervisor.enable();
    expect(attempts).toBe(2);
    supervisor.abort();
  });
});

describe("boot retried", () => {
  test("a failure after subscribing does not subscribe twice", async () => {
    const h = await harness();
    const { native } = h.native;
    const counts = new Map<string, number>();
    const { addListener } = native;
    native.addListener = ((event: string, listener: never) => {
      counts.set(event, (counts.get(event) ?? 0) + 1);
      return (addListener as (e: string, l: never) => { remove(): void })(event, listener);
    }) as typeof native.addListener;
    const { getStatus } = native.foregroundService;
    native.foregroundService.getStatus = () => {
      native.foregroundService.getStatus = getStatus;
      throw new Error("native not ready");
    };
    await expect(h.manager.start()).rejects.toThrow("native not ready");
    await h.manager.start();
    expect([...counts.values()].every((count) => count === 1)).toBe(true);
    expect(counts.get("bluetoothAdapterState")).toBe(1);
  });
});

describe("updateBudsDetails", () => {
  test("keeps what was written meanwhile, and both of two overlapping edits", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    const { get } = h.repos.devices;
    h.repos.devices.get = async (kind) => {
      const row = await get.call(h.repos.devices, kind);
      await h.repos.devices.update("buds", { lastBattery: 11 });
      return row;
    };
    await Promise.all([
      h.manager.updateBudsDetails({ name: "Mine" }),
      h.manager.updateBudsDetails({ colorIndex: 3 }),
    ]);
    h.repos.devices.get = get;
    expect(await h.repos.devices.get("buds")).toMatchObject({
      name: "Mine",
      colorIndex: 3,
      lastBattery: 11,
    });
    expect(useDeviceStore.getState().buds.bound).toMatchObject({ name: "Mine", colorIndex: 3 });
  });

  test("an edit that lands after unbind does not bring the device back", async () => {
    const h = await harness();
    await h.manager.start();
    await h.manager.bindBuds(foundBuds);
    await tick(5);
    const editing = h.manager.updateBudsDetails({ name: "Mine" });
    await h.manager.unbind("buds");
    await editing;
    expect(await h.repos.devices.get("buds")).toBeNull();
    expect(useDeviceStore.getState().buds.bound).toBeNull();
  });
});
