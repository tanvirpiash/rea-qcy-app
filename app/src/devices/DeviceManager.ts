/**
 * Owns the two device sessions: scan, bind, one ConnectionSupervisor per device, history sync and
 * the foreground service. It reacts to client events and writes stores; screens read stores and
 * talk to `deviceManager.watch` / `.buds`.
 *
 * Sync runs when a session comes up, when the watch reports new data, when the app returns to the
 * foreground, on pull to refresh, and on a slow native alarm while the watch is connected, for data
 * the watch never announced. JS timers stop while the CPU sleeps, so that alarm is native and
 * wakes the phone for a tick. The same alarm runs, faster, while a wanted device is down, because
 * nothing else would retry until the screen came on. Everything else is event-driven. Watch
 * settings flow through `reconcile`.
 */

import type {
  AdapterState,
  DeviceStatus,
  NotificationAction,
} from "../../modules/qcy-native/types";
import { describeBleError } from "../ble/describeError";
import type { BleCentral, GattLink, ScanResult, WireLog } from "../ble/types";
import type { WatchWeather } from "../cloud/weather";
import type { BoundDevice, DeviceKind, Repositories } from "../db/repositories";
import type { HeartRateSample } from "../db/repositories/health";
import { withDeadline } from "../lib/deadline";
import {
  BUDS_MODEL_ID,
  type BudsAdvert,
  BudsClient,
  type BudsClientOptions,
  parseBudsAncScan,
} from "../protocols/buds";
import type { PanelModel } from "../protocols/buds/panel";
import {
  type BatteryInfo,
  type LiveMinute,
  parseWatchAdvert,
  WATCH_MODEL_ID,
  WatchClient,
  type WatchClientOptions,
  type WatchConnectionState,
  WATCH_LANGUAGE,
  WatchTimeoutError,
} from "../protocols/watch";
import { useBudsStore } from "../store/buds";
import { type DevicePhase, type FoundDevice, patchSlot, useDeviceStore } from "../store/device";
import type { UserProfileState } from "../store/profileModel";
import type { AppSettings } from "../store/settingsModel";
import { useWatchStore } from "../store/watch";
import {
  ancCommand,
  buildDeviceStatus,
  type BudsInputs,
  StatusThrottle,
  type WatchInputs,
  withLastKnown,
} from "./deviceStatus";
import type { NativeBridge } from "./nativeBridge";
import { PhoneBridge } from "./phoneBridge";
import { ATTEMPT_DEADLINE_MS, ConnectDeadlineError, ConnectionSupervisor } from "./supervisor";
import { describeWatchEvent } from "./eventContext";
import { LiveSteps } from "./liveSteps";
import { syncWatchHistory } from "./sync";
import { WakeLocks } from "./wakeLocks";
import {
  adoptWatchValues,
  type AppliedConfig,
  type DesiredInputs,
  readWatchConfig,
  reconcile,
  subscribeWatchSettings,
} from "./watchConfig";

const SYNC_DEBOUNCE_MS = 30_000;
/**
 * Switching apps during a bind synced nine times in ten minutes (2026-11-03 log). Pull to refresh
 * still syncs at once.
 */
const FOREGROUND_SYNC_GAP_MS = 2 * 60_000;
const ADAPTER_SETTLE_MS = 1_500;
const SYNC_WAKE_LOCK_MS = 3 * 60_000;
/** Often enough that Today is never far behind, rare enough to leave the radio and CPU alone. */
export const PERIODIC_SYNC_MS = 20 * 60_000;
/**
 * How often the alarm retries a device that is down. Doze allows about one such alarm per 9 minutes
 * anyway. Worn all day, a watch that is down is the exception and costs a short connect attempt on
 * each. Buds are down whenever they are in the case, so they wait far longer: adverts and classic
 * audio coming up are what reconnect them, and this only catches what those miss.
 */
export const RECONNECT_WAKE_MS: Record<DeviceKind, number> = {
  watch: 10 * 60_000,
  buds: 30 * 60_000,
};
/**
 * Buds in the case are out of reach for hours, and the wire log of 2026-11-03 shows 76 blind
 * attempts in a row failing while every reconnect came from an advert, classic audio, a link or the
 * app opening. So after a drop only a short burst covers a role switch or a step out of range, and
 * then they wait for those signals or the alarm. The watch is worn, and keeps retrying.
 */
export const TIMER_RETRIES: Record<DeviceKind, number | undefined> = {
  watch: undefined,
  buds: 3,
};
/** Alarms are inexact. Anything this close to its interval counts as due. */
const ALARM_SLACK_MS = 60_000;
const WEATHER_MIN_INTERVAL_MS = 5 * 60_000;
/** The watch asks again within seconds (two requests 3 s apart in the 2026-11-03 log). */
const WEATHER_REQUEST_GAP_MS = 60_000;
/** One change can send both time broadcasts, and setting the clock by hand sends several. */
const TIME_CHANGE_DEBOUNCE_MS = 2_000;
const STALE_SCAN_MS = 15_000;
/** Commands fail fast once the client is disposed, so this only covers the database writes. */
const UNBIND_DRAIN_MS = 5_000;
const APPLIED_CONFIG_KEY = "watch.appliedConfig";

export class AlreadyBoundError extends Error {
  constructor(kind: DeviceKind) {
    super(`A ${kind} is already bound`);
    this.name = "AlreadyBoundError";
  }
}

export interface DeviceManagerDeps {
  central: BleCentral;
  wireLog: WireLog;
  repos: Pick<Repositories, "devices" | "health" | "notificationApps" | "settings">;
  native: NativeBridge;
  settings(): AppSettings;
  updateSettings(changes: Partial<AppSettings>): void;
  profile(): UserProfileState;
  /** Payload for the current location. Null when location or the network is unavailable. */
  weather(fahrenheit: boolean, force: boolean): Promise<WatchWeather | null>;
  /** The control panel for a firmware version: the server's, else the bundled capture. */
  budsPanel(firmwareVersion: string): Promise<PanelModel>;
  /** The screens' ANC path: optimistic, reconciled, and it keeps every control showing the same. */
  setAnc(composite: number): void;
  /** Sends a cycle change held back while the watch was away. It stays pending on failure. */
  flushCycle(): Promise<void>;
  calendarOf(epochSeconds: number): string;
  now?(): number;
  /** Overrides the notification's update throttle. */
  statusMinGapMs?: number;
  backoffDelays?: readonly number[];
  adapterSettleMs?: number;
  timeChangeDebounceMs?: number;
  createWatch?(link: GattLink, options: WatchClientOptions): WatchClient;
  createBuds?(link: GattLink, options: BudsClientOptions): BudsClient;
}

