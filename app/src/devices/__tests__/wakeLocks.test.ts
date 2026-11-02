import { expect, test } from "bun:test";

import { WakeLocks } from "../wakeLocks";

const setup = () => {
  const state = { now: 1_000, calls: [] as (number | "release")[] };
  const locks = new WakeLocks({
    now: () => state.now,
    hold: (ms) => void state.calls.push(ms),
    release: () => void state.calls.push("release"),
  });
  return { state, locks };
};

test("a shorter claim never cuts a longer one short", () => {
  const { state, locks } = setup();
  locks.acquire(10_000);
  state.now += 1_000;
  locks.acquire(500);
  expect(state.calls).toEqual([10_000, 9_000]);
});

test("the native lock goes only with the last claim", () => {
  const { state, locks } = setup();
  const first = locks.acquire(10_000);
  const second = locks.acquire(5_000);
  first();
  expect(state.calls.at(-1)).toBe(5_000);
  second();
  expect(state.calls.at(-1)).toBe("release");
});

test("a release twice does nothing the second time", () => {
  const { state, locks } = setup();
  const release = locks.acquire(10_000);
  locks.acquire(20_000);
  release();
  const calls = state.calls.length;
  release();
  expect(state.calls).toHaveLength(calls);
});

test("settle restores the timeout, or gives the lock back with no claims", () => {
  const { state, locks } = setup();
  locks.settle();
  expect(state.calls).toEqual(["release"]);
  const release = locks.acquire(10_000);
  state.now += 4_000;
  locks.settle();
  expect(state.calls.at(-1)).toBe(6_000);
  release();
});

test("an expired claim keeps nothing held", () => {
  const { state, locks } = setup();
  locks.acquire(1_000);
  state.now += 2_000;
  locks.settle();
  expect(state.calls.at(-1)).toBe("release");
});
