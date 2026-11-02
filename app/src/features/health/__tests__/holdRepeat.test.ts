import { describe, expect, test } from "bun:test";

import { holdDelay, holdStride } from "../holdRepeat";

describe("held stepper", () => {
  test("speeds up to a floor", () => {
    expect(holdDelay(0)).toBe(180);
    expect(holdDelay(3)).toBeLessThan(holdDelay(2));
    expect(holdDelay(1000)).toBe(50);
  });

  test("moves in bigger strides once held a while", () => {
    expect(holdStride(0)).toBe(1);
    expect(holdStride(9)).toBe(1);
    expect(holdStride(10)).toBe(5);
  });

  test("25 years is under three seconds", () => {
    let moved = 0;
    let elapsed = 0;
    for (let tick = 0; moved < 25; tick++) {
      moved += holdStride(tick);
      elapsed += holdDelay(tick);
    }
    expect(elapsed).toBeLessThan(3000);
  });
});