const WATCH_PHASE: Record<WatchConnectionState, DevicePhase> = {
  disconnected: "disconnected",
  connecting: "connecting",
  pairing: "connecting",
  "awaiting-confirm": "awaitingConfirm",
  restarting: "restarting",
  ready: "connected",
};

const DEVICE_KINDS: readonly DeviceKind[] = ["watch", "buds"];

const lowestBudBattery = (state: Pick<BudsAdvert, "left" | "right"> | null): number | null => {
  if (!state) return null;
  const values = [state.left, state.right].filter((b) => b.available).map((b) => b.percent);
  return values.length > 0 ? Math.min(...values) : null;
};

export class DeviceManager {
  private readonly now: () => number;
  private readonly createWatch: NonNullable<DeviceManagerDeps["createWatch"]>;
  private readonly createBuds: NonNullable<DeviceManagerDeps["createBuds"]>;
  private readonly phone: PhoneBridge;
  private readonly wake: WakeLocks;
  /** One per device: from a drop or the start of an attempt, until that attempt ends. */
  private readonly retryLocks: Partial<Record<DeviceKind, () => void>> = {};
  /** Undefined until sent: native may hold an alarm from before a JS reload. */
  private armedWakeMs: number | null | undefined = undefined;
  private readonly supervisors: Record<DeviceKind, ConnectionSupervisor>;
  private watchClient: WatchClient | null = null;
  private budsClient: BudsClient | null = null;
  private booted: Promise<void> | null = null;
  private subscribed = false;
  private syncing: Promise<void> | null = null;
  private reconciling: Promise<void> | null = null;
  private reconcileAgain = false;
  /** Read the watch's settings at the next reconcile. Set once per session. */
  private readBackDue = false;
  /** Pushed by the watch, waiting to be adopted inside the reconcile single flight. */
  private watchChanges: Partial<AppSettings> = {};
  /** Reads this firmware does not answer. Kept for the process. */
  private readonly unansweredReads = new Set<string>();
  private lastSync = Number.NEGATIVE_INFINITY;
  private readonly statusThrottle: StatusThrottle;
  /** Fills the gaps of a disconnected device, seeded from the native copy at boot. */
  private lastStatus: DeviceStatus | null = null;
  /** From the database, for values no client has reported in this run. */
  private storedSteps: { day: string; steps: number } | null = null;
  private storedHeartRate: HeartRateSample | null = null;
  private lastWeatherPush = Number.NEGATIVE_INFINITY;
  private weatherPushing: Promise<void> | null = null;
  private readonly liveSteps = new LiveSteps();
  /** For the context logged with a watch event: see `describeWatchEvent`. */
  private lastMovementAt: number | null = null;
  private lastForegroundAt: number | null = null;
  /** The last push failed, so the network coming back or the next alarm tries again. */
  private weatherFailed = false;
  private timeChangeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Held from bind until the session is up, so the row exists before anything reads it. */
  private pendingBind: BoundDevice | null = null;
  private watchSaved: Promise<void> = Promise.resolve();

  constructor(private readonly deps: DeviceManagerDeps) {
    this.now = deps.now ?? Date.now;
    this.createWatch = deps.createWatch ?? ((link, options) => new WatchClient(link, options));
    this.createBuds = deps.createBuds ?? ((link, options) => new BudsClient(link, options));
    const { foregroundService } = deps.native;
    this.wake = new WakeLocks({
      now: this.now,
      hold: (ms) => this.quietly(foregroundService.holdWakeLock(ms), "watch", "wake lock"),
      release: () => this.quietly(foregroundService.releaseWakeLock(), "watch", "wake lock"),
    });
    this.phone = new PhoneBridge({
      native: deps.native,
      wake: this.wake,
      apps: deps.repos.notificationApps,
      watch: () => this.watch,
      settings: deps.settings,
      note: (text) => this.note("watch", text),
    });
    this.supervisors = { watch: this.supervise("watch"), buds: this.supervise("buds") };
    this.statusThrottle = new StatusThrottle({
      now: this.now,
      minGapMs: deps.statusMinGapMs,
      send: (status) =>
        this.quietly(deps.native.foregroundService.setStatus(status), "watch", "status update"),
    });
  }

  private supervise(kind: DeviceKind): ConnectionSupervisor {
    return new ConnectionSupervisor({
      connect: () => this.openSession(kind),
      // The client, not the store: a store value can outlive the session it described.
      isUp: () => (kind === "watch" ? this.watch !== null : this.buds !== null),
      canTry: () => {
        const state = useDeviceStore.getState();
        return state.bluetooth === "on" && state[kind].bound !== null;
      },
      onFailure: (error) => {
        this.note(kind, `connect failed: ${describeBleError(error)}`);
        if (error instanceof ConnectDeadlineError) this.resetSession(kind);
        else patchSlot(kind, { phase: "disconnected" });
      },
      onRetry: (nextRetryAt) => {
        patchSlot(kind, { nextRetryAt });
        if (!this.supervisors[kind].seeking) this.releaseRetryLock(kind);
        this.updateWakeAlarm();
      },
      onAttempt: (active, reason) => {
        if (active) {
          this.note(kind, `connect attempt: ${reason ?? "unknown"}`);
          this.holdForRetry(kind);
        } else {
          this.releaseRetryLock(kind);
        }
      },
      now: this.now,
      delays: this.deps.backoffDelays,
      timerRetries: TIMER_RETRIES[kind],
    });
  }

  // ---- For screens ----

  /** The client, only while it can take commands. */
  get watch(): WatchClient | null {
    return this.watchClient?.isReady ? this.watchClient : null;
  }

  get buds(): BudsClient | null {
    return this.budsClient?.snapshot().phase === "ready" ? this.budsClient : null;
  }

  // ---- Life cycle ----

  /**
   * Idempotent: runs on every launch and service start, also with devices connected. The first
   * call loads state and subscribes, later ones only nudge whatever is not connected.
   */
  start(): Promise<void> {
    this.booted ??= this.boot().catch((error: unknown) => {
      this.booted = null;
      throw error;
    });
    return this.booted.then(() => {
      this.refreshAdapterState();
      this.nudgeAll("app start");
    });
  }

