import { describe, expect, test } from "bun:test";

import { DeadlineError, withStallGuard, withTimeout } from "../withTimeout";

const never = <T>() => new Promise<T>(() => {});
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("withTimeout", () => {
  test("passes a result through", async () => {
    expect(await withTimeout(Promise.resolve(7), 50)).toBe(7);
  });

  test("passes a failure through", async () => {
    await expect(withTimeout(Promise.reject(new Error("no")), 50)).rejects.toThrow("no");
  });

  test("rejects when the work never settles", async () => {
    await expect(withTimeout(never(), 5)).rejects.toBeInstanceOf(DeadlineError);
  });

  test("the caller chooses the error", async () => {
    await expect(withTimeout(never(), 5, () => new RangeError("slow"))).rejects.toThrow("slow");
  });
});

describe("withStallGuard", () => {
  test("keeps going while progress arrives", async () => {
    const result = await withStallGuard(100, async (alive) => {
      for (let i = 0; i < 4; i++) {
        await wait(10);
        alive();
      }
      return "done";
    });
    expect(result).toBe("done");
  });

  test("rejects once progress stops", async () => {
    await expect(
      withStallGuard(10, async (alive) => {
        alive();
        await never();
      }),
    ).rejects.toBeInstanceOf(DeadlineError);
  });
});
