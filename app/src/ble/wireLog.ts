/**
 * Persistent ring-buffer WireLog for hardware debugging.
 *
 * Recording must never block or throw into protocol code, so entries go to a memory ring and a
 * pending batch; a timer flushes the batch to a `WireLogStore`, which caps itself at `capacity`.
 */

import { hex } from "../lib/bytes";
import type { WireLog } from "./types";

export type WireLogRecord = Parameters<WireLog["record"]>[0];

export interface StoredWireEntry {
  at: number;
  device: "watch" | "buds";
  direction: "tx" | "rx" | "event";
  characteristic: string | null;
  /** Spaced hex, null when the entry carries no bytes. */
  data: string | null;
  note: string | null;
}

export interface WireLogStore {
  append(entries: StoredWireEntry[], capacity: number): Promise<void>;
  /** Oldest first. */
  read(limit: number): Promise<StoredWireEntry[]>;
  clear(): Promise<void>;
}

export interface RingWireLogOptions {
  store?: WireLogStore;
  /** Rows kept on disk. */
  capacity?: number;
  /** Entries kept in memory for a live view. */
  memoryCapacity?: number;
  flushMs?: number;
}

export const toStored = (entry: WireLogRecord): StoredWireEntry => ({
  at: entry.at,
  device: entry.device,
  direction: entry.direction,
  characteristic: entry.characteristic ?? null,
  data: entry.data ? hex(entry.data) : null,
  note: entry.note ?? null,
});

export function formatWireEntry(entry: StoredWireEntry): string {
  const fields = [new Date(entry.at).toISOString(), entry.device, entry.direction];
  if (entry.characteristic) fields.push(entry.characteristic);
  if (entry.data) fields.push(entry.data);
  if (entry.note) fields.push(`# ${entry.note}`);
  return fields.join(" ");
}

export class RingWireLog implements WireLog {
  private readonly capacity: number;
  private readonly memoryCapacity: number;
  private readonly flushMs: number;
  private store: WireLogStore | null;
  private memory: StoredWireEntry[] = [];
  private head = 0;
  private pending: StoredWireEntry[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> | null = null;

  constructor(options: RingWireLogOptions = {}) {
    this.store = options.store ?? null;
    this.capacity = options.capacity ?? 50_000;
    this.memoryCapacity = options.memoryCapacity ?? 2_000;
    this.flushMs = options.flushMs ?? 2_000;
  }

  /** The store can arrive after the first entries, they wait in `pending`. */
  attachStore(store: WireLogStore): void {
    this.store = store;
    this.schedule();
  }

  record(entry: WireLogRecord): void {
    const stored = toStored(entry);
    if (this.memory.length < this.memoryCapacity) {
      this.memory.push(stored);
    } else {
      this.memory[this.head] = stored;
      this.head = (this.head + 1) % this.memoryCapacity;
    }
    this.pending.push(stored);
    // No store yet, or it keeps failing: bound the backlog the same way as the disk.
    if (this.pending.length > this.capacity)
      this.pending.splice(0, this.pending.length - this.capacity);
    this.schedule();
  }

  /** Newest entries in memory, oldest first. */
  recent(): StoredWireEntry[] {
    return [...this.memory.slice(this.head), ...this.memory.slice(0, this.head)];
  }

  private schedule(): void {
    if (this.timer || !this.store) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.flushMs);
  }

  async flush(): Promise<void> {
    if (this.flushing) await this.flushing;
    const store = this.store;
    if (!store || this.pending.length === 0) return;
    const batch = this.pending;
    this.pending = [];
    this.flushing = store
      .append(batch, this.capacity)
      .catch(() => {
        // Put it back in front: losing debug data must not hurt the app, but keep it if we can.
        this.pending = [...batch, ...this.pending].slice(-this.capacity);
      })
      .finally(() => {
        this.flushing = null;
      });
    await this.flushing;
  }

  /** Everything retained, one line per entry, oldest first. */
  async exportText(limit = this.capacity): Promise<string> {
    await this.flush();
    const entries = this.store ? await this.store.read(limit) : this.recent();
    return entries.map(formatWireEntry).join("\n");
  }

  async clear(): Promise<void> {
    this.memory = [];
    this.head = 0;
    this.pending = [];
    await this.store?.clear();
  }
}
