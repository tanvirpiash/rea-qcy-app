/** Advert parsing (sections 1.1 to 1.3). Input excludes the 2 company ID bytes. */

import type { ScanResult } from "@/ble/types";
import { readU16be } from "@/lib/bytes";

import { BUDS_MODEL_ID, COMPANY_ID_JL, COMPANY_ID_QCY, COMPANY_ID_QCY_ALT } from "./constants";

export interface BudBattery {
  /** Low 7 bits. Outside 1..100 means this unit is not available. */
  percent: number;
  charging: boolean;
  available: boolean;
}

export interface BudsAdvert {
  kind: "normal";
  modelId: number;
  /** True for 0x8072, the only model this app supports. */
  isBudsAnc: boolean;
  colorIndex: number;
  left: BudBattery;
  right: BudBattery;
  box: BudBattery;
  classicMac: string;
  /** Falls back to `classicMac` when the advert's other MAC is all zero. */
  otherMac: string;
  /** Both buds out of range. The vendor skips adopting the BLE MAC in this case. */
  noBattery: boolean;
}

const ADVERT_MIN_LENGTH = 20;
const ADVERT_FULL_LENGTH = 24;
/** JL company data this long is a firmware-update advert, never a normal one. */
const JL_IGNORE_MIN_LENGTH = 12;
const ZERO_MAC = "00:00:00:00:00:00";

function macFrom(data: Uint8Array, order: number[]): string {
  return order
    .map((index) => data[index]!.toString(16).padStart(2, "0"))
    .join(":")
    .toUpperCase();
}

/** Bit 7 charging, bits 0..6 percent. Same encoding in adverts and cmd 0x2F. */
export function parseBudBattery(value: number): BudBattery {
  const percent = value & 0x7f;
  const available = percent > 0 && percent <= 100;
  return { percent, charging: (value & 0x80) !== 0 && available, available };
}

/** The box keeps its raw charging bit: the left/right guard does not apply to it. */
export function parseBoxBattery(value: number): BudBattery {
  const percent = value & 0x7f;
  return { percent, charging: (value & 0x80) !== 0, available: percent > 0 && percent <= 100 };
}

/** Returns null when the record is too short. Check `isBudsAnc` for the 0x8072 match. */
export function parseBudsAdvert(data: Uint8Array): BudsAdvert | null {
  if (data.length < ADVERT_MIN_LENGTH) return null;
  const padded = new Uint8Array(ADVERT_FULL_LENGTH);
  padded.set(data.subarray(0, ADVERT_FULL_LENGTH));

  const modelId = readU16be(padded, 0);
  const left = parseBudBattery(padded[5]!);
  const right = parseBudBattery(padded[6]!);
  const classicMac = macFrom(padded, [12, 11, 13, 16, 15, 14]);
  const otherMac = macFrom(padded, [19, 18, 20, 23, 22, 21]);
  return {
    kind: "normal",
    modelId,
    isBudsAnc: modelId === BUDS_MODEL_ID,
    colorIndex: (padded[3]! & 0x0e) >> 1,
    left,
    right,
    box: parseBoxBattery(padded[7]!),
    classicMac,
    otherMac: otherMac === ZERO_MAC ? classicMac : otherMac,
    noBattery: !left.available && !right.available,
  };
}

/**
 * Same order as BleScanManager: JL company data with length >= 12 is ignored and stops processing.
 * Otherwise 0x521C, falling back to 0x522C.
 */
export function parseScanAdvert(
  manufacturerData: ScanResult["manufacturerData"],
): BudsAdvert | null {
  const jl = manufacturerData.get(COMPANY_ID_JL);
  if (jl && jl.length >= JL_IGNORE_MIN_LENGTH) return null;
  const data = manufacturerData.get(COMPANY_ID_QCY) ?? manufacturerData.get(COMPANY_ID_QCY_ALT);
  return data ? parseBudsAdvert(data) : null;
}

/** Convenience for the scan screen: only the 0x8072 normal advert. */
export function parseBudsAncScan(result: Pick<ScanResult, "manufacturerData">): BudsAdvert | null {
  const advert = parseScanAdvert(result.manufacturerData);
  return advert?.isBudsAnc ? advert : null;
}
