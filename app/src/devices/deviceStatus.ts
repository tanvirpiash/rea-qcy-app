/**
 * What the ongoing notification shows, as data. Pure, so missing values, last known values, change
 * detection and throttling are all testable without a phone. Kotlin only draws what arrives here.
 */

import type {
  AncMode,
  BatteryLevel,
  BudsStatus,
  DeviceConnection,
  DeviceStatus,
  WatchStatus,
} from "../../modules/qcy-native/types";
import type { BudBattery } from "../protocols/buds/advert";
import { type PanelAncLayout, resolveAncSelection } from "../protocols/buds/panel";
import type { AncState } from "../protocols/buds/qcy";
import type { DevicePhase } from "../store/device";

/** At most this often: a notification update wakes SystemUI, and the shade cannot be read faster. */
export const STATUS_MIN_GAP_MS = 5000;

/** Button order on the notification. */
const ANC_BUTTONS: readonly AncMode[] = ["noiseCanceling", "transparency", "normal"];

export interface WatchInputs {
  name: string;
  phase: DevicePhase;
  battery: number | null;
  charging: boolean;
  steps: number | null;
  stepGoal: number | null;
  heartRate: number | null;
  lastSyncAt: number | null;
}

export interface BudsInputs {
  name: string;
  phase: DevicePhase;
  colorIndex: number | null;
  left: BudBattery | null;
  right: BudBattery | null;
  box: BudBattery | null;
  anc: PanelAncLayout | null;
  ancState: AncState | null;
}

export interface StatusInputs {
  /** Calendar day of `steps`. */
  today: string;
  /** Null when not bound. */
  watch: WatchInputs | null;
  buds: BudsInputs | null;
}

const connectionOf = (phase: DevicePhase): DeviceConnection => {
  if (phase === "connected") return "connected";
  return phase === "disconnected" || phase === "unbound" ? "disconnected" : "connecting";
};

/** A number worth showing: `min` is 1 where the device reports 0 for "no reading". */
const known = (value: number | null | undefined, min = 0): number | undefined =>
  value !== null && value !== undefined && Number.isFinite(value) && value >= min
    ? Math.round(value)
    : undefined;

const level = (percent: number | null, charging: boolean): BatteryLevel | undefined => {
  const value = known(percent);
  if (value === undefined) return undefined;
  const clamped = Math.min(100, value);
  return charging ? { percent: clamped, charging } : { percent: clamped };
};

const budLevel = (battery: BudBattery | null, connected: boolean): BatteryLevel | undefined =>
  battery?.available ? level(battery.percent, connected && battery.charging) : undefined;

/** The current mode and the modes to offer, both limited to what the panel really has. */
export function ancStatus(
  anc: PanelAncLayout | null,
  state: AncState | null,
): Pick<BudsStatus, "anc" | "ancModes"> {
  if (!anc) return {};
  const offered = ANC_BUTTONS.filter((mode) => anc.modes.some((row) => row.key === mode));
  const current = state ? (resolveAncSelection(anc, state).mode?.key ?? undefined) : undefined;
  return {
    ...(current ? { anc: current } : {}),
    ...(offered.length > 0 ? { ancModes: offered } : {}),
  };
}

/** The command that selects a mode. Null when the panel has no such mode. */
export const ancCommand = (anc: PanelAncLayout | null, mode: AncMode): number | null =>
  anc?.modes.find((row) => row.key === mode)?.defaultCmd ?? null;

function watchStatus(inputs: WatchInputs, today: string): WatchStatus {
  const connection = connectionOf(inputs.phase);
  const battery = level(inputs.battery, connection === "connected" && inputs.charging);
  const steps = known(inputs.steps);
  const stepGoal = known(inputs.stepGoal, 1);
  const heartRate = known(inputs.heartRate, 1);
  const lastSyncAt = known(inputs.lastSyncAt, 1);
  return {
    name: inputs.name,
    connection,
    ...(battery && { battery }),
    ...(steps !== undefined && { steps, stepsDay: today }),
    ...(stepGoal !== undefined && { stepGoal }),
    ...(heartRate !== undefined && { heartRate }),
    ...(lastSyncAt !== undefined && { lastSyncAt }),
  };
}

function budsStatus(inputs: BudsInputs): BudsStatus {
  const connection = connectionOf(inputs.phase);
  const connected = connection === "connected";
  const left = budLevel(inputs.left, connected);
  const right = budLevel(inputs.right, connected);
  const box = budLevel(inputs.box, connected);
  const colorIndex = known(inputs.colorIndex);
  return {
    name: inputs.name,
    connection,
    ...(colorIndex !== undefined && { colorIndex }),
    ...(left && { left }),
    ...(right && { right }),
    ...(box && { case: box }),
    ...ancStatus(inputs.anc, inputs.ancState),
  };
}

