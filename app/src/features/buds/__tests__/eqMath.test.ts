import { describe, expect, test } from "bun:test";

import { parsePanel } from "@/protocols/buds/panel";
import captured from "../../../../../docs/re/captured/panel-32882.json";

import {
  bandX,
  curvePath,
  eqSelectionFrom,
  frequencyLabel,
  gainFromY,
  gainsForSelection,
  gainsFromBands,
  gainY,
  matchSavedPreset,
  nearestBand,
  peakingDb,
  snapGain,
} from "../eqMath";

const eq = parsePanel(captured).eq!;
const size = { width: 320, height: 240, padX: 20, padY: 10 };

describe("gain limits", () => {
  test("the panel's mindb of 8 means -8", () => {
    expect([eq.minDb, eq.maxDb]).toEqual([-8, 8]);
  });
  test("snaps to whole dB inside the range", () => {
    expect(snapGain(3.4, eq)).toBe(3);
    expect(snapGain(12, eq)).toBe(8);
    expect(snapGain(-12, eq)).toBe(-8);
  });
});

describe("response", () => {
  test("a peaking band reaches its gain at its own frequency", () => {
    expect(peakingDb({ frequencyHz: 1000, gainDb: 6, q: 0.7 }, 1000)).toBeCloseTo(6, 5);
  });
  test("gains on the panel frequencies are taken directly", () => {
    const bands = eq.frequencies.map((frequencyHz, i) => ({
      frequencyHz,
      gainDb: i - 4,
      q: 0.7,
      type: 255,
    }));
    expect(gainsFromBands(bands, eq)).toEqual([-4, -3, -2, -1, 0, 1, 2, 3, 4, 5]);
  });
  test("a preset gives a clamped curve on the 10 bands", () => {
    const gains = gainsForSelection({ kind: "preset", id: 3 }, eq, null);
    expect(gains.length).toBe(10);
    for (const gain of gains) expect(Math.abs(gain)).toBeLessThanOrEqual(8);
  });
});

describe("selection", () => {
  test("a preset index selects the preset", () => {
    expect(eqSelectionFrom({ index: 4, bands: [] }, eq)).toEqual({ kind: "preset", id: 4 });
  });
  test("128 and 255 are custom", () => {
    const bands = eq.frequencies.map((frequencyHz) => ({
      frequencyHz,
      gainDb: 2,
      q: 0.7,
      type: 255,
    }));
    for (const index of [128, 255]) {
      expect(eqSelectionFrom({ index, bands }, eq)?.kind).toBe("custom");
    }
  });
  test("unknown or missing state selects nothing", () => {
    expect(eqSelectionFrom(null, eq)).toBeNull();
    expect(eqSelectionFrom({ index: 126, bands: [] }, eq)).toBeNull();
  });
  test("no selection falls back to the last custom curve, then flat", () => {
    const last = eq.frequencies.map(() => 3);
    expect(gainsForSelection(null, eq, last)).toEqual(last);
    expect(gainsForSelection(null, eq, null)).toEqual(eq.frequencies.map(() => 0));
  });
  test("a saved curve is matched by its gains", () => {
    const saved = [{ id: "a", name: "Mine", gains: [1, 2] }];
    expect(matchSavedPreset({ kind: "custom", gains: [1, 2] }, saved)?.id).toBe("a");
    expect(matchSavedPreset({ kind: "custom", gains: [1, 3] }, saved)).toBeNull();
    expect(matchSavedPreset({ kind: "preset", id: 1 }, saved)).toBeNull();
  });
});

describe("geometry", () => {
  test("y and gain are inverses", () => {
    for (const gain of [-8, -3, 0, 5, 8]) {
      expect(gainFromY(gainY(gain, 8, size), 8, size)).toBeCloseTo(gain, 6);
    }
    expect(gainY(8, 8, size)).toBe(10);
    expect(gainY(-8, 8, size)).toBe(230);
  });
  test("a touch picks the nearest band and stays in range", () => {
    expect(nearestBand(bandX(4, 10, size), 10, size)).toBe(4);
    expect(nearestBand(-50, 10, size)).toBe(0);
    expect(nearestBand(999, 10, size)).toBe(9);
  });
  test("the curve passes through every node", () => {
    const path = curvePath([
      { x: 0, y: 0 },
      { x: 10, y: 5 },
      { x: 20, y: 0 },
    ]);
    expect(path.startsWith("M0 0 C")).toBe(true);
    expect(path).toContain(" 10 5 C");
    expect(path.endsWith(" 20 0")).toBe(true);
    expect(curvePath([])).toBe("");
  });
  test("frequency labels", () => {
    expect(frequencyLabel(125)).toBe("125");
    expect(frequencyLabel(1000)).toBe("1k");
    expect(frequencyLabel(16000)).toBe("16k");
  });
});
