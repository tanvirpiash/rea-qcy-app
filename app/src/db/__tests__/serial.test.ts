import { describe, expect, test } from "bun:test";

import { serialTransactions } from "../serial";
import type { Db } from "../types";

const deferred = () => {
  let resolve = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function fake(log: string[], name = "a"): Db {
  return {
    execAsync: async () => undefined,
    runAsync: async (sql) => {
      log.push(`${name}:${sql}`);
    },
    getAllAsync: async () => [],
    getFirstAsync: async () => null,
    withTransactionAsync: async (work) => {
      log.push(`${name}:begin`);
      await work();
      log.push(`${name}:commit`);
    },
  };
}

describe("transactions queue", () => {
  test("the second waits for the first", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log));
    const gate = deferred();
    const first = db.withTransactionAsync(() => gate.promise);
    const second = db.withTransactionAsync(async () => undefined);
    await tick();
    expect(log).toEqual(["a:begin"]);
    gate.resolve();
    await Promise.all([first, second]);
    expect(log).toEqual(["a:begin", "a:commit", "a:begin", "a:commit"]);
  });
});

describe("hold", () => {
  test("idle at once, and new work waits for the release", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log));
    expect(await db.hold(1000)).toBe(true);
    const write = db.runAsync("late");
    await tick();
    expect(log).toEqual([]);
    db.release();
    await write;
    expect(log).toEqual(["a:late"]);
  });

  test("never answers while a transaction is active", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log));
    const gate = deferred();
    const transaction = db.withTransactionAsync(() => gate.promise);
    await tick();
    let answered = false;
    const hold = db.hold(1000).then((idle) => {
      answered = true;
      return idle;
    });
    await tick();
    expect(answered).toBe(false);
    gate.resolve();
    await transaction;
    expect(await hold).toBe(true);
  });

  test("a transaction that outlasts the wait refuses the hold and frees waiting work", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log));
    const gate = deferred();
    const transaction = db.withTransactionAsync(() => gate.promise);
    await tick();
    expect(await db.hold(5)).toBe(false);
    await db.runAsync("after");
    expect(log).toEqual(["a:begin", "a:after"]);
    gate.resolve();
    await transaction;
  });

  test("statements inside a held transaction still run, or it could never finish", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log));
    const gate = deferred();
    const transaction = db.withTransactionAsync(async () => {
      await gate.promise;
      await db.runAsync("inside");
    });
    await tick();
    const hold = db.hold(1000);
    gate.resolve();
    await transaction;
    expect(await hold).toBe(true);
    expect(log).toEqual(["a:begin", "a:inside", "a:commit"]);
  });

  test("a queued transaction runs on the new connection, through the same handle", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log, "old"));
    expect(await db.hold(1000)).toBe(true);
    const queued = db.withTransactionAsync(() => db.runAsync("row").then(() => undefined));
    await tick();
    db.release(fake(log, "new"));
    await queued;
    expect(log).toEqual(["new:begin", "new:row", "new:commit"]);
  });
});
