/** A face file's own preview, as a round-face thumbnail. Pure, so tested. */

import { faceImageToRgba, readFacePreview } from "../../protocols/watch";
import { encodePng } from "./png";

/**
 * The preview is the face scaled to its height and centred on a wider black picture (382 x 298 on
 * this watch), so the middle square is the whole face. Null when the file has no preview.
 */
export function facePreviewPng(file: Uint8Array): Uint8Array | null {
  const image = readFacePreview(file);
  if (!image) return null;
  const side = Math.min(image.width, image.height);
  const left = Math.floor((image.width - side) / 2);
  const top = Math.floor((image.height - side) / 2);
  const rgba = faceImageToRgba(image);
  const square = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++) {
    const from = ((top + y) * image.width + left) * 4;
    square.set(rgba.subarray(from, from + side * 4), y * side * 4);
  }
  return encodePng(side, side, square);
}
