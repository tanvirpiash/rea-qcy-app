import { expect, test } from "bun:test";

import { withBusy } from "../withBusy";

test("the flag stays on for the work and its result comes back", async () => {
  const flags: boolean[] = [];
  const result = await withBusy(
    (busy) => flags.push(busy),
    async () => {
      expect(flags).toEqual([true]);
      return 7;
    },
  );
  expect(result).toBe(7);
  expect(flags).toEqual([true, false]);
});

test("a failure still clears the flag and reaches the caller", async () => {
  const flags: boolean[] = [];
  const run = withBusy(
    (busy) => flags.push(busy),
    async () => {
      throw new Error("no");
    },
  );
  await expect(run).rejects.toThrow("no");
  expect(flags).toEqual([true, false]);
});
