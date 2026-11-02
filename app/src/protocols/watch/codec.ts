/** Small codecs: integers, the SDK string rules, and the TLV walker (spec 5a.0). */

import { concat, u16be, u32be } from "../../lib/bytes";

export const clampInt = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.trunc(Number.isFinite(value) ? value : 0)));

/** Out of range values corrupted the vendor `%02X` streams, so encoders clamp them. */
export const u8 = (value: number): number => clampInt(value, 0, 0xff);
export const bool = (value: boolean): number => (value ? 1 : 0);
export const u16 = (value: number): number[] => u16be(clampInt(value, 0, 0xffff));
export const i16 = (value: number): number[] => u16be(clampInt(value, -0x8000, 0x7fff) & 0xffff);
export const u24 = (value: number): number[] => {
  const v = clampInt(value, 0, 0xffffff);
  return [(v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
};
export const u32 = (value: number): number[] => u32be(clampInt(value, 0, 0xffffffff));
export const i32 = (value: number): number[] => u32be(clampInt(value, -0x80000000, 0x7fffffff));

export const readI16be = (data: Uint8Array, offset: number): number =>
  (((data[offset]! << 8) | data[offset + 1]!) << 16) >> 16;

export const readI32be = (data: Uint8Array, offset: number): number =>
  (data[offset]! << 24) | (data[offset + 1]! << 16) | (data[offset + 2]! << 8) | data[offset + 3]!;

/** Big-endian value of 0 to 4 bytes, length-prefixed reads throughout the protocol. */
export function readBe(data: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let i = 0; i < Math.min(length, 4); i++) value = value * 256 + (data[offset + i] ?? 0);
  return value;
}

/** `[len] [value]` starting at `offset`; len >= 4 reads four bytes. */
export function lengthPrefixed(data: Uint8Array, offset: number): number {
  return readBe(data, offset + 1, data[offset] ?? 0);
}

const isDropped = (code: number): boolean =>
  code < 0x20 ||
  (code >= 0x7f && code <= 0x9f) ||
  code === 0x2005 ||
  code === 0x26c4 ||
  code === 0x2614;

function units(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i));
  return out;
}

const packUnits = (codeUnits: number[]): Uint8Array => {
  const out = new Uint8Array(codeUnits.length * 2);
  codeUnits.forEach((unit, i) => {
    out[i * 2] = unit >> 8;
    out[i * 2 + 1] = unit & 0xff;
  });
  return out;
};

/** `GBUtils.string2unicode`: filtered UTF-16BE, one unit per Java char (spec 5a.0). */
export function utf16be(text: string, keepNewlines = false): Uint8Array {
  const kept = units(text).filter((c) => !isDropped(c) || (keepNewlines && c === 0x0a));
  const last = kept[kept.length - 1];
  if (last !== undefined && last <= 0x20 && !(keepNewlines && last === 0x0a)) kept.pop();
  return packUnits(kept);
}

export const decodeUtf16be = (data: Uint8Array): string => {
  let out = "";
  for (let i = 0; i + 1 < data.length; i += 2) {
    out += String.fromCharCode((data[i]! << 8) | data[i + 1]!);
  }
  return out;
};

export const ascii = (text: string): number[] => units(text).map((c) => c & 0xff);

/** One char per byte, stops at the first NUL. */
export const decodeAscii = (data: Uint8Array): string => {
  let out = "";
  for (const byte of data) {
    if (byte === 0) break;
    out += String.fromCharCode(byte);
  }
  return out;
};

/** Length bytes are one byte, so anything longer is cut to a whole UTF-16 unit (spec 5a.0). */
export const fitU8Length = (value: Uint8Array): Uint8Array =>
  value.length > 254 ? value.subarray(0, 254) : value;

/** `<type> <len:u8> <value>` with a 1-byte type. */
export const tlv1 = (type: number, value: Uint8Array | number[]): number[] => [
  type,
  value.length,
  ...value,
];

/** `<hi> <lo> <len:u8> <value>` with a 2-byte type. */
export const tlv2 = (hi: number, lo: number, value: Uint8Array | number[]): number[] => [
  hi,
  lo,
  value.length,
  ...value,
];

export interface Tlv {
  type: number;
  value: Uint8Array;
  /** `packetValue`: BE for lengths 1 to 4, signed at 4 like a Java int, else 0 (spec 6b). */
  num: number;
}

function packetValue(value: Uint8Array): number {
  if (value.length === 4) return readI32be(value, 0);
  return value.length >= 1 && value.length <= 3 ? readBe(value, 0, value.length) : 0;
}

/** Walks `type len value` records. A truncated tail is ignored rather than thrown. */
export function parseTlv(data: Uint8Array, start: number, typeLen: 1 | 2, lenLen = 1): Tlv[] {
  const out: Tlv[] = [];
  let pos = start;
  while (pos + typeLen + lenLen <= data.length) {
    const type = readBe(data, pos, typeLen);
    const length = readBe(data, pos + typeLen, lenLen);
    const begin = pos + typeLen + lenLen;
    if (begin + length > data.length) break;
    const value = data.subarray(begin, begin + length);
    out.push({ type, value, num: packetValue(value) });
    pos = begin + length;
  }
  return out;
}

export const tlvMap = (items: Tlv[]): Map<number, Tlv> => new Map(items.map((t) => [t.type, t]));

export { concat };
