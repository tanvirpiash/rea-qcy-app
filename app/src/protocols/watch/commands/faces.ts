/** Watch faces: queries, management and the custom image payload (spec 5c.2, 5c.5). */

import { u16le, u32le } from "../../../lib/bytes";
import { ack, bare, type Command, query, short } from "../command";
import { ascii, decodeAscii, parseTlv, readBe, u32 } from "../codec";
import { WatchParameterError, WatchTimeoutError } from "../errors";

const FACE = 0x01e3;

export interface WatchFaceParams {
  maxWatchFaceVersion: string;
  width: number;
  height: number;
  supportFileType: number;
  supportSort: boolean;
  earlyWatchFaceVersion: string;
  /** 1 square, 2 circle, 3 rectangle. */
  screenType: number;
  screenCorner: number;
  maxFileSize: number;
  watchFaceCount: number;
  watchFaceExtinguishCount: number;
}

export function decodeWatchFaceParams(payload: Uint8Array): WatchFaceParams {
  const out: WatchFaceParams = {
    maxWatchFaceVersion: "",
    width: 0,
    height: 0,
    supportFileType: 0,
    supportSort: false,
    earlyWatchFaceVersion: "",
    screenType: 0,
    screenCorner: 0,
    maxFileSize: 0,
    watchFaceCount: 0,
    watchFaceExtinguishCount: 0,
  };
  for (const t of parseTlv(payload, 0, 2)) {
    if (t.type === 0xaa01) out.maxWatchFaceVersion = decodeAscii(t.value);
    else if (t.type === 0xaa02) out.width = t.num;
    else if (t.type === 0xaa03) out.height = t.num;
    else if (t.type === 0xaa04) out.supportFileType = t.num;
    else if (t.type === 0xaa05) out.supportSort = t.num === 1;
    else if (t.type === 0xaa06) out.earlyWatchFaceVersion = decodeAscii(t.value);
    else if (t.type === 0xaa07) {
      out.screenType = t.value[0] ?? 0;
      if (t.value.length === 3) out.screenCorner = readBe(t.value, 1, 2);
    } else if (t.type === 0xaa08) out.maxFileSize = t.num;
    else if (t.type === 0xaa09) out.watchFaceCount = t.num;
    else if (t.type === 0xaa0d) out.watchFaceExtinguishCount = t.num;
  }
  return out;
}

/** Width or height of 0 counts as no answer, the SDK returns 408 (spec 5c.2). */
export const getWatchFaceParams = () =>
  query(bare(FACE, 0xaaaa), FACE, 0xaaaa, (m) => {
    const params = decodeWatchFaceParams(m.payload);
    if (params.width <= 0 || params.height <= 0) throw new WatchTimeoutError("watch face params");
    return params;
  });

export const FACE_TYPE = {
  current: 0x01,
  preset: 0x02,
  deletable: 0x04,
  customizable: 0x08,
  googlePreset: 0x10,
  photo: 0x20,
} as const;

export interface WatchFaceInfo {
  /** Decimal of the signed u32, as the SDK makes it. */
  id: string;
  version: string;
  type: number;
  watchPath?: string;
}

export function decodeWatchFaceList(payload: Uint8Array, recordSize: 10 | 18): WatchFaceInfo[] {
  const out: WatchFaceInfo[] = [];
  for (let p = 1; p + recordSize <= payload.length; p += recordSize) {
    const face: WatchFaceInfo = {
      id: String(readBe(payload, p, 4) | 0),
      version: decodeAscii(payload.subarray(p + 4, p + 9)),
      type: payload[p + 9]!,
    };
    if (recordSize === 18) face.watchPath = decodeAscii(payload.subarray(p + 10, p + 18));
    out.push(face);
  }
  return out;
}

export const getWatchFaceInfo = (recordSize: 10 | 18) =>
  query(bare(FACE, 0xaa0b), FACE, 0xaa0b, (m) => decodeWatchFaceList(m.payload, recordSize));

export const FACE_OPERATE = { apply: 1, delete: 2, applyGoogle: 3 } as const;

