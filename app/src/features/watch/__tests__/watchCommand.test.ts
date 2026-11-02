import { describe, expect, test } from "bun:test";

import { WatchDisconnectedError, WatchTimeoutError } from "../../../protocols/watch/errors";
import type { WatchClient } from "../../../protocols/watch";
import { DISCONNECTED_TEXT, runOnWatch } from "../watchCommand";

const client = {} as WatchClient;
const never = <T>() => new Promise<T>(() => {});

function run<T>(
  getClient: () => Promise<WatchClient | null>,
  work: (c: WatchClient) => Promise<T>,
  deadlineMs = 5,
) {
  const said: string[] = [];
  return {
    said,
    result: runOnWatch(getClient, "Failed", work, (text) => said.push(text), deadlineMs),
  };
}

describe("runOnWatch", () => {
  test("returns the result", async () => {
    const { result } = run(
      async () => client,
      async () => 4,
    );
    expect(await result).toBe(4);
  });

  test("no client says so and resolves null", async () => {
    const { result, said } = run(
      async () => null,
      async () => 4,
    );
    expect(await result).toBeNull();
    expect(said).toEqual([DISCONNECTED_TEXT]);
  });

  test("a device manager that failed to start resolves null instead of rejecting", async () => {
    const { result, said } = run(
      () => Promise.reject(new Error("db")),
      async () => 4,
    );
    expect(await result).toBeNull();
    expect(said).toEqual(["Failed"]);
  });

  test("a device manager that never arrives resolves null", async () => {
    const { result } = run(
      () => never(),
      async () => 4,
    );
    expect(await result).toBeNull();
  });

  test("a command that never settles resolves null and says the watch did not answer", async () => {
    const { result, said } = run(
      async () => client,
      () => never(),
    );
    expect(await result).toBeNull();
    expect(said).toEqual(["Failed: the watch did not answer"]);
  });

  test("failures are worded by kind", async () => {
    const drop = run(
      async () => client,
      () => Promise.reject(new WatchDisconnectedError()),
    );
    await drop.result;
    expect(drop.said).toEqual([DISCONNECTED_TEXT]);
    const slow = run(
      async () => client,
      () => Promise.reject(new WatchTimeoutError("x")),
    );
    await slow.result;
    expect(slow.said).toEqual(["Failed: the watch did not answer"]);
  });
});