  private async boot(): Promise<void> {
    // Once per process: a new one after a crash or the system killing the app shows up here.
    this.note("watch", "process start");
    const devices = await this.deps.repos.devices.list();
    // Stores are filled before `loaded`: updateService treats a loaded empty slot as "unbound".
    for (const device of devices) {
      patchSlot(device.kind, { bound: device, phase: "disconnected", battery: device.lastBattery });
    }
    useDeviceStore.setState({
      loaded: true,
      bluetooth: this.deps.native.classicBluetooth.getAdapterState(),
    });
    await this.phone.applyNotificationFilter();
    // Once per process: a retried boot must not subscribe everything again.
    if (!this.subscribed) {
      this.subscribed = true;
      this.phone.start();
      this.subscribeConnectivity();
    }
    this.lastStatus = this.deps.native.foregroundService.getStatus();
    await this.refreshStoredStatus();
    await this.updateService();
    this.requestReadyMonitorUpdate();
    for (const device of devices) {
      if (device.kind === "buds" && device.firmwareVersion) {
        this.quietly(this.refreshBudsPanel(device.firmwareVersion), "buds", "panel");
      }
      this.supervisors[device.kind].enable();
    }
  }

  /** Call when the app returns to the foreground. */
  onForeground(): void {
    void this.updateService();
    this.note("watch", "app foreground");
    this.lastForegroundAt = this.now();
    this.refreshAdapterState();
    this.nudgeAll("app foreground");
    this.requestSync(FOREGROUND_SYNC_GAP_MS);
  }

  private nudgeAll(reason: string): void {
    this.supervisors.watch.nudge(reason);
    this.supervisors.buds.nudge(reason);
    this.updateWakeAlarm();
  }

  private onAdapterState(state: AdapterState): void {
    // Both links dropping at once with no reconnect after reads as this in a wire log.
    for (const kind of DEVICE_KINDS) this.note(kind, `bluetooth ${state}`);
    useDeviceStore.setState({ bluetooth: state });
    if (state === "on") {
      // Android reports on slightly before GATT is ready, and an attempt that early just fails.
      setTimeout(
        () => this.nudgeAll("bluetooth on"),
        this.deps.adapterSettleMs ?? ADAPTER_SETTLE_MS,
      );
    } else {
      this.stopScan();
      this.supervisors.watch.abort();
      this.supervisors.buds.abort();
      this.resetSession("watch");
      this.resetSession("buds");
      this.updateWakeAlarm();
    }
  }

  /** An event lost while the app slept would otherwise leave `canTry` false, or a dead session. */
  private refreshAdapterState(): void {
    const state = this.deps.native.classicBluetooth.getAdapterState();
    if (state !== useDeviceStore.getState().bluetooth) this.onAdapterState(state);
  }

  private subscribeConnectivity(): void {
    const { addListener } = this.deps.native;
    addListener("bluetoothAdapterState", ({ state }) => this.onAdapterState(state));
    addListener("serviceState", ({ running, error }) => {
      if (running) {
        // A service that stopped took the alarm with it.
        this.armedWakeMs = undefined;
        this.updateWakeAlarm();
      } else if (!error) {
        // A refused start reports an error: retrying now would only be refused again.
        void this.updateService();
      }
    });
    addListener("periodicTick", () => this.onPeriodicTick());
    addListener("notificationAction", (event) => this.onNotificationAction(event));
    addListener("timeChanged", () => this.onTimeChanged());
    addListener("profileConnectionState", (event) => {
      // Classic audio came up, so the earbuds are out of the case and BLE will answer.
      const buds = useDeviceStore.getState().buds.bound;
      if (event.state === "connected" && event.address === buds?.classicMac)
        this.supervisors.buds.nudge("audio link up");
    });
    addListener("budsNearby", () => this.supervisors.buds.nudge("advert"));
    addListener("bluetoothLinkUp", ({ address }) => this.onLinkUp(address));
    addListener("bondStateChanged", (event) => {
      const buds = useDeviceStore.getState().buds.bound;
      if (event.state === "bonded" && buds && event.address === buds.classicMac)
        void this.pairClassic(buds);
    });
  }

  /** Whichever device this was just came into reach. The address may be its classic or BLE side. */
  private onLinkUp(address: string): void {
    const { watch, buds } = useDeviceStore.getState();
    const watchAddresses = [watch.bound?.deviceId, this.deps.settings().watchClassicMac];
    if (watchAddresses.includes(address)) this.supervisors.watch.nudge("link up");
    if ([buds.bound?.deviceId, buds.bound?.classicMac].includes(address)) {
      this.supervisors.buds.nudge("link up");
    }
  }

  private async openSession(kind: DeviceKind): Promise<void> {
    const device = useDeviceStore.getState()[kind].bound;
    if (!device) return;
    if (kind === "watch") await this.ensureWatch(device).connect();
    else await this.ensureBuds(device).connect();
  }

  /**
   * Replaces the session rather than trusting it. With Bluetooth off the stack may never report the
   * drop, which would leave the device showing connected, with nothing able to reconnect it.
   */
  private resetSession(kind: DeviceKind): void {
    // Disposed while still current, so its last "disconnected" runs the normal cleanup.
    const client = kind === "watch" ? this.watchClient : this.budsClient;
    if (client) this.quietly(client.dispose(), kind, "session reset");
    if (kind === "watch") this.watchClient = null;
    else this.budsClient = null;
    if (useDeviceStore.getState()[kind].bound) patchSlot(kind, { phase: "disconnected" });
  }

  /** "Tap to reconnect". */
  reconnect(kind: DeviceKind): void {
    this.supervisors[kind].enable();
  }

  /** User disconnect: stays down until `reconnect`. */
  async disconnect(kind: DeviceKind): Promise<void> {
    this.supervisors[kind].disable();
    if (kind === "watch") await this.watchClient?.disconnect();
    else await this.budsClient?.disconnect();
  }

  /** Details the owner edits locally: the name shown after a rename, and the product colour. */
  async updateBudsDetails(
    changes: Partial<Pick<BoundDevice, "name" | "colorIndex">>,
  ): Promise<void> {
    // Only these columns: rewriting the row would undo what landed meanwhile, or an unbind.
    await this.deps.repos.devices.update("buds", changes);
    const next = await this.deps.repos.devices.get("buds");
    if (!next || !useDeviceStore.getState().buds.bound) return;
    patchSlot("buds", { bound: next });
    this.refreshStatus();
  }

