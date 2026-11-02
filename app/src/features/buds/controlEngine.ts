/**
 * Optimistic control state with the soft-failure rule (docs/design-system.md). A `set*` timeout may
 * mean the change applied, so it is never an error by itself: the shown value stays, a state read
 * settles it, and device events win over anything still pending. Pure TS, so it can be tested.
 *
 * Each control key runs one send at a time and only the newest value is ever sent: a drag or a
 * burst of taps cannot queue up stale commands behind a slow link.
 */

import { withTimeout } from "@/lib/withTimeout";
import { BudsDisconnectedError, BudsTimeoutError } from "@/protocols/buds/errors";

export type SendFailure = "soft" | "offline" | "hard";

export function classifyFailure(error: unknown): SendFailure {
  if (error instanceof BudsTimeoutError) return "soft";
  if (error instanceof BudsDisconnectedError) return "offline";
  return "hard";
}

export interface ControlCommand<T> {
  key: string;
  /** Shown until the device confirms or contradicts it. */
  value: T;
  send(): Promise<unknown>;
  /** State read for after a timeout. Without one the optimistic value stands. */
  reconcile?(): Promise<unknown>;
  /** The device-reported value for this control, compared to spot a device-side change. */
  observe?(): unknown;
  /** Minimum time between sends, for controls that apply while dragging. */
  minGapMs?: number;
}

export interface ControlEngineDeps {
  /** Every change of the visible overlay. */
  onChange(overlay: Readonly<Record<string, unknown>>): void;
  /** The device refused: the value has already reverted. */
  onRefused(key: string, error: unknown): void;
  /** Timeouts in a row with no read to settle them. Single timeouts stay silent. */
  onUnresponsive(key: string): void;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  /** How long a send or a read may take before it counts as a timeout. */
  deadlineMs?: number;
  /** How long an unconfirmed value may stay shown. */
  settleMs?: number;
  later?(ms: number, run: () => void): void;
}

/** Longer than any client timeout: this catches what never settles, not what is merely slow. */
const COMMAND_DEADLINE_MS = 20_000;
const SETTLE_MS = 15_000;

/** The second timeout in a row is worth a word, the first never is. */
const UNRESPONSIVE_AFTER = 2;

interface Slot {
  next: ControlCommand<unknown> | null;
  running: boolean;
  lastSentAt: number;
  softFailures: number;
  /** Serialised device value when the shown value was set, null when nothing is shown. */
  baseline: string | null;
  observe: (() => unknown) | null;
  /** Changes on every new value, so a late check can tell it has been overtaken. */
  generation: number;
}

const serialise = (value: unknown): string => JSON.stringify(value) ?? "null";

export class ControlEngine {
  private readonly slots = new Map<string, Slot>();
  private overlay: Record<string, unknown> = {};
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly later: (ms: number, run: () => void) => void;
  private readonly deadlineMs: number;
  private readonly settleMs: number;

  constructor(private readonly deps: ControlEngineDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.later = deps.later ?? ((ms, run) => void setTimeout(run, ms));
    this.deadlineMs = deps.deadlineMs ?? COMMAND_DEADLINE_MS;
    this.settleMs = deps.settleMs ?? SETTLE_MS;
  }

  /** A command that never settles would hold its key for ever, whatever the link did next. */
  private bounded(work: Promise<unknown>): Promise<unknown> {
    return withTimeout(work, this.deadlineMs, () => new BudsTimeoutError("No answer in time"));
  }

  get shown(): Readonly<Record<string, unknown>> {
    return this.overlay;
  }

  private slot(key: string): Slot {
    let slot = this.slots.get(key);
    if (!slot) {
      slot = {
        next: null,
        running: false,
        lastSentAt: Number.NEGATIVE_INFINITY,
        softFailures: 0,
        baseline: null,
        observe: null,
        generation: 0,
      };
      this.slots.set(key, slot);
    }
    return slot;
  }

  private show(key: string, value: unknown): void {
    this.overlay = { ...this.overlay, [key]: value };
    this.deps.onChange(this.overlay);
  }

