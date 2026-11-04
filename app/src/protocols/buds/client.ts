/** High-level client for one pair of QCY Buds ANC. Pure TS, talks only through GattLink. */

import {
  nullWireLog,
  type GattCharacteristic,
  type GattLink,
  type LinkState,
  type Unsubscribe,
  type WireLog,
} from "@/ble/types";
import { concat, fromHex, hex } from "@/lib/bytes";

import { isAuthChallenge, isAuthMessage, runDeviceAuth } from "./auth";
import {
  BUDS_NOTIFY_UUID,
  BUDS_SERVICE_UUID,
  BUDS_WRITE_UUID,
  CHUNK_OVERSIZE_FRAMES,
  EQ_DEFAULT_BASE_GAIN_DB,
  EQ_INDEX_CUSTOM,
  EQ_INDEX_CUSTOM_FIRST,
  ID3_PUSH_SWITCH,
  KEY_EVENT,
  OP,
  PHONE_ACTION,
  POWER_OFF_DISABLED,
  POWER_OFF_MAX_CUSTOM_MINUTES,
  POWER_OFF_NOW,
  QCY,
  RING_DEFAULT_SECONDS,
  STATUS_BUSY,
  STATUS_OK,
  TREAT_UNSOLICITED_CHALLENGE_AS_AUTH_DEMAND,
  type AncModeKey,
  type AncSceneKey,
  type KeyEventName,
  type PhoneActionName,
  type RingWay,
} from "./constants";
import {
  computeMasterGain,
  decodeEqParams,
  encodeEqParams,
  encodeEqParamsTyped,
  type EqBand,
  type EqState,
} from "./eq";
import {
  BudsAuthDemandedError,
  BudsAuthError,
  BudsDisconnectedError,
  BudsError,
  BudsFindDeviceRefusedError,
  BudsProtocolError,
  BudsServiceMissingError,
  BudsStatusError,
  BudsTimeoutError,
} from "./errors";
import {
  buildFirmwareLookupRequest,
  shouldCheckFirmware,
  type FirmwareLookupRequest,
} from "./firmware";
import {
  ADV_READ_ALL_MASK,
  ADV_REQUEST,
  IN_EAR_READ_MASK,
  advReadParams,
  inEarParams,
  parseAdvInfo,
  parseAdvNotify,
  parseSearchDeviceNotice,
  parseSysInfoUpdate,
  parseTargetInfo,
  searchDeviceRingParams,
  searchDeviceStopParams,
  targetInfoParams,
  timeParams,
  type AdvInfo,
  type AdvNotify,
  type SearchDeviceNotice,
  type SysInfoUpdate,
  type TargetInfo,
} from "./jl";
import {
  ancSceneCommand,
  customEqBands,
  loadBundledPanel,
  resolveAncSelection,
  type AncSelection,
  type PanelActionItem,
  type PanelActionName,
  type PanelEqLayout,
  type PanelModel,
  type PanelSwitchItem,
} from "./panel";
import {
  decodeAnc,
  decodeBattery,
  decodeKeyFunctions,
  decodeNulString,
  decodePairedPhones,
  decodePhoneStatus,
  decodePowerManager,
  decodeSingleValue,
  decodeVersion,
  encodeAncComposite,
  encodeBalance,
  encodeEnvAdaptation,
  encodeKeyFunction,
  encodeOnTwo,
  encodePairName,
  encodePhoneAction,
  encodePowerManager,
  encodeToneVolume,
  hexKey,
  parseQcyMessage,
  qcyRead,
  qcyWrite,
  type AncState,
  type BatteryState,
  type FirmwareVersions,
  type PairedPhoneList,
  type PhoneStatus,
  type PowerManagerState,
  type QcyMessage,
} from "./qcy";
import type { RcspFrame } from "./rcsp";
import { RcspSession, type RequestOptions } from "./session";

export type BudsPhase = "idle" | "connecting" | "authenticating" | "ready" | "disconnected";

export interface BudsTiming {
  connectTimeoutMs: number;
  responseTimeoutMs: number;
  busyRetryMs: number;
  busyRetries: number;
  /** Minimum gap between ANC sets (QCM:146-155). */
  ancMinIntervalMs: number;
  /** Device ANC reports this soon after our own set are ignored (JLD:917). */
  ancEchoWindowMs: number;
  readGapMs: number;
  groupGapMs: number;
  /** 30 s for this model (section 2.2). 0 disables polling. */
  batteryPollMs: number;
}

export const DEFAULT_TIMING: BudsTiming = {
  connectTimeoutMs: 10_000,
  responseTimeoutMs: 2000,
  busyRetryMs: 500,
  busyRetries: 3,
  ancMinIntervalMs: 500,
  ancEchoWindowMs: 1000,
  readGapMs: 20,
  groupGapMs: 60,
  // The buds also push battery changes (seen on hardware), so polling is only a fallback.
  batteryPollMs: 120_000,
};

const REQUESTED_MTU = 512;
const WRITE_RETRY_MS = 20;
/** Battery is always answered, so this many silent polls in a row mean the session is dead. */
const SILENT_POLLS_TO_DROP = 2;

export interface BudsClientOptions {
  wireLog?: WireLog;
  panel?: PanelModel;
  timing?: Partial<BudsTiming>;
  now?: () => number;
  randomBytes?: (length: number) => Uint8Array;
  /**
   * Run auth when GetTargetInfo times out on every retry, as section 4.1 suggests. Off by default:
   * a timeout is not the device asking for auth, and raw auth bytes to firmware that does not
   * expect them have an unknown effect.
   */
  authOnTimeout?: boolean;
  /** Last master gain base, persisted by the app. The vendor default is -10 dB. */
  baseMasterGainDb?: number;
}

export interface ConnectOptions {
  /** Read every panel value after connecting. Default true. */
  refresh?: boolean;
}

export type DeviceNotification =
  | { type: "qcy"; message: QcyMessage }
  | { type: "sysInfo"; update: SysInfoUpdate }
  | { type: "advNotify"; info: AdvNotify }
  | { type: "advRequest"; operation: number }
  | { type: "other"; opcode: number; payload: Uint8Array };

export interface AncReport {
  state: AncState;
  selection: AncSelection | null;
}

export interface StandbyState {
  value: number;
  /** Hex matching panel `itemName` keys, such as `0500`. */
  key: string;
}

