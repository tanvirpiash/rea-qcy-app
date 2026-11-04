/** JL native payloads: GetTargetInfo, ADV attributes, legacy EQ, device notifications (section 5). */

import { concat, fromUtf8, hex, readU16be, readU32be, u32be } from "@/lib/bytes";

import { parseBoxBattery, parseBudBattery, type BudBattery } from "./advert";
import {
  ADV_ATTR,
  RCSP_MAX_BODY,
  RING_OP,
  RING_PLAYER_DEVICE,
  RING_WAY,
  SEARCH_TYPE_DEVICE,
  type RingWay,
} from "./constants";

/** Params for op 0x03: 4-byte big-endian mask, then the platform byte. */
export function targetInfoParams(mask = 0xffffffff): Uint8Array {
  return concat(u32be(mask), [0x00]);
}

export interface TargetInfo {
  protocolVersion?: string;
  battery?: number;
  volume?: number;
  maxVolume?: number;
  volumeSync?: boolean;
  edrAddress?: string;
  edrProfile?: number;
  edrStatus?: number;
  platform?: number;
  license?: string;
  functionMask?: number;
  currentFunction?: number;
  versionCode?: number;
  /** `V_a.b.c.d`. */
  versionName?: string;
  sdkType?: number;
  ubootVersion?: string;
  doubleBackup?: boolean;
  needBootLoader?: boolean;
  singleBackupOtaWay?: number;
  mandatoryUpgrade?: number;
  requestOta?: number;
  vid?: number;
  pid?: number;
  uid?: number;
  authKey?: string;
  projectCode?: string;
  sendMtu?: number;
  receiveMtu?: number;
  name?: string;
  bleOnly?: boolean;
  bleAddress?: string;
  supportsMd5?: boolean;
  gameMode?: boolean;
  /** Attr 19 byte 0 bit 2, `ExpandFunc.isSupportSearchDevice`. Absent when attr 19 is absent. */
  supportsFindDevice?: boolean;
  /** Attr 19 as received, hex, for the wire log. */
  expandFunctionRaw?: string;
}

function addressString(data: Uint8Array): string {
  return Array.from(data, (b) => b.toString(16).padStart(2, "0").toUpperCase()).join(":");
}

function parseUboot(data: Uint8Array): string {
  if (data.length === 2) {
    const a = data[0]!;
    const b = data[1]!;
    return `${a >> 4}.${a & 15}.${b >> 4}.${b & 15}`;
  }
  return fromUtf8(data);
}

function applyTargetAttr(info: TargetInfo, type: number, data: Uint8Array): void {
  const n = data.length;
  switch (type) {
    case 0:
      info.protocolVersion = `V_${data[0]! >> 4}.${data[0]! & 15}`;
      break;
    case 1:
      if (n >= 3) {
        info.battery = data[0];
        info.volume = data[1];
        info.maxVolume = data[2];
        // ParseHelper reads byte 3 when length >= 3. Guarded here (section 5.2).
        if (n >= 4) info.volumeSync = (data[3]! & 1) === 1;
      }
      break;
    case 2:
      if (n >= 6) {
        info.edrAddress = addressString(data.subarray(0, 6));
        if (n >= 8) {
          info.edrProfile = data[6];
          info.edrStatus = data[7];
        }
      }
      break;
    case 3:
      if (n > 8) {
        info.platform = data[0];
        info.license = fromUtf8(data.subarray(1));
      }
      break;
    case 4:
      if (n >= 5) {
        info.functionMask = readU32be(data, 0);
        info.currentFunction = data[4];
      }
      break;
    case 5:
      if (n >= 2) {
        const code = readU16be(data, 0);
        info.versionCode = code;
        info.versionName = `V_${(code >> 12) & 15}.${(code >> 8) & 15}.${(code >> 4) & 15}.${code & 15}`;
      }
      break;
    case 6:
      info.sdkType = data[0];
      break;
    case 7:
      info.ubootVersion = parseUboot(data);
      break;
    case 8:
      info.doubleBackup = data[0] === 1;
      if (n >= 2) info.needBootLoader = data[1] === 1;
      if (n >= 3) info.singleBackupOtaWay = data[2];
      break;
    case 9:
      info.mandatoryUpgrade = data[0];
      if (n >= 2) info.requestOta = data[1];
      break;
    case 10:
      if (n >= 4) {
        info.vid = readU16be(data, 0);
        info.pid = readU16be(data, 2);
        if (n >= 6) info.uid = readU16be(data, 4);
      }
      break;
    case 11:
      info.authKey = fromUtf8(data);
      break;
    case 12:
      info.projectCode = fromUtf8(data);
      break;
    case 13:
      if (n >= 2) {
        info.sendMtu = readU16be(data, 0);
        if (n >= 4) info.receiveMtu = readU16be(data, 2);
      }
      break;
    case 16:
      info.name = fromUtf8(data);
      break;
    case 17:
      info.bleOnly = data[0] === 1;
      if (n > 6) info.bleAddress = addressString(data.subarray(1, 7));
      break;
    case 19:
      info.supportsMd5 = (data[0]! & 1) === 1;
      info.gameMode = ((data[0]! >> 1) & 1) === 1;
      info.supportsFindDevice = ((data[0]! >> 2) & 1) === 1;
      info.expandFunctionRaw = hex(data);
      break;
    default:
      break;
  }
}

