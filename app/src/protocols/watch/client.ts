/**
 * WatchClient: the one object the app talks to. Owns the GATT setup, the handshake, the
 * reconnect policy, and exposes one promise per command plus typed device events.
 * Pure TS over GattLink, so it runs under bun test with a fake link.
 */

import type {
  GattCharacteristic,
  GattLink,
  LinkState,
  Unsubscribe,
  WireLog,
} from "../../ble/types";
import { nullWireLog } from "../../ble/types";
import { withDeadline } from "../../lib/deadline";
import {
  effectiveMaxPacket,
  type FunctionLists,
  hasFunction,
  NAMED_FUNCTION_BITS,
  parseFunctionLists,
  supportedServices,
} from "./capabilities";
import type { Command } from "./command";
import * as alarms from "./commands/alarms";
import * as faces from "./commands/faces";
import * as fitness from "./commands/fitness";
import * as health from "./commands/health";
import * as menstrual from "./commands/menstrual";
import * as music from "./commands/music";
import * as notify from "./commands/notifications";
import * as settings from "./commands/settings";
import { deviceZoneOffset, type ZoneOffset } from "./commands/sleep";
import * as weather from "./commands/weather";
import * as workouts from "./commands/workouts";
import {
  GATT,
  MAX_AUTO_RECONNECTS,
  MAX_DISCOVERY_ATTEMPTS,
  MTU_REQUEST,
  PAIRING_REQUEST_ATTEMPTS,
  SETUP_STEP_ATTEMPTS,
  UNVERIFIED_ACCOUNT_CHANGE_RESTARTS_WATCH,
  UNVERIFIED_FACE_RECORD_18,
  UNVERIFIED_HEALTH_EXPANSION,
  UNVERIFIED_USER_ID_DIGITS_ONLY,
  type WatchTiming,
} from "./constants";
import {
  WatchBindError,
  WatchDisconnectedError,
  WatchParameterError,
  WatchTimeoutError,
} from "./errors";
import { decodeDeviceEvents, type DeviceEvent, TypedEmitter, type WatchEventMap } from "./events";
import {
  isUploadStatus,
  sendAckPaced,
  syncContacts,
  syncSmsReplies,
  UPLOAD_KIND,
  uploadFile,
} from "./files";
import { checkFirmware, type FirmwareCheck, type FirmwareRelease } from "./firmware";
import {
  computeSyncRange,
  type FitnessSyncResult,
  type SleepSyncResult,
  type StressSyncResult,
  syncFitness,
  type SyncCursors,
  syncSleep,
  syncStress,
  syncWorkouts,
  type WorkoutSyncResult,
} from "./sync";
import type { InboundMessage } from "./framing";
import { hexPrefix, sleep, type WatchSession, WatchTransport } from "./transport";

/**
 * Traffic that has no decoder or waiter but is still understood: the watch's ack of each fragment
 * of our own long writes (`01 C2 AB AB 00`, released the gate already) and the face upload status
 * that the upload reads itself. All 163 'unhandled' lines in the 2026-11-04 log were these.
 */
const isExpected = (message: InboundMessage): boolean =>
  (message.packet[2] === 0xab && message.packet[3] === 0xab) || isUploadStatus(message);

export type WatchConnectionState =
  | "disconnected"
  | "connecting"
  | "pairing"
  | "awaiting-confirm"
  | "restarting"
  | "ready";

export interface ConnectResult {
  /** ACCOUNT_STATUS of the pass that finished: 0 same, 2 none stored. */
  accountStatus: number;
  /** True when the watch took the new ID by restarting. */
  restarted: boolean;
}

export interface WatchClientOptions {
  /** Stable decimal string. Send the same one forever. */
  userId: string;
  wireLog?: WireLog;
  timing?: Partial<WatchTiming>;
  /** Local zone offset, for sleep days and time sync. */
  zone?: ZoneOffset;
  now?: () => number;
  /** Spec 5d.3 reconnect policy. Default true. */
  autoReconnect?: boolean;
  /** Send setTimeClock as soon as the session is up, spec 5d.3. Default true. */
  syncTimeOnReady?: boolean;
  /** Echo setWorkoutRealTimeData on every report, spec 7.4. Whether it is needed is unknown. */
  echoWorkoutRealtime?: boolean;
}

export interface ClientEventMap extends WatchEventMap {
  /** Every device event, for logging. */
  any: DeviceEvent;
  connectionState: WatchConnectionState;
  /** The watch screen is asking the user to confirm. */
  awaitingConfirm: undefined;
  /** The session dropped without being asked to. */
  connectionLost: { willReconnect: boolean };
}

type Outcome = { kind: "ready"; accountStatus: number } | { kind: "restart" };

export class WatchClient {
  private readonly userId: string;
  private readonly wireLog: WireLog;
  private readonly zone: ZoneOffset;
  private readonly nowMs: () => number;
  private readonly autoReconnect: boolean;
  private readonly syncTimeOnReady: boolean;
  private readonly echoRealtime: boolean;
  private readonly transport: WatchTransport;
  private readonly events: TypedEmitter<ClientEventMap>;
  private readonly unsubscribeLink: Unsubscribe;

