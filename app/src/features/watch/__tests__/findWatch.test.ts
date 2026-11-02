import { afterEach, describe, expect, test } from "bun:test";

import { markRinging, markStopped, useFindWatch } from "../findWatch";

const ringing = () => useFindWatch.getState().ringing;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("find watch state", () => {
  afterEach(markStopped);

  test("ends by itself at the deadline", async () => {
    markRinging(5);
    expect(ringing()).toBe(true);
    await wait(20);
    expect(ringing()).toBe(false);
  });

  test("a new ring replaces the old deadline", async () => {
    markRinging(5);
    markRinging(50);
    await wait(20);
    expect(ringing()).toBe(true);
  });

  test("stopping clears it at once", () => {
    markRinging(50);
    markStopped();
    expect(ringing()).toBe(false);
  });
});
