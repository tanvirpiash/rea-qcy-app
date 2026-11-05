import { describe, expect, test } from "bun:test";

import { parseFaceFile } from "../commands/faces";
import {
  argb6666ToRgba,
  decodeFaceBin,
  encodeFaceBin,
  FACE_ELEMENT,
  FACE_IMAGE_FORMAT,
  type FaceImage,
  lz4DecompressBlock,
  rgbaToArgb6666,
} from "../faceBin";

const solid = (width: number, height: number, rgba: number[]): FaceImage => ({
  width,
  height,
  format: FACE_IMAGE_FORMAT.argb6666,
  pixels: rgbaToArgb6666(Uint8Array.from({ length: width * height * 4 }, (_, i) => rgba[i % 4]!)),
});

const background: FaceImage = {
  width: 4,
  height: 4,
  format: FACE_IMAGE_FORMAT.rgb565,
  pixels: new Uint8Array(32),
};

const digits = Array.from({ length: 14 }, (_, n) => solid(4, 5, [n * 16, 255, 0, 255]));

const face = {
  id: 900,
  width: 466,
  height: 466,
  elements: [
    { type: FACE_ELEMENT.minute, x: 10, y: 60, images: digits },
    { type: FACE_ELEMENT.background, x: 0, y: 0, images: [background] },
    { type: FACE_ELEMENT.hour, x: 10, y: 20, images: digits },
  ],
};

describe("ARGB6666", () => {
  test("packs alpha on top, as the gallery's light grey glyph", () => {
    expect([...rgbaToArgb6666(Uint8Array.of(160, 160, 160, 255))]).toEqual([0x28, 0x8a, 0xfe]);
  });

  test("transparent is alpha 0 whatever the colour", () => {
    expect(argb6666ToRgba(Uint8Array.of(0xff, 0xff, 0x03))[3]).toBe(0);
  });

  test("round trips at 6 bits a channel", () => {
    const rgba = Uint8Array.of(255, 128, 4, 200);
    expect([...argb6666ToRgba(rgbaToArgb6666(rgba))]).toEqual([255, 130, 4, 203]);
  });
});

describe("face file", () => {
  const file = encodeFaceBin(face);

  test("passes the header check the installer runs", () => {
    expect(parseFaceFile(file)).toEqual({ ok: true, header: { id: 900, width: 466, height: 466 } });
  });

  test("sorts the table by type and keeps the gallery's fixed bytes", () => {
    expect([...file.subarray(16, 24)]).toEqual([0, 1, 0xff, 0x03, 3, 0xff, 0xff, 0xff]);
    const view = new DataView(file.buffer);
    expect([0, 1, 2].map((i) => view.getUint16(24 + i * 24, true))).toEqual([4, 5, 17]);
    expect([...file.subarray(24 + 3 * 24, 26 + 3 * 24)]).toEqual([0, 0]);
  });

  test("stores a shared digit set once", () => {
    const view = new DataView(file.buffer);
    expect(view.getUint32(24 + 4, true)).toBe(view.getUint32(48 + 4, true));
  });

  test("decodes back to the same elements and pixels", () => {
    const back = decodeFaceBin(file);
    expect(back.id).toBe(900);
    expect(back.elements.map((e) => [e.type, e.x, e.y, e.images.length])).toEqual([
      [4, 10, 20, 14],
      [5, 10, 60, 14],
      [17, 0, 0, 1],
    ]);
    expect(back.elements[0]!.images).toBe(back.elements[1]!.images);
    expect([...back.elements[0]!.images[7]!.pixels]).toEqual([...digits[7]!.pixels]);
  });

  test("writes a decoded file back unchanged", () => {
    expect([...encodeFaceBin(decodeFaceBin(file))]).toEqual([...file]);
  });

  test("refuses an odd x, except for hands, which give their centre", () => {
    expect(() =>
      encodeFaceBin({ ...face, elements: [{ type: 17, x: 1, y: 0, images: [background] }] }),
    ).toThrow("odd x");
    const hand = { type: FACE_ELEMENT.hourHand, x: 233, y: 233, images: [background] };
    expect(() => encodeFaceBin({ ...face, elements: [hand] })).not.toThrow();
  });

  test("refuses an odd width, which the watch does not draw", () => {
    const odd = { ...background, width: 3, height: 4, pixels: new Uint8Array(24) };
    expect(() =>
      encodeFaceBin({ ...face, elements: [{ type: 17, x: 0, y: 0, images: [odd] }] }),
    ).toThrow("odd width");
  });

  test("refuses images that do not fit their element", () => {
    const mixed = [solid(4, 5, [0, 0, 0, 255]), solid(6, 5, [0, 0, 0, 255])];
    expect(() =>
      encodeFaceBin({ ...face, elements: [{ type: 4, x: 0, y: 0, images: mixed }] }),
    ).toThrow("mixes image sizes");
    const short = { ...background, pixels: new Uint8Array(3) };
    expect(() =>
      encodeFaceBin({ ...face, elements: [{ type: 17, x: 0, y: 0, images: [short] }] }),
    ).toThrow("wrong size");
  });
});

describe("lz4DecompressBlock", () => {
  test("refuses a match before the start", () => {
    expect(() => lz4DecompressBlock(Uint8Array.of(0x10, 0xaa, 0x05, 0x00), 8)).toThrow();
  });

  test("refuses a block shorter than the image", () => {
    expect(() => lz4DecompressBlock(Uint8Array.of(0x10, 0xaa), 4)).toThrow("short");
  });
});