export interface BudsEvents {
  phase: BudsPhase;
  gatt: GattCharacteristic[];
  targetInfo: TargetInfo;
  battery: BatteryState;
  firmware: FirmwareVersions;
  anc: AncReport;
  envAdaptation: number;
  eq: EqState;
  keyFunctions: Map<number, number>;
  balance: number;
  name: string;
  sleepMode: boolean;
  gameMode: boolean;
  dualDevice: boolean;
  toneVolume: number;
  powerManager: PowerManagerState;
  standby: StandbyState;
  inEar: boolean | null;
  pairedPhones: PairedPhoneList;
  phoneStatus: PhoneStatus;
  /** The device reported a find-device change itself, the stop path. */
  findDevice: SearchDeviceNotice;
  device: DeviceNotification;
}

export interface BudsSnapshot {
  phase: BudsPhase;
  deviceId: string;
  mtu: number;
  authenticated: boolean;
  gatt: GattCharacteristic[];
  targetInfo: TargetInfo | null;
  battery: BatteryState | null;
  firmware: FirmwareVersions | null;
  anc: AncReport | null;
  envAdaptation: number | null;
  eq: EqState | null;
  keyFunctions: Map<number, number>;
  balance: number | null;
  name: string | null;
  sleepMode: boolean | null;
  gameMode: boolean | null;
  dualDevice: boolean | null;
  toneVolume: number | null;
  powerManager: PowerManagerState | null;
  standby: StandbyState | null;
  /**
   * In-ear detection. Null until an ADV read on this connection returned attr 8 as 1 or 2, so a
   * switch for it only appears on firmware that proved it has the setting.
   */
  inEar: boolean | null;
  pairedPhones: PairedPhoneList | null;
  /** Last device-sent find-device report. */
  findDevice: SearchDeviceNotice | null;
  /** Both buds report 1..100. The vendor gates rename and reset on this. */
  bothBudsAvailable: boolean;
  /** QCY IDs that answered status 2 or nothing during refresh. */
  unavailableCmdIds: number[];
}

/** Acknowledged is false when the link dropped first, which these commands are expected to do. */
export interface FinalCommandResult {
  acknowledged: boolean;
}

type Listener<K extends keyof BudsEvents> = (value: BudsEvents[K]) => void;

interface QcyWaiter {
  id: number;
  resolve(data: Uint8Array): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout> | null;
}

type MessageSource = "response" | "notify";

function defaultRandomBytes(length: number): Uint8Array {
  const crypto = (globalThis as { crypto?: { getRandomValues?(a: Uint8Array): Uint8Array } })
    .crypto;
  if (!crypto?.getRandomValues) throw new BudsAuthError("No secure RNG: pass randomBytes");
  return crypto.getRandomValues(new Uint8Array(length));
}

function emptySnapshot(deviceId: string, mtu: number): BudsSnapshot {
  return {
    phase: "idle",
    deviceId,
    mtu,
    authenticated: false,
    gatt: [],
    targetInfo: null,
    battery: null,
    firmware: null,
    anc: null,
    envAdaptation: null,
    eq: null,
    keyFunctions: new Map(),
    balance: null,
    name: null,
    sleepMode: null,
    gameMode: null,
    dualDevice: null,
    toneVolume: null,
    powerManager: null,
    standby: null,
    inEar: null,
    pairedPhones: null,
    findDevice: null,
    bothBudsAvailable: false,
    unavailableCmdIds: [],
  };
}

function describeCharacteristic(c: GattCharacteristic): string {
  const properties = [
    c.isReadable && "read",
    c.isWritableWithResponse && "write",
    c.isWritableWithoutResponse && "writeNoRsp",
    c.isNotifiable && "notify",
    c.isIndicatable && "indicate",
  ].filter(Boolean);
  return `${c.serviceUuid} ${c.uuid} [${properties.join(",")}]`;
}

class AuthInbox {
  private readonly queue: Uint8Array[] = [];
  private waiter: ((data: Uint8Array) => void) | null = null;

  push(data: Uint8Array): void {
    if (this.waiter) {
      const resolve = this.waiter;
      this.waiter = null;
      resolve(data);
    } else {
      this.queue.push(data);
    }
  }

  next(timeoutMs: number): Promise<Uint8Array> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new BudsTimeoutError("Auth step timed out"));
      }, timeoutMs);
      this.waiter = (data) => {
        clearTimeout(timer);
        resolve(data);
      };
    });
  }
}

export class BudsClient {
  private panelValue: PanelModel;

  private readonly wireLog: WireLog;
  private readonly timing: BudsTiming;
  private readonly now: () => number;
  private readonly randomBytes: (length: number) => Uint8Array;
  private readonly authOnTimeout: boolean;

  private readonly listeners = new Map<keyof BudsEvents, Set<Listener<never>>>();
  private readonly waiters = new Set<QcyWaiter>();
  private readonly state: BudsSnapshot;

  private session: RcspSession | null = null;
  private writeWithResponse = true;
  private unsubscribers: Unsubscribe[] = [];
  private connectPromise: Promise<void> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private authInbox: AuthInbox | null = null;
  private targetInfoDone = false;
  /** Bumped by teardown: a connect still running sees it and stops at its next step. */
  private connectRun = 0;
  private silentPolls = 0;
  /** The ADV re-read the buds asked for, while it runs. */
  private advSync: Promise<unknown> | null = null;
  /** Silent and off the link for good: the link object now belongs to the next client. */
  private disposed = false;

  private lastAncSetAt = Number.NEGATIVE_INFINITY;
  /** Sent recently, so a device report of these is our own echo. */
  private ancSent: { composite: number; at: number }[] = [];
  private ancTail: Promise<unknown> = Promise.resolve();
  private baseMasterGainDb: number;
  private eqEverSet = false;

  constructor(
    private readonly link: GattLink,
    options: BudsClientOptions = {},
  ) {
    this.wireLog = options.wireLog ?? nullWireLog;
    this.panelValue = options.panel ?? loadBundledPanel();
    this.timing = { ...DEFAULT_TIMING, ...options.timing };
    this.now = options.now ?? Date.now;
    this.randomBytes = options.randomBytes ?? defaultRandomBytes;
    this.authOnTimeout = options.authOnTimeout ?? false;
    this.baseMasterGainDb = options.baseMasterGainDb ?? EQ_DEFAULT_BASE_GAIN_DB;
    this.state = emptySnapshot(link.deviceId, link.mtu);
  }

