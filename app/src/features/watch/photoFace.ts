/**
 * The custom photo face: the watch's own clock over a background image. The size always comes
 * from the watch (`getWatchFaceParams`). 540x540 is only the vendor's fallback, and every captured
 * dial for this model is 466x466, so nothing here assumes a size.
 */

import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { base64ToBytes } from "../../ble/base64";
import { rgbaToRgb565, type WatchFaceParams } from "../../protocols/watch";
import { decodePng, prepareFacePixels } from "./png";

/** Shape 0 means round for server queries, spec 5c.2. */
export const isRoundScreen = (params: WatchFaceParams) =>
  params.screenType === 0 || params.screenType === 2;

export async function renderPhotoFace(
  uri: string,
  params: WatchFaceParams,
  dim: number,
): Promise<Uint8Array> {
  const context = ImageManipulator.manipulate(uri);
  context.resize({ width: params.width, height: params.height });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.PNG, base64: true });
  if (!saved.base64) throw new Error("No image data");
  const decoded = decodePng(base64ToBytes(saved.base64));
  if (decoded.width !== params.width || decoded.height !== params.height) {
    throw new Error("Image has the wrong size");
  }
  return rgbaToRgb565(prepareFacePixels(decoded, { round: isRoundScreen(params), dim }));
}

/** The picker's copy lives in the cache, so a photo worth keeping moves to documents. */
export async function keepPhoto(uri: string): Promise<string> {
  const target = new File(Paths.document, `face_${Date.now()}.jpg`);
  await new File(uri).copy(target);
  return target.uri;
}

export function forgetPhoto(uri: string): void {
  const file = new File(uri);
  if (file.exists) file.delete();
}