export function applyWatchFace(id: string, version: string, operate: number): Command<void> {
  const v = ascii(version || "1.0.0");
  return ack(
    short(0x01, 0xe3, 0xab, 0x05, 4 + v.length + 1, u32(Number(id) >>> 0), v, operate),
    FACE,
    0xab05,
  );
}

export interface ImageFaceInfo {
  maxCount: number;
  canIntellectColor: boolean;
  imageType: number;
  positionIndex: number;
  styleIndex: number;
  images: { index: number; name: string }[];
}

export function decodeImageFaceInfo(payload: Uint8Array): ImageFaceInfo {
  const out: ImageFaceInfo = {
    maxCount: 0,
    canIntellectColor: false,
    imageType: 0,
    positionIndex: 0,
    styleIndex: 0,
    images: [],
  };
  for (const t of parseTlv(payload, 1, 1)) {
    if (t.type === 1) out.maxCount = t.num;
    else if (t.type === 2) out.canIntellectColor = t.num === 1;
    else if (t.type === 3) out.imageType = t.num;
    else if (t.type === 4) out.positionIndex = t.num;
    else if (t.type === 5) out.styleIndex = t.num;
    else if (t.type === 6) {
      out.images = parseTlv(t.value, 0, 1).map((i) => ({
        index: i.type,
        name: decodeAscii(i.value),
      }));
    }
  }
  return out;
}

export const getImageWatchFace = () =>
  query(bare(FACE, 0xaa0c), FACE, 0xaa0c, (m) => decodeImageFaceInfo(m.payload));

/** `<byteCount:u8> <id:u32>...`. Sent with ACK pacing, see sendAckPaced. */
export function encodeFaceSort(ids: string[]): Uint8Array {
  if (ids.length === 0) throw new WatchParameterError("empty watch face list");
  return Uint8Array.from([ids.length * 4, ...ids.flatMap((id) => u32(Number(id) >>> 0))]);
}

export interface ImageFaceConfig {
  count: number;
  positionIndex: number;
  styleIndex: number;
  transferNum: number;
  images: { index: number; name: string }[];
}

/** Worked example in spec 5c.2: the values the vendor sends for a custom background. */
export const VENDOR_IMAGE_FACE: ImageFaceConfig = {
  count: 0,
  positionIndex: 1,
  styleIndex: 0,
  transferNum: 0,
  images: [{ index: 0, name: "bgimg" }],
};

export function encodeImageFaceConfig(c: ImageFaceConfig): Uint8Array {
  const list = c.images.flatMap((image) => {
    const name = ascii(image.name).slice(0, 20);
    return [image.index, name.length, ...name];
  });
  const body = [
    0x01,
    1,
    c.count,
    0x04,
    1,
    c.positionIndex,
    0x05,
    1,
    c.styleIndex,
    0x07,
    1,
    c.transferNum,
    0x06,
    list.length,
    ...list,
  ];
  return Uint8Array.from([body.length, ...body]);
}

// ---- Custom image payload ----

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** RGBA, row-major, top-left first, to little-endian RGB565. Alpha is dropped (spec 5c.5). */
export function rgbaToRgb565(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array((rgba.length / 4) * 2);
  for (let i = 0; i * 4 < rgba.length; i++) {
    const r = rgba[i * 4]!;
    const g = rgba[i * 4 + 1]!;
    const b = rgba[i * 4 + 2]!;
    const pixel = ((r >> 3) << 11) + ((g >> 2) << 5) + (b >> 3);
    out[i * 2] = pixel & 0xff;
    out[i * 2 + 1] = pixel >> 8;
  }
  return out;
}

const HASH_BITS = 14;
const MIN_MATCH = 4;
const LAST_LITERALS = 5;
const MATCH_MARGIN = 12;
const MAX_OFFSET = 0xffff;

function pushLength(out: number[], value: number): void {
  let rest = value;
  while (rest >= 255) {
    out.push(255);
    rest -= 255;
  }
  out.push(rest);
}

function pushSequence(
  out: number[],
  input: Uint8Array,
  literalStart: number,
  literalEnd: number,
  match?: { offset: number; length: number },
): void {
  const literals = literalEnd - literalStart;
  const matchCode = match ? match.length - MIN_MATCH : 0;
  out.push((Math.min(literals, 15) << 4) | Math.min(matchCode, 15));
  if (literals >= 15) pushLength(out, literals - 15);
  for (let i = literalStart; i < literalEnd; i++) out.push(input[i]!);
  if (!match) return;
  out.push(match.offset & 0xff, match.offset >> 8);
  if (matchCode >= 15) pushLength(out, matchCode - 15);
}