  private stateValue: WatchConnectionState = "disconnected";
  private connecting: Promise<ConnectResult> | null = null;
  private functions: FunctionLists = parseFunctionLists(Uint8Array.of(), Uint8Array.of());
  private hasLoggedCapabilities = false;
  private userDisconnect = false;
  /** Silent and off the link for good: the link object now belongs to the next client. */
  private disposed = false;
  private expectRestart = false;
  private expectReset = false;
  private accountSent = false;
  /** Temperature unit this session already set, so a weather push need not set it again. */
  private sessionUnit: number | null = null;
  private reconnects = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private linkDown: (() => void) | null = null;
  private lastFitnessSync = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly link: GattLink,
    options: WatchClientOptions,
  ) {
    if (UNVERIFIED_USER_ID_DIGITS_ONLY && !/^\d+$/.test(options.userId)) {
      throw new WatchParameterError("userId must be a decimal string");
    }
    this.userId = options.userId;
    this.wireLog = options.wireLog ?? nullWireLog;
    this.zone = options.zone ?? deviceZoneOffset;
    this.nowMs = options.now ?? Date.now;
    this.autoReconnect = options.autoReconnect ?? true;
    this.syncTimeOnReady = options.syncTimeOnReady ?? true;
    this.echoRealtime = options.echoWorkoutRealtime ?? true;
    this.transport = new WatchTransport(link, this.wireLog, options.timing, this.nowMs);
    this.events = new TypedEmitter((error) =>
      this.transport.logEvent(`event listener threw: ${String(error)}`),
    );
    this.transport.subscribe((message, answered) => {
      try {
        const events = decodeDeviceEvents(message);
        // Nothing asked for it and nothing reads it: a message this app does not know yet.
        if (events.length === 0 && !answered && !isExpected(message)) {
          this.transport.logEvent(`unhandled message ${hexPrefix(message.packet)}`, message.packet);
        }
        for (const event of events) this.handleEvent(event);
      } catch (error) {
        // A malformed payload is dropped, like the vendor listener (spec 7).
        this.transport.logEvent(`event decode failed: ${String(error)}`, message.packet);
      }
    });
    this.transport.onWriteFailure = (error) =>
      this.abandonSession(`write failed: ${String(error)}`);
    this.unsubscribeLink = link.onStateChange((state) => this.onLinkState(state));
  }

  // ---- Lifecycle ----

  get state(): WatchConnectionState {
    return this.stateValue;
  }

  get isReady(): boolean {
    return this.stateValue === "ready";
  }

  /** Read fresh on each connect, spec 1.8. */
  get functionLists(): FunctionLists {
    return this.functions;
  }

  /** Effective max packet after MTU negotiation. */
  get maxPacket(): number {
    return this.transport.maxPacket;
  }

  on<K extends keyof ClientEventMap>(
    name: K,
    listener: (payload: ClientEventMap[K]) => void,
  ): Unsubscribe {
    return this.events.on(name, listener);
  }

  once<K extends keyof ClientEventMap>(
    name: K,
    listener: (payload: ClientEventMap[K]) => void,
  ): Unsubscribe {
    return this.events.once(name, listener);
  }

  /**
   * Full GATT setup and handshake. Every connection needs it, not only the first (spec 1.7).
   * Resolves once the session may send commands. Handles the S7 restart on a new user ID.
   */
  connect(): Promise<ConnectResult> {
    if (this.disposed) return Promise.reject(new WatchDisconnectedError("client disposed"));
    this.userDisconnect = false;
    this.cancelReconnect();
    this.connecting ??= this.runConnect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  /** First pairing. Same wire flow as connect; this is the name the bind screen should call. */
  bind(): Promise<ConnectResult> {
    return this.connect();
  }

  /** Drops any session and connects again now. */
  async reconnect(): Promise<ConnectResult> {
    await this.closeLink();
    return this.connect();
  }

  /** Ends the session and turns auto-reconnect off until the next connect. */
  async disconnect(): Promise<void> {
    this.userDisconnect = true;
    this.cancelReconnect();
    await this.closeLink();
  }

  /** Spec 1.11: unbind sends nothing, the watch keeps the stored ID. */
  unbind(): Promise<void> {
    return this.disconnect();
  }

  /**
   * Detaches from the link. The client cannot be used afterwards. "disconnected" goes out now and
   * nothing after it: whatever is still unwinding here finishes without touching the link, which
   * the next client may already be using.
   */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.userDisconnect = true;
    this.cancelReconnect();
    this.transport.close("closed by client");
    this.unsubscribeLink();
    this.setState("disconnected");
    this.disposed = true;
    if (this.link.state !== "disconnected") await this.link.disconnect();
  }

  /**
   * For when commands time out on a link nothing reports as dead: the watch hung, or notifications
   * stopped. Some commands go unanswered on this firmware, so one timeout proves nothing. Silence
   * on the most basic query too ends the session, and reconnecting can start.
   */
  async checkAlive(): Promise<void> {
    try {
      await this.getBatteryInfo();
    } catch (error) {
      if (error instanceof WatchTimeoutError) this.abandonSession("watch stopped answering");
    }
  }

  /** The link is unusable and no drop event may ever come. A connect in progress fails by itself. */
  private abandonSession(why: string): void {
    if (!this.isReady) return;
    this.transport.logEvent(`session abandoned: ${why}`);
    this.closeLink().catch((error: unknown) => {
      this.transport.logEvent(`close failed: ${String(error)}`);
    });
  }

  private setState(state: WatchConnectionState): void {
    if (this.disposed || state === this.stateValue) return;
    this.stateValue = state;
    if (state !== "ready") this.sessionUnit = null;
    this.transport.logEvent(`state ${state}`);
    this.events.emit("connectionState", state);
  }

  private async closeLink(): Promise<void> {
    this.transport.close("closed by client");
    if (!this.disposed && this.link.state !== "disconnected") await this.link.disconnect();
    this.setState("disconnected");
  }

  /** A setup step finished after a disconnect. The rest of the setup must not run. */
  private assertWanted(): void {
    if (this.userDisconnect) throw new WatchDisconnectedError("connect cancelled");
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private scheduleReconnect(delay: number): void {
    this.cancelReconnect();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch((error: unknown) => {
        this.transport.logEvent(`reconnect failed: ${String(error)}`);
        // Spec 1.7: a failed attempt uses up one of the 2 tries in this disconnect streak.
        if (this.autoReconnect && !this.userDisconnect && this.reconnects < MAX_AUTO_RECONNECTS) {
          this.reconnects++;
          this.scheduleReconnect(this.transport.timing.reconnectDelay);
        }
      });
    }, delay);
  }

  private onLinkState(state: LinkState): void {
    if (state !== "disconnected") return;
    const reason = this.link.dropReason;
    if (reason !== null) this.transport.logEvent(`link down: ${reason ?? "reason unknown"}`);
    this.transport.close("link dropped");
    const notifyDown = this.linkDown;
    this.linkDown = null;
    notifyDown?.();
    // Past ready a connect is only finishing its time sync, so its failure paths are behind it and
    // this drop is the session's. Leaving it here would stay ready on a closed transport for good.
    if (this.userDisconnect || (this.connecting && this.stateValue !== "ready")) return;
    const wasUp = this.stateValue === "ready";
    this.setState("disconnected");
    if (this.expectReset) {
      // Spec 1.7: after a watch reset, reconnect in 10 s.
      this.expectReset = false;
      this.scheduleReconnect(this.transport.timing.resetReconnectDelay);
      return;
    }
    if (!wasUp) return;
    const willReconnect = this.autoReconnect && this.reconnects < MAX_AUTO_RECONNECTS;
    this.events.emit("connectionLost", { willReconnect });
    if (willReconnect) {
      this.reconnects++;
      this.scheduleReconnect(this.transport.timing.reconnectDelay);
    }
  }

  private async runConnect(): Promise<ConnectResult> {
    let restarted = false;
    // At most one restart: the second pass must find the stored ID (spec 4.2).
    for (let pass = 0; pass < 2; pass++) {
      this.setState("connecting");
      let outcome: Outcome;
      try {
        outcome = await this.establish();
      } catch (error) {
        await this.closeLink();
        throw error;
      }
      if (outcome.kind === "ready") {
        await this.onSessionUp();
        return { accountStatus: outcome.accountStatus, restarted };
      }
      restarted = true;
      this.setState("restarting");
      await sleep(this.transport.timing.restartReconnectDelay);
      if (this.userDisconnect) {
        this.setState("disconnected");
        throw new WatchDisconnectedError("cancelled during restart");
      }
    }
    await this.closeLink();
    throw new WatchBindError("no-restart-after-account-change", "still different after restart");
  }

  private async onSessionUp(): Promise<void> {
    this.reconnects = 0;
    this.setState("ready");
    if (this.syncTimeOnReady) {
      await this.syncTime().catch((error: unknown) => {
        this.transport.logEvent(`time sync failed: ${String(error)}`);
      });
    }
  }

  private async watchdog<T>(what: string, step: () => Promise<T>): Promise<T> {
    const { setupStepTimeout } = this.transport.timing;
    for (let attempt = 1; ; attempt++) {
      this.assertWanted();
      try {
        return await withDeadline(step(), setupStepTimeout, () => new WatchTimeoutError(what));
      } catch (error) {
        if (attempt >= SETUP_STEP_ATTEMPTS) throw error;
        this.transport.logEvent(`setup step retried: ${what}`);
      }
    }
  }

  private async discoverWithRetry(): Promise<GattCharacteristic[]> {
    const { discoveryTimeout, discoveryRetryDelay } = this.transport.timing;
    let failure: unknown;
    for (let attempt = 0; attempt < MAX_DISCOVERY_ATTEMPTS; attempt++) {
      this.assertWanted();
      try {
        return await withDeadline(
          this.link.discover(),
          discoveryTimeout,
          () => new WatchTimeoutError("discovery"),
        );
      } catch (error) {
        failure = error;
        await sleep(discoveryRetryDelay);
      }
    }
    throw new WatchBindError("gatt-setup-failed", String(failure));
  }

  private async subscribeNotify(chars: GattCharacteristic[]): Promise<Unsubscribe[]> {
    const unsubscribers: Unsubscribe[] = [];
    // Spec 2.3 step 4: discovery order, each that exists, a failure aborts.
    for (const c of chars) {
      if (c.uuid === GATT.notifyA || c.uuid === GATT.notifyB) {
        const off = await this.watchdog(`subscribe ${c.uuid}`, () =>
          this.link.subscribe(c.serviceUuid, c.uuid, (value) =>
            this.transport.onNotification(c.uuid, value),
          ),
        );
        unsubscribers.push(off);
      } else if (c.uuid === GATT.jlNotify) {
        // The SDK enables AE02 but routes it away from the command dispatcher.
        const off = await this.watchdog(`subscribe ${c.uuid}`, () =>
          this.link.subscribe(c.serviceUuid, c.uuid, (data) =>
            this.wireLog.record({
              at: this.nowMs(),
              device: "watch",
              direction: "rx",
              characteristic: c.uuid,
              data,
              note: "not dispatched",
            }),
          ),
        );
        unsubscribers.push(off);
      }
    }
    return unsubscribers;
  }

  /** A refused MTU only costs speed: the default 20 byte packets still work. */
  private async negotiateMtu(): Promise<number> {
    try {
      return await this.watchdog("mtu", () => this.link.requestMtu(MTU_REQUEST));
    } catch (error) {
      if (error instanceof WatchDisconnectedError) throw error;
      this.transport.logEvent(`mtu refused: ${String(error)}`);
      return this.link.mtu;
    }
  }

  private async setupGatt(): Promise<GattCharacteristic[]> {
    const { timing } = this.transport;
    await this.link.connect();
    this.assertWanted();
    await sleep(timing.postConnectDelay);
    const chars = await this.discoverWithRetry();
    this.assertWanted();
    const command = chars.find((c) => c.uuid === GATT.commandChar);
    if (!command) throw new WatchBindError("gatt-setup-failed", "34F1 not found");
    this.transport.configureWriteType(
      command.isWritableWithResponse,
      command.isWritableWithoutResponse,
    );
    const unsubscribers = await this.subscribeNotify(chars);
    await this.negotiateMtu();
    await sleep(timing.mtuSettle);
    const cap35 = await this.watchdog("read 35F1", () =>
      this.link.read(GATT.capabilityService, GATT.capabilityChar),
    );
    const cmd34 = await this.watchdog("read 34F1", () =>
      this.link.read(GATT.commandService, GATT.commandChar),
    );
    // Second MTU pass, spec 2.3 step 4: the 34F1 read overwrites the SDK's value.
    const mtu = await this.negotiateMtu();
    this.functions = parseFunctionLists(cap35, cmd34);
    this.transport.maxPacket = effectiveMaxPacket(this.functions.phoneMtu, mtu);
    this.assertWanted();
    this.transport.attach(unsubscribers);
    this.logCapabilities(command, mtu);
    return chars;
  }

  /**
   * What this watch offers, logged once per client. Spec 9.1 asked for the full table; the first
   * hardware log (2026-11-03) answered it, so this keeps only what can differ between firmwares.
   */
  private logCapabilities(command: GattCharacteristic, mtu: number): void {
    if (this.hasLoggedCapabilities) return;
    this.hasLoggedCapabilities = true;
    const { lists, phoneMtu, complete } = this.functions;
    const writes = command.isWritableWithResponse ? "with response" : "without response";
    const supported = NAMED_FUNCTION_BITS.filter((bit) => hasFunction(lists, bit.list, bit.mask));
    const listText = lists
      .map((value, n) => (n > 0 ? `${n}=${value.toString(16).padStart(6, "0")}` : null))
      .filter((entry) => entry !== null)
      .join(" ");
    const log = (note: string) => this.transport.logEvent(`caps: ${note}`);
    log(
      `mtu ${mtu} (phone ${phoneMtu}), packet ${this.transport.maxPacket}, writes ${writes}, ` +
        `motion ${this.healthExpansion ? "AA04" : "AA01"}, face record ${this.faceRecordSize}`,
    );
    log(`function lists${complete ? "" : " (incomplete)"} ${listText}`);
    log(`supports ${supported.map((bit) => bit.name).join(" ")}`);
    log(`services ${supportedServices(lists).join(" ")}`);
  }

  private get healthExpansion(): boolean {
    return hasFunction(
      this.functions.lists,
      UNVERIFIED_HEALTH_EXPANSION.list,
      UNVERIFIED_HEALTH_EXPANSION.mask,
    );
  }

  private get faceRecordSize(): 10 | 18 {
    const { list, mask } = UNVERIFIED_FACE_RECORD_18;
    return hasFunction(this.functions.lists, list, mask) ? 18 : 10;
  }

  private async requestPairing(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.transport.exec(settings.requestDevicePairing());
        return;
      } catch (error) {
        if (!(error instanceof WatchTimeoutError)) throw error;
        if (attempt >= PAIRING_REQUEST_ATTEMPTS) throw new WatchBindError("pairing-no-response");
      }
    }
  }

  private async handshake(): Promise<number> {
    const { timing } = this.transport;
    this.accountSent = false;
    this.setState("pairing");
    // Registered first: the state notification may overtake the ack.
    const confirm = this.transport.expectMessage(
      { head: 0x01e7, flag: 0xac02 },
      "watch confirm",
      timing.watchConfirmTimeout,
    );
    try {
      await this.requestPairing();
      this.setState("awaiting-confirm");
      this.events.emit("awaitingConfirm", undefined);
      confirm.arm();
      const message = await confirm.promise;
      if (message.packet[5] !== 1) throw new WatchBindError("cancelled-on-watch");
    } catch (error) {
      confirm.cancel();
      if (error instanceof WatchTimeoutError) throw new WatchBindError("confirm-timeout");
      throw error;
    }
    this.accountSent = true;
    return this.transport.exec({
      ...settings.setHonorAccount(this.userId),
      timeoutMs: timing.accountTimeout,
    });
  }

  private waitForLinkDown(timeoutMs: number): Promise<boolean> {
    if (this.link.state === "disconnected") return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.linkDown = null;
        resolve(false);
      }, timeoutMs);
      this.linkDown = () => {
        clearTimeout(timer);
        resolve(true);
      };
    });
  }

  private async establish(): Promise<Outcome> {
    await this.setupGatt();
    let status: number;
    try {
      status = await this.handshake();
    } catch (error) {
      const restarted =
        UNVERIFIED_ACCOUNT_CHANGE_RESTARTS_WATCH &&
        error instanceof WatchDisconnectedError &&
        this.accountSent &&
        !this.userDisconnect;
      if (restarted) return { kind: "restart" };
      throw error;
    }
    if (status !== settings.ACCOUNT_STATUS.different) {
      return { kind: "ready", accountStatus: status };
    }
    if (!UNVERIFIED_ACCOUNT_CHANGE_RESTARTS_WATCH) {
      throw new WatchBindError("no-restart-after-account-change", "restart reading disabled");
    }
    this.transport.logEvent("account different, waiting for the watch to restart");
    const down = await this.waitForLinkDown(this.transport.timing.restartDisconnectTimeout);
    if (!down) throw new WatchBindError("no-restart-after-account-change");
    return { kind: "restart" };
  }

  // ---- Events ----

  private handleEvent(event: DeviceEvent): void {
    // Replies go first: spec 7.2 says always answer before acting.
    if (event.type === "musicDeviceControl") {
      this.reply(music.setResponseMusicControl());
    } else if (event.type === "musicAppStatus") {
      this.reply(music.setMusicAppStatus());
    } else if (event.type === "deviceReset" && event.payload.success) {
      this.expectReset = true;
    }
    this.events.emit("any", event);
    this.emitDeviceEvent(event.type, event.payload as never);
    if (event.type === "workoutRealTimeReport" && this.echoRealtime) {
      this.reply(workouts.setWorkoutRealTimeData(workouts.realTimeEcho(event.payload)));
    }
  }

  private emitDeviceEvent<K extends keyof WatchEventMap>(name: K, payload: WatchEventMap[K]): void {
    this.events.emit(name, payload as ClientEventMap[K]);
  }

  private reply(command: Command<void>): void {
    this.call(command).catch((error: unknown) => {
      this.transport.logEvent(`reply failed: ${String(error)}`);
    });
  }

  // ---- Command plumbing ----

  private call<T>(command: Command<T>): Promise<T> {
    if (!this.isReady) return Promise.reject(new WatchDisconnectedError());
    return this.transport.request(command);
  }

  /** A multi-step operation that owns the request queue until it finishes. */
  private session<T>(work: (session: WatchSession) => Promise<T>): Promise<T> {
    if (!this.isReady) return Promise.reject(new WatchDisconnectedError());
    return this.transport.enqueue(work);
  }

  /**
   * A file transfer. Everything inside has its own limit, but the watch can keep those extending
   * with status traffic, and a transfer owns the queue. No progress for this long ends the session.
   */
  private transfer<T>(
    work: (session: WatchSession, progress: () => void) => Promise<T>,
  ): Promise<T> {
    return this.session(async (s) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const progress = () => {
        clearTimeout(timer);
        timer = setTimeout(
          () => this.abandonSession("transfer stalled"),
          this.transport.timing.transferStallTimeout,
        );
      };
      progress();
      try {
        return await work(s, progress);
      } finally {
        clearTimeout(timer);
      }
    });
  }

  private readonly run = <T>(command: Command<T>): Promise<T> => this.call(command);

  private get nowSeconds(): number {
    return Math.floor(this.nowMs() / 1000);
  }

  // ---- Time and device ----

  /** Sends the phone's clock and current zone, spec 5d.5. */
  syncTime(): Promise<void> {
    const now = this.nowSeconds;
    return this.call(
      settings.setTimeClock({
        timeSeconds: now,
        ...settings.zoneFromOffsetSeconds(this.zone(now)),
      }),
    );
  }

  setTimeClock(time: settings.TimeClockInfo) {
    return this.call(settings.setTimeClock(time));
  }
  getTimeClock() {
    return this.call(settings.getTimeClock());
  }
  setTimeDisplay(timeFormat: number, dateFormat: number = settings.DATE_FORMAT.yyyyMmDd) {
    return this.call(settings.setTimeDisplay(timeFormat, dateFormat));
  }
  getBatteryInfo() {
    return this.call(settings.getBatteryInfo());
  }
  getDeviceInfo() {
    return this.call(settings.getDeviceInfo());
  }
  getDefaultConfiguration() {
    return this.call(settings.getDefaultConfiguration());
  }
  queryTwoWaySetting() {
    return this.call(settings.queryTwoWaySetting());
  }
  /** Spec 5d.19: no other mode value is known. */
  resetFactory() {
    return this.call(settings.resetFactory(0));
  }

  // ---- User, goals, units, language ----

  setUserPhysicalInfo(profile: fitness.UserProfile) {
    return this.call(fitness.setUserPhysicalInfo(profile));
  }
  setMotionGoal(goal: fitness.MotionGoal) {
    return this.call(fitness.setMotionGoal(goal));
  }
  setLengthUnits(unit: number) {
    return this.call(settings.setLengthUnits(unit));
  }
  setWeightUnit(unit: number) {
    return this.call(settings.setWeightUnit(unit));
  }
  async setTemperatureUnit(unit: number) {
    await this.call(weather.setTemperatureUnit(unit));
    this.sessionUnit = unit;
  }
  setLanguage(language: number) {
    return this.call(settings.setLanguage(language));
  }
  setLanguageAndUnit(language: number, unit: number) {
    return this.call(settings.setLanguageAndUnit(language, unit));
  }
  queryDeviceSupportLanguage() {
    return this.call(settings.queryDeviceSupportLanguage());
  }
  queryDeviceCurrentLanguage() {
    return this.call(settings.queryDeviceCurrentLanguage());
  }

  // ---- Display and behaviour ----

  setScreenAutoLight(on: boolean) {
    return this.call(settings.setScreenAutoLight(on));
  }
  getScreenAutoLightState() {
    return this.call(settings.getScreenAutoLightState());
  }
  setScreenOnDuration(seconds: number) {
    return this.call(settings.setScreenOnDuration(seconds));
  }
  queryScreenOnDuration() {
    return this.call(settings.queryScreenOnDuration());
  }
  queryJlLanguageSizeMax() {
    return this.call(settings.queryJlLanguageSizeMax());
  }
  queryScreenOnDurationList() {
    return this.call(settings.queryScreenOnDurationList());
  }
  setDoNotDisturb(config: settings.DoNotDisturb) {
    return this.call(settings.setDoNotDisturb(config));
  }
  queryDoNotDisturb() {
    return this.call(settings.queryDoNotDisturb());
  }
  setWorldClock(clocks: settings.WorldClock[]) {
    return this.call(settings.setWorldClock(clocks));
  }
  queryWorldClock() {
    return this.call(settings.queryWorldClock());
  }
  querySupportWorldClockCount() {
    return this.call(settings.querySupportWorldClockCount());
  }

  // ---- Find, camera ----

  /** Rings the watch: 1 start, 0 stop. */
  setFindWear(state: number) {
    return this.call(settings.setFindWear(state));
  }
  getFindWearState() {
    return this.call(settings.getFindWearState());
  }
  setFindMyPhone(state: number) {
    return this.call(settings.setFindMyPhone(state));
  }
  /** Enables the watch's find-phone function. */
  sendFindPhoneSwitchStatus(on: boolean) {
    return this.call(settings.sendFindPhoneSwitchStatus(on));
  }
  sendCameraPermission(on: boolean) {
    return this.call(settings.sendCameraPermission(on));
  }
  setCameraStatus(status: number) {
    return this.call(settings.setCameraStatus(status));
  }
  /** Vendor sequence on camera screen enter and exit, spec 5d.7. */
  async setCameraMode(on: boolean): Promise<void> {
    await this.sendCameraPermission(on);
    if (on) {
      await this.setCameraStatus(settings.CAMERA_STATUS.enter);
      await this.setCameraStatus(settings.CAMERA_STATUS.entered);
    } else {
      await this.setCameraStatus(settings.CAMERA_STATUS.exit);
    }
  }
  sendPermissionResultList(results: [number?, number?]) {
    return this.call(settings.sendPermissionResultList(results));
  }

  // ---- Notifications and calls ----

  sendMessage(message: notify.WatchMessage) {
    return this.call(notify.sendMessage(message));
  }
  deleteMessage(id: number) {
    return this.call(notify.deleteMessage(id));
  }
  getMessageConvention() {
    return this.call(notify.getMessageConvention());
  }
  getSupportMessageType() {
    return this.call(notify.getSupportMessageType());
  }
  setNotificationConfig(incoming: boolean, notifications: boolean) {
    return this.call(notify.setNotificationConfig(incoming, notifications));
  }
  setCallRemindEnable(on: boolean) {
    return this.call(notify.setCallRemindEnable(on));
  }
  notifyIncomingCall(display: string, number: string) {
    return this.call(notify.notifyIncomingCall(display, number));
  }
  notifyMissedCall(display: string, number: string) {
    return this.call(notify.notifyMissedCall(display, number));
  }
  notifyAnswerCall() {
    return this.call(notify.notifyAnswerCall());
  }
  notifyHangup() {
    return this.call(notify.notifyHangup());
  }
  setSmsReplyEnable(on: boolean) {
    return this.call(notify.setSmsReplyEnable(on));
  }
  /** Whole-list replace. An empty list has no wire form, the SDK sends nothing for it. */
  syncContacts(contacts: notify.Contact[]) {
    return this.session((s) => syncContacts(s, contacts));
  }
  syncSmsReplies(replies: string[]) {
    return this.session((s) => syncSmsReplies(s, replies));
  }
  syncSosContacts(contacts: notify.Contact[]) {
    return this.call(notify.syncSosCallInfo(contacts));
  }
  queryDeviceBt3State() {
    return this.call(settings.queryDeviceBt3State());
  }
  /** Vendor order: enable notifications, then the switch, even when turning off (spec 5d.12). */
  async setBluetoothCall(on: boolean): Promise<void> {
    await this.setNotificationConfig(true, true);
    await this.call(settings.openDeviceBt3(on));
  }

  // ---- Alarms ----

  setAlarmList(list: alarms.Alarm[]) {
    return this.call(alarms.setAlarmList(list));
  }
  getAlarmList() {
    return this.call(alarms.getAlarmList());
  }

  // ---- Weather ----

  setAtmospherePressure(pressure: number, unit?: number, decimal?: number) {
    return this.call(weather.setAtmospherePressure(pressure, unit, decimal));
  }
  setWeatherError(type: number) {
    return this.call(weather.setWeatherError(type));
  }
  getFutureWeatherSupport() {
    return this.call(weather.getFutureWeatherSupport());
  }
  setTodayWeather(today: weather.TodayWeather) {
    return this.call(weather.setTodayWeather(today));
  }
  setFutureWeather(future: weather.FutureWeather) {
    return this.call(weather.setFutureWeather(future));
  }
  /**
   * Wire order from spec 5d.8. The unit goes once per session: right after a forecast the watch
   * takes 2 to 3 s to acknowledge it (0.1 to 0.3 s otherwise, 2026-11-03 log).
   */
  async pushWeather(today: weather.TodayWeather, future: weather.FutureWeather): Promise<void> {
    await this.setFutureWeather(future);
    if (this.sessionUnit !== today.unit) await this.setTemperatureUnit(today.unit);
    await this.setTodayWeather(today);
  }

  // ---- Music ----

  /** Replies to the watch are automatic, this only sends now-playing. */
  setMusicPlayInfo(info: music.MusicPlayInfo) {
    return this.call(music.setMusicPlayInfo(info));
  }
  setMusicAppStatus(status?: number) {
    return this.call(music.setMusicAppStatus(status));
  }

  // ---- Reminders and health monitor settings ----

  setActivityRemind(remind: health.ActivityRemind) {
    return this.call(health.setActivityRemind(remind));
  }
  getActivityRemind() {
    return this.call(health.getActivityRemind());
  }
  setAutoHeartRate(on: boolean) {
    return this.call(health.setAutoHeartRate(on));
  }
  setContinuousHeartRate(on: boolean) {
    return this.call(health.setContinuousHeartRate(on));
  }
  queryContinuousHeartRate() {
    return this.call(health.queryContinuousHeartRate());
  }
  setHeartRateInterval(enable: boolean, minutes: number) {
    return this.call(health.setHeartRateInterval(enable, minutes));
  }
  queryHeartRateInterval() {
    return this.call(health.queryHeartRateInterval());
  }
  setHeartRateZone(zones: health.HeartRateZones) {
    return this.call(health.setHeartRateZone(zones));
  }
  setRestHeartRateMeasureType(type: number) {
    return this.call(health.setRestHeartRateMeasureType(type));
  }
  setRestHeartRateMeasureType2(type: number) {
    return this.call(health.setRestHeartRateMeasureType2(type));
  }
  setHighestRemind(remind: health.RemindConfig) {
    return this.call(health.setHighestRemind(remind));
  }
  setLowestRemind(remind: health.RemindConfig) {
    return this.call(health.setLowestRemind(remind));
  }
  queryHighestRemind() {
    return this.call(health.queryHighestRemind());
  }
  queryLowestRemind() {
    return this.call(health.queryLowestRemind());
  }
  setContinuousBloodOxygen(on: boolean) {
    return this.call(health.setContinuousBloodOxygen(on));
  }
  queryContinuousBloodOxygen() {
    return this.call(health.queryContinuousBloodOxygen());
  }
  setAutoOxygenInterval(minutes: number) {
    return this.call(health.setAutoOxygenInterval(minutes));
  }
  queryAutoOxygenInterval() {
    return this.call(health.queryAutoOxygenInterval());
  }
  setBloodOxygenLowestRemind(remind: health.RemindConfig) {
    return this.call(health.setBloodOxygenLowestRemind(remind));
  }
  queryBloodOxygenLowestRemind() {
    return this.call(health.queryBloodOxygenLowestRemind());
  }
  setAutoStress(enable: boolean, minutes = 0) {
    return this.call(health.setAutoStress(enable, minutes));
  }
  queryAutoStress() {
    return this.call(health.queryAutoStress());
  }
  queryAutoStressInterval() {
    return this.call(health.queryAutoStressInterval());
  }
  setAutoMoodEnable(on: boolean) {
    return this.call(health.setAutoMoodEnable(on));
  }
  queryAutoMoodEnable() {
    return this.call(health.queryAutoMoodEnable());
  }
  setAutoMoodInterval(minutes: number) {
    return this.call(health.setAutoMoodInterval(minutes));
  }
  queryAutoMoodInterval() {
    return this.call(health.queryAutoMoodInterval());
  }
  /** Vendor stress switch: the composite, then both mood commands (spec 5d.7). */
  async setStressMonitoring(enable: boolean, minutes: number): Promise<void> {
    await this.setAutoStress(enable, minutes);
    await this.setAutoMoodEnable(enable);
    await this.setAutoMoodInterval(minutes);
  }
  setAutoBpEnable(on: boolean) {
    return this.call(health.setAutoBpEnable(on));
  }
  queryAutoBpEnable() {
    return this.call(health.queryAutoBpEnable());
  }
  setAutoBpInterval(minutes: number) {
    return this.call(health.setAutoBpInterval(minutes));
  }
  queryAutoBpInterval() {
    return this.call(health.queryAutoBpInterval());
  }
  setSciSleep(on: boolean) {
    return this.call(health.setSciSleep(on));
  }
  setPhoneState(locked: boolean) {
    return this.call(health.setPhoneState(locked));
  }
  setPaceZoneConfig(zones: health.PaceZones) {
    return this.call(health.setPaceZoneConfig(zones));
  }
  getWarningEvent(start: number, end: number, type: number) {
    return this.call(health.getWarningEvent(start, end, type));
  }

  // ---- Menstrual ----

  /** Vendor order: cycle, then the notify abilities (spec 5d.7). */
  async setMenstrual(start: number, days: number, cycle: number, notifyOn: boolean): Promise<void> {
    await this.setMenstrualCycleData(menstrual.buildMenstrualCycle(start, days, cycle));
    await this.setMenstrualNotifyAbility([
      { ability: menstrual.MENSTRUAL_ABILITY.activation, enable: notifyOn },
      { ability: menstrual.MENSTRUAL_ABILITY.menstrualStart, enable: notifyOn },
    ]);
  }
  setMenstrualCycleData(cycle: menstrual.MenstrualCycle) {
    return this.call(menstrual.setMenstrualCycleData(cycle));
  }
  setMenstrualNotifyAbility(list: menstrual.MenstrualNotify[]) {
    return this.call(menstrual.setMenstrualNotifyAbility(list));
  }
  setAppMenstrualModifyTime(time: number) {
    return this.call(menstrual.setAppMenstrualModifyTime(time));
  }
  setAppMenstrualCapability(capability: number) {
    return this.call(menstrual.setAppMenstrualCapability(capability));
  }
  notifyDeviceUpdateMenstrualData(value: number) {
    return this.call(menstrual.notifyDeviceUpdateMenstrualData(value));
  }

  // ---- Summary and frames ----

  getMotionSummaryData() {
    return this.call(fitness.getMotionSummaryData());
  }
  getMotionFrameIndex(start: number, end: number) {
    return this.call(fitness.getMotionFrameIndex(start, end, this.healthExpansion));
  }
  getMotionFrame(start: number, end: number, index: number) {
    return this.call(fitness.getMotionFrame(start, end, index));
  }
  getStatusFrameCount(start: number, end: number) {
    return this.call(fitness.getStatusFrameCount(start, end));
  }
  getStatusFrame(start: number, end: number, index: number) {
    return this.call(fitness.getStatusFrame(start, end, index));
  }
  getStateFrameIndex(start: number, end: number, frameType: number) {
    return this.call(fitness.getStateFrameIndex(start, end, frameType));
  }
  getStateFrame(start: number, end: number, index: number) {
    return this.call(fitness.getStateFrame(start, end, index));
  }

  // ---- Incremental sync ----

  /**
   * Steps, heart rate and SpO2 from one call. Debounced to one run per 30 s (spec 6a.4); a
   * debounced call resolves to null. Pass the stored cursor, save `nextCursor` when not null.
   */
  async syncFitness(
    cursor: number | null,
    options?: { force?: boolean },
  ): Promise<FitnessSyncResult | null> {
    const at = this.nowMs();
    const { fitnessDebounce } = this.transport.timing;
    if (!options?.force && at - this.lastFitnessSync < fitnessDebounce) return null;
    this.lastFitnessSync = at;
    const now = this.nowSeconds;
    const range = computeSyncRange("fitness", cursor, now, this.zone);
    return syncFitness(this.run, range, this.healthExpansion, now);
  }

  syncSleep(cursor: number | null): Promise<SleepSyncResult> {
    const now = this.nowSeconds;
    const range = computeSyncRange("sleep", cursor, now, this.zone);
    return syncSleep(this.run, range, now, this.zone);
  }

  syncStress(cursor: number | null): Promise<StressSyncResult> {
    const now = this.nowSeconds;
    return syncStress(this.run, computeSyncRange("stress", cursor, now, this.zone), now);
  }

  syncWorkouts(cursor: number | null): Promise<WorkoutSyncResult> {
    const now = this.nowSeconds;
    return syncWorkouts(
      this.run,
      computeSyncRange("workout", cursor, now, this.zone),
      now,
      this.transport.timing.gpsFileTimeout,
    );
  }

  /** Spec 5d.3 order. Each step's failure rejects, so partial results are not silently lost. */
  async syncAll(cursors: SyncCursors) {
    const summary = await this.getMotionSummaryData();
    const fitnessResult = await this.syncFitness(cursors.fitness, { force: true });
    const sleepResult = await this.syncSleep(cursors.sleep);
    const stressResult = await this.syncStress(cursors.stress);
    const workoutResult = await this.syncWorkouts(cursors.workout);
    return {
      summary,
      fitness: fitnessResult,
      sleep: sleepResult,
      stress: stressResult,
      workouts: workoutResult,
    };
  }

  // ---- Workouts ----

  getDeviceOperatorState() {
    return this.call(workouts.getDeviceOperatorState());
  }
  setDeviceOperator(config: workouts.DeviceOperatorConfig) {
    return this.call(workouts.setDeviceOperator(config));
  }
  /** Phone-started workout, spec 5d.13. Returns the start time needed for stop and pause. */
  async startWorkout(
    workoutType: number,
    goal: Pick<workouts.DeviceOperatorConfig, "goalDistance" | "goalCalorie" | "goalDuration"> = {},
  ): Promise<number> {
    const now = this.nowSeconds;
    await this.setDeviceOperator({
      operatorType: workouts.WORKOUT_OPERATOR.start,
      sportType: 1,
      workoutType,
      operationTime: now,
      startTime: now,
      forbidPause: true,
      ...goal,
    });
    return now;
  }
  stopWorkout(workoutType: number, startTime: number) {
    return this.setDeviceOperator({
      operatorType: workouts.WORKOUT_OPERATOR.finish,
      sportType: 1,
      workoutType,
      operationTime: this.nowSeconds,
      startTime,
      forbidPause: true,
    });
  }
  pauseWorkout(startTime: number) {
    return this.setDeviceOperator({ operatorType: workouts.WORKOUT_OPERATOR.pause, startTime });
  }
  resumeWorkout(startTime: number) {
    return this.setDeviceOperator({ operatorType: workouts.WORKOUT_OPERATOR.resume, startTime });
  }
  setWorkoutRealTimeData(data: workouts.WorkoutRealTimeData) {
    return this.call(workouts.setWorkoutRealTimeData(data));
  }
  setIsOpenWorkoutOperatorReport(on: boolean) {
    return this.call(workouts.setIsOpenWorkoutOperatorReport(on));
  }
  getWorkoutAbility() {
    return this.call(workouts.getWorkoutAbility());
  }
  setWorkoutAbility(ability: number, enable: boolean) {
    return this.call(workouts.setWorkoutAbility(ability, enable));
  }
  getRecordList(start: number, end: number) {
    return this.call(workouts.getRecordList(start, end));
  }
  getRecordSummary(id: number) {
    return this.call(workouts.getRecordSummary(id));
  }
  getRecordDetail(id: number, page: number, newAlgorithm?: boolean) {
    return this.call(workouts.getRecordDetail(id, page, newAlgorithm));
  }
  getWorkoutPace(id: number, paceIndex: number) {
    return this.call(workouts.getWorkoutPace(id, paceIndex));
  }
  downloadRecordGpsFile(id: number) {
    return this.call(workouts.downloadRecordGpsFile(id, this.transport.timing.gpsFileTimeout));
  }
  queryWorkoutManageInfo() {
    return this.call(workouts.queryWorkoutManageInfo());
  }
  setWorkoutManageInfo(added: number[]) {
    return this.call(workouts.setWorkoutManageInfo(added));
  }
  setGpsParams(fixes: workouts.GpsFix[]) {
    return this.call(workouts.setGpsParams(fixes));
  }
  sendGpsCoordinates(time: number, latitude: number, longitude: number) {
    return this.call(workouts.sendGpsCoordinates(time, latitude, longitude));
  }

  // ---- Watch faces ----

  getWatchFaceParams() {
    return this.call(faces.getWatchFaceParams());
  }
  getWatchFaceInfo() {
    return this.call(faces.getWatchFaceInfo(this.faceRecordSize));
  }
  applyWatchFace(id: string, version: string) {
    return this.call(faces.applyWatchFace(id, version, faces.FACE_OPERATE.apply));
  }
  deleteWatchFace(id: string, version: string) {
    return this.call(faces.applyWatchFace(id, version, faces.FACE_OPERATE.delete));
  }
  sortWatchFaces(ids: string[]) {
    return this.session((s) => sendAckPaced(s, 0x01e3, 0xab01, faces.encodeFaceSort(ids)));
  }
  getImageWatchFace() {
    return this.call(faces.getImageWatchFace());
  }
  setImageWatchFace(config: faces.ImageFaceConfig) {
    return this.session((s) =>
      sendAckPaced(s, 0x01e3, 0xab06, faces.encodeImageFaceConfig(config)),
    );
  }

  /**
   * Install a server `.bin` verbatim, spec 5c.4. Holds the queue for the whole transfer, which is
   * the SDK's isSetWatchFace block. Keeps the vendor policy of at most 2 user faces. The app did
   * not send apply after install, so whether the face activates by itself is unknown.
   */
  installWatchFace(
    file: Uint8Array,
    options: { replaceId?: string; onProgress?: (sent: number, total: number) => void } = {},
  ): Promise<void> {
    return this.transfer(async (s, progress) => {
      const params = await s.exec(faces.getWatchFaceParams());
      if (params.maxFileSize > 0 && file.length > params.maxFileSize) {
        throw new WatchParameterError("file larger than the watch allows");
      }
      const installed = await s.exec(faces.getWatchFaceInfo(this.faceRecordSize));
      const deletable = installed.filter((f) => f.type & faces.FACE_TYPE.deletable);
      // The same face already there (installing it again): it goes, and frees its own slot.
      const header = faces.parseFaceFile(file);
      const same = header.ok ? deletable.find((f) => f.id === String(header.header.id)) : undefined;
      const victim =
        same ??
        (deletable.length >= 2
          ? (deletable.find((f) => f.id === options.replaceId) ?? deletable[0]!)
          : undefined);
      if (victim) {
        await s.exec(faces.applyWatchFace(victim.id, victim.version, faces.FACE_OPERATE.delete));
      }
      await uploadFile(s, {
        kind: UPLOAD_KIND.watchFace,
        data: file,
        onProgress: (sent, total) => {
          progress();
          options.onProgress?.(sent, total);
        },
      });
    });
  }

  /**
   * Custom background, spec 5c.5. Pixels must already be the watch's size. RGB565 little-endian;
   * see rgbaToRgb565. Risks in spec 9.2: watch LZ4 limits and header bytes 60-63 are unverified.
   */
  installImageFace(
    rgb565: Uint8Array,
    width: number,
    height: number,
    onProgress?: (sent: number, total: number) => void,
  ): Promise<void> {
    const payload = faces.buildImageFacePayload(rgb565, width, height);
    return this.transfer(async (s, progress) => {
      await sendAckPaced(s, 0x01e3, 0xab06, faces.encodeImageFaceConfig(faces.VENDOR_IMAGE_FACE));
      await uploadFile(s, {
        kind: UPLOAD_KIND.imageFace,
        data: payload,
        onProgress: (sent, total) => {
          progress();
          onProgress?.(sent, total);
        },
      });
    });
  }

  // ---- Firmware and logs ----

  /** Compares the watch's firmware with a release from the server. Version check only. */
  async checkFirmware(release: FirmwareRelease | null): Promise<FirmwareCheck> {
    const info = await this.getDeviceInfo();
    return checkFirmware(info.systemVersion ?? "", release);
  }

  downloadRuntimeLog() {
    return this.call(settings.downloadRuntimeLog());
  }
}
