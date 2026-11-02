import { afterEach, describe, expect, test } from "bun:test";

import {
  abortFlight,
  beginFlight,
  finishFlight,
  flightDelta,
  HERO_LAND_GRACE_MS,
  HERO_WAIT_MS,
  isUsableRect,
  landFlight,
  type Rect,
  useHeroStore,
} from "../heroFlight";

const screen = { width: 400, height: 800 };
const from: Rect = { x: 20, y: 100, width: 96, height: 96 };
const to: Rect = { x: 100, y: 200, width: 188, height: 188 };
const request = { id: "a", layer: "root" as const, from, content: null };
const flight = () => useHeroStore.getState().flight;

afterEach(() => {
  const current = flight();
  if (current) finishFlight(current.token);
});

describe("isUsableRect", () => {
  test("accepts anything at least partly on screen", () => {
    expect(isUsableRect(from, screen)).toBe(true);
    expect(isUsableRect({ ...from, y: -50 }, screen)).toBe(true);
  });

  test("refuses unlaid out, off screen and broken measurements", () => {
    expect(isUsableRect({ x: 0, y: 0, width: 0, height: 0 }, screen)).toBe(false);
    expect(isUsableRect({ ...from, x: 500 }, screen)).toBe(false);
    expect(isUsableRect({ ...from, y: -200 }, screen)).toBe(false);
    expect(isUsableRect({ ...from, x: Number.NaN }, screen)).toBe(false);
  });
});

describe("flightDelta", () => {
  /** Where the corners of a box of `to`'s size end up under a centred transform. */
  const placed = (box: Rect, delta: ReturnType<typeof flightDelta>) => {
    const cx = box.x + box.width / 2 + delta.dx;
    const cy = box.y + box.height / 2 + delta.dy;
    return {
      x: cx - (box.width * delta.scale) / 2,
      y: cy - (box.height * delta.scale) / 2,
      height: box.height * delta.scale,
    };
  };

  test("a same-shaped box lands exactly on the source", () => {
    const at = placed(to, flightDelta(from, to));
    expect(at.x).toBeCloseTo(from.x);
    expect(at.y).toBeCloseTo(from.y);
    expect(at.height).toBeCloseTo(from.height);
  });

  test("text of another width keeps its left edge", () => {
    const wide = { ...to, width: 300 };
    expect(placed(wide, flightDelta(from, wide)).x).toBeCloseTo(from.x);
  });

  test("nothing moves when both ends agree", () => {
    expect(flightDelta(to, to)).toEqual({ dx: 0, dy: 0, scale: 1 });
  });
});

describe("flight", () => {
  test("waits for the destination before it is visible", () => {
    beginFlight(request);
    expect(flight()?.to).toBeNull();
    landFlight("a", to, screen, 240);
    expect(flight()?.to).toEqual(to);
  });

  test("ignores another target, a bad rect and a second report", () => {
    beginFlight(request);
    landFlight("b", to, screen, 240);
    landFlight("a", { ...to, width: 0 }, screen, 240);
    expect(flight()?.to).toBeNull();
    landFlight("a", to, screen, 240);
    landFlight("a", { ...to, x: 0 }, screen, 240);
    expect(flight()?.to).toEqual(to);
  });

  test("a late callback from an older flight leaves the new one alone", () => {
    const old = beginFlight(request);
    const current = beginFlight({ ...request, id: "b" });
    finishFlight(old);
    expect(flight()?.id).toBe("b");
    finishFlight(current);
    expect(flight()).toBeNull();
  });

  test("back during a flight ends it", () => {
    beginFlight(request);
    abortFlight("other");
    expect(flight()).not.toBeNull();
    abortFlight("a");
    expect(flight()).toBeNull();
  });

  test("a destination that never appears clears by itself", async () => {
    beginFlight(request);
    await Bun.sleep(HERO_WAIT_MS + 40);
    expect(flight()).toBeNull();
  });

  test("a lost completion callback clears by itself", async () => {
    beginFlight(request);
    landFlight("a", to, screen, 10);
    await Bun.sleep(HERO_LAND_GRACE_MS + 50);
    expect(flight()).toBeNull();
  });
});
