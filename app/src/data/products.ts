/** The two supported devices, from the real product capture. Image-free, so tests can import it. */

import products from "./products-two-devices.json";

export const WATCH_ID = 47860;
export const BUDS_ID = 32882;

export type ProductKind = "watch" | "buds";

const watch = products["47860/wactchInfos/18"];
const buds = products["32882/earphones/17"];

export type WatchProduct = typeof watch;
export type BudsProduct = typeof buds;

export const PRODUCTS = { watch, buds } as const;