  private note(device: DeviceKind, note: string): void {
    this.deps.wireLog.record({ at: this.now(), device, direction: "event", note });
  }

  /** For work started from an event, where nobody is left to catch a failure. */
  private quietly(work: Promise<unknown>, device: DeviceKind, what: string): void {
    work.catch((error: unknown) => this.note(device, `${what} failed: ${String(error)}`));
  }

  // ---- Scan ----

  /** Only 47860 and 32882 reach `found`. Anything else in the air is ignored. */
  startScan(): void {
    if (useDeviceStore.getState().scanning) return;
    useDeviceStore.setState({ scanning: true, found: [] });
    this.deps.central.startScan(
      (result) => this.onScanResult(result),
      (error) => {
        this.note("watch", `scan failed: ${error.message}`);
        useDeviceStore.setState({ scanning: false });
      },
    );
  }

  stopScan(): void {
    if (!useDeviceStore.getState().scanning) return;
    this.deps.central.stopScan();
    useDeviceStore.setState({ scanning: false });
  }

  private onScanResult(result: ScanResult): void {
    const found = this.classify(result);
    if (!found) return;
    useDeviceStore.setState((state) => ({
      found: [
        ...state.found.filter((d) => d.id !== found.id && found.seenAt - d.seenAt < STALE_SCAN_MS),
        found,
      ].sort((a, b) => a.id.localeCompare(b.id, "en")),
    }));
  }

  private classify(result: ScanResult): FoundDevice | null {
    const seenAt = this.now();
    const watch = parseWatchAdvert(result);
    if (watch) {
      return {
        kind: "watch",
        id: watch.id,
        name: watch.name || "QCY Active GT",
        rssi: watch.rssi,
        battery: watch.battery,
        classicMac: null,
        otherMac: null,
        colorIndex: null,
        seenAt,
      };
    }
    const buds = parseBudsAncScan(result);
    if (!buds) return null;
    return {
      kind: "buds",
      id: result.id,
      name: result.name ?? "QCY Buds ANC",
      rssi: result.rssi,
      battery: lowestBudBattery(buds),
      classicMac: buds.classicMac,
      otherMac: buds.otherMac,
      colorIndex: buds.colorIndex,
      seenAt,
    };
  }

  // ---- Bind ----

  /** Rejects with the client's WatchBindError: the screen shows why. */
  async bindWatch(found: FoundDevice): Promise<void> {
    if (useDeviceStore.getState().watch.bound) throw new AlreadyBoundError("watch");
    this.stopScan();
    const device = this.toBound(found, WATCH_MODEL_ID, "QCY Active GT");
    const client = this.ensureWatch(device);
    this.pendingBind = device;
    try {
      await client.bind();
      await this.watchSaved;
    } catch (error) {
      this.pendingBind = null;
      await client.dispose().catch(() => {});
      this.watchClient = null;
      patchSlot("watch", { phase: "unbound" });
      throw error;
    }
    this.supervisors.watch.enable();
  }

  /**
   * Saved first and connected in the background: the buds may be in their case right now, which
   * must not make the bind fail. BLE and classic audio are separate links.
   */
  async bindBuds(found: FoundDevice): Promise<void> {
    if (useDeviceStore.getState().buds.bound) throw new AlreadyBoundError("buds");
    this.stopScan();
    const device = this.toBound(found, BUDS_MODEL_ID, "QCY Buds ANC");
    await this.deps.repos.devices.save(device);
    patchSlot("buds", { bound: device, phase: "disconnected", battery: found.battery });
    await this.updateService();
    this.requestReadyMonitorUpdate();
    await this.pairClassic(device);
    this.supervisors.buds.enable();
  }

  /** Best effort: if Android refuses, the audio side is paired from system settings. */
  async pairClassic(device: BoundDevice): Promise<void> {
    const { classicBluetooth } = this.deps.native;
    if (!device.classicMac) return;
    try {
      const state = await classicBluetooth.getBondState(device.classicMac);
      if (state === "none") await classicBluetooth.createBond(device.classicMac);
      else if (state === "bonded") await classicBluetooth.connectProfiles(device.classicMac);
    } catch (error) {
      this.note("buds", `classic pairing failed: ${String(error)}`);
    }
  }

  private toBound(found: FoundDevice, modelId: number, productName: string): BoundDevice {
    return {
      kind: found.kind,
      deviceId: found.id,
      modelId,
      name: found.name,
      productName,
      classicMac: found.classicMac,
      otherMac: found.otherMac,
      colorIndex: found.colorIndex,
      firmwareVersion: null,
      boundAt: this.now(),
      lastConnectedAt: null,
      lastBattery: found.battery,
    };
  }

  /** Local and always succeeds. Health history stays: the same watch may be bound again. */
  async unbind(kind: DeviceKind): Promise<void> {
    this.supervisors[kind].disable();
    const device = useDeviceStore.getState()[kind].bound;
    if (kind === "watch") {
      const classicMac = this.deps.settings().watchClassicMac;
      if (classicMac) {
        await this.deps.native.classicBluetooth.removeBond(classicMac).catch(() => "rejected");
        this.deps.updateSettings({ watchClassicMac: null });
      }
      await this.watchClient?.dispose().catch(() => {});
      this.watchClient = null;
      // A sync or reconcile writes when it unwinds. Past here that would outlive the clears below.
      await withDeadline(
        Promise.allSettled([this.syncing, this.reconciling]),
        UNBIND_DRAIN_MS,
        "unbind drain",
      ).catch(() => {});
      this.liveSteps.clear();
      useWatchStore.setState({
        batteryInfo: null,
        deviceInfo: null,
        firmwareVersion: "",
        summary: null,
        summaryDay: null,
        bt3: null,
        findWatch: 0,
        configFailed: [],
      });
      if (device)
        await this.deps.native.classicBluetooth.removeBond(device.deviceId).catch(() => "rejected");
      await this.deps.repos.devices.clearCursors();
      await this.deps.repos.settings.remove(APPLIED_CONFIG_KEY);
    } else {
      await this.budsClient?.dispose().catch(() => {});
      this.budsClient = null;
      useBudsStore.setState({ snapshot: null });
    }
    await this.deps.repos.devices.remove(kind);
    patchSlot(kind, { bound: null, phase: "unbound", battery: null });
    await this.updateService();
    if (kind === "buds") this.requestReadyMonitorUpdate();
  }

  // ---- Watch session ----

