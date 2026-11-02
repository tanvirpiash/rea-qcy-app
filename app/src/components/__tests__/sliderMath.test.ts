import { describe, expect, test } from "bun:test";

import { adjustedValue } from "../sliderMath";

describe("adjustedValue", () => {
  test("moves a tenth of a wide range", () => {
    expect(adjustedValue(50, true, { min: 0, max: 100, step: 1 })).toBe(60);
  });

  test("never less than one step", () => {
    expect(adjustedValue(50, false, { min: 40, max: 60, step: 5 })).toBe(45);
  });

  test("stays inside the range", () => {
    expect(adjustedValue(99, true, { min: 0, max: 100, step: 1 })).toBe(100);
    expect(adjustedValue(1, false, { min: 0, max: 100, step: 1 })).toBe(0);
  });
});
