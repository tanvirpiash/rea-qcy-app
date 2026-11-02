/**
 * Firmware version check and lookup request shape (section 8.1). No network here: the caller sends
 * the request. Updates happen in the vendor app: this app never installs firmware.
 */

import { BUDS_MODEL_ID } from "./constants";

export const FIRMWARE_LOOKUP_URL = "https://appcontent.qcy.com/earphoneoOta/findEarphoneoOta";

export interface FirmwareLookupRequest {
  url: string;
  method: "POST";
  headers: { "Content-Type": string };
  body: string;
}

export function buildFirmwareLookupRequest(
  firmwareVersion: string,
  modelId = BUDS_MODEL_ID,
): FirmwareLookupRequest {
  return {
    url: FIRMWARE_LOOKUP_URL,
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ firmwareVersion, modelId }),
  };
}

export interface FirmwareInfo {
  currentVersion: string;
  remarks: string;
  firmwareUrl: string;
  promptMessage: string;
  promptImg: string;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Null when the response has no `data.currentVersion`. */
export function parseFirmwareLookupResponse(json: unknown): FirmwareInfo | null {
  const data = (json as { data?: Record<string, unknown> | null } | null)?.data;
  if (!data || typeof data.currentVersion !== "string") return null;
  return {
    currentVersion: data.currentVersion,
    remarks: text(data.remarks),
    firmwareUrl: text(data.firmwareUrl),
    promptMessage: text(data.promptMessage),
    promptImg: text(data.promptImg),
  };
}

/** Port of `StringUtils.isAppNewVersion(current, candidate)`, including its prefix behaviour. */
export function isFirmwareNewer(current: string, candidate: string): boolean {
  if (current === candidate) return false;
  const a = current.split(".");
  const b = candidate.split(".");
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = Number.parseInt(a[i]!, 10);
    const y = Number.parseInt(b[i]!, 10);
    if (Number.isNaN(x) || Number.isNaN(y)) return false;
    if (y > x) return true;
    if (y < x) return false;
  }
  return true;
}

/** Versions below 0.0.0.1 skip the lookup in the vendor app (section 8.1). */
export function shouldCheckFirmware(version: string): boolean {
  return isFirmwareNewer("0.0.0.0", version);
}
