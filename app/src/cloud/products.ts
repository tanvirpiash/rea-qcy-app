/** The two supported devices, from the real product capture. Offline by design. */

import { deviceImages } from "../assets";
import { PRODUCTS } from "../data/products";

export * from "../data/products";

const { watch, buds } = PRODUCTS;

/** Local copy of a captured image URL. Unknown URLs stay remote, for dial previews and the like. */
export const deviceImage = (url: string): number | { uri: string } =>
  deviceImages[url] ?? { uri: url };

export const WATCH_IMAGE = deviceImages[watch.icon]!;

export const budsColor = (colorIndex: number | null) =>
  buds.colors[colorIndex ?? 0] ?? buds.colors[0]!;

/** Image of the earbuds in their reported colour. */
export const budsImages = (colorIndex: number | null) => {
  const color = budsColor(colorIndex);
  return {
    icon: deviceImages[color.icon]!,
    left: deviceImages[color.leftImg]!,
    right: deviceImages[color.rightImg]!,
    box: deviceImages[color.boxImg]!,
  };
};
