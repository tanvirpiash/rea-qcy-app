import { describe, expect, test } from "bun:test";

import { parsePanel } from "@/protocols/buds/panel";
import captured from "../../../../../docs/re/captured/panel-32882.json";

import { keyRows } from "../keyRows";
import { keyFunctionName } from "../tileStatus";

const keys = parsePanel(captured).keys!;

/** The key table firmware 2.0.5 returns at connect (wire log 2026-11-04, line 883). */
const REPORTED = new Map([
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0],
  [5, 0],
  [6, 0],
  [7, 0],
  [8, 0],
  [9, 0x07],
  [10, 0x0b],
  [0x41, 0x80],
]);

describe("touch rows", () => {
  test("the buds' table adds quadruple touch and touch and hold after the panel's rows", () => {
    const left = keyRows("left", keys.left, REPORTED);
    expect(left.map((row) => [row.gesture, row.event])).toEqual([
      ["single", 1],
      ["double", 3],
      ["triple", 5],
      ["quad", 7],
      ["long", 9],
    ]);
    const right = keyRows("right", keys.right, REPORTED);
    expect(right.slice(3).map((row) => [row.name, row.event])).toEqual([
      ["Quadruple touch", 8],
      ["Touch and hold", 10],
    ]);
  });

  test("added rows offer the panel's functions once each", () => {
    const [quad] = keyRows("left", keys.left, REPORTED).slice(3);
    expect(quad!.functions.map((fn) => fn.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 0x0b, 0]);
    expect(quad!.callFunctionName).toBeNull();
  });

  test("they show what the buds report, named the panel's way", () => {
    const [quad, long] = keyRows("left", keys.left, REPORTED).slice(3);
    expect(keyFunctionName(long!, REPORTED.get(9))).toBe("Gaming mode");
    expect(keyFunctionName(quad!, REPORTED.get(7))).toBe("No action");
    const [, rightLong] = keyRows("right", keys.right, REPORTED).slice(3);
    expect(keyFunctionName(rightLong!, REPORTED.get(10))).toBe("ANC switching");
  });

  test("nothing is added for an event the buds did not report", () => {
    const onlyLong = new Map([[9, 0x07]]);
    expect(keyRows("left", keys.left, onlyLong).map((row) => row.gesture)).toEqual([
      "single",
      "double",
      "triple",
      "long",
    ]);
    expect(keyRows("left", keys.left, new Map())).toEqual(keys.left.rows);
  });

  test("a panel's own row for the gesture wins", () => {
    const panelLong = { ...keys.left.rows[0]!, gesture: "long" as const, event: 9, name: "Hold" };
    const side = { ...keys.left, rows: [...keys.left.rows, panelLong] };
    const rows = keyRows("left", side, REPORTED);
    expect(rows.filter((row) => row.event === 9).map((row) => row.name)).toEqual(["Hold"]);
  });

  test("a side with no panel rows gets nothing to choose from, so nothing", () => {
    expect(keyRows("left", { image: "", rows: [] }, REPORTED)).toEqual([]);
  });
});
