import { expect, test } from "bun:test";

import { coalesce } from "../coalesce";

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

test("calls during a run share it and add one more run", async () => {
  let runs = 0;
  const run = coalesce(async () => {
    runs++;
    await tick();
  });
  await Promise.all([run(), run(), run()]);
  expect(runs).toBe(2);
});

test("a call after a run starts a new one", async () => {
  let runs = 0;
  const run = coalesce(async () => void runs++);
  await run();
  await run();
  expect(runs).toBe(2);
});

test("a failed run frees the next call", async () => {
  let fail = true;
  const run = coalesce(async () => {
    if (fail) throw new Error("no");
  });
  await expect(run()).rejects.toThrow("no");
  fail = false;
  await run();
});
