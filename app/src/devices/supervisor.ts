import { withDeadline } from "../lib/deadline";

/**
 * Keeps one device connected while it is wanted. Attempts are driven by what actually changes
 * reachability (adapter on, app foreground, classic audio up) through `nudge`; a capped backoff is
 * only the fallback for when none of those fire, and it never gives up.
 */

export const RECONNECT_DELAYS_MS = [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000];

/** Longer than any healthy connect, including a watch restart. */
export const ATTEMPT_DEADLINE_MS = 120_000;

/** A connect that never settled. The session behind it can't be trusted and must be replaced. */
export class ConnectDeadlineError extends Error {
  constructor() {
    super("connect attempt never finished");
  }
}

export class Backoff {
  private attempt = 0;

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

export interface SupervisorOptions {
  connect(): Promise<void>;
  isUp(): boolean;
  /** Bluetooth on and the device bound. */
  canTry(): boolean;
  onFailure(error: unknown): void;
  /** Epoch ms of the next attempt, null when none is pending. */
  onRetry(at: number | null): void;
  now(): number;
  delays?: readonly number[];
  deadlineMs?: number;
}

export class ConnectionSupervisor {
  private wanted = false;
  private attempting = false;
  /** Lets an abandoned attempt finish without touching the state of the one after it. */
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly backoff: Backoff;

  constructor(private readonly options: SupervisorOptions) {
    this.backoff = new Backoff(options.delays);
  }

  /** Connect and stay connected. */
  enable(): void {
    this.wanted = true;
    this.nudge();
  }

  /** The user disconnected, or the device was unbound. */
  disable(): void {
    this.wanted = false;
    this.abort();
  }

  /** Something suggests the device is reachable: try now instead of waiting out the backoff. */
  nudge(): void {
    this.backoff.reset();
    this.cancel();
    void this.attempt();
  }

  /**
   * Bluetooth went away. Anything in flight is abandoned, so no half-finished attempt can block
   * the next one, and its late outcome is ignored. `wanted` is left as it is.
   */
  abort(): void {
    this.generation++;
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
    const delay = this.backoff.next();
    this.options.onRetry(this.options.now() + delay);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.options.onRetry(null);
      void this.attempt();
    }, delay);
  }

  private async attempt(): Promise<void> {
    const { connect, isUp, canTry, onFailure } = this.options;
    if (!this.wanted || this.attempting || isUp() || !canTry()) return;
    this.attempting = true;
    const run = ++this.generation;
    const deadlineMs = this.options.deadlineMs ?? ATTEMPT_DEADLINE_MS;
    try {
      await withDeadline(connect(), deadlineMs, () => new ConnectDeadlineError());
      if (run !== this.generation) return;
      this.attempting = false;
      // A drop during the attempt was not scheduled by `down`.
      if (!isUp()) this.schedule();
    } catch (error) {
      if (run !== this.generation) return;
      this.attempting = false;
      onFailure(error);
      this.schedule();
    }
  }
}
