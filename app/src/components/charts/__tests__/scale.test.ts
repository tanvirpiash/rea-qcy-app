import { describe, expect, test } from "bun:test";

import {
  labelIndices,
  nearestPoint,
  niceDomain,
  roundedTopBar,
  scale,
  segments,
  slotAt,
  smoothPath,
  ticks,
} from "../scale";

describe("domain", () => {
  test("bars anchor at zero and round up", () => {
    expect(niceDomain([120, 8340], { zero: true })).toEqual({ min: 0, max: 10000 });
  });

  test("lines fit the data", () => {
    expect(niceDomain([92, 99])).toEqual({ min: 90, max: 100 });
  });

  test("empty and flat series still have a span", () => {
    expect(niceDomain([])).toEqual({ min: 0, max: 1 });
    const flat = niceDomain([70, 70]);
    expect(flat.max).toBeGreaterThan(flat.min);
  });

  test("ticks are inclusive", () => {
    expect(ticks({ min: 0, max: 10000 })).toEqual([0, 5000, 10000]);
  });
});

test("scale maps and handles an empty span", () => {
  expect(scale(5, { min: 0, max: 10 }, 100, 0)).toBe(50);
  expect(scale(5, { min: 5, max: 5 }, 7, 0)).toBe(7);
});

test("slot lookup clamps", () => {
  expect(slotAt(-5, 7, 70)).toBe(0);
  expect(slotAt(35, 7, 70)).toBe(3);
  expect(slotAt(999, 7, 70)).toBe(6);
});

test("nearest point skips gaps", () => {
  expect(
    nearestPoint(10, [
      { x: 0, y: 1 },
      { x: 10, y: null },
      { x: 25, y: 2 },
    ]),
  ).toBe(0);
  expect(nearestPoint(10, [{ x: 0, y: null }])).toBe(-1);
});

test("nulls split a line", () => {
  const runs = segments([{ y: 1 }, { y: null }, { y: 2 }, { y: 3 }]);
  expect(runs.map((r) => r.length)).toEqual([1, 2]);
});

test("smooth path passes through its points", () => {
  const d = smoothPath([
    { x: 0, y: 0 },
    { x: 10, y: 5 },
    { x: 20, y: 0 },
  ]);
  expect(d.startsWith("M0 0C")).toBe(true);
  expect(d.endsWith("20 0")).toBe(true);
  expect(smoothPath([])).toBe("");
});

test("a flat local peak gets a flat tangent, no overshoot", () => {
  const d = smoothPath([
    { x: 0, y: 10 },
    { x: 10, y: 0 },
    { x: 20, y: 10 },
  ]);
  expect(d).toContain("6.666666666666666 0 10 0");
});

test("short bars do not distort the corner", () => {
  expect(roundedTopBar(0, 0, 10, 2)).toContain("Q0 0 2 0");
});

test("labels never overflow the width", () => {
  expect(labelIndices(5, 400)).toEqual([0, 1, 2, 3, 4]);
  const many = labelIndices(144, 300);
  expect(many.length).toBeLessThanOrEqual(6);
  expect(many[0]).toBe(0);
  expect(many.at(-1)).toBe(143);
});
