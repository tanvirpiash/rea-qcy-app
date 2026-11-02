import { expect, test } from "bun:test";

import { startLiveQuery, type TableListener } from "../live";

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

test("a stale slow read cannot overwrite a newer one", async () => {
  const resolvers: ((v: number) => void)[] = [];
  const h = setup(() => new Promise((resolve) => resolvers.push(resolve)));
  h.fire("a");
  await tick(5);
  resolvers[1]!(2);
  await tick();
  resolvers[0]!(1);
  await tick();
  expect(h.seen).toEqual([2]);
});
