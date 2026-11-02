import { describe, expect, test } from "bun:test";

import { serialTransactions } from "../serial";
import type { Db, Statements } from "../types";
import { createTestDb } from "./bunDb";

const deferred = () => {
  let resolve = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function fake(log: string[], name = "a"): Db {
  const statements: Statements = {
    execAsync: async () => undefined,
    runAsync: async (sql) => {
      log.push(`${name}:${sql}`);
    },
    getAllAsync: async (sql) => {
      log.push(`${name}:${sql}`);
      return [];
    },
    getFirstAsync: async () => null,
  };
  return {
    ...statements,
    withTransactionAsync: async (work) => {
      log.push(`${name}:begin`);
      await work(statements);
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

describe("isolation", () => {
  test("an outside write waits for the transaction instead of joining it", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log));
    const gate = deferred();
    const transaction = db.withTransactionAsync(async (tx) => {
      await tx.runAsync("inside");
      await gate.promise;
    });
    await tick();
    const outside = db.runAsync("outside");
    await tick();
    expect(log).toEqual(["a:begin", "a:inside"]);
    gate.resolve();
    await Promise.all([transaction, outside]);
    expect(log).toEqual(["a:begin", "a:inside", "a:commit", "a:outside"]);
  });

  test("a setting saved during a failing sync survives its rollback", async () => {
    const raw = await createTestDb();
    const db = serialTransactions(raw);
    const gate = deferred();
    const sync = db.withTransactionAsync(async (tx) => {
      await tx.runAsync("INSERT INTO alarms VALUES (1, 7, 0, 0, 1, NULL)");
      await gate.promise;
      throw new Error("disk full");
    });
    await tick();
    const setting = db.runAsync("INSERT INTO settings VALUES ('k', '1', 0)");
    gate.resolve();
    await expect(sync).rejects.toThrow("disk full");
    await setting;
    expect(await raw.getFirstAsync("SELECT key FROM settings")).toEqual({ key: "k" });
    expect(await raw.getFirstAsync("SELECT slot FROM alarms")).toBeNull();
  });

  test("reads go to the read connection and do not wait for a write", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log), { read: fake(log, "r") });
    const gate = deferred();
    const transaction = db.withTransactionAsync(() => gate.promise);
    await tick();
    await db.getAllAsync("SELECT");
    expect(log).toEqual(["a:begin", "r:SELECT"]);
    gate.resolve();
    await transaction;
  });

  test("with one connection, reads queue too, so they never see an open transaction", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log));
    const gate = deferred();
    const transaction = db.withTransactionAsync(() => gate.promise);
    await tick();
    const read = db.getAllAsync("SELECT");
    await tick();
    expect(log).toEqual(["a:begin"]);
    gate.resolve();
    await Promise.all([transaction, read]);
    expect(log).toEqual(["a:begin", "a:commit", "a:SELECT"]);
  });

  test("reports each write as it ends, committed or not", async () => {
    let settled = 0;
    let writingNow = false;
    const db = serialTransactions(fake([]), {
      onSettled: () => {
        settled += 1;
        writingNow = db.writing();
      },
    });
    await db.runAsync("a");
    await db
      .withTransactionAsync(async () => {
        throw new Error("no");
      })
      .catch(() => undefined);
    expect(settled).toBe(2);
    expect(writingNow).toBe(false);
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
    const after = db.runAsync("after");
    gate.resolve();
    await Promise.all([transaction, after]);
    expect(log).toEqual(["a:begin", "a:commit", "a:after"]);
  });

  test("statements inside a held transaction still run, or it could never finish", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log));
    const gate = deferred();
    const transaction = db.withTransactionAsync(async (tx) => {
      await gate.promise;
      await tx.runAsync("inside");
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
    const queued = db.withTransactionAsync((tx) => tx.runAsync("row").then(() => undefined));
    await tick();
    db.release({ write: fake(log, "new") });
    await queued;
    expect(log).toEqual(["new:begin", "new:row", "new:commit"]);
  });

  test("a read during a hold waits, then uses the new read connection", async () => {
    const log: string[] = [];
    const db = serialTransactions(fake(log, "old"), { read: fake(log, "oldr") });
    expect(await db.hold(1000)).toBe(true);
    const read = db.getAllAsync("SELECT");
    await tick();
    expect(log).toEqual([]);
    db.release({ write: fake(log, "new"), read: fake(log, "newr") });
    await read;
    expect(log).toEqual(["newr:SELECT"]);
  });
});
