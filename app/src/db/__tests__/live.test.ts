import { describe, expect, test } from "bun:test";

import { ChangeFeed } from "../changes";
import { ALL_TABLES, resultFor, startLiveQuery, type TableListener } from "../live";

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function setup(read: () => Promise<number>) {
  let fire: TableListener = () => {};
  let removed = false;
  const seen: number[] = [];
  const stop = startLiveQuery({
    tables: ["a"],
    read,
    onData: (v) => seen.push(v),
    subscribe: (listener) => {
      fire = listener;
      return { remove: () => (removed = true) };
    },
    coalesceMs: 2,
  });
  return { seen, stop, fire: (t: string) => fire(t), removed: () => removed };
}

test("reads once, then coalesces a burst on its table into one read", async () => {
  let reads = 0;
  const h = setup(async () => ++reads);
  await tick();
  expect(h.seen).toEqual([1]);
  for (let i = 0; i < 50; i++) h.fire("a");
  await tick(8);
  expect(h.seen).toEqual([1, 2]);
});

test("other tables are ignored", async () => {
  let reads = 0;
  const h = setup(async () => ++reads);
  await tick();
  h.fire("b");
  await tick(8);
  expect(reads).toBe(1);
});

test("stop cancels a pending read and unsubscribes", async () => {
  let reads = 0;
  const h = setup(async () => ++reads);
  await tick();
  h.fire("a");
  h.stop();
  await tick(8);
  expect(reads).toBe(1);
  expect(h.removed()).toBe(true);
});

test("only one read runs, and changes during it cause exactly one more", async () => {
  const resolvers: ((v: number) => void)[] = [];
  const h = setup(() => new Promise((resolve) => resolvers.push(resolve)));
  h.fire("a");
  await tick(8);
  h.fire("a");
  await tick(8);
  expect(resolvers).toHaveLength(1);
  resolvers[0]!(1);
  await tick();
  expect(resolvers).toHaveLength(2);
  resolvers[1]!(2);
  await tick(8);
  expect(resolvers).toHaveLength(2);
  expect(h.seen).toEqual([1, 2]);
});

test("a slow read still delivers while writes continue", async () => {
  const resolvers: ((v: number) => void)[] = [];
  const h = setup(() => new Promise((resolve) => resolvers.push(resolve)));
  for (let i = 0; i < 3; i++) {
    h.fire("a");
    await tick(5);
    resolvers.at(-1)!(i);
    await tick();
  }
  expect(h.seen.length).toBeGreaterThanOrEqual(2);
});

test("a steady stream of changes cannot hold a read back past the maximum wait", async () => {
  let reads = 0;
  let fire: TableListener = () => {};
  const stop = startLiveQuery({
    tables: ["a"],
    read: async () => ++reads,
    onData: () => undefined,
    subscribe: (listener) => {
      fire = listener;
      return { remove: () => undefined };
    },
    coalesceMs: 10,
    maxWaitMs: 20,
  });
  await tick();
  const until = Date.now() + 45;
  while (Date.now() < until) {
    fire("a");
    await tick(2);
  }
  stop();
  expect(reads).toBeGreaterThanOrEqual(2);
});

test("a replaced database reaches every query", async () => {
  let reads = 0;
  const h = setup(async () => ++reads);
  await tick();
  h.fire(ALL_TABLES);
  await tick(8);
  expect(reads).toBe(2);
});

test("a new key never gets the old key's data", () => {
  expect(resultFor({ key: "day-1", value: [1] }, "day-2")).toBeUndefined();
  expect(resultFor(null, "day-1")).toBeUndefined();
  expect(resultFor({ key: "day-2", value: [2] }, "day-2")).toEqual([2]);
  expect(resultFor({ key: "k", value: 0 }, "k")).toBe(0);
});

describe("change feed", () => {
  function feed() {
    let native: TableListener = () => {};
    let writing = false;
    let removed = 0;
    let connected = 0;
    const seen: string[] = [];
    const changes = new ChangeFeed({
      connect: (listener) => {
        connected += 1;
        native = listener;
        return { remove: () => void (removed += 1) };
      },
      writing: () => writing,
    });
    return {
      changes,
      seen,
      row: (table: string) => native(table),
      setWriting: (on: boolean) => (writing = on),
      counts: () => ({ connected, removed }),
    };
  }

  test("holds a transaction's rows until it ends, then sends each table once", () => {
    const f = feed();
    f.changes.subscribe((t) => f.seen.push(t));
    f.setWriting(true);
    for (let i = 0; i < 1000; i++) f.row("heart_rate_samples");
    f.row("step_samples");
    expect(f.seen).toEqual([]);
    f.setWriting(false);
    f.changes.settled();
    expect(f.seen).toEqual(["heart_rate_samples", "step_samples"]);
  });

  test("an event arriving after its write has ended passes straight through", () => {
    const f = feed();
    f.changes.subscribe((t) => f.seen.push(t));
    f.row("alarms");
    expect(f.seen).toEqual(["alarms"]);
  });

  test("a read that started before the commit is followed by one after it", async () => {
    const f = feed();
    let committed = 0;
    const seen: number[] = [];
    const stop = startLiveQuery({
      tables: ["a"],
      read: async () => committed,
      onData: (v) => seen.push(v),
      subscribe: f.changes.subscribe,
      coalesceMs: 1,
    });
    await tick();
    f.setWriting(true);
    f.row("a");
    await tick(5);
    committed = 1;
    f.setWriting(false);
    f.changes.settled();
    await tick(5);
    stop();
    expect(seen).toEqual([0, 1]);
  });

  test("the native source lives only while someone listens", () => {
    const f = feed();
    const a = f.changes.subscribe(() => undefined);
    const b = f.changes.subscribe(() => undefined);
    a.remove();
    expect(f.counts()).toEqual({ connected: 1, removed: 0 });
    b.remove();
    expect(f.counts()).toEqual({ connected: 1, removed: 1 });
  });
});
