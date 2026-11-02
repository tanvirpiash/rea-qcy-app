/**
 * Reactive SQLite reads. A live query runs once, then again whenever one of its tables changes, so
 * a screen updates the moment a sync writes. Sync writes in bursts, hence the coalescing delay.
 * Not TanStack Query: that is for HTTP only.
 */

export type TableListener = (table: string) => void;

export type SubscribeTables = (listener: TableListener) => { remove(): void };

export interface LiveQueryOptions<T> {
  tables: readonly string[];
  read(): Promise<T>;
  onData(data: T): void;
  onError?(error: unknown): void;
  subscribe: SubscribeTables;
  coalesceMs?: number;
}

/** Returns the stop function. A result that arrives after a newer read started is dropped. */
export function startLiveQuery<T>(options: LiveQueryOptions<T>): () => void {
  const { tables, read, onData, onError, subscribe, coalesceMs = 100 } = options;
  let stopped = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = () => {
    const mine = ++generation;
    read().then(
      (data) => {
        if (!stopped && mine === generation) onData(data);
      },
      (error: unknown) => {
        if (!stopped) onError?.(error);
      },
    );
  };
  const watched = new Set(tables);
  const subscription = subscribe((table) => {
    if (!watched.has(table) || timer) return;
    timer = setTimeout(() => {
      timer = null;
      run();
    }, coalesceMs);
  });
  run();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    subscription.remove();
  };
}
