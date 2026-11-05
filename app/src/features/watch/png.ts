/**
 * PNG to RGBA, for the photo face: the only way to reach pixels from expo-image-manipulator. And
 * RGBA to PNG, for face previews read out of face files.
 */

import { unzlibSync, zlibSync } from "fflate";

import { crc32 } from "../../protocols/watch";

export interface DecodedImage {
  width: number;
  height: number;
  /** Row-major RGBA, top-left first. */
  rgba: Uint8Array;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHANNELS: Record<number, number> = { 2: 3, 6: 4 };

const u32 = (b: Uint8Array, at: number) =>
  ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilter(raw: Uint8Array, stride: number, height: number, bpp: number): Uint8Array {
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    if (filter > 4) throw new Error(`Unsupported PNG filter ${filter}`);
    const source = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? out[row + x - bpp]! : 0;
      const up = y > 0 ? out[row + x - stride]! : 0;
      const corner = x >= bpp && y > 0 ? out[row + x - stride - bpp]! : 0;
      const predicted =
        filter === 0
          ? 0
          : filter === 1
            ? left
            : filter === 2
              ? up
              : filter === 3
                ? (left + up) >> 1
                : paeth(left, up, corner);
      out[row + x] = (raw[source + x]! + predicted) & 0xff;
    }
  }
  return out;
}

/** 8-bit, non-interlaced RGB or RGBA: what the manipulator writes. Anything else throws. */
export function decodePng(file: Uint8Array): DecodedImage {
  if (!SIGNATURE.every((byte, i) => file[i] === byte)) throw new Error("Not a PNG file");
  let width = 0;
  let height = 0;
  let colorType = 0;
  const chunks: Uint8Array[] = [];
  for (let at = 8; at + 8 <= file.length;) {
    const length = u32(file, at);
    const type = String.fromCharCode(...file.subarray(at + 4, at + 8));
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = u32(body, 0);
      height = u32(body, 4);
      colorType = body[9]!;
      if (body[8] !== 8 || body[12] !== 0) throw new Error("Unsupported PNG format");
    } else if (type === "IDAT") {
      chunks.push(body);
    } else if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  const bpp = CHANNELS[colorType];
  if (!bpp || width === 0 || height === 0 || chunks.length === 0) {
    throw new Error("Unsupported PNG format");
  }
  const packed = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    packed.set(chunk, offset);
    offset += chunk.length;
  }
  const pixels = unfilter(unzlibSync(packed), width * bpp, height, bpp);
  if (bpp === 4) return { width, height, rgba: pixels };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = pixels[i * 3]!;
    rgba[i * 4 + 1] = pixels[i * 3 + 1]!;
    rgba[i * 4 + 2] = pixels[i * 3 + 2]!;
    rgba[i * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

/**
 * The simple photo face. Blacks out what the round screen cannot show, so corners compress to
 * nothing, and darkens the photo when asked so the watch's clock stays readable. In place.
 */
export function prepareFacePixels(
  image: DecodedImage,
  options: { round: boolean; dim: number },
): Uint8Array {
  const { width, height, rgba } = image;
  const keep = 1 - options.dim;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const radius = Math.min(width, height) / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const inside = !options.round || (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius;
      const scale = inside ? keep : 0;
      rgba[at] = rgba[at]! * scale;
      rgba[at + 1] = rgba[at + 1]! * scale;
      rgba[at + 2] = rgba[at + 2]! * scale;
    }
  }
  return rgba;
}

/** 8-bit RGBA to PNG (filter 0, zlib). */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [
    Uint8Array.from(SIGNATURE),
    chunk("IHDR", header),
    chunk("IDAT", zlibSync(raw, { level: 6 })),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
