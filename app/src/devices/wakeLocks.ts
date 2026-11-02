/**
 * Android gives this app one timed, non-counted wake lock: a new timeout replaces the last, and a
 * release drops it whoever took it. Sync, reconnects and forwarding overlap, so they each hold a
 * claim here and the native lock always covers the longest one.
 */

export interface WakeLockNative {
  hold(durationMs: number): void;
  release(): void;
  now(): number;
}

export class WakeLocks {
  private nextId = 0;
  /** Claim id to the time it runs out. */
  private readonly claims = new Map<number, number>();

  constructor(private readonly native: WakeLockNative) {}

  /** Returns the release. Safe to call twice. Timed, so a lost release costs at most `durationMs`. */
  acquire(durationMs: number): () => void {
    const id = this.nextId++;
    this.claims.set(id, this.native.now() + durationMs);
    this.apply();
    return () => {
      if (this.claims.delete(id)) this.apply();
    };
  }

  /**
   * After the native alarm took the same lock for itself: gives it back when nothing here needs it,
   * and otherwise restores the timeout the alarm shortened.
   */
  settle(): void {
    this.apply();
  }

  private apply(): void {
    const now = this.native.now();
    let until = 0;
    for (const [id, expiry] of this.claims) {
      if (expiry <= now) this.claims.delete(id);
      else until = Math.max(until, expiry);
    }
    if (until === 0) this.native.release();
    else this.native.hold(until - now);
  }
}
