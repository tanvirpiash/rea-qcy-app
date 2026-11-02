/** Scan result parsing and the bind QR code (spec 1.1, 1.4). */

import type { ScanResult } from "../../ble/types";
import {
  WATCH_ADVERT_LENGTH,
  WATCH_BACKEND_MASK,
  WATCH_BACKEND_UTE,
  WATCH_COMPANY_ID,
  WATCH_MODEL_ID,
} from "./constants";

export interface WatchAdvert {
  id: string;
  name: string;
  rssi: number;
  modelId: number;
  /** Percent [inf]. */
  battery: number;
}

/** Decodes manufacturer data with the company bytes already stripped. Null if not 10 bytes. */
export function parseWatchManufacturerData(
  data: Uint8Array,
): { modelId: number; battery: number } | null {
  if (data.length !== WATCH_ADVERT_LENGTH) return null;
  return { modelId: (data[0]! << 8) + data[1]!, battery: data[3]! };
}

/** Null unless the result is our model. No other QCY watch is supported by this app. */
export function parseWatchAdvert(result: ScanResult): WatchAdvert | null {
  const data = result.manufacturerData.get(WATCH_COMPANY_ID);
  const decoded = data && parseWatchManufacturerData(data);
  if (!decoded || decoded.modelId !== WATCH_MODEL_ID) return null;
  return { id: result.id, name: result.name ?? "", rssi: result.rssi, ...decoded };
}

export const isUteBackendModel = (modelId: number): boolean =>
  (modelId & WATCH_BACKEND_MASK) === WATCH_BACKEND_UTE;

/** Spec 1.4. Rejects a non-hex model rather than crashing like the vendor parser. */
export function parseBindQr(text: string): { vendorId: number; mac: string } | null {
  const lower = text.toLowerCase();
  if (!lower.includes("qr.watch.qcy.com")) return null;
  const parts = lower.split("&mac=");
  if (parts.length < 2) return null;
  const hexId = parts[0]!.slice(-4);
  if (!/^[0-9a-f]{4}$/.test(hexId)) return null;
  return { vendorId: parseInt(hexId, 16), mac: parts[1]!.slice(0, 17).toUpperCase() };
}