export function buildDeviceStatus({ today, watch, buds }: StatusInputs): DeviceStatus {
  return {
    ...(watch && { watch: watchStatus(watch, today) }),
    ...(buds && { buds: budsStatus(buds) }),
  };
}

const withoutCharging = (battery: BatteryLevel | undefined): BatteryLevel | undefined =>
  battery && { percent: battery.percent };

function lastKnownWatch(next: WatchStatus, previous: WatchStatus, today: string): WatchStatus {
  const battery = next.battery ?? withoutCharging(previous.battery);
  const sameDay = previous.stepsDay === today;
  const steps = next.steps ?? (sameDay ? previous.steps : undefined);
  const heartRate = next.heartRate ?? previous.heartRate;
  const lastSyncAt = next.lastSyncAt ?? previous.lastSyncAt;
  return {
    ...next,
    ...(battery && { battery }),
    ...(steps !== undefined && { steps, stepsDay: next.stepsDay ?? today }),
    ...(heartRate !== undefined && { heartRate }),
    ...(lastSyncAt !== undefined && { lastSyncAt }),
  };
}

function lastKnownBuds(next: BudsStatus, previous: BudsStatus): BudsStatus {
  const left = next.left ?? withoutCharging(previous.left);
  const right = next.right ?? withoutCharging(previous.right);
  const box = next.case ?? withoutCharging(previous.case);
  const anc = next.anc ?? previous.anc;
  return {
    ...next,
    ...(left && { left }),
    ...(right && { right }),
    ...(box && { case: box }),
    ...(anc && { anc }),
  };
}

/**
 * Fills the gaps of a device that is not connected from the last status sent, which survives a
 * restart in native storage. A connected device reports for itself, so nothing is carried over.
 * The notification labels these values as last known.
 */
export function withLastKnown(
  next: DeviceStatus,
  previous: DeviceStatus | null,
  today: string,
): DeviceStatus {
  const { watch, buds } = next;
  return {
    ...(watch && {
      watch:
        watch.connection !== "connected" && previous?.watch
          ? lastKnownWatch(watch, previous.watch, today)
          : watch,
    }),
    ...(buds && {
      buds:
        buds.connection !== "connected" && previous?.buds
          ? lastKnownBuds(buds, previous.buds)
          : buds,
    }),
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort()
      .map((key) => [key, canonical(source[key])]),
  );
}

/** True when both would draw the same notification. */
export const sameStatus = (a: DeviceStatus | null, b: DeviceStatus | null): boolean =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

export interface StatusThrottleDeps {
  send(status: DeviceStatus): void;
  now(): number;
  minGapMs?: number;
  setTimer?(run: () => void, ms: number): unknown;
  clearTimer?(timer: unknown): void;
}

/**
 * Sends only changes, at most once per gap. The first change goes out at once, and the newest one
 * held back goes out when the gap ends, so the notification always ends up on the latest state.
 */
export class StatusThrottle {
  private sentStatus: DeviceStatus | null = null;
  private sentAt = Number.NEGATIVE_INFINITY;
  private waiting: DeviceStatus | null = null;
  private timer: unknown = null;
  private readonly minGapMs: number;
  private readonly setTimer: NonNullable<StatusThrottleDeps["setTimer"]>;
  private readonly clearTimer: NonNullable<StatusThrottleDeps["clearTimer"]>;

  constructor(private readonly deps: StatusThrottleDeps) {
    this.minGapMs = deps.minGapMs ?? STATUS_MIN_GAP_MS;
    this.setTimer = deps.setTimer ?? setTimeout;
    this.clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer as never));
  }

  push(status: DeviceStatus): void {
    if (sameStatus(status, this.sentStatus)) {
      // Whatever was waiting has been overtaken by a return to what is on screen.
      this.waiting = null;
      return;
    }
    const wait = this.sentAt + this.minGapMs - this.deps.now();
    if (wait <= 0) {
      this.dispatch(status);
      return;
    }
    this.waiting = status;
    if (this.timer === null) {
      this.timer = this.setTimer(() => this.flush(), Math.min(wait, this.minGapMs));
    }
  }

  /** The service was started with this status: it is on screen without a send. */
  markSent(status: DeviceStatus): void {
    this.cancel();
    this.sentStatus = status;
    this.sentAt = this.deps.now();
  }

  /** The notification is gone: forget it, so the next one is drawn in full. */
  reset(): void {
    this.cancel();
    this.sentStatus = null;
    this.sentAt = Number.NEGATIVE_INFINITY;
  }

  private cancel(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.waiting = null;
  }

  private flush(): void {
    this.timer = null;
    const status = this.waiting;
    this.waiting = null;
    if (status) this.dispatch(status);
  }

  private dispatch(status: DeviceStatus): void {
    this.sentStatus = status;
    this.sentAt = this.deps.now();
    this.deps.send(status);
  }
}