  on<K extends keyof BudsEvents>(event: K, listener: Listener<K>): Unsubscribe {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<never>);
    return () => set.delete(listener as Listener<never>);
  }

  private emit<K extends keyof BudsEvents>(event: K, value: BudsEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set || this.disposed) return;
    for (const listener of set) {
      try {
        (listener as Listener<K>)(value);
      } catch (error) {
        this.note(`listener for ${event} threw: ${String(error)}`);
      }
    }
  }

  /** A copy, safe to hand to a store. */
  snapshot(): BudsSnapshot {
    return {
      ...this.state,
      keyFunctions: new Map(this.state.keyFunctions),
      gatt: [...this.state.gatt],
      unavailableCmdIds: [...this.state.unavailableCmdIds],
    };
  }

  /** Master gain base to persist across launches, like `SPKEY_LAST_Base_GAIN`. */
  get lastBaseMasterGainDb(): number {
    return this.baseMasterGainDb;
  }

  private note(note: string): void {
    this.wireLog.record({ at: this.now(), device: "buds", direction: "event", note });
  }

  private setPhase(phase: BudsPhase): void {
    if (this.state.phase === phase) return;
    this.state.phase = phase;
    this.note(`phase ${phase}`);
    this.emit("phase", phase);
  }

  private sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  connect(options: ConnectOptions = {}): Promise<void> {
    if (this.disposed) return Promise.reject(new BudsDisconnectedError("Client disposed"));
    if (this.state.phase === "ready") return Promise.resolve();
    this.connectPromise ??= this.runConnect(options).finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async runConnect({ refresh = true }: ConnectOptions): Promise<void> {
    this.setPhase("connecting");
    const run = ++this.connectRun;
    const assertCurrent = () => {
      if (run !== this.connectRun) throw new BudsDisconnectedError("Connect cancelled");
    };
    try {
      this.unsubscribers.push(this.link.onStateChange((state) => this.onLinkState(state)));
      if (this.link.state !== "connected") {
        await this.link.connect({ timeoutMs: this.timing.connectTimeoutMs });
        assertCurrent();
      }
      // Section 2.2: MTU first, then subscribe, then send. A refused MTU is not fatal.
      this.state.mtu = await this.link.requestMtu(REQUESTED_MTU).catch((error: unknown) => {
        this.note(`requestMtu failed: ${String(error)}`);
        return this.link.mtu;
      });
      assertCurrent();

      const writeCharacteristic = await this.enumerate();
      assertCurrent();
      this.writeWithResponse =
        writeCharacteristic.isWritableWithResponse ||
        !writeCharacteristic.isWritableWithoutResponse;

      this.startSession();
      this.unsubscribers.push(
        await this.link.subscribe(BUDS_SERVICE_UUID, BUDS_NOTIFY_UUID, (value) =>
          this.onNotify(value),
        ),
      );
      assertCurrent();

      const info = await this.fetchTargetInfo();
      this.targetInfoDone = true;
      this.state.targetInfo = info;
      this.emit("targetInfo", info);
      this.note(
        `target attr 19 ${info.expandFunctionRaw ?? "absent"}, find device ${info.supportsFindDevice ?? "unknown"}`,
      );

      await this.sendDeviceTime().catch((error: unknown) => {
        this.note(`time sync failed: ${String(error)}`);
      });

      // The catch above also swallows a drop, which must not come out as ready.
      assertCurrent();
      this.setPhase("ready");
      // Not awaited: a firmware that ignores it must not hold up the reads behind it.
      this.setId3Push(false).catch((error: unknown) => {
        this.note(`music info push off failed: ${String(error)}`);
      });
      if (refresh) await this.refreshAll();
      assertCurrent();
      this.startPolling();
    } catch (error) {
      this.teardown(error instanceof Error ? error : new BudsDisconnectedError());
      this.setPhase("disconnected");
      if (!this.disposed) await this.link.disconnect().catch(() => undefined);
      throw error;
    }
  }

  /** Spec open question 2: list everything first and fail clearly if A002 is not there. */
  private async enumerate(): Promise<GattCharacteristic> {
    const table = await this.link.discover();
    this.state.gatt = table;
    for (const characteristic of table) this.note(`gatt ${describeCharacteristic(characteristic)}`);
    this.emit("gatt", table);

    const inService = table.filter((c) => c.serviceUuid.toLowerCase() === BUDS_SERVICE_UUID);
    const write = inService.find((c) => c.uuid.toLowerCase() === BUDS_WRITE_UUID);
    const notify = inService.find((c) => c.uuid.toLowerCase() === BUDS_NOTIFY_UUID);
    if (!write || !notify) {
      const services = [...new Set(table.map((c) => c.serviceUuid))].join(", ");
      throw new BudsServiceMissingError(
        `Control service ${BUDS_SERVICE_UUID} incomplete. Found services: ${services}`,
      );
    }
    return write;
  }

  private startSession(): void {
    this.session = new RcspSession({
      responseTimeoutMs: this.timing.responseTimeoutMs,
      chunkOversizeFrames: CHUNK_OVERSIZE_FRAMES,
      getMtu: () => this.state.mtu,
      writeChunk: async (chunk) => {
        this.wireLog.record({
          at: this.now(),
          device: "buds",
          direction: "tx",
          characteristic: BUDS_WRITE_UUID,
          data: chunk,
        });
        await this.writeWithRetry(chunk);
      },
      onDeviceCommand: (frame) => this.onDeviceCommand(frame),
      onDeviceCommandError: (frame, error) => {
        this.note(`device command ${frame.opcode} dropped: ${String(error)}`);
      },
      onOrphanResponse: (frame) => {
        this.note(`orphan response op ${frame.opcode} sn ${frame.sn}: ${hex(frame.payload)}`);
      },
    });
  }

  private async writeWithRetry(chunk: Uint8Array): Promise<void> {
    const write = () =>
      this.link.write(BUDS_SERVICE_UUID, BUDS_WRITE_UUID, chunk, {
        withResponse: this.writeWithResponse,
      });
    try {
      await write();
    } catch {
      await this.sleep(WRITE_RETRY_MS);
      try {
        await write();
      } catch (error) {
        this.abandonSession(`write failed: ${String(error)}`);
        throw new BudsDisconnectedError(`Write failed: ${String(error)}`);
      }
    }
  }

  /** The link is unusable and no drop event may ever come. A connect in progress fails by itself. */
  private abandonSession(why: string): void {
    if (this.state.phase !== "ready") return;
    this.note(`session abandoned: ${why}`);
    this.teardown(new BudsDisconnectedError(why));
    this.setPhase("disconnected");
    this.link.disconnect().catch(() => undefined);
  }

  private onNotify(value: Uint8Array): void {
    this.silentPolls = 0;
    this.wireLog.record({
      at: this.now(),
      device: "buds",
      direction: "rx",
      characteristic: BUDS_NOTIFY_UUID,
      data: value,
    });
    if (this.authInbox) {
      // Section 4.2: while auth is pending, notifications bypass the frame parser.
      if (isAuthMessage(value)) this.authInbox.push(value);
      return;
    }
    if (
      TREAT_UNSOLICITED_CHALLENGE_AS_AUTH_DEMAND &&
      !this.targetInfoDone &&
      isAuthChallenge(value)
    ) {
      this.note("device sent an auth challenge");
      this.session?.failAll(new BudsAuthDemandedError());
      return;
    }
    this.session?.feed(value);
  }

  private onLinkState(state: LinkState): void {
    if (state !== "disconnected" || this.state.phase === "idle") return;
    const reason = this.link.dropReason;
    if (reason !== null) this.note(`link down: ${reason ?? "reason unknown"}`);
    if (this.state.phase === "disconnected") return;
    this.teardown(new BudsDisconnectedError());
    this.setPhase("disconnected");
  }

  private teardown(error: Error): void {
    this.connectRun++;
    this.silentPolls = 0;
    if (this.pollTimer !== null) clearInterval(this.pollTimer);
    this.pollTimer = null;
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers = [];
    this.session?.failAll(error);
    this.session = null;
    this.authInbox = null;
    this.targetInfoDone = false;
    for (const waiter of this.waiters) {
      this.dropWaiter(waiter);
      waiter.reject(error);
    }
  }

  async disconnect(): Promise<void> {
    this.teardown(new BudsDisconnectedError());
    this.setPhase("disconnected");
    await this.link.disconnect();
  }

  /**
   * Detaches from the link. The client cannot be used afterwards. "disconnected" goes out now and
   * nothing after it: whatever is still unwinding here finishes without touching the link, which
   * the next client may already be using.
   */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.teardown(new BudsDisconnectedError());
    this.setPhase("disconnected");
    this.disposed = true;
    await this.link.disconnect();
  }

  private requireSession(): RcspSession {
    if (!this.session) throw new BudsDisconnectedError("Buds not connected");
    return this.session;
  }

  private async fetchTargetInfo(): Promise<TargetInfo> {
    try {
      return await this.requestTargetInfo();
    } catch (error) {
      const demanded = error instanceof BudsAuthDemandedError;
      if (!demanded && !(this.authOnTimeout && error instanceof BudsTimeoutError)) throw error;
      await this.runAuth();
      return this.requestTargetInfo();
    }
  }

  private async requestTargetInfo(): Promise<TargetInfo> {
    for (let attempt = 0; ; attempt++) {
      const frame = await this.requireSession().request(OP.GetTargetInfo, targetInfoParams());
      if (frame.status === STATUS_OK) return parseTargetInfo(frame.payload);
      if (frame.status !== STATUS_BUSY || attempt >= this.timing.busyRetries) {
        throw new BudsStatusError(OP.GetTargetInfo, frame.status ?? -1);
      }
      await this.sleep(this.timing.busyRetryMs);
    }
  }

  /** Re-reads target info, for example after a mandatory upgrade flag changed. */
  async readTargetInfo(): Promise<TargetInfo> {
    const info = await this.requestTargetInfo();
    this.state.targetInfo = info;
    this.emit("targetInfo", info);
    return info;
  }

  private async runAuth(): Promise<void> {
    const session = this.requireSession();
    const inbox = new AuthInbox();
    this.authInbox = inbox;
    this.setPhase("authenticating");
    try {
      await runDeviceAuth({
        write: (data) => session.writeRaw(data),
        next: (timeoutMs) => inbox.next(timeoutMs),
        sleep: (ms) => this.sleep(ms),
        randomBytes: this.randomBytes,
      });
      this.state.authenticated = true;
      this.note("auth complete");
    } finally {
      this.authInbox = null;
      session.parser.reset();
      if (this.state.phase === "authenticating") this.setPhase("connecting");
    }
  }

  private async sendDeviceTime(): Promise<void> {
    await this.writeAdv(timeParams(Math.floor(this.now() / 1000)));
  }

  private onDeviceCommand(frame: RcspFrame): void {
    switch (frame.opcode) {
      case OP.QcyCustom: {
        const message = parseQcyMessage(frame.payload);
        if (message) {
          this.emit("device", { type: "qcy", message });
          this.applyMessage(message, "notify");
        }
        break;
      }
      case OP.SysInfoUpdate: {
        const update = parseSysInfoUpdate(frame.payload);
        if (update) this.emit("device", { type: "sysInfo", update });
        break;
      }
      case OP.SearchDevice: {
        const notice = parseSearchDeviceNotice(frame.payload);
        this.note(`find device notice ${hex(frame.payload)}`);
        this.state.findDevice = notice;
        this.emit("findDevice", notice);
        break;
      }
      case OP.AdvNotify: {
        const info = parseAdvNotify(frame.payload);
        if (info) this.emit("device", { type: "advNotify", info });
        break;
      }
      case OP.AdvDeviceRequest: {
        const operation = frame.payload[0] ?? -1;
        this.emit("device", { type: "advRequest", operation });
        if (operation === ADV_REQUEST.syncTime) {
          this.sendDeviceTime().catch((error: unknown) => {
            this.note(`time sync failed: ${String(error)}`);
          });
        } else if (
          operation === ADV_REQUEST.rereadAdv ||
          operation === ADV_REQUEST.syncDeviceInfo
        ) {
          this.syncAdvInfo();
        }
        break;
      }
      default:
        this.emit("device", { type: "other", opcode: frame.opcode, payload: frame.payload });
    }
  }

  private applyMessage({ id, data }: QcyMessage, source: MessageSource): void {
    this.applyState(id, data, source);
    for (const waiter of this.waiters) {
      if (waiter.id === id) {
        this.dropWaiter(waiter);
        waiter.resolve(data);
      }
    }
  }

  private applyState(id: number, data: Uint8Array, source: MessageSource): void {
    const state = this.state;
    const single = decodeSingleValue(data);
    switch (id) {
      case QCY.Battery: {
        const battery = decodeBattery(data);
        if (!battery) return;
        state.battery = battery;
        state.bothBudsAvailable = battery.left.available && battery.right.available;
        this.emit("battery", battery);
        return;
      }
      case QCY.Version: {
        const firmware = decodeVersion(data);
        if (!firmware) return;
        state.firmware = firmware;
        this.emit("firmware", firmware);
        return;
      }
      case QCY.Anc: {
        const anc = decodeAnc(data);
        if (anc) this.applyAnc(anc, source);
        return;
      }
      case QCY.MultiEq:
      case QCY.MultiEq2: {
        const eq = decodeEqParams(id, data);
        if (!eq) return;
        state.eq = eq;
        this.eqEverSet = true;
        this.emit("eq", eq);
        return;
      }
      case QCY.KeyFunction:
        state.keyFunctions = decodeKeyFunctions(data);
        this.emit("keyFunctions", state.keyFunctions);
        return;
      case QCY.PairName:
        state.name = decodeNulString(data);
        this.emit("name", state.name);
        return;
      case QCY.PowerManager: {
        const power = decodePowerManager(data);
        if (!power) return;
        state.powerManager = power;
        this.emit("powerManager", power);
        return;
      }
      case QCY.PhoneInfo: {
        const phones = decodePairedPhones(data);
        if (!phones) return;
        state.pairedPhones = phones;
        this.emit("pairedPhones", phones);
        return;
      }
      case QCY.PhoneStatus: {
        const status = decodePhoneStatus(data);
        if (status) this.emit("phoneStatus", status);
        return;
      }
      default:
        break;
    }
    if (single === null) return;
    switch (id) {
      case QCY.GameMode:
        state.gameMode = data[0] === 1;
        this.emit("gameMode", state.gameMode);
        break;
      case QCY.SleepMode:
        state.sleepMode = data[0] === 1;
        this.emit("sleepMode", state.sleepMode);
        break;
      case QCY.Balance:
        state.balance = data[0]!;
        this.emit("balance", state.balance);
        break;
      case QCY.ToneVolume:
        state.toneVolume = data[0]!;
        this.emit("toneVolume", state.toneVolume);
        break;
      case QCY.Standby:
        state.standby = { value: single, key: hexKey(Uint8Array.of(single & 255, single >> 8)) };
        this.emit("standby", state.standby);
        break;
      case QCY.DualDevice:
        state.dualDevice = single === 1;
        this.emit("dualDevice", state.dualDevice);
        break;
      case QCY.EnvAdaptation:
        state.envAdaptation = single;
        this.emit("envAdaptation", single);
        break;
      default:
        break;
    }
  }

  private applyAnc(anc: AncState, source: MessageSource): void {
    // Only our own values are echoes. A different one is the device changing, from the earbud
    // button for one, and with no ANC polling a dropped report would stay wrong on screen.
    const now = this.now();
    this.ancSent = this.ancSent.filter((s) => now - s.at < this.timing.ancEchoWindowMs);
    if (source === "notify" && this.ancSent.some((s) => s.composite === anc.composite)) return;
    if (this.state.anc?.state.composite === anc.composite) return;
    const layout = this.panelValue.anc;
    const report = { state: anc, selection: layout ? resolveAncSelection(layout, anc) : null };
    this.state.anc = report;
    this.emit("anc", report);
  }

  get panel(): PanelModel {
    return this.panelValue;
  }

  /** The server may answer after connect. Later commands and reads follow the new panel. */
  setPanel(panel: PanelModel): void {
    this.panelValue = panel;
  }

  private dropWaiter(waiter: QcyWaiter): void {
    if (waiter.timer !== null) clearTimeout(waiter.timer);
    this.waiters.delete(waiter);
  }

  private async sendQcy(payload: Uint8Array, options?: RequestOptions): Promise<void> {
    const frame = await this.requireSession().request(OP.QcyCustom, payload, options);
    if (frame.status !== STATUS_OK) {
      throw new BudsStatusError(OP.QcyCustom, frame.status ?? -1);
    }
    const message = parseQcyMessage(frame.payload);
    if (message) this.applyMessage(message, "response");
  }

  /**
   * The answer can arrive in the RCSP response or as a device command, because the vendor parses
   * both the same way (JLD:160-162, 1020-1025).
   */
  private async readQcy(id: number, options?: RequestOptions): Promise<Uint8Array> {
    let waiter!: QcyWaiter;
    const answer = new Promise<Uint8Array>((resolve, reject) => {
      waiter = { id, resolve, reject, timer: null };
      this.waiters.add(waiter);
    });
    answer.catch(() => undefined);
    try {
      await this.sendQcy(qcyRead(id), options);
    } catch (error) {
      this.dropWaiter(waiter);
      throw error;
    }
    if (this.waiters.has(waiter)) {
      waiter.timer = setTimeout(() => {
        this.dropWaiter(waiter);
        waiter.reject(new BudsTimeoutError(`No data for QCY id 0x${id.toString(16)}`));
      }, this.timing.responseTimeoutMs);
    }
    return answer;
  }

  /** For commands that drop the link: no resend, and silence is not an error. */
  private async sendFinal(payload: Uint8Array): Promise<FinalCommandResult> {
    try {
      await this.sendQcy(payload, { resends: 0 });
      return { acknowledged: true };
    } catch (error) {
      if (error instanceof BudsTimeoutError || error instanceof BudsDisconnectedError) {
        return { acknowledged: false };
      }
      throw error;
    }
  }

  /** Turns the buds' music info pushes on or off for this session. */
  async setId3Push(on: boolean): Promise<void> {
    const params = concat(ID3_PUSH_SWITCH, [on ? 1 : 0]);
    const frame = await this.requireSession().request(OP.Function, params);
    if (frame.status !== STATUS_OK) throw new BudsStatusError(OP.Function, frame.status ?? -1);
  }

  private async writeAdv(params: Uint8Array): Promise<void> {
    const frame = await this.requireSession().request(OP.SetAdvInfo, params);
    if (frame.status !== STATUS_OK) {
      throw new BudsStatusError(OP.SetAdvInfo, frame.status ?? -1);
    }
    const result = frame.payload[0] ?? 0;
    if (result !== 0) throw new BudsProtocolError(`ADV set returned result ${result}`);
  }

  /** Reads everything the panel lists, in vendor order. Failures are recorded, not thrown. */
  async refreshAll(): Promise<void> {
    const once = { resends: 0 };
    const read = async (id: number) => {
      try {
        await this.readQcy(id, once);
        this.state.unavailableCmdIds = this.state.unavailableCmdIds.filter((x) => x !== id);
      } catch (error) {
        if (error instanceof BudsDisconnectedError) throw error;
        if (!(error instanceof BudsError)) throw error;
        this.note(`read 0x${id.toString(16)} failed: ${error.message}`);
        if (!this.state.unavailableCmdIds.includes(id)) this.state.unavailableCmdIds.push(id);
      }
    };

    await read(QCY.Battery);
    await this.sleep(this.timing.groupGapMs);
    await read(QCY.MultiEq2);
    await this.sleep(this.timing.groupGapMs);
    await read(QCY.KeyFunction);
    await this.sleep(this.timing.groupGapMs);
    await read(QCY.PairName);
    await this.sleep(this.timing.groupGapMs);
    await read(QCY.Version);
    await this.sleep(this.timing.groupGapMs);
    for (const id of this.panelValue.readCmdIds) {
      await read(id);
      await this.sleep(this.timing.readGapMs);
    }
    if (this.panelValue.balance) await read(QCY.Balance);
    await this.sleep(this.timing.groupGapMs);
    await this.refreshAdvInfo();
  }

  /**
   * The connect-time ADV read decides whether in-ear detection exists on this connection: a valid
   * attr 8 shows it, anything else (no answer, a refusal, no attr 8) hides it again.
   */
  private async refreshAdvInfo(): Promise<void> {
    try {
      const info = await this.readAdvInfo();
      if (info.inEar === null) this.setInEarState(null);
    } catch (error) {
      if (error instanceof BudsDisconnectedError) throw error;
      if (!(error instanceof BudsError)) throw error;
      this.note(`adv info read failed: ${error.message}`);
      this.setInEarState(null);
    }
  }

  /** The buds asked for a re-read (op 0xC4). One at a time: they ask in bursts. */
  private syncAdvInfo(): void {
    if (this.state.phase !== "ready" || this.advSync) return;
    this.advSync = this.readAdvInfo()
      .catch((error: unknown) => {
        this.note(`adv info sync failed: ${String(error)}`);
      })
      .finally(() => {
        this.advSync = null;
      });
  }

  /**
   * Op 0xC1 with every attribute. Only in-ear is used; the note names what else the firmware has,
   * and the bytes are in the wire log. No resends: a firmware without the ADV read stays silent.
   */
  async readAdvInfo(): Promise<AdvInfo> {
    const frame = await this.requireSession().request(
      OP.GetAdvInfo,
      advReadParams(ADV_READ_ALL_MASK),
      { resends: 0 },
    );
    if (frame.status !== STATUS_OK) throw new BudsStatusError(OP.GetAdvInfo, frame.status ?? -1);
    const info = parseAdvInfo(frame.payload);
    const attrs = info.attrs.map((ltv) => ltv.attr).join(", ") || "none";
    const inEar = info.inEar === null ? "unknown" : info.inEar ? "on" : "off";
    this.note(`adv info attrs ${attrs}, in-ear ${inEar}`);
    if (info.inEar !== null) this.setInEarState(info.inEar);
    return info;
  }

  private setInEarState(value: boolean | null): void {
    if (this.state.inEar === value) return;
    this.state.inEar = value;
    this.emit("inEar", value);
  }

  private startPolling(): void {
    if (this.timing.batteryPollMs <= 0 || this.pollTimer !== null) return;
    this.pollTimer = setInterval(() => {
      this.readBattery().catch((error: unknown) => {
        this.note(`battery poll failed: ${String(error)}`);
        if (!(error instanceof BudsTimeoutError)) return;
        if (++this.silentPolls >= SILENT_POLLS_TO_DROP)
          this.abandonSession("buds stopped answering");
      });
    }, this.timing.batteryPollMs);
  }

  async readBattery(): Promise<BatteryState> {
    await this.readQcy(QCY.Battery);
    return this.required(this.state.battery, "battery");
  }

  private required<T>(value: T | null, what: string): T {
    if (value === null) throw new BudsProtocolError(`Malformed ${what} reply`);
    return value;
  }

  /** `a.b.c`, left bud. Expect 2.0.5. */
  async readFirmwareVersion(): Promise<FirmwareVersions> {
    await this.readQcy(QCY.Version);
    return this.required(this.state.firmware, "version");
  }

  /** Request to send yourself. Null for versions the vendor skips. Reads the version if needed. */
  async firmwareLookupRequest(): Promise<FirmwareLookupRequest | null> {
    const version = this.state.firmware?.left ?? (await this.readFirmwareVersion()).left;
    return shouldCheckFirmware(version) ? buildFirmwareLookupRequest(version) : null;
  }

  async readAnc(): Promise<AncReport> {
    await this.readQcy(QCY.Anc);
    return this.required(this.state.anc, "ANC");
  }

  /** Any composite above 255, like `setNoiseMode`. Sets are spaced 500 ms apart. */
  setAncCommand(composite: number): Promise<AncReport> {
    const payload = encodeAncComposite(composite);
    const run = async () => {
      await this.sleep(this.lastAncSetAt + this.timing.ancMinIntervalMs - this.now());
      this.lastAncSetAt = this.now();
      const sent = this.required(decodeAnc(payload.subarray(2)), "ANC");
      this.ancSent.push({ composite: sent.composite, at: this.lastAncSetAt });
      await this.sendQcy(payload);
      this.applyAnc(sent, "response");
      return this.required(this.state.anc, "ANC");
    };
    const result = this.ancTail.then(run, run);
    this.ancTail = result.catch(() => undefined);
    return result;
  }

  private ancLayout() {
    if (!this.panelValue.anc) throw new BudsError("Panel has no ANC layout");
    return this.panelValue.anc;
  }

  /** Selects a top-level ANC row at its panel default. */
  setAncMode(key: AncModeKey): Promise<AncReport> {
    const mode = this.ancLayout().modes.find((row) => row.key === key);
    if (!mode) throw new BudsError(`Panel has no ANC mode ${key}`);
    return this.setAncCommand(mode.defaultCmd);
  }

  /** Selects a noise canceling scene. Without `level`, keeps the current level when it fits. */
  setAncScene(key: AncSceneKey, level?: number): Promise<AncReport> {
    const scenes = this.ancLayout().modes.flatMap((mode) => mode.scenes);
    const scene = scenes.find((row) => row.key === key);
    if (!scene) throw new BudsError(`Panel has no ANC scene ${key}`);
    const current = this.state.anc?.selection?.level ?? 0;
    return this.setAncCommand(ancSceneCommand(scene, level ?? Math.min(current, scene.levels - 1)));
  }

  /** Level within the current scene. */
  setAncLevel(level: number): Promise<AncReport> {
    const scene = this.state.anc?.selection?.scene;
    if (!scene) throw new BudsError("No active ANC scene");
    return this.setAncCommand(ancSceneCommand(scene, level));
  }

  /** 0 means off. Other values index the panel's `envAdaptation` labels. */
  async readEnvAdaptation(): Promise<number> {
    await this.readQcy(QCY.EnvAdaptation);
    return this.required(this.state.envAdaptation, "environment adaptation");
  }

  async setEnvAdaptation(on: boolean): Promise<void> {
    await this.sendQcy(encodeEnvAdaptation(on));
    this.state.envAdaptation = on ? 1 : 0;
    this.emit("envAdaptation", this.state.envAdaptation);
  }

  private eqLayout(): PanelEqLayout {
    if (!this.panelValue.eq) throw new BudsError("Panel has no EQ layout");
    return this.panelValue.eq;
  }

  private encodeEq(index: number, masterGainDb: number, bands: EqBand[]): Uint8Array {
    switch (this.eqLayout().bandFormat) {
      case "typed":
        return encodeEqParamsTyped(index, masterGainDb, bands);
      case "plain":
        return encodeEqParams(index, masterGainDb, bands);
      default:
        throw new BudsError("Panel EQ is not parametric");
    }
  }

  private async sendEq(index: number, masterGainDb: number, bands: EqBand[]): Promise<EqState> {
    const payload = this.encodeEq(index, masterGainDb, bands);
    await this.sendQcy(payload);
    this.eqEverSet = true;
    const eq = { cmdId: payload[0]!, index, masterGainDb, bands };
    this.state.eq = eq;
    this.emit("eq", eq);
    return eq;
  }

  /** Reads 0x20 and 0x22 like `getEQInfoFQG`. The format the panel uses wins. */
  async readEq(): Promise<EqState | null> {
    const once = { resends: 0 };
    const preferred = this.eqLayout().bandFormat === "plain" ? QCY.MultiEq : QCY.MultiEq2;
    const other = preferred === QCY.MultiEq ? QCY.MultiEq2 : QCY.MultiEq;
    await this.readQcy(other, once).catch(() => undefined);
    await this.readQcy(preferred, once);
    return this.state.eq;
  }

  async applyEqPreset(id: number): Promise<EqState> {
    const preset = this.eqLayout().presets.find((row) => row.id === id);
    if (!preset) throw new RangeError(`No EQ preset ${id}`);
    const eq = await this.sendEq(preset.id, preset.masterGainDb, preset.bands);
    this.baseMasterGainDb = preset.masterGainDb;
    return eq;
  }

  /** One gain per panel band, in dB. Clamped to the panel range. */
  setCustomEq(gainsDb: number[]): Promise<EqState> {
    const layout = this.eqLayout();
    const bands = customEqBands(layout, gainsDb);
    const masterGainDb = computeMasterGain(bands, layout.volumeLevel, this.baseMasterGainDb);
    const index = this.eqEverSet ? EQ_INDEX_CUSTOM : EQ_INDEX_CUSTOM_FIRST;
    return this.sendEq(index, masterGainDb, bands);
  }

  /**
   * For a curve still under the finger: written without waiting for a reply, so a firmware that
   * never answers cannot hold the drag back. State stays as it was until `setCustomEq` confirms
   * the curve the finger stopped on.
   */
  async previewCustomEq(gainsDb: number[]): Promise<void> {
    const layout = this.eqLayout();
    const bands = customEqBands(layout, gainsDb);
    const masterGainDb = computeMasterGain(bands, layout.volumeLevel, this.baseMasterGainDb);
    const index = this.eqEverSet ? EQ_INDEX_CUSTOM : EQ_INDEX_CUSTOM_FIRST;
    await this.requireSession().sendWithoutReply(
      OP.QcyCustom,
      this.encodeEq(index, masterGainDb, bands),
    );
  }

  private async sendSearchDevice(params: Uint8Array, options?: RequestOptions): Promise<void> {
    const frame = await this.requireSession().request(OP.SearchDevice, params, options);
    if (frame.status !== STATUS_OK) {
      throw new BudsStatusError(OP.SearchDevice, frame.status ?? -1);
    }
    const result = frame.payload[0] ?? 0;
    if (result !== 0) throw new BudsFindDeviceRefusedError(result);
  }

  /**
   * Rings the buds through their own speakers. Resolves only once the device accepted.
   * UNVERIFIED: vendor app never sends this for 0x8072.
   */
  startFindDevice(way: RingWay = "both", seconds = RING_DEFAULT_SECONDS): Promise<void> {
    return this.sendSearchDevice(searchDeviceRingParams(seconds, way), { resends: 1 });
  }

  /** UNVERIFIED: vendor app never sends this for 0x8072. */
  stopFindDevice(): Promise<void> {
    return this.sendSearchDevice(searchDeviceStopParams());
  }

  async readKeyFunctions(): Promise<Map<number, number>> {
    await this.readQcy(QCY.KeyFunction);
    return new Map(this.state.keyFunctions);
  }

  /** `event` is a KEY_EVENT name or number, `functionId` a panel row's `functions[].id`. */
  async setKeyFunction(event: KeyEventName | number, functionId: number): Promise<void> {
    const id = typeof event === "number" ? event : KEY_EVENT[event];
    await this.sendQcy(encodeKeyFunction(id, functionId));
    this.state.keyFunctions.set(id, functionId);
    this.emit("keyFunctions", new Map(this.state.keyFunctions));
  }

  async readBalance(): Promise<number> {
    await this.readQcy(QCY.Balance);
    return this.required(this.state.balance, "balance");
  }

  /** 0..100, centre 50. */
  async setBalance(value: number): Promise<void> {
    await this.sendQcy(encodeBalance(value));
    this.state.balance = value;
    this.emit("balance", value);
  }

  async readName(): Promise<string> {
    await this.readQcy(QCY.PairName);
    return this.required(this.state.name, "name");
  }

  async rename(name: string): Promise<void> {
    await this.sendQcy(encodePairName(name));
    this.state.name = name;
    this.emit("name", name);
  }

  async readToneVolume(): Promise<number> {
    await this.readQcy(QCY.ToneVolume);
    return this.required(this.state.toneVolume, "tone volume");
  }

  /** Panel values: 3, 5, 8. */
  async setToneVolume(value: number): Promise<void> {
    await this.sendQcy(encodeToneVolume(value));
    this.state.toneVolume = value;
    this.emit("toneVolume", value);
  }

  async readPowerManager(): Promise<PowerManagerState> {
    await this.readQcy(QCY.PowerManager);
    return this.required(this.state.powerManager, "power manager");
  }

  /** Timing power-off: 1..240 minutes. 0 is rejected here, because it means off now. */
  async setPowerOffTimer(minutes: number): Promise<void> {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > POWER_OFF_MAX_CUSTOM_MINUTES) {
      throw new RangeError(
        `Power-off timer must be 1..${POWER_OFF_MAX_CUSTOM_MINUTES}: ${minutes}`,
      );
    }
    await this.sendQcy(encodePowerManager(minutes));
  }

  async disablePowerOffTimer(): Promise<void> {
    await this.sendQcy(encodePowerManager(POWER_OFF_DISABLED));
  }

  /** Powers the buds off immediately. */
  powerOffNow(): Promise<FinalCommandResult> {
    return this.sendFinal(encodePowerManager(POWER_OFF_NOW));
  }

  async readDisconnectPowerOff(): Promise<StandbyState> {
    await this.readQcy(QCY.Standby);
    return this.required(this.state.standby, "standby");
  }

  /** `key` is a panel `disconnectPowerOff.options[].key`, such as `0500` or `FFFF`. */
  async setDisconnectPowerOff(key: string): Promise<void> {
    const bytes = fromHex(key);
    await this.sendQcy(qcyWrite(QCY.Standby, bytes));
    const value = decodeSingleValue(bytes) ?? 0;
    this.state.standby = { value, key: key.toUpperCase() };
    this.emit("standby", this.state.standby);
  }

  async readSleepMode(): Promise<boolean> {
    await this.readQcy(QCY.SleepMode);
    return this.required(this.state.sleepMode, "sleep mode");
  }

  async setSleepMode(on: boolean): Promise<void> {
    await this.sendQcy(encodeOnTwo(QCY.SleepMode, on));
    this.state.sleepMode = on;
    this.emit("sleepMode", on);
  }

  async readGameMode(): Promise<boolean> {
    await this.readQcy(QCY.GameMode);
    return this.required(this.state.gameMode, "game mode");
  }

  async setGameMode(on: boolean): Promise<void> {
    await this.sendQcy(encodeOnTwo(QCY.GameMode, on));
    this.state.gameMode = on;
    this.emit("gameMode", on);
  }

  async readDualDevice(): Promise<boolean> {
    await this.readQcy(QCY.DualDevice);
    return this.required(this.state.dualDevice, "dual device");
  }

  /** The panel warns that turning this on restarts the buds, so silence is not an error. */
  async setDualDevice(on: boolean): Promise<FinalCommandResult> {
    const item = this.panelValue.items.find(
      (row): row is PanelSwitchItem => row.kind === "switch" && row.cmdId === QCY.DualDevice,
    );
    const payload = item
      ? fromHex(on ? item.onCmd : item.offCmd)
      : qcyWrite(QCY.DualDevice, [on ? 1 : 0]);
    const result = await this.sendFinal(payload);
    this.state.dualDevice = on;
    this.emit("dualDevice", on);
    return result;
  }

  /** Dispatches a panel switch row the way `SingleSwitchItemView` does on JL. */
  async setPanelSwitch(item: PanelSwitchItem, on: boolean): Promise<void> {
    switch (item.itemType) {
      case 201:
        return this.setInEar(on);
      case 204:
        return this.setSleepMode(on);
      case 206:
        return this.setGameMode(on);
      default:
        if (item.cmdId === QCY.DualDevice) {
          await this.setDualDevice(on);
          return;
        }
        await this.sendQcy(fromHex(on ? item.onCmd : item.offCmd));
    }
  }

  /** In-ear only, the read-back after a set. A value other than 1 or 2 is an error, not off. */
  async readInEar(): Promise<boolean> {
    const frame = await this.requireSession().request(
      OP.GetAdvInfo,
      advReadParams(IN_EAR_READ_MASK),
    );
    if (frame.status !== STATUS_OK) throw new BudsStatusError(OP.GetAdvInfo, frame.status ?? -1);
    const { inEar } = parseAdvInfo(frame.payload);
    if (inEar === null) throw new BudsProtocolError("No in-ear attribute");
    this.setInEarState(inEar);
    return inEar;
  }

  /**
   * In-ear detection, on the JL-native path even on this device (section 5.3).
   * UNVERIFIED: panel-32882 has no in-ear row, so this firmware may not act on it.
   */
  async setInEar(on: boolean): Promise<void> {
    await this.writeAdv(inEarParams(on));
    this.setInEarState(on);
  }

  async readPairedPhones(): Promise<PairedPhoneList> {
    // Firmware 2.0.5 never answers this: don't spend 8 s on resends to learn that.
    await this.readQcy(QCY.PhoneInfo, { resends: 0 });
    return this.required(this.state.pairedPhones, "paired phones");
  }

  async phoneAction(action: PhoneActionName, mac: string): Promise<void> {
    await this.sendQcy(encodePhoneAction(PHONE_ACTION[action], mac));
  }

  /** Button functions and EQ return to factory defaults. */
  restoreDefaults(): Promise<FinalCommandResult> {
    return this.sendFinal(qcyWrite(QCY.ResetDefault));
  }

  /** Forgets paired phones. The buds disconnect afterwards. */
  clearPairing(): Promise<FinalCommandResult> {
    return this.sendFinal(qcyWrite(QCY.ClearPairing));
  }

  factoryReset(): Promise<FinalCommandResult> {
    return this.sendFinal(qcyWrite(QCY.FactoryReset));
  }

  /** Dispatches a panel action row (`0000000A` character on JL, QCM:1345-1369). */
  runPanelAction(item: PanelActionItem | PanelActionName): Promise<FinalCommandResult> {
    const action = typeof item === "string" ? item : item.action;
    switch (action) {
      case "restoreDefaults":
        return this.restoreDefaults();
      case "clearPairing":
        return this.clearPairing();
      case "factoryReset":
        return this.factoryReset();
      default:
        throw new BudsError("Panel action has no known command");
    }
  }
}
