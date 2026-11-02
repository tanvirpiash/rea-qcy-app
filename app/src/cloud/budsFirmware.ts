/**
 * What a `findEarphoneoOta` response actually proves. Probed 2026-11-02 with modelId 32882: `data`
 * is null for 2.0.5 and equally for 1.0.0 and 9.9.9, so null says nothing about being current and
 * must not read as "up to date". See docs/work/screens-buds.md.
 */

import { isFirmwareNewer, parseFirmwareLookupResponse } from "../protocols/buds/firmware";
import type { FirmwareVerdict } from "./firmware";

export interface BudsFirmwareResult {
  verdict: FirmwareVerdict;
  /** The version the server named. Empty when it named none. */
  latest: string;
  remarks: string;
}

const UNKNOWN: BudsFirmwareResult = { verdict: "unknown", latest: "", remarks: "" };
const VERSION = /^\d+(\.\d+)*$/;
/** `SingleKVItemView.AnonymousClass2`: an update needs `state == "1"`. */
const RELEASED = "1";

export function classifyBudsFirmware(current: string, data: unknown): BudsFirmwareResult {
  const info = parseFirmwareLookupResponse({ data });
  if (!info || !VERSION.test(info.currentVersion) || !VERSION.test(current)) return UNKNOWN;
  const { currentVersion: latest, remarks } = info;
  if (!isFirmwareNewer(current, latest)) return { verdict: "upToDate", latest, remarks };
  const raw = (data as { state?: unknown }).state;
  const state = raw === undefined || raw === null ? RELEASED : String(raw);
  return { verdict: state === RELEASED ? "updateAvailable" : "unknown", latest, remarks };
}
