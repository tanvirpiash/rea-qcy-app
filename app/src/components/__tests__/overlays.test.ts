import { describe, expect, test } from "bun:test";

import { confirm, useOverlayStore } from "../overlays";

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