  private watchUserId(): string {
    const stored = this.deps.settings().watchUserId;
    if (stored) return stored;
    // One stable decimal id for the life of the install, unrelated to the cloud session.
    const id = String(10_000_000 + Math.floor(Math.random() * 89_999_999));
    this.deps.updateSettings({ watchUserId: id });
    return id;
  }

  private ensureWatch(device: BoundDevice): WatchClient {
    if (this.watchClient) return this.watchClient;
    const client = this.createWatch(this.deps.central.link(device.deviceId), {
      userId: this.watchUserId(),
      wireLog: this.deps.wireLog,
      // The supervisor owns reconnecting.
      autoReconnect: false,
    });
    this.watchClient = client;
    client.on("connectionState", (state) => this.onWatchState(state));
    client.on("batteryReport", (info) => this.onWatchBattery(info));
    client.on("heartRateReport", ({ samples }) => {
      const last = samples.at(-1);
      if (!last) return;
      useWatchStore.setState({ liveHeartRate: { rate: last.rate, time: last.timestamp } });
      this.refreshStatus();
    });
    client.on("fitnessDataUpdate", () => this.requestSync());
    client.on("motionCurrentMinute", (minute) => this.onLiveMinute(minute));
    client.on("deviceEventReport", (event) => this.onWatchEventReport(event));
    client.on("cameraControl", ({ instruction }) => {
      const seq = (useWatchStore.getState().camera?.seq ?? 0) + 1;
      useWatchStore.setState({ camera: { instruction, seq } });
    });
    client.on("weatherDataRequired", () => {
      if (this.now() - this.lastWeatherPush >= WEATHER_REQUEST_GAP_MS) void this.pushWeather(true);
    });
    client.on("atmosPressureRequired", () => void this.pushPressure());
    // A refused reset changed nothing: another app's bind attempt answered this way in the
    // 2026-11-03 log, and clearing here re-sent every setting.
    client.on("deviceReset", ({ success }) => {
      if (!success) return;
      this.quietly(this.deps.repos.settings.remove(APPLIED_CONFIG_KEY), "watch", "config reset");
    });
    client.on("findWearState", ({ state }) => useWatchStore.setState({ findWatch: state }));
    client.on("watchFaceReport", () =>
      useWatchStore.setState((s) => ({ faceReportSeq: s.faceReportSeq + 1 })),
    );
    subscribeWatchSettings(client, (changes) => this.adoptFromWatch(changes));
    this.phone.attach(client);
    return client;
  }

  private onWatchState(state: WatchConnectionState): void {
    patchSlot("watch", { phase: WATCH_PHASE[state] });
    void this.updateService();
    if (state === "ready") {
      this.supervisors.watch.up();
      this.watchSaved = this.markConnected();
      // The setup can outlast the attempt that opened the session, and on a wake-up nothing else
      // keeps the CPU up until the sync takes over.
      const release = this.wake.acquire(SYNC_WAKE_LOCK_MS);
      this.quietly(
        this.watchSaved.then(() => this.onWatchSession()).finally(release),
        "watch",
        "session setup",
      );
    } else if (state === "disconnected") {
      this.holdForRetry("watch");
      this.supervisors.watch.down();
    }
    this.updateWakeAlarm();
  }

  private async markConnected(): Promise<void> {
    const pending = this.pendingBind;
    this.pendingBind = null;
    if (pending) {
      await this.deps.repos.devices.save(pending);
      // The session may have dropped during the save, and "connected" here would hide that.
      const client = this.watchClient;
      patchSlot("watch", {
        bound: pending,
        phase: client ? WATCH_PHASE[client.state] : "disconnected",
      });
      await this.updateService();
    }
    await this.deps.repos.devices.update("watch", { lastConnectedAt: this.now() });
  }

  private async onWatchSession(): Promise<void> {
    const client = this.watch;
    if (!client) return;
    try {
      const info = await client.getDeviceInfo();
      const firmwareVersion = info.systemVersion ?? "";
      useWatchStore.setState({ deviceInfo: info, firmwareVersion });
      await this.deps.repos.devices.update("watch", { firmwareVersion });
      this.onWatchBattery(await client.getBatteryInfo());
    } catch (error) {
      this.note("watch", `device state: ${String(error)}`);
    }
    this.readBackDue = true;
    await this.reconcileWatch();
    await this.pinWatchLanguage(client);
    await this.refreshBluetoothCall();
    // History first: weather waits on the network, which must never hold up the watch's data.
    await this.syncNow();
    await this.deps
      .flushCycle()
      .catch((error: unknown) => this.note("watch", `cycle: ${String(error)}`));
    await this.pushWeather(false);
  }

  /**
   * The app is English only, and the watch with it, whatever the phone's language (owner, like the
   * buds). Checked at each session, so a change made on the watch lasts until it next connects.
   */
  private async pinWatchLanguage(client: WatchClient): Promise<void> {
    try {
      const current = await client.queryDeviceCurrentLanguage();
      if (current === WATCH_LANGUAGE.english) return;
      await client.setLanguage(WATCH_LANGUAGE.english);
      this.note("watch", `language ${current} set to English`);
    } catch (error) {
      this.note("watch", `language: ${String(error)}`);
    }
  }

  /** Reads the Bluetooth call state and, while it is on, links the classic side as the vendor does. */
  async refreshBluetoothCall(): Promise<void> {
    const client = this.watch;
    if (!client) return;
    try {
      const bt3 = await client.queryDeviceBt3State();
      useWatchStore.setState({ bt3 });
      if (!bt3.address) return;
      if (bt3.address !== this.deps.settings().watchClassicMac) {
        this.deps.updateSettings({ watchClassicMac: bt3.address });
      }
      if (!bt3.switchOn) return;
      const { classicBluetooth } = this.deps.native;
      const state = await classicBluetooth.getBondState(bt3.address);
      if (state === "none") await classicBluetooth.createBond(bt3.address);
      else if (state === "bonded") await classicBluetooth.connectProfiles(bt3.address);
    } catch (error) {
      this.note("watch", `bluetooth call state: ${String(error)}`);
    }
  }

  /** A setting changed on the watch. Coalesced into the reconcile single flight. */
  private adoptFromWatch(changes: Partial<AppSettings>): void {
    Object.assign(this.watchChanges, changes);
    this.requestReconcile();
  }

  /** Fire and forget: a store change or a watch event, with no caller to report to. */
  requestReconcile(): void {
    this.quietly(this.reconcileWatch(), "watch", "reconcile");
  }