  private hide(key: string): void {
    const slot = this.slots.get(key);
    if (slot) slot.baseline = null;
    if (!(key in this.overlay)) return;
    const { [key]: _removed, ...rest } = this.overlay;
    this.overlay = rest;
    this.deps.onChange(this.overlay);
  }

  /** Shows the value now and sends it when the key is free. */
  submit<T>(command: ControlCommand<T>): void {
    const slot = this.slot(command.key);
    slot.next = command as ControlCommand<unknown>;
    slot.generation++;
    slot.observe = command.observe ?? null;
    slot.baseline ??= command.observe ? serialise(command.observe()) : null;
    this.show(command.key, command.value);
    if (!slot.running) void this.run(command.key, slot);
  }

  private async run(key: string, slot: Slot): Promise<void> {
    slot.running = true;
    try {
      while (slot.next) {
        const gap = slot.next.minGapMs ?? 0;
        const wait = slot.lastSentAt + gap - this.now();
        if (wait > 0) await this.sleep(wait);
        const command = slot.next;
        if (!command) break;
        slot.next = null;
        slot.lastSentAt = this.now();
        await this.sendOne(key, slot, command);
      }
    } finally {
      slot.running = false;
    }
  }

  private async sendOne(key: string, slot: Slot, command: ControlCommand<unknown>): Promise<void> {
    let failure: SendFailure | null = null;
    let cause: unknown;
    try {
      await this.bounded(command.send());
    } catch (error) {
      failure = classifyFailure(error);
      cause = error;
    }
    if (failure === null) {
      slot.softFailures = 0;
      if (slot.next) this.rebase(slot);
      else this.hide(key);
      return;
    }
    if (slot.next) {
      // A newer value is on its way, so this outcome no longer matters.
      this.rebase(slot);
      return;
    }
    if (failure === "offline") {
      this.hide(key);
    } else if (failure === "hard") {
      this.hide(key);
      this.deps.onRefused(key, cause);
    } else {
      await this.settleAfterTimeout(key, slot, command);
    }
  }

  private async settleAfterTimeout(
    key: string,
    slot: Slot,
    command: ControlCommand<unknown>,
  ): Promise<void> {
    if (command.reconcile) {
      try {
        await this.bounded(command.reconcile());
        slot.softFailures = 0;
        if (!slot.next) this.hide(key);
        return;
      } catch (error) {
        if (classifyFailure(error) === "offline") {
          if (!slot.next) this.hide(key);
          return;
        }
      }
    }
    // Nothing could confirm it either way: keep what the user chose.
    slot.softFailures++;
    if (slot.softFailures === UNRESPONSIVE_AFTER) this.deps.onUnresponsive(key);
    const { generation } = slot;
    this.later(this.settleMs, () => void this.settleLate(key, slot, command, generation));
  }

  /**
   * The value stayed on trust. It cannot stay for ever: once the buds answer again they may report
   * the old value, which reads as "no change", and the screen would go on showing a choice that
   * never landed. So ask once more, then let what the device last reported show.
   */
  private async settleLate(
    key: string,
    slot: Slot,
    command: ControlCommand<unknown>,
    generation: number,
  ): Promise<void> {
    if (slot.generation !== generation) return;
    await (command.reconcile ? this.bounded(command.reconcile()) : Promise.resolve()).catch(
      () => undefined,
    );
    if (slot.generation === generation) this.hide(key);
  }

  /** Our own earlier send moved the device value: that is not a device-side change. */
  private rebase(slot: Slot): void {
    if (slot.baseline !== null && slot.observe) slot.baseline = serialise(slot.observe());
  }

  /** Call on every new device state: a device-side change wins over a pending value. */
  observe(): void {
    for (const [key, slot] of this.slots) {
      if (slot.baseline === null || !slot.observe || slot.next) continue;
      if (serialise(slot.observe()) !== slot.baseline) this.hide(key);
    }
  }

  /** The link went down: nothing pending can be confirmed any more. */
  clear(): void {
    for (const slot of this.slots.values()) {
      slot.next = null;
      slot.baseline = null;
      slot.softFailures = 0;
      slot.generation++;
    }
    if (Object.keys(this.overlay).length === 0) return;
    this.overlay = {};
    this.deps.onChange(this.overlay);
  }
}
