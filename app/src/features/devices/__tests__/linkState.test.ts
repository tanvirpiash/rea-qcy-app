import { describe, expect, test } from "bun:test";

import { linkState, type LinkInput, linkView, retrySeconds } from "../linkState";

const input = (over: Partial<LinkInput> = {}): LinkInput => ({
  loaded: true,
  bound: true,
  phase: "disconnected",
  bluetooth: "on",
  nextRetryAt: null,
  now: 1_000_000,
  ...over,
});

describe("linkState", () => {
  test("nothing is decided before the devices load", () => {
    expect(linkState(input({ loaded: false, bound: false, phase: "unbound" }))).toBe("loading");
  });

  test("a start that failed says so instead of loading for ever", () => {
    const failed = input({ loaded: false, bound: false, phase: "unbound", startFailed: true });
    expect(linkState(failed)).toBe("failed");
    const view = linkView("watch", failed);
    expect(view.busy).toBe(false);
    expect(view.action).toBe("restart");
    expect(view.actionLabel).toBe("Try again");
  });

  test("a device never paired is not offline", () => {
    expect(linkState(input({ bound: false, phase: "unbound" }))).toBe("unbound");
    expect(linkState(input({ bound: false, bluetooth: "off" }))).toBe("unbound");
  });

  test("connected wins over a stale adapter reading", () => {
    expect(linkState(input({ phase: "connected", bluetooth: "off" }))).toBe("connected");
  });

  test.each(["off", "turningOff", "unsupported"] as const)(
    "adapter %s blocks reconnecting",
    (b) => {
      expect(linkState(input({ bluetooth: b, nextRetryAt: 2_000_000 }))).toBe("bluetoothOff");
    },
  );

  test("an adapter coming back counts as progress", () => {
    expect(linkState(input({ bluetooth: "turningOn" }))).toBe("connecting");
  });

  test("a watch asking for confirmation or restarting is not a failure", () => {
    expect(linkState(input({ phase: "awaitingConfirm" }))).toBe("confirming");
    expect(linkState(input({ phase: "restarting", bluetooth: "off" }))).toBe("confirming");
  });

  test("tells an attempt running now from one scheduled", () => {
    expect(linkState(input({ phase: "connecting" }))).toBe("connecting");
    expect(linkState(input({ nextRetryAt: 2_000_000 }))).toBe("retrying");
    expect(linkState(input())).toBe("offline");
  });
});

describe("retrySeconds", () => {
  test("rounds up and never reaches zero", () => {
    expect(retrySeconds(5_100, 0)).toBe(6);
    expect(retrySeconds(0, 9_000)).toBe(1);
  });
});

describe("linkView", () => {
  test("only connected is ready", () => {
    expect(linkView("watch", input({ phase: "connected" })).ready).toBe(true);
    for (const phase of ["disconnected", "connecting", "restarting"] as const) {
      expect(linkView("watch", input({ phase })).ready).toBe(false);
    }
  });

  test("each state offers what can help", () => {
    expect(linkView("buds", input({ bound: false })).action).toBe("add");
    expect(linkView("buds", input({ bluetooth: "off" })).action).toBe("bluetooth");
    expect(linkView("buds", input()).action).toBe("reconnect");
    expect(linkView("buds", input({ nextRetryAt: 1_005_000 })).actionLabel).toBe("Try now");
  });

  test("working states show progress and offer nothing to press", () => {
    for (const over of [{ phase: "connecting" }, { phase: "awaitingConfirm" }] as const) {
      const view = linkView("watch", input(over));
      expect(view.busy).toBe(true);
      expect(view.action).toBeNull();
    }
  });

  test("retrying counts down in its reason", () => {
    const view = linkView("watch", input({ nextRetryAt: 1_007_500 }));
    expect(view.reason).toContain("8 s");
  });

  test("wording follows the device", () => {
    expect(linkView("watch", input()).reason).toBe("Your watch is not connected.");
    expect(linkView("buds", input()).reason).toBe("Your buds are not connected.");
    expect(linkView("buds", input({ bound: false })).title).toBe("No buds added");
  });
});