  /**
   * Brings the watch to the stored settings and profile. Wired to both stores, so a screen only
   * updates the store. Offline changes wait for the next session. Coalesces bursts.
   */
  async reconcileWatch(): Promise<void> {
    if (this.reconciling) {
      this.reconcileAgain = true;
      return this.reconciling;
    }
    this.reconciling = this.runReconcile().finally(() => {
      this.reconciling = null;
    });
    return this.reconciling;
  }

  private async runReconcile(): Promise<void> {
    do {
      this.reconcileAgain = false;
      const client = this.watch;
      if (!client) return;
      const { settings } = this.deps.repos;
      let applied = (await settings.get<AppliedConfig>(APPLIED_CONFIG_KEY)) ?? {};
      applied = await this.takeWatchValues(client, applied);
      const failed: string[] = [];
      const next = await reconcile(client, this.desiredInputs(), applied, (name, error) => {
        failed.push(name);
        this.note("watch", `config ${name}: ${String(error)}`);
      });
      useWatchStore.setState({ configFailed: failed });
      await settings.set(APPLIED_CONFIG_KEY, next);
    } while (this.reconcileAgain);
  }

  private desiredInputs(): DesiredInputs {
    return {
      settings: this.deps.settings(),
      profile: this.deps.profile(),
      currentYear: new Date(this.now()).getFullYear(),
    };
  }

  /**
   * The applied map is saved before the store changes: the store change wakes reconcile, which
   * must already see these values as accepted or it would send them straight back.
   */
  private async takeWatchValues(
    client: WatchClient,
    applied: AppliedConfig,
  ): Promise<AppliedConfig> {
    let next = applied;
    let changes: Partial<AppSettings> = {};
    if (this.readBackDue) {
      this.readBackDue = false;
      const result = await readWatchConfig(
        client,
        this.desiredInputs(),
        next,
        this.unansweredReads,
        (name, error) => this.note("watch", `read ${name}: ${String(error)}`),
      );
      next = result.applied;
      changes = result.changes;
      for (const name of result.unanswered) this.unansweredReads.add(name);
      for (const name of result.conflicts) {
        this.note("watch", `config ${name}: changed on both sides, the phone's change is sent`);
      }
    }
    if (Object.keys(this.watchChanges).length > 0) {
      const pushed = this.watchChanges;
      this.watchChanges = {};
      next = adoptWatchValues(
        { ...this.desiredInputs(), settings: { ...this.deps.settings(), ...changes } },
        pushed,
        next,
      );
      changes = { ...changes, ...pushed };
    }
    if (next !== applied) await this.deps.repos.settings.set(APPLIED_CONFIG_KEY, next);
    if (Object.keys(changes).length > 0) this.deps.updateSettings(changes);
    return next;
  }

  /** After the notification switches or the app list change. */
  applyNotificationFilter(): Promise<void> {
    return this.phone.applyNotificationFilter();
  }

  private onWatchBattery(info: BatteryInfo): void {
    useWatchStore.setState({ batteryInfo: info });
    patchSlot("watch", { battery: info.percents });
    this.quietly(
      this.deps.repos.devices.update("watch", { lastBattery: info.percents }),
      "watch",
      "battery save",
    );
    this.refreshStatus();
  }

  // ---- Sync ----

  private onWatchEventReport(event: { eventType: number; eventInfo: number; raw: Uint8Array }) {
    const { batteryInfo, liveHeartRate, findWatch } = useWatchStore.getState();
    let musicPlaying = false;
    try {
      musicPlaying = this.deps.native.media.isPlaying();
    } catch {
      // Context only: a failed read must not cost the event its log line.
    }
    this.note(
      "watch",
      describeWatchEvent(event, {
        now: this.now(),
        battery: batteryInfo && {
          percent: batteryInfo.percents,
          charging: batteryInfo.status === 1,
        },
        lastMovementAt: this.lastMovementAt,
        heartRate: liveHeartRate,
        musicPlaying,
        findWatch,
        lastForegroundAt: this.lastForegroundAt,
      }),
    );
  }

  /**
   * Steps climb as you walk, on screen and in the ongoing notification, also in the background:
   * the watch sends these anyway, and the notification's own throttle caps the updates.
   */
  private onLiveMinute(minute: LiveMinute): void {
    this.lastMovementAt = this.now();
    const summary = this.liveSteps.add(minute, this.deps.calendarOf);
    if (!summary) return;
    useWatchStore.setState({ summary });
    this.refreshStatus();
  }

  private requestSync(gapMs = SYNC_DEBOUNCE_MS): void {
    if (this.now() - this.lastSync >= gapMs) void this.syncNow();
  }

  /** The phone's clock or zone moved. Screens recheck their day now, the devices once it settles. */
  private onTimeChanged(): void {
    // Measured across a clock set backwards, these gaps would hold both back until it caught up.
    this.lastSync = Number.NEGATIVE_INFINITY;
    this.lastWeatherPush = Number.NEGATIVE_INFINITY;
    useDeviceStore.setState((state) => ({ clockChanges: state.clockChanges + 1 }));
    if (this.timeChangeTimer !== null) clearTimeout(this.timeChangeTimer);
    this.timeChangeTimer = setTimeout(() => {
      this.timeChangeTimer = null;
      this.quietly(this.afterTimeChange(), "watch", "time change");
    }, this.deps.timeChangeDebounceMs ?? TIME_CHANGE_DEBOUNCE_MS);
  }

  /**
   * A watch that is not ready gets the time when its session comes up. The sync waits for the time
   * to land, and for any sync already running: until then the watch's totals are for its old day,
   * and they would be saved under the phone's new one.
   */
  private async afterTimeChange(): Promise<void> {
    await this.refreshStoredStatus();
    this.refreshStatus();
    const client = this.watch;
    if (!client) return;
    await client.syncTime();
    await this.syncing;
    await this.syncNow();
    await this.pushWeather(false);
  }

  /** The shortest interval anything needs, null when nothing does. */
  private wakeIntervalMs(): number | null {
    const intervals = DEVICE_KINDS.filter((kind) => this.supervisors[kind].seeking).map(
      (kind) => RECONNECT_WAKE_MS[kind],
    );
    if (this.watch) intervals.push(PERIODIC_SYNC_MS);
    return intervals.length > 0 ? Math.min(...intervals) : null;
  }

