/**
 * One write connection, so one writer at a time. expo-sqlite's `withTransactionAsync` is a plain
 * BEGIN and COMMIT on the shared connection: a second writer starting while one is open fails with
 * "cannot start a transaction within a transaction", and that failure's ROLLBACK undoes the first
 * writer's work. A statement that runs meanwhile silently joins the transaction, and commits or
 * rolls back with it. So every write queues, and a transaction's own work goes through the `tx` it
 * is handed: calling the outer handle from inside one waits for itself. The exclusive variant is no
 * answer: it opens a second connection, and writers on the first then fail with "database is
 * locked".
 *
 * Reads go to a second, read-only connection when there is one: WAL gives each a committed snapshot
 * without waiting for a write. With only one connection they queue with the writes.
 *
 * This is also the one handle everything holds. A reset swaps the connections underneath, so
 * nothing has to be rebuilt afterwards. `hold` stops new work, and `release` lets it continue on
 * the current or the new connections.
 */

import type { Db } from "./types";

export interface Connections {
  write: Db;
  /** Read-only. Without it reads queue with the writes. */
  read?: Db;
}

export interface SerialDb extends Db {
  /**
   * New work waits. True once nothing is running. False if something outlasts `timeoutMs`: nothing
   * stays held then, and the caller must leave the connection alone.
   */
  hold(timeoutMs: number): Promise<boolean>;
  /** Lets waiting work through, on `next` when given. */
  release(next?: Connections): void;
  /** True while a write or transaction is running. */
  writing(): boolean;
}

export interface SerialOptions {
  read?: Db;
  /** After each write or transaction ends, committed or not. */
  onSettled?(): void;
}

export function serialTransactions(write: Db, options: SerialOptions = {}): SerialDb {
  let writer = write;
  let reader = options.read ?? null;
  let tail: Promise<unknown> = Promise.resolve();
  let writing = false;
  let reads = 0;
  let held: { open: Promise<void>; release(): void } | null = null;
  let onIdle: (() => void) | null = null;

  const idle = () => !writing && reads === 0;
  const settled = () => {
    if (idle()) onIdle?.();
  };

  const queued = <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(async () => {
      while (held) await held.open;
      writing = true;
      try {
        return await work();
      } finally {
        writing = false;
        settled();
        options.onSettled?.();
      }
    });
    tail = run.catch(() => undefined);
    return run;
  };

  const read = <T>(work: (db: Db) => Promise<T>): Promise<T> => {
    if (!reader) return queued(() => work(writer));
    if (held) return held.open.then(() => read(work));
    reads += 1;
    return work(reader).finally(() => {
      reads -= 1;
      settled();
    });
  };

  const release = (next?: Connections) => {
    if (next) {
      writer = next.write;
      reader = next.read ?? null;
    }
    const current = held;
    held = null;
    current?.release();
  };

  return {
    execAsync: (sql) => queued(() => writer.execAsync(sql)),
    runAsync: (sql, params) => queued(() => writer.runAsync(sql, params)),
    getAllAsync: (sql, params) => read((d) => d.getAllAsync(sql, params)),
    getFirstAsync: (sql, params) => read((d) => d.getFirstAsync(sql, params)),
    withTransactionAsync: (work) => queued(() => writer.withTransactionAsync(work)),
    hold: async (timeoutMs) => {
      if (!held) {
        let open = () => {};
        const promise = new Promise<void>((resolve) => {
          open = resolve;
        });
        held = { open: promise, release: open };
      }
      if (idle()) return true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((resolve) => {
        onIdle = resolve;
        timer = setTimeout(resolve, timeoutMs);
      });
      clearTimeout(timer);
      onIdle = null;
      if (idle()) return true;
      release();
      return false;
    },
    release,
    writing: () => writing,
  };
}
