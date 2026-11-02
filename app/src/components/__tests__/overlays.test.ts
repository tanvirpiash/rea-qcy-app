import { describe, expect, test } from "bun:test";

import { confirm, toastOnFailure, useOverlayStore } from "../overlays";

describe("toastOnFailure", () => {
  test("says what failed", async () => {
    toastOnFailure(Promise.reject(new Error("no")), "Could not open that setting");
    await Promise.resolve();
    await Promise.resolve();
    expect(useOverlayStore.getState().toastText).toBe("Could not open that setting");
    useOverlayStore.setState({ toastText: null });
  });

  test("stays quiet when the work succeeds", async () => {
    toastOnFailure(Promise.resolve(), "Could not open that setting");
    await Promise.resolve();
    expect(useOverlayStore.getState().toastText).toBeNull();
  });
});

describe("confirm", () => {
  test("a second request answers the first with no, rather than leaving it waiting", async () => {
    const first = confirm({ title: "one" });
    const second = confirm({ title: "two" });
    expect(await first).toBe(false);
    expect(useOverlayStore.getState().confirm?.title).toBe("two");
    useOverlayStore.getState().confirm?.resolve(true);
    expect(await second).toBe(true);
    useOverlayStore.setState({ confirm: null });
  });
});