  /** Only on a change: arming again pushes the pending alarm back, and states change often. */
  private updateWakeAlarm(): void {
    const interval = this.wakeIntervalMs();
    if (interval === this.armedWakeMs) return;
    this.armedWakeMs = interval;
    this.quietly(
      this.deps.native.foregroundService.setPeriodicWake(interval),
      "watch",
      "periodic alarm",
    );
  }

  /**
   * The CPU stays up for the retry a drop is about to schedule, or for an attempt in progress.
   * Timed to the attempt's own deadline, as the limit if a release never comes.
   */
  private holdForRetry(kind: DeviceKind): void {
    if (!this.supervisors[kind].seeking) return;
    this.releaseRetryLock(kind);
    this.retryLocks[kind] = this.wake.acquire(ATTEMPT_DEADLINE_MS);
  }

  private releaseRetryLock(kind: DeviceKind): void {
    this.retryLocks[kind]?.();
    delete this.retryLocks[kind];
  }

  /**
   * The alarm woke the phone. Retries what is down and syncs if no event-driven sync ran, so a
   * chatty watch costs no extra radio time. With nothing to do the short native wake lock goes
   * straight back.
   */
  private onPeriodicTick(): void {
    // Rare, and the only proof in a wire log that the alarm fires at all.
    this.note("watch", "periodic tick");
    for (const kind of DEVICE_KINDS) {
      this.supervisors[kind].retryIfDue(RECONNECT_WAKE_MS[kind] - ALARM_SLACK_MS);
    }
    const due = this.now() - this.lastSync >= PERIODIC_SYNC_MS - ALARM_SLACK_MS;
    if (due && this.watch) void this.syncNow();
    this.retryWeather();
    this.wake.settle();
  }

