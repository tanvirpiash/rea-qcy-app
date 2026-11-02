/**
 * One connection, so one transaction at a time. expo-sqlite's `withTransactionAsync` is a plain
 * BEGIN and COMMIT on the shared connection: a second writer starting while one is open fails with
 * "cannot start a transaction within a transaction", and that failure's ROLLBACK undoes the first
 * writer's work. A sync, a pushed heart rate and the wire log all write at once, so they queue here.
 * The exclusive variant is no answer: it opens a second connection, and writers on the first then
 * fail with "database is locked".
 *
 * This is also the one handle everything holds, repositories and the wire log included. A reset
 * swaps the connection underneath, so nothing has to be rebuilt afterwards. `hold` stops new work,
 * and `release` lets it continue on the current or the new connection.
 */

import type { Db } from "./types";

export interface SerialDb extends Db {
  /**
   * New work waits. True once nothing is running. False if something outlasts `timeoutMs`: nothing
   * stays held then, and the caller must leave the connection alone.
   */
  hold(timeoutMs: number): Promise<boolean>;
  /** Lets waiting work through, on `next` when given. */
  release(next?: Db): void;
}

export function serialTransactions(db: Db): SerialDb {
  let target = db;
  let tail: Promise<unknown> = Promise.resolve();
  let inTransaction = false;
  let running = 0;
  let held: { open: Promise<void>; release(): void } | null = null;
  let onIdle: (() => void) | null = null;

  const idle = () => !inTransaction && running === 0;
  const settled = () => {
    if (idle()) onIdle?.();
  };

  // A statement inside a running transaction belongs to it. Holding it would hold the transaction.
  const statement = <T>(work: (db: Db) => Promise<T>): Promise<T> => {
    if (held && !inTransaction) return held.open.then(() => statement(work));
    running += 1;
    return work(target).finally(() => {
      running -= 1;
      settled();
    });
  };

  const release = (next?: Db) => {
    if (next) target = next;
    const current = held;
    held = null;
    current?.release();
  };

  return {
    execAsync: (sql) => statement((d) => d.execAsync(sql)),
    runAsync: (sql, params) => statement((d) => d.runAsync(sql, params)),
    getAllAsync: (sql, params) => statement((d) => d.getAllAsync(sql, params)),
    getFirstAsync: (sql, params) => statement((d) => d.getFirstAsync(sql, params)),
    withTransactionAsync: (work) => {
      const run = tail.then(async () => {
        while (held) await held.open;
        inTransaction = true;
        try {
          await target.withTransactionAsync(work);
        } finally {
          inTransaction = false;
          settled();
        }
      });
      tail = run.catch(() => undefined);
      return run;
    },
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
  };
}
