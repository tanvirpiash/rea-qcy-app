import { withDeadline } from "../lib/deadline";

/**
 * Keeps one device connected while it is wanted. Attempts are driven by what actually changes
 * reachability (adapter on, app foreground, a link or advert seen natively) through `nudge`. A
 * capped backoff is the fallback while the CPU is awake, for as many retries as `timerRetries`
 * allows. Its timers stop while the CPU sleeps, so a native alarm calls `retryIfDue`.
 */

export const RECONNECT_DELAYS_MS = [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000];

/** Longer than any healthy connect, including a watch restart. */
export const ATTEMPT_DEADLINE_MS = 120_000;

/** After a failed start with no screen open to offer a retry. */
export const BACKGROUND_START_DELAYS_MS = [5_000, 15_000, 60_000, 300_000];

/** A connect that never settled. The session behind it can't be trusted and must be replaced. */
export class ConnectDeadlineError extends Error {
  constructor() {
    super("connect attempt never finished");
  }
}

export class Backoff {
  private attempt = 0;

  /** Delays handed out since the last reset. */
  get used(): number {
    return this.attempt;
  }

  constructor(private readonly delays: readonly number[] = RECONNECT_DELAYS_MS) {}

  next(): number {
    const delay = this.delays[Math.min(this.attempt, this.delays.length - 1)]!;
    this.attempt++;
    return delay;
  }

  reset(): void {
    this.attempt = 0;
  }
}

/** Runs `work` until it succeeds, waiting a capped backoff between failures. */
export async function retryUntilDone(
  work: () => Promise<void>,
  options: {
    delays?: readonly number[];
    wait(ms: number): Promise<void>;
    onFailure(error: unknown): void;
  },
): Promise<void> {
  const backoff = new Backoff(options.delays ?? BACKGROUND_START_DELAYS_MS);
  for (;;) {
    try {
      await work();
      return;
    } catch (error) {
      options.onFailure(error);
      await options.wait(backoff.next());
    }
  }
}

export interface SupervisorOptions {
  connect(): Promise<void>;
  isUp(): boolean;
  /** Bluetooth on and the device bound. */
  canTry(): boolean;
  onFailure(error: unknown): void;
  /** Epoch ms of the next attempt, null when none is pending. */
  onRetry(at: number | null): void;
  /**
   * An attempt started, with what started it, or ended. Abandoned attempts report their end when
   * they are abandoned.
   */
  onAttempt?(active: boolean, reason?: string): void;
  now(): number;
  delays?: readonly number[];
  /**
   * Timer retries after a failure before only a nudge or `retryIfDue` tries again. Unlimited when
   * left out. For a device that is out of reach for hours, where blind attempts never succeed.
   */
  timerRetries?: number;
  deadlineMs?: number;
}

export class ConnectionSupervisor {
  private wanted = false;
  private attempting = false;
  /** Lets an abandoned attempt finish without touching the state of the one after it. */
  private generation = 0;
  private lastAttemptAt = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly backoff: Backoff;

  constructor(private readonly options: SupervisorOptions) {
    this.backoff = new Backoff(options.delays);
  }

  /** Wanted, reachable as far as we know, and not connected. */
  get seeking(): boolean {
    return this.wanted && !this.options.isUp() && this.options.canTry();
  }

  /** Connect and stay connected. */
  enable(): void {
    this.wanted = true;
    this.nudge("start");
  }

  /** The user disconnected, or the device was unbound. */
  disable(): void {
    this.wanted = false;
    this.abort();
  }

  /** Something suggests the device is reachable: try now instead of waiting out the backoff. */
  nudge(reason = "nudge"): void {
    this.backoff.reset();
    this.cancel();
    void this.attempt(reason);
  }

  /**
   * A native alarm woke the phone, and the backoff timer may be stuck behind the sleep. Unlike
   * `nudge` this is no sign of reachability, so the backoff stays where it is.
   */
  retryIfDue(minGapMs: number): void {
    if (!this.seeking || this.options.now() - this.lastAttemptAt < minGapMs) return;
    this.cancel();
    void this.attempt("alarm");
  }

  /**
   * Bluetooth went away. Anything in flight is abandoned, so no half-finished attempt can block
   * the next one, and its late outcome is ignored. `wanted` is left as it is.
   */
  abort(): void {
    this.generation++;
    if (this.attempting) this.options.onAttempt?.(false);
    this.attempting = false;
    this.cancel();
  }

  /** Reports a healthy session. */
  up(): void {
    this.backoff.reset();
    this.cancel();
  }

  /** Reports a lost session. */
  down(): void {
    if (!this.attempting) this.schedule();
  }

  private cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.options.onRetry(null);
  }

  private schedule(): void {
    if (!this.wanted || this.timer || !this.options.canTry()) return;
    if (this.backoff.used >= (this.options.timerRetries ?? Number.POSITIVE_INFINITY)) return;
    const delay = this.backoff.next();
    const reason = `retry ${this.backoff.used} after ${Math.round(delay / 1000)} s`;
    this.options.onRetry(this.options.now() + delay);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.options.onRetry(null);
      void this.attempt(reason);
    }, delay);
  }

  private async attempt(reason: string): Promise<void> {
    const { connect, isUp, onFailure, onAttempt } = this.options;
    if (this.attempting || !this.seeking) return;
    this.attempting = true;
    this.lastAttemptAt = this.options.now();
    onAttempt?.(true, reason);
    const run = ++this.generation;
    const deadlineMs = this.options.deadlineMs ?? ATTEMPT_DEADLINE_MS;
    try {
      await withDeadline(connect(), deadlineMs, () => new ConnectDeadlineError());
      if (run !== this.generation) return;
      this.attempting = false;
      onAttempt?.(false);
      // A drop during the attempt was not scheduled by `down`.
      if (!isUp()) this.schedule();
    } catch (error) {
      if (run !== this.generation) return;
      this.attempting = false;
      onAttempt?.(false);
      onFailure(error);
      this.schedule();
    }
  }
}