/** Sequence of `[len][type][len-1 bytes]`. A zero or oversize `len` stops parsing. */
export function parseTargetInfo(payload: Uint8Array): TargetInfo {
  const info: TargetInfo = {};
  let offset = 0;
  while (offset + 2 <= payload.length) {
    const length = payload[offset]!;
    if (length === 0 || length >= RCSP_MAX_BODY) break;
    const type = payload[offset + 1]!;
    const dataLength = length - 1;
    if (dataLength === 0) {
      offset += 2;
      continue;
    }
    if (offset + 2 + dataLength > payload.length) break;
    applyTargetAttr(info, type, payload.subarray(offset + 2, offset + 2 + dataLength));
    offset += length + 1;
  }
  return info;
}

/** One LTV `[len][attr][value]`, `len = value + 1`. */
export function packLtv(attr: number, value: Uint8Array | number[]): Uint8Array {
  return concat([value.length + 1, attr], value);
}

export interface Ltv {
  attr: number;
  value: Uint8Array;
}

export function parseLtvs(data: Uint8Array): Ltv[] {
  const items: Ltv[] = [];
  let offset = 0;
  while (offset < data.length) {
    const length = data[offset]!;
    if (length === 0 || offset + 1 + length > data.length) break;
    items.push({
      attr: data[offset + 1]!,
      value: data.subarray(offset + 2, offset + 1 + length),
    });
    offset += length + 1;
  }
  return items;
}

/** Params of op 0xC0 for the device clock: unix seconds, big-endian. */
export function timeParams(unixSeconds: number): Uint8Array {
  return packLtv(ADV_ATTR.ConnectedTime, u32be(unixSeconds));
}

/** Params of op 0xC0 for in-ear detection: 1 on, 2 off. */
export function inEarParams(on: boolean): Uint8Array {
  return packLtv(ADV_ATTR.InEar, [on ? 1 : 2]);
}

/** Params of op 0xC1: bit N selects attr N. */
export function advReadParams(mask: number): Uint8Array {
  return Uint8Array.from(u32be(mask));
}

export const IN_EAR_READ_MASK = 1 << ADV_ATTR.InEar;

/** Every attribute, as the vendor's legacy path reads it (`JLDeviceImpl` mask -1). */
export const ADV_READ_ALL_MASK = 0xffffffff;

export interface AdvInfo {
  attrs: Ltv[];
  /** Null unless attr 8 holds 1 (on) or 2 (off): anything else proves nothing. */
  inEar: boolean | null;
}

/** Reply of op 0xC1: LTVs straight after the status and sn. */
export function parseAdvInfo(payload: Uint8Array): AdvInfo {
  const attrs = parseLtvs(payload);
  const first = attrs.find((ltv) => ltv.attr === ADV_ATTR.InEar)?.value[0];
  const inEar = first === 1 || first === 2 ? first === 1 : null;
  return { attrs, inEar };
}

/** Params of op 0x07, legacy EQ read. */
export function legacyEqReadParams(): Uint8Array {
  return Uint8Array.of(0xff, 0x00, 0x00, 0x00, 0x10);
}

const LEGACY_EQ_ATTR = 4;
const LEGACY_EQ_ATTR_LENGTH = 12;
const LEGACY_EQ_MODE_CUSTOM = 0xff;
const LEGACY_EQ_PRESET_GAIN = 0x7f;
const LEGACY_EQ_BANDS = 10;

/**
 * Params of op 0x08. `FF 0C 04 MM g0..g9`. Mode 0xFF is custom with signed whole dB. Any other mode
 * is a preset and all gains are 7F. Not used on this device: the panel selects cmd 0x22.
 */
