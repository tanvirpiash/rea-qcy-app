/**
 * QCY layer inside RCSP opcode 0xFF (section 6): `[cmdId][len][data]`, reads are `FE 01 id`.
 * Multi-byte values here are little-endian.
 */

import { concat, fromUtf8, hex, u16le, utf8 } from "@/lib/bytes";

import { parseBoxBattery, parseBudBattery, type BudBattery } from "./advert";
import { ANC_VOICE_PASSTHROUGH_COMPOSITE, PAIR_NAME_MAX_LENGTH, QCY, QCY_READ } from "./constants";

export function qcyRead(id: number): Uint8Array {
  return Uint8Array.of(QCY_READ, 1, id);
}

export function qcyWrite(id: number, data: Uint8Array | number[] = []): Uint8Array {
  if (data.length > 0xff) throw new RangeError(`QCY payload too long: ${data.length}`);
  return concat([id, data.length], data);
}

export interface QcyMessage {
  id: number;
  data: Uint8Array;
}

/** Null unless `length == len + 2` (section 5.12). */
export function parseQcyMessage(payload: Uint8Array): QcyMessage | null {
  if (payload.length < 2 || payload.length !== payload[1]! + 2) return null;
  return { id: payload[0]!, data: payload.subarray(2) };
}

export interface BatteryState {
  left: BudBattery;
  right: BudBattery;
  box: BudBattery;
}

export function decodeBattery(data: Uint8Array): BatteryState | null {
  if (data.length < 3) return null;
  return {
    left: parseBudBattery(data[0]!),
    right: parseBudBattery(data[1]!),
    box: parseBoxBattery(data[2]!),
  };
}

export interface FirmwareVersions {
  left: string;
  /** Empty unless the reply has 6 bytes (`VersionDataBean`). */
  right: string;
}

export function decodeVersion(data: Uint8Array): FirmwareVersions | null {
  if (data.length < 3) return null;
  return {
    left: `${data[0]}.${data[1]}.${data[2]}`,
    right: data.length >= 6 ? `${data[3]}.${data[4]}.${data[5]}` : "",
  };
}

export interface AncState {
  mode: number;
  sub: number;
  value: number;
  /** Same form as panel `startcmdid`. */
  composite: number;
}

export function ancComposite(mode: number, sub: number, value: number): number {
  if (mode === 3 && sub === 2) return ANC_VOICE_PASSTHROUGH_COMPOSITE;
  return ((mode & 0xff) << 16) | ((sub & 0xff) << 8) | (value & 0xff);
}

export function decodeAnc(data: Uint8Array): AncState | null {
  if (data.length < 3) return null;
  const [mode, sub, value] = [data[0]!, data[1]!, data[2]!];
  return { mode, sub, value, composite: ancComposite(mode, sub, value) };
}

export function encodeAnc(mode: number, sub: number, value: number): Uint8Array {
  return qcyWrite(QCY.Anc, [mode, sub, value]);
}

/**
 * Port of the JL branch of `setNoiseMode` (QCM:1462-1483). Throws on composites of 255 or less,
 * which the vendor silently drops.
 */
export function encodeAncComposite(composite: number): Uint8Array {
  if (composite <= 0xff) throw new RangeError(`ANC composite must be above 255: ${composite}`);
  if (composite === ANC_VOICE_PASSTHROUGH_COMPOSITE) return encodeAnc(3, 2, 0);
  return encodeAnc((composite >> 16) & 0xff, (composite >> 8) & 0xff, composite & 0xff);
}

export function encodeEnvAdaptation(on: boolean): Uint8Array {
  return qcyWrite(QCY.EnvAdaptation, [on ? 1 : 0]);
}

export function encodeKeyFunction(event: number, functionId: number): Uint8Array {
  return qcyWrite(QCY.KeyFunction, [event & 0xff, functionId & 0xff]);
}

/** Pairs of event and function. A trailing odd byte is ignored. */
export function decodeKeyFunctions(data: Uint8Array): Map<number, number> {
  const functions = new Map<number, number>();
  for (let i = 0; i + 1 < data.length; i += 2) functions.set(data[i]!, data[i + 1]!);
  return functions;
}

