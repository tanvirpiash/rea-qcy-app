import { describe, expect, test } from "bun:test";

import {
  BudsDisconnectedError,
  BudsFindDeviceRefusedError,
  BudsStatusError,
  BudsTimeoutError,
} from "@/protocols/buds/errors";

import {
  classifyFindFailure,
  failureAfterDrop,
  isRingStopNotice,
  startRing,
  secondsLeft,
} from "../findDevice";

describe("find device", () => {
  test("a refusal says unsupported, a timeout does not claim either way", () => {
    expect(classifyFindFailure(new BudsStatusError(0x19, 2))).toBe("unsupported");
    expect(classifyFindFailure(new BudsFindDeviceRefusedError(1))).toBe("unsupported");
    expect(classifyFindFailure(new BudsTimeoutError("t"))).toBe("noAnswer");
    expect(classifyFindFailure(new BudsDisconnectedError())).toBe("offline");
  });
  test("countdown rounds up and stops at zero", () => {
    expect(secondsLeft(10_000, 0)).toBe(10);
    expect(secondsLeft(10_000, 9_001)).toBe(1);
    expect(secondsLeft(10_000, 11_000)).toBe(0);
  });
  test("only a device-type stop ends the ring", () => {
    expect(isRingStopNotice({ type: 1, op: 0 })).toBe(true);
    expect(isRingStopNotice({ type: 1, op: 1 })).toBe(false);
    expect(isRingStopNotice({ type: 0, op: 0 })).toBe(false);
    expect(isRingStopNotice(null)).toBe(false);
  });
});

describe("failureAfterDrop", () => {
  test("a drop during a ring is reported", () => {
    expect(failureAfterDrop(true, null)).toBe("offline");
  });

  test("a drop with nothing going on keeps what was shown", () => {
    expect(failureAfterDrop(false, null)).toBeNull();
    expect(failureAfterDrop(false, "unsupported")).toBe("unsupported");
  });
});

describe("startRing", () => {
  function setup(toneResult: boolean, cancelledAfter = false) {
    const calls: string[] = [];
    let cancelled = false;
    return {
      calls,
      deps: {
        tone: async () => {
          calls.push("tone");
          cancelled = cancelledAfter;
          return toneResult;
        },
        device: async () => {
          calls.push("device");
          cancelled = cancelledAfter;
        },
        cancelled: () => cancelled,
        stop: () => calls.push("stop"),
      },
    };
  }

  test("the tone playing is enough, and the firmware is told too", async () => {
    const { calls, deps } = setup(true);
    expect(await startRing(deps)).toBe("started");
    expect(calls).toEqual(["tone", "device"]);
  });

  test("with no audio link it needs the firmware to accept", async () => {
    const { calls, deps } = setup(false);
    expect(await startRing(deps)).toBe("started");
    expect(calls).toEqual(["tone", "device"]);
  });

  test("leaving during the start stops a tone that began afterwards", async () => {
    const { calls, deps } = setup(true, true);
    expect(await startRing(deps)).toBe("cancelled");
    expect(calls).toEqual(["tone", "stop"]);
  });

  test("leaving during the firmware start stops that too", async () => {
    const { calls, deps } = setup(false, true);
    expect(await startRing(deps)).toBe("cancelled");
    expect(calls).toEqual(["tone", "device", "stop"]);
  });
});