  /** Single flight, pull to refresh awaits it. The wake lock covers the screen-off case. */
  syncNow(): Promise<void> {
    const client = this.watch;
    if (!client) return Promise.resolve();
    this.lastSync = this.now();
    this.syncing ??= this.runSync(client).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async runSync(client: WatchClient): Promise<void> {
    const { repos, calendarOf } = this.deps;
    useDeviceStore.setState({ syncing: true });
    const release = this.wake.acquire(SYNC_WAKE_LOCK_MS);
    try {
      const summary = await syncWatchHistory(client, {
        repos,
        calendarOf,
        now: () => Math.floor(this.now() / 1000),
      });
      const readAt = Math.floor(this.now() / 1000);
      const summaryDay = calendarOf(readAt);
      this.liveSteps.reset(summary, readAt, summaryDay);
      useWatchStore.setState({ summary, summaryDay });
      useDeviceStore.setState({ lastSyncAt: this.now() });
      await this.refreshStoredStatus();
      this.refreshStatus();
    } catch (error) {
      this.note("watch", `sync stopped: ${String(error)}`);
      if (error instanceof WatchTimeoutError) await client.checkAlive();
    } finally {
      useDeviceStore.setState({ syncing: false });
      release();
    }
  }

  // ---- Weather ----

  /** Silent on failure, BLE is unaffected. `force` is the watch asking for fresh data. */
  /**
   * One push at a time. A routine one joins the push in flight. A forced one, for a new place or
   * unit, waits for it and then runs, since the push in flight may carry the old ones.
   */
  pushWeather(force: boolean): Promise<void> {
    const running = this.weatherPushing;
    if (running && !force) return running;
    const next = (running ?? Promise.resolve()).then(() => this.sendWeather(force));
    const settled = next.finally(() => {
      if (this.weatherPushing === settled) this.weatherPushing = null;
    });
    this.weatherPushing = settled;
    return settled;
  }

  /** The network is back. Only a push that failed is worth the radio time. */
  retryWeather(): void {
    if (this.weatherFailed) void this.pushWeather(false);
  }

  private async sendWeather(force: boolean): Promise<void> {
    const client = this.watch;
    if (!client) return;
    const at = this.now();
    if (!force && !this.weatherFailed && at - this.lastWeatherPush < WEATHER_MIN_INTERVAL_MS)
      return;
    try {
      const weather = await this.deps.weather(this.deps.settings().fahrenheit, force);
      this.weatherFailed = false;
      if (!weather) return;
      if (weather.future) await client.pushWeather(weather.today, weather.future);
      else await client.setTodayWeather(weather.today);
      this.lastWeatherPush = at;
    } catch (error) {
      this.weatherFailed = true;
      this.note("watch", `weather push failed: ${String(error)}`);
    }
  }

  private async pushPressure(): Promise<void> {
    try {
      const weather = await this.deps.weather(false, false);
      if (weather?.pressure) await this.watch?.setAtmospherePressure(weather.pressure);
    } catch (error) {
      this.note("watch", `pressure push failed: ${String(error)}`);
    }
  }

  // ---- Buds session ----

  private ensureBuds(device: BoundDevice): BudsClient {
    if (this.budsClient) return this.budsClient;
    const s = this.deps.settings();
    const client = this.createBuds(this.deps.central.link(device.deviceId), {
      panel: useBudsStore.getState().panel,
      wireLog: this.deps.wireLog,
      authOnTimeout: s.budsAuthOnTimeout,
      baseMasterGainDb: s.budsBaseMasterGainDb ?? undefined,
    });
    this.budsClient = client;
    const publish = () => useBudsStore.setState({ snapshot: client.snapshot() });
    client.on("phase", (phase) => {
      publish();
      this.deps.native.budsReady.setLinkUp(phase === "ready");
      if (phase === "ready") {
        patchSlot("buds", { phase: "connected" });
        this.supervisors.buds.up();
        this.quietly(
          this.deps.repos.devices.update("buds", { lastConnectedAt: this.now() }),
          "buds",
          "connection save",
        );
      } else if (phase === "disconnected") {
        patchSlot("buds", { phase: "disconnected" });
        this.holdForRetry("buds");
        this.supervisors.buds.down();
      } else if (phase === "connecting" || phase === "authenticating") {
        patchSlot("buds", { phase: "connecting" });
      }
      this.updateWakeAlarm();
      void this.updateService();
    });
    client.on("battery", () => {
      publish();
      const battery = lowestBudBattery(client.snapshot().battery);
      if (battery !== null) {
        patchSlot("buds", { battery });
        this.quietly(
          this.deps.repos.devices.update("buds", { lastBattery: battery }),
          "buds",
          "battery save",
        );
      }
      this.refreshStatus();
    });
    client.on("firmware", () => {
      publish();
      const version = client.snapshot().firmware?.left;
      if (!version) return;
      this.quietly(
        this.deps.repos.devices.update("buds", { firmwareVersion: version }),
        "buds",
        "firmware save",
      );
      this.quietly(this.refreshBudsPanel(version), "buds", "panel");
    });
    client.on("eq", () => {
      publish();
      // Only when it moved: a settings write wakes every settings subscriber.
      const gain = client.lastBaseMasterGainDb;
      if (gain !== this.deps.settings().budsBaseMasterGainDb) {
        this.deps.updateSettings({ budsBaseMasterGainDb: gain });
      }
    });
    const snapshotOnly = [
      "gatt",
      "targetInfo",
      "anc",
      "envAdaptation",
      "keyFunctions",
      "balance",
      "name",
      "sleepMode",
      "gameMode",
      "dualDevice",
      "toneVolume",
      "powerManager",
      "standby",
      "inEar",
      "pairedPhones",
      "findDevice",
    ] as const;
    for (const event of snapshotOnly) client.on(event, publish);
    // Only what the notification shows. EQ and every other control stay away from it.
    for (const event of ["anc", "name"] as const) client.on(event, () => this.refreshStatus());
    return client;
  }

  /** The client and the screens always hold the same panel. */
  private async refreshBudsPanel(firmwareVersion: string): Promise<void> {
    const panel = await this.deps.budsPanel(firmwareVersion);
    this.budsClient?.setPanel(panel);
    useBudsStore.setState({ panel });
  }

  // ---- Foreground service ----

  private watchInputs(device: BoundDevice): WatchInputs {
    const { watch, lastSyncAt } = useDeviceStore.getState();
    const { batteryInfo, liveHeartRate, summary, summaryDay } = useWatchStore.getState();
    const today = this.deps.calendarOf(this.now() / 1000);
    // The summary lives in memory, so after midnight it is yesterday's until the next sync.
    const liveSteps = summary && summaryDay === today ? summary.steps : null;
    const stored = this.storedSteps?.day === today ? this.storedSteps.steps : null;
    const heart = this.storedHeartRate;
    const heartRate =
      liveHeartRate && (!heart || liveHeartRate.time >= heart.time)
        ? liveHeartRate.rate
        : (heart?.rate ?? null);
    return {
      name: device.name,
      phase: watch.phase,
      battery: watch.battery,
      charging: batteryInfo?.status === 1,
      steps: liveSteps ?? stored,
      stepGoal: this.deps.settings().stepTask,
      heartRate,
      lastSyncAt,
    };
  }

  private budsInputs(device: BoundDevice): BudsInputs {
    const { phase } = useDeviceStore.getState().buds;
    const { snapshot, panel } = useBudsStore.getState();
    return {
      name: snapshot?.name || device.name,
      phase,
      colorIndex: device.colorIndex,
      left: snapshot?.battery?.left ?? null,
      right: snapshot?.battery?.right ?? null,
      box: snapshot?.battery?.box ?? null,
      anc: panel.anc,
      ancState: snapshot?.anc?.state ?? null,
    };
  }

  private currentStatus(): DeviceStatus {
    const { watch, buds } = useDeviceStore.getState();
    const today = this.deps.calendarOf(this.now() / 1000);
    const status = withLastKnown(
      buildDeviceStatus({
        today,
        watch: watch.bound && this.watchInputs(watch.bound),
        buds: buds.bound && this.budsInputs(buds.bound),
      }),
      this.lastStatus,
      today,
    );
    this.lastStatus = status;
    return status;
  }

  /** Called on a value the notification shows. Throttled, and silent when nothing changed. */
  refreshStatus(): void {
    if (!useDeviceStore.getState().loaded) return;
    if (this.deps.native.foregroundService.isRunning()) {
      this.statusThrottle.push(this.currentStatus());
    }
  }

  private async refreshStoredStatus(): Promise<void> {
    const { health } = this.deps.repos;
    const day = this.deps.calendarOf(this.now() / 1000);
    try {
      const [total, heartRate] = await Promise.all([
        health.dailyTotal(day),
        health.latestHeartRate(),
      ]);
      this.storedSteps = total ? { day, steps: total.steps } : null;
      this.storedHeartRate = heartRate;
    } catch (error) {
      this.note("watch", `stored status: ${String(error)}`);
    }
  }

  /** A notification button. It offers nothing the app lacks, so a stale tap is simply dropped. */
  private onNotificationAction(event: NotificationAction): void {
    if (event.action === "sync") {
      if (this.watch) this.quietly(this.syncNow(), "watch", "notification sync");
      return;
    }
    if (!this.buds) return;
    const composite = ancCommand(useBudsStore.getState().panel.anc, event.mode);
    if (composite !== null) this.deps.setAnc(composite);
  }

  /** The buds ready scan is native and survives the app, so it only needs telling what changed. */
  private async updateReadyMonitor(): Promise<void> {
    const buds = useDeviceStore.getState().buds.bound;
    await this.deps.native.budsReady.configure({
      enabled: this.deps.settings().budsReadyNotify,
      address: buds?.deviceId ?? null,
      classicMac: buds?.classicMac ?? null,
    });
  }

  requestReadyMonitorUpdate(): void {
    this.quietly(this.updateReadyMonitor(), "buds", "ready monitor");
  }

  /** Running exactly while something is bound. A refused start waits for the next foreground. */
  async updateService(): Promise<void> {
    const { foregroundService } = this.deps.native;
    const { loaded, watch, buds } = useDeviceStore.getState();
    // Before boot read the database, empty slots mean nothing: acting on them would stop the
    // service and clear the device the boot receiver needs.
    if (!loaded) return;
    const device = watch.bound ?? buds.bound;
    try {
      if (!device) {
        await foregroundService.setBoundDevice(null);
        this.statusThrottle.reset();
        this.lastStatus = null;
        if (foregroundService.isRunning()) await foregroundService.stop();
        return;
      }
      await foregroundService.setBoundDevice(device.deviceId);
      await foregroundService.setAutoStartEnabled(this.deps.settings().autoStart);
      const status = this.currentStatus();
      if (foregroundService.isRunning()) {
        this.statusThrottle.push(status);
      } else {
        await foregroundService.start(status);
        this.statusThrottle.markSent(status);
      }
    } catch (error) {
      this.note(device?.kind ?? "watch", `service: ${String(error)}`);
    }
  }
}