export function encodePairName(name: string): Uint8Array {
  const bytes = utf8(name);
  if (bytes.length === 0) throw new RangeError("Pair name is empty");
  if (bytes.length > PAIR_NAME_MAX_LENGTH) {
    throw new RangeError(`Pair name over ${PAIR_NAME_MAX_LENGTH} bytes`);
  }
  return qcyWrite(QCY.PairName, bytes);
}

/** NUL-terminated (`PairnameDataBean`). */
export function decodeNulString(data: Uint8Array): string {
  const end = data.indexOf(0);
  return fromUtf8(end < 0 ? data : data.subarray(0, end));
}

export function encodeBalance(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw new RangeError(`Balance must be 0..100: ${value}`);
  }
  return qcyWrite(QCY.Balance, [value]);
}

/** On is 1, off is **2**. Same for sleep and game. */
export function encodeOnTwo(id: number, on: boolean): Uint8Array {
  return qcyWrite(id, [on ? 1 : 2]);
}

export function encodePowerManager(minutes: number): Uint8Array {
  return qcyWrite(QCY.PowerManager, [...u16le(minutes), 0, 0]);
}

export interface PowerManagerState {
  /** Configured minutes, 0xFFFF disabled. */
  powerMinutes: number;
  currentMinutes: number;
}

export function decodePowerManager(data: Uint8Array): PowerManagerState | null {
  if (data.length < 4) return null;
  const powerMinutes = data[0]! | (data[1]! << 8);
  let currentMinutes = data[2]! | (data[3]! << 8);
  if (powerMinutes > 0 && powerMinutes < 0xffff && currentMinutes === 0) currentMinutes = 1;
  return { powerMinutes, currentMinutes };
}

export function encodeToneVolume(value: number): Uint8Array {
  return qcyWrite(QCY.ToneVolume, [value & 0xff, 0]);
}

/** 1 or 2 byte little-endian value (generic reply rule, section 6). */
export function decodeSingleValue(data: Uint8Array): number | null {
  if (data.length === 0) return null;
  return data.length > 1 ? data[0]! | (data[1]! << 8) : data[0]!;
}

export function hexKey(data: Uint8Array): string {
  return hex(data, "");
}

export interface PairedPhone {
  /** 2 or 3 connected, 1 disconnected, 4 connecting. */
  status: number;
  connected: boolean;
  mac: string;
  name: string;
}

export interface PairedPhoneList {
  count: number;
  phones: PairedPhone[];
}

function macString(data: Uint8Array): string {
  return hex(data, ":");
}

/** `count { n status mac6 nameUtf8NUL }*` (`PairPhoneBeanList`). */
export function decodePairedPhones(data: Uint8Array): PairedPhoneList | null {
  if (data.length < 1) return null;
  const phones: PairedPhone[] = [];
  let offset = 1;
  while (offset < data.length) {
    const length = data[offset]!;
    const end = offset + length;
    if (end >= data.length || length < 7) break;
    const entry = data.subarray(offset + 1, end + 1);
    const status = entry[0]!;
    phones.push({
      status,
      connected: status === 2 || status === 3,
      mac: macString(entry.subarray(1, 7)),
      name: decodeNulString(entry.subarray(7)),
    });
    offset = end + 1;
  }
  return { count: data[0]!, phones };
}

export function encodePhoneAction(action: number, mac: string): Uint8Array {
  const clean = mac.replace(/:/g, "");
  if (!/^[0-9a-fA-F]{12}$/.test(clean)) throw new RangeError(`Bad MAC: ${mac}`);
  const bytes = Array.from({ length: 6 }, (_, i) => parseInt(clean.slice(i * 2, i * 2 + 2), 16));
  return qcyWrite(QCY.PhoneInfo, [action, ...bytes]);
}

export interface PhoneStatus {
  mac: string;
  status: number;
}

export function decodePhoneStatus(data: Uint8Array): PhoneStatus | null {
  if (data.length < 7) return null;
  return { mac: macString(data.subarray(0, 6)), status: data[6]! };
}
