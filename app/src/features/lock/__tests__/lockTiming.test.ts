import { describe, expect, test } from "bun:test";

import {
  authOutcome,
  DEFAULT_LOCK_AFTER,
  initialLock,
  lockOnReturn,
  parseLockAfter,
  routeOfLink,
} from "../lockTiming";

describe("lockOnReturn", () => {
  test("immediately locks on any return", () => {
    expect(lockOnReturn({ leftAt: 100, now: 100, lockAfter: "immediately" })).toBe(true);
  });

  test("a timeout locks at the limit and not before", () => {
    expect(lockOnReturn({ leftAt: 0, now: 59_999, lockAfter: "1m" })).toBe(false);
    expect(lockOnReturn({ leftAt: 0, now: 60_000, lockAfter: "1m" })).toBe(true);
    expect(lockOnReturn({ leftAt: 0, now: 299_999, lockAfter: "5m" })).toBe(false);
    expect(lockOnReturn({ leftAt: 0, now: 300_000, lockAfter: "5m" })).toBe(true);
  });

  test("a clock that went backward locks", () => {
    expect(lockOnReturn({ leftAt: 5_000, now: 4_999, lockAfter: "5m" })).toBe(true);
  });

  test("anything unmeasurable locks", () => {
    expect(lockOnReturn({ leftAt: null, now: 1, lockAfter: "5m" })).toBe(true);
    expect(lockOnReturn({ leftAt: 1, now: null, lockAfter: "5m" })).toBe(true);
    expect(lockOnReturn({ leftAt: Number.NaN, now: 1, lockAfter: "5m" })).toBe(true);
    expect(lockOnReturn({ leftAt: 1, now: Infinity, lockAfter: "5m" })).toBe(true);
  });

  test("the end of a prompt does not lock, even on immediately", () => {
    const check = { leftAt: 1_000, lockAfter: "immediately", settleUntil: 3_000 } as const;
    expect(lockOnReturn({ ...check, now: 3_000 })).toBe(false);
    expect(lockOnReturn({ ...check, now: 3_001 })).toBe(true);
  });

  test("the settle window does not excuse a clock going backward", () => {
    expect(
      lockOnReturn({ leftAt: 1_000, now: 500, lockAfter: "immediately", settleUntil: 3_000 }),
    ).toBe(true);
  });
});

describe("initialLock", () => {
  test("a flag that is on locks before anything renders", () => {
    expect(initialLock({ enabled: true, lockAfter: "1m" })).toMatchObject({
      enabled: true,
      lockAfter: "1m",
      phase: "locked",
      contentReady: false,
    });
  });

  test("off, never set or unreadable does not lock", () => {
    for (const stored of [{ enabled: false, lockAfter: null }, null]) {
      expect(initialLock(stored)).toMatchObject({
        enabled: false,
        lockAfter: DEFAULT_LOCK_AFTER,
        phase: "unlocked",
        contentReady: true,
      });
    }
  });
});

test("parseLockAfter uses the default when nothing was saved", () => {
  expect(parseLockAfter("5m")).toBe("5m");
  expect(parseLockAfter(null)).toBe("1m");
  expect(parseLockAfter(undefined)).toBe("1m");
});

test("parseLockAfter never weakens the lock on an unreadable value", () => {
  expect(parseLockAfter("10m")).toBe("immediately");
});

test("authOutcome sorts native results", () => {
  const failed = (error: string) => authOutcome({ success: false, error });
  expect(authOutcome({ success: true })).toBe("success");
  expect(failed("user_cancel")).toBe("cancelled");
  expect(failed("system_cancel")).toBe("cancelled");
  expect(failed("app_cancel")).toBe("busy");
  expect(failed("lockout")).toBe("lockout");
  expect(failed("not_enrolled")).toBe("noCredential");
  expect(failed("passcode_not_set")).toBe("noCredential");
  expect(failed("not_available")).toBe("unavailable");
  expect(failed("timeout")).toBe("failed");
});

test("routeOfLink takes only this app's links", () => {
  expect(routeOfLink("qcyapp://buds")).toBe("/buds");
  expect(routeOfLink("qcyapp://watch/camera?x=1")).toBe("/watch/camera");
  expect(routeOfLink("https://example.com/buds")).toBeNull();
});