/** LZ4 block format: no frame, no size prefix, no checksum (spec 5c.5). */
export function lz4CompressBlock(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  const table = new Int32Array(1 << HASH_BITS).fill(-1);
  const read32 = (i: number) =>
    input[i]! | (input[i + 1]! << 8) | (input[i + 2]! << 16) | (input[i + 3]! << 24) | 0;
  const limit = input.length - MATCH_MARGIN;
  const matchEnd = input.length - LAST_LITERALS;
  let anchor = 0;
  let i = 0;
  while (i < limit) {
    const value = read32(i);
    const slot = Math.imul(value, 2654435761) >>> (32 - HASH_BITS);
    const candidate = table[slot]!;
    table[slot] = i;
    if (candidate < 0 || i - candidate > MAX_OFFSET || read32(candidate) !== value) {
      i++;
      continue;
    }
    let length = MIN_MATCH;
    while (i + length < matchEnd && input[candidate + length] === input[i + length]) length++;
    pushSequence(out, input, anchor, i, { offset: i - candidate, length });
    i += length;
    anchor = i;
  }
  pushSequence(out, input, anchor, input.length);
  return Uint8Array.from(out);
}

export interface ImageFaceHeader {
  index: number;
  name: string;
  width: number;
  height: number;
  compressedLength: number;
  crc: number;
}

/** 64-byte header, little-endian unlike the rest of the protocol (spec 5c.5). */
export function encodeImageFaceHeader(h: ImageFaceHeader): Uint8Array {
  const out = new Uint8Array(64).fill(0xff);
  out.set(u32le(h.crc), 4);
  out[9] = h.index;
  const name = ascii(h.name).slice(0, 20);
  out.fill(0, 10, 30);
  out.set(name, 10);
  out[30] = name.length;
  out.set(u16le(h.width), 48);
  out.set(u16le(h.height), 50);
  out.set([0x00, 0x02, 0x00, 0x00], 52);
  out.set(u32le(h.compressedLength), 56);
  out.set([0x02, 0x01, 0x00, 0x00], 60);
  return out;
}

/** Header plus compressed block, ready for T=2 upload. Input is W*H*2 bytes of RGB565. */
export function buildImageFacePayload(
  rgb565: Uint8Array,
  width: number,
  height: number,
  index = 0,
  name = "bgimg",
): Uint8Array {
  if (rgb565.length !== width * height * 2) {
    throw new WatchParameterError("image must be exactly width x height x 2 bytes");
  }
  const block = lz4CompressBlock(rgb565);
  const header = encodeImageFaceHeader({
    index,
    name,
    width,
    height,
    compressedLength: block.length,
    crc: crc32(block),
  });
  const out = new Uint8Array(64 + block.length);
  out.set(header);
  out.set(block, 64);
  return out;
}

// ---- Face file (.bin) header, spec 5c.4 ----

export const FACE_FILE_HEADER = 24;

export interface FaceFileHeader {
  /** The number the watch lists the face under. */
  id: number;
  width: number;
  height: number;
}

export type FaceFileCheck =
  | { ok: true; header: FaceFileHeader }
  | { ok: false; reason: "not-a-face" | "damaged" };

/** Reads the header of a face file. The body length and its CRC-32 must both match. */
export function parseFaceFile(file: Uint8Array): FaceFileCheck {
  if (file.length <= FACE_FILE_HEADER) return { ok: false, reason: "not-a-face" };
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (view.getUint32(4, true) !== file.length - FACE_FILE_HEADER) {
    return { ok: false, reason: "not-a-face" };
  }
  if (view.getUint32(8, true) !== crc32(file.subarray(FACE_FILE_HEADER))) {
    return { ok: false, reason: "damaged" };
  }
  return {
    ok: true,
    header: {
      id: view.getUint32(0, true),
      width: view.getUint16(12, true),
      height: view.getUint16(14, true),
    },
  };
}