export function legacyEqSetParams(mode: number, gains: number[] = []): Uint8Array {
  const custom = (mode & 0xff) === LEGACY_EQ_MODE_CUSTOM;
  const values = Array.from({ length: LEGACY_EQ_BANDS }, (_, i) =>
    custom ? (gains[i] ?? 0) & 0xff : LEGACY_EQ_PRESET_GAIN,
  );
  return Uint8Array.of(0xff, LEGACY_EQ_ATTR_LENGTH, LEGACY_EQ_ATTR, mode & 0xff, ...values);
}

export interface SysInfoUpdate {
  func: number;
  attrs: Ltv[];
  volume?: number;
  legacyEq?: { mode: number; gains: number[] };
  deviceMode?: number;
}

/** Op 0x09 params: function byte, then LTVs. Function 0xFF: attrs 1 volume, 4 EQ, 6 mode. */
export function parseSysInfoUpdate(payload: Uint8Array): SysInfoUpdate | null {
  if (payload.length < 1) return null;
  const func = payload[0]!;
  const attrs = parseLtvs(payload.subarray(1));
  const update: SysInfoUpdate = { func, attrs };
  if (func !== 0xff) return update;
  for (const { attr, value } of attrs) {
    if (value.length === 0) continue;
    if (attr === 1) update.volume = value[0];
    else if (attr === 6) update.deviceMode = value[0];
    else if (attr === LEGACY_EQ_ATTR) {
      update.legacyEq = {
        mode: value[0]!,
        gains: Array.from(value.subarray(1, 1 + LEGACY_EQ_BANDS), (g) => (g << 24) >> 24),
      };
    }
  }
  return update;
}

export interface AdvNotify {
  vid: number;
  uid: number;
  pid: number;
  chipType: number;
  version: number;
  edrAddress: string;
  action: number;
  left: BudBattery;
  right: BudBattery;
  box: BudBattery;
  sequence: number | null;
}

/** Op 0xC2, 18+ bytes per the spec, `ParseHelper.parseNotifyADVInfo`. */
export function parseAdvNotify(payload: Uint8Array): AdvNotify | null {
  if (payload.length < 18) return null;
  return {
    vid: readU16be(payload, 0),
    uid: readU16be(payload, 2),
    pid: readU16be(payload, 4),
    chipType: payload[6]! >> 4,
    version: payload[6]! & 15,
    edrAddress: addressString(payload.subarray(7, 13)),
    action: payload[13]!,
    left: parseBudBattery(payload[14]!),
    right: parseBudBattery(payload[15]!),
    box: parseBoxBattery(payload[16]!),
    sequence: payload[17] ?? null,
  };
}

/**
 * Op 0xC4 values. 4 is `RcspConstant.ADV_REQUEST_OP_SYNC_DEVICE_INFO`: firmware 2.0.5 sent it 64
 * times across three logs, often beside battery pushes. The vendor ignores it.
 */
export const ADV_REQUEST = {
  rereadAdv: 0,
  needsReboot: 1,
  syncTime: 2,
  syncDeviceInfo: 4,
} as const;

/**
 * Opcode 0x19 params, `SearchDevParam.getParamData`: `[type, op, timeoutHi, timeoutLo, way, player]`.
 * UNVERIFIED: vendor app never sends this for 0x8072.
 */
export function searchDeviceParams(ring: boolean, seconds: number, way: RingWay): Uint8Array {
  return Uint8Array.of(
    SEARCH_TYPE_DEVICE,
    ring ? RING_OP.ring : RING_OP.stop,
    (seconds >> 8) & 0xff,
    seconds & 0xff,
    RING_WAY[way],
    RING_PLAYER_DEVICE,
  );
}

export const searchDeviceRingParams = (seconds: number, way: RingWay): Uint8Array =>
  searchDeviceParams(true, seconds, way);

export const searchDeviceStopParams = (): Uint8Array => searchDeviceParams(false, 0, "both");

export interface SearchDeviceNotice {
  type: number;
  op: number;
  timeoutSeconds: number;
  way: number;
  player: number;
}

/** Device-sent 0x19, `SearchDevCmdHandler`: every field is optional and defaults to 0. */
export function parseSearchDeviceNotice(payload: Uint8Array): SearchDeviceNotice {
  return {
    type: payload[0] ?? 0,
    op: payload[1] ?? 0,
    timeoutSeconds: payload.length > 3 ? (payload[2]! << 8) | payload[3]! : 0,
    way: payload[4] ?? 0,
    player: payload[5] ?? 0,
  };
}
