import { describe, expect, test } from "bun:test";
import { zlibSync } from "fflate";

import { decodePng, prepareFacePixels } from "../png";

function chunk(type: string, body: Uint8Array): number[] {
  const n = body.length;
  return [
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
    ...Array.from(type, (c) => c.charCodeAt(0)),
    ...body,
    0,
    0,
    0,
    0,
  ];
}

function png(width: number, height: number, colorType: number, raw: number[]): Uint8Array {
  const ihdr = Uint8Array.from([0, 0, 0, width, 0, 0, 0, height, 8, colorType, 0, 0, 0]);
  return Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...chunk("IHDR", ihdr),
    ...chunk("IDAT", zlibSync(Uint8Array.from(raw))),
    ...chunk("IEND", Uint8Array.of()),
  ]);
}

describe("decodePng", () => {
  test("reverses the sub, up, average and paeth filters", () => {
    const raw = [
      /* none */ 0, 10, 20, 30, 40, 50, 60, /* sub */ 1, 1, 2, 3, 5, 5, 5, /* up */ 2, 1, 1, 1, 1,
      1, 1, /* average */ 3, 1, 1, 1, 1, 1, 1, /* paeth */ 4, 1, 1, 1, 1, 1, 1,
    ];
    const { width, height, rgba } = decodePng(png(2, 5, 2, raw));
    expect([width, height]).toEqual([2, 5]);
    const px = (x: number, y: number) => [...rgba.subarray((y * 2 + x) * 4, (y * 2 + x) * 4 + 3)];
    expect(px(0, 0)).toEqual([10, 20, 30]);
    expect(px(1, 0)).toEqual([40, 50, 60]);
    expect(px(0, 1)).toEqual([1, 2, 3]);
    expect(px(1, 1)).toEqual([6, 7, 8]);
    expect(px(0, 2)).toEqual([2, 3, 4]);
    expect(px(1, 2)).toEqual([7, 8, 9]);
    // (0 + 2) >> 1 + 1 and (2 + 7) >> 1 + 1, on the red channel.
    expect(px(0, 3)[0]).toBe(2);
    expect(px(1, 3)[0]).toBe(5);
    expect(rgba[3]).toBe(255);
  });

  test("keeps RGBA as it is", () => {
    const { rgba } = decodePng(png(1, 1, 6, [0, 9, 8, 7, 6]));
    expect([...rgba]).toEqual([9, 8, 7, 6]);
  });

  test("rejects what it cannot read", () => {
    expect(() => decodePng(Uint8Array.of(1, 2, 3))).toThrow("Not a PNG");
    expect(() => decodePng(png(1, 1, 3, [0, 0]))).toThrow("Unsupported");
  });
});

describe("prepareFacePixels", () => {
  const solid = (size: number) => ({
    width: size,
    height: size,
    rgba: new Uint8Array(size * size * 4).fill(200),
  });

  test("blacks out the corners of a round screen and keeps the centre", () => {
    const out = prepareFacePixels(solid(10), { round: true, dim: 0 });
    expect(out[0]).toBe(0);
    expect(out[(5 * 10 + 5) * 4]).toBe(200);
  });

  test("a square screen keeps its corners", () => {
    expect(prepareFacePixels(solid(10), { round: false, dim: 0 })[0]).toBe(200);
  });

  test("dims evenly", () => {
    expect(prepareFacePixels(solid(4), { round: false, dim: 0.5 })[0]).toBe(100);
  });
});
