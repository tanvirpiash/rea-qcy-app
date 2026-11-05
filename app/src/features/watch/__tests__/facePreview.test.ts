import { describe, expect, test } from "bun:test";

import {
  encodeFaceBin,
  FACE_ELEMENT,
  FACE_IMAGE_FORMAT,
  readFacePreview,
} from "../../../protocols/watch";
import { facePreviewPng } from "../facePreview";
import { decodePng } from "../png";

/** A 6 x 4 RGB565 preview: black sides, red in the middle 4 x 4, like the gallery's 382 x 298. */
function previewPixels() {
  const pixels = new Uint8Array(6 * 4 * 2);
  for (let y = 0; y < 4; y++) {
    for (let x = 1; x < 5; x++) pixels.set([0x00, 0xf8], (y * 6 + x) * 2);
  }
  return pixels;
}

const face = (withPreview: boolean) =>
  encodeFaceBin({
    id: 7,
    width: 466,
    height: 466,
    elements: [
      {
        type: FACE_ELEMENT.background,
        x: 0,
        y: 0,
        images: [
          { width: 2, height: 2, format: FACE_IMAGE_FORMAT.rgb565, pixels: new Uint8Array(8) },
        ],
      },
      ...(withPreview
        ? [
            {
              type: FACE_ELEMENT.preview,
              x: 0,
              y: 0,
              images: [
                { width: 6, height: 4, format: FACE_IMAGE_FORMAT.rgb565, pixels: previewPixels() },
              ],
            },
          ]
        : []),
    ],
  });

describe("face preview", () => {
  test("reads only the preview picture", () => {
    const image = readFacePreview(face(true));
    expect(image && [image.width, image.height]).toEqual([6, 4]);
  });

  test("crops the middle square, where the face is", () => {
    const png = decodePng(facePreviewPng(face(true))!);
    expect([png.width, png.height]).toEqual([4, 4]);
    expect([...png.rgba.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
  });

  test("a file without one has none", () => {
    expect(facePreviewPng(face(false))).toBeNull();
    expect(readFacePreview(new Uint8Array(30))).toBeNull();
  });
});
