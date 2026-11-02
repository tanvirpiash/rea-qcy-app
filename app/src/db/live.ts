/**
 * Reactive SQLite reads. A live query runs once, then again whenever one of its tables changes, so
 * a screen updates the moment a sync writes. A sync writes in bursts: a read waits for a quiet
 * moment, but never longer than `maxWaitMs`, so a long sync still shows progress. One read runs at
 * a time, and changes during it cause exactly one more.
 * Not TanStack Query: that is for HTTP only.
 */

export type TableListener = (table: string) => void;

/** Sent instead of a table name when every table may have changed: the file was replaced. */
export const ALL_TABLES = "*";

export type SubscribeTables = (listener: TableListener) => { remove(): void };

export interface LiveQueryOptions<T> {
  tables: readonly string[];
  read(): Promise<T>;
  onData(data: T): void;
  onError?(error: unknown): void;
  subscribe: SubscribeTables;
  coalesceMs?: number;
  maxWaitMs?: number;
}

/** Returns the stop function. */
export function startLiveQuery<T>(options: LiveQueryOptions<T>): () => void {
  const { tables, read, onData, onError, subscribe, coalesceMs = 150, maxWaitMs = 1000 } = options;
  let stopped = false;
  let reading = false;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waitingSince: number | null = null;

  const run = () => {
    reading = true;
    read()
      .then(
        (data) => {
          if (!stopped) onData(data);
        },
        (error: unknown) => {
          if (!stopped) onError?.(error);
        },
      )
      .finally(() => {
        reading = false;
        if (!dirty || stopped) return;
        dirty = false;
        run();
      });
  };

  const fire = () => {
    timer = null;
    waitingSince = null;
    if (reading) dirty = true;
    else run();
  };

  const watched = new Set(tables);
  const subscription = subscribe((table) => {
    if (table !== ALL_TABLES && !watched.has(table)) return;
    const now = Date.now();
    waitingSince ??= now;
    if (timer) clearTimeout(timer);
    timer = setTimeout(fire, Math.min(coalesceMs, Math.max(0, waitingSince + maxWaitMs - now)));
  });
  run();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    subscription.remove();
  };
}

export interface LoadedResult<T> {
  key: string;
  value: T;
}

/** Only the current key's result counts: another key's data is not this key's data. */
export const resultFor = <T>(loaded: LoadedResult<T> | null, key: string): T | undefined =>
  loaded?.key === key ? loaded.value : undefined;
