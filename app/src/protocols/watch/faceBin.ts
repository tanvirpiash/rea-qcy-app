/**
 * The inside of a face `.bin`: an element table and LZ4-compressed images. Layout and pixel formats
 * are in docs/work/face-bin-format.md, decoded from the 12 gallery dials. The watch only ever gets
 * the whole file (installWatchFace); this is for making files, not for the wire.
 */

import { crc32, FACE_FILE_HEADER, lz4CompressBlock } from "./commands/faces";

export const FACE_IMAGE_FORMAT = {
  /** u16 little-endian, 2 bytes a pixel. */
  rgb565: 0x0200,
  /** alpha, red, green, blue, 6 bits each, packed little-endian into 3 bytes. */
  argb6666: 0x0301,
} as const;

const BYTES_PER_PIXEL: Record<number, number> = {
  [FACE_IMAGE_FORMAT.rgb565]: 2,
  [FACE_IMAGE_FORMAT.argb6666]: 3,
};

/** Well-known element types; numbers the watch knows but we have not named still pass through. */
export const FACE_ELEMENT = {
  hourHand: 1,
  minuteHand: 2,
  secondHand: 3,
  hour: 4,
  minute: 5,
  second: 6,
  battery: 8,
  preview: 10,
  monthNumber: 11,
  monthName: 12,
  day: 13,
  weekday: 15,
  amPm: 16,
  background: 17,
  heartRate: 19,
  weather: 20,
  temperature: 21,
  temperatureUnit: 22,
  steps: 25,
  year: 27,
  calories: 30,
  stepsProgress: 32,
  batteryPercent: 33,
  percentSign: 34,
  distance: 47,
  distanceUnit: 48,
  caloriesProgress: 71,
} as const;

/** Digit sets hold these 14 pictures in this order. */
export const FACE_DIGITS = "-./0123456789:";

export interface FaceImage {
  width: number;
  height: number;
  format: number;
  /** Uncompressed, `width * height` pixels in `format`. */
  pixels: Uint8Array;
  /** The compressed block as read, reused when writing so a decoded file writes back unchanged. */
  lz4?: Uint8Array;
}

export interface FaceElement {
  type: number;
  x: number;
  y: number;
  /** Elements given the same array share one stored set, as the hour and minute digits do. */
  images: readonly FaceImage[];
  /** Record bytes 20-23: zero except on hands. */
  extra?: Uint8Array;
}

export interface FaceBin {
  id: number;
  width: number;
  height: number;
  elements: readonly FaceElement[];
}

const RECORD = 24;
const HANDS = new Set<number>([
  FACE_ELEMENT.hourHand,
  FACE_ELEMENT.minuteHand,
  FACE_ELEMENT.secondHand,
]);
const IMAGE_HEADER = 20;
const IMAGE_MAGIC = [0x02, 0x01, 0xcc, 0xcc];
const MAX_ELEMENTS = 255;

/** LZ4 block format, as the images are stored. Throws on a block that points outside itself. */
export function lz4DecompressBlock(block: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected);
  let p = 0;
  let o = 0;
  const length = (start: number) => {
    let n = start;
    if (start !== 15) return n;
    for (let b = 255; b === 255;) {
      b = block[p++] ?? 0;
      n += b;
    }
    return n;
  };
  while (p < block.length) {
    const token = block[p++]!;
    const literals = length(token >> 4);
    if (o + literals > expected || p + literals > block.length) throw new Error("LZ4 overrun");
    out.set(block.subarray(p, p + literals), o);
    p += literals;
    o += literals;
    if (p >= block.length) break;
    const offset = block[p]! | (block[p + 1]! << 8);
    p += 2;
    const match = length(token & 15) + 4;
    if (offset === 0 || offset > o || o + match > expected) throw new Error("LZ4 bad match");
    for (let i = 0; i < match; i++, o++) out[o] = out[o - offset]!;
  }
  if (o !== expected) throw new Error("LZ4 short");
  return out;
}

export function decodeFaceBin(file: Uint8Array): FaceBin {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const count = file[20]!;
  const sets = new Map<number, FaceImage[]>();
  const readSet = (offset: number, images: number): FaceImage[] => {
    const out: FaceImage[] = [];
    let at = offset;
    for (let i = 0; i < images; i++) {
      if (at + IMAGE_HEADER > file.length || view.getUint32(at, true) !== at) {
        throw new Error(`no image at ${at}`);
      }
      const width = view.getUint16(at + 4, true);
      const height = view.getUint16(at + 6, true);
      const format = view.getUint32(at + 8, true);
      const size = view.getUint32(at + 12, true);
      const bpp = BYTES_PER_PIXEL[format];
      if (!bpp) throw new Error(`unknown image format ${format.toString(16)}`);
      const lz4 = file.slice(at + IMAGE_HEADER, at + IMAGE_HEADER + size);
      const pixels = lz4DecompressBlock(lz4, width * height * bpp);
      out.push({ width, height, format, pixels, lz4 });
      at += IMAGE_HEADER + size;
    }
    return out;
  };
  const elements: FaceElement[] = [];
  for (let i = 0; i < count; i++) {
    const r = FACE_FILE_HEADER + i * RECORD;
    const offset = view.getUint32(r + 4, true);
    const images = sets.get(offset) ?? readSet(offset, view.getUint32(r + 16, true));
    sets.set(offset, images);
    const extra = file.slice(r + 20, r + 24);
    elements.push({
      type: view.getUint16(r, true),
      x: view.getUint16(r + 10, true),
      y: view.getUint16(r + 12, true),
      images,
      ...(extra.some((b) => b !== 0) && { extra }),
    });
  }
  return {
    id: view.getUint32(0, true),
    width: view.getUint16(12, true),
    height: view.getUint16(14, true),
    elements,
  };
}

/**
 * Only the preview picture (type 10), without unpacking the other images. Null when the file has
 * none or it does not read.
 */
export function readFacePreview(file: Uint8Array): FaceImage | null {
  try {
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    for (let i = 0; i < file[20]!; i++) {
      const r = FACE_FILE_HEADER + i * RECORD;
      if (view.getUint16(r, true) !== FACE_ELEMENT.preview) continue;
      const at = view.getUint32(r + 4, true);
      const width = view.getUint16(at + 4, true);
      const height = view.getUint16(at + 6, true);
      const format = view.getUint32(at + 8, true);
      const size = view.getUint32(at + 12, true);
      const bpp = BYTES_PER_PIXEL[format];
      if (view.getUint32(at, true) !== at || !bpp) return null;
      const block = file.subarray(at + IMAGE_HEADER, at + IMAGE_HEADER + size);
      return { width, height, format, pixels: lz4DecompressBlock(block, width * height * bpp) };
    }
  } catch {
    // A damaged table reads past the end: no preview.
  }
  return null;
}

/**
 * Writes the file the way the gallery files are laid out, header CRC included. The gallery sorts
 * the table by type; `keepOrder` writes it as given instead. The watch draws in table order after
 * the background (checked on the watch), so the order decides what is drawn over what.
 */
export function encodeFaceBin(face: FaceBin, options: { keepOrder?: boolean } = {}): Uint8Array {
  const elements = options.keepOrder
    ? [...face.elements]
    : [...face.elements].sort((a, b) => a.type - b.type);
  if (elements.length === 0 || elements.length > MAX_ELEMENTS) {
    throw new Error("a face needs 1 to 255 elements");
  }
  for (const e of elements) {
    const first = e.images[0];
    if (!first) throw new Error(`element ${e.type} has no images`);
    // Every gallery image starts at an even x (hands give their rotation centre instead); the
    // watch did not draw ours at odd x.
    if (!HANDS.has(e.type) && e.x % 2 !== 0) throw new Error(`element ${e.type} is at an odd x`);
    for (const image of e.images) {
      if (image.width !== first.width || image.height !== first.height) {
        throw new Error(`element ${e.type} mixes image sizes`);
      }
      const bpp = BYTES_PER_PIXEL[image.format];
      if (!bpp || image.pixels.length !== image.width * image.height * bpp) {
        throw new Error(`element ${e.type} has an image of the wrong size`);
      }
      // Every gallery image is an even number of pixels wide; the watch skipped odd ones.
      if (image.width % 2 !== 0) throw new Error(`element ${e.type} is an odd width`);
    }
  }
  const blocks = new Map<FaceImage, Uint8Array>();
  const setOffsets = new Map<readonly FaceImage[], number>();
  let at = FACE_FILE_HEADER + elements.length * RECORD + 2;
  for (const e of elements) {
    if (setOffsets.has(e.images)) continue;
    setOffsets.set(e.images, at);
    for (const image of e.images) {
      const block = image.lz4 ?? lz4CompressBlock(image.pixels);
      blocks.set(image, block);
      at += IMAGE_HEADER + block.length;
    }
  }
  const out = new Uint8Array(at);
  const view = new DataView(out.buffer);
  view.setUint32(0, face.id, true);
  view.setUint32(4, out.length - FACE_FILE_HEADER, true);
  view.setUint16(12, face.width, true);
  view.setUint16(14, face.height, true);
  out.set([0x00, 0x01, 0xff, 0x03, elements.length, 0xff, 0xff, 0xff], 16);
  elements.forEach((e, i) => {
    const r = FACE_FILE_HEADER + i * RECORD;
    const first = e.images[0]!;
    view.setUint16(r, e.type, true);
    view.setUint16(r + 2, first.width, true);
    view.setUint32(r + 4, setOffsets.get(e.images)!, true);
    view.setUint16(r + 8, first.height, true);
    view.setUint16(r + 10, e.x, true);
    view.setUint16(r + 12, e.y, true);
    view.setUint32(r + 16, e.images.length, true);
    if (e.extra) out.set(e.extra.subarray(0, 4), r + 20);
  });
  const written = new Set<readonly FaceImage[]>();
  for (const e of elements) {
    if (written.has(e.images)) continue;
    written.add(e.images);
    let p = setOffsets.get(e.images)!;
    for (const image of e.images) {
      const block = blocks.get(image)!;
      view.setUint32(p, p, true);
      view.setUint16(p + 4, image.width, true);
      view.setUint16(p + 6, image.height, true);
      view.setUint32(p + 8, image.format, true);
      view.setUint32(p + 12, block.length, true);
      out.set(IMAGE_MAGIC, p + 16);
      out.set(block, p + IMAGE_HEADER);
      p += IMAGE_HEADER + block.length;
    }
  }
  view.setUint32(8, crc32(out.subarray(FACE_FILE_HEADER)), true);
  return out;
}

/** 8-bit RGBA to the face's alpha format. */
export function rgbaToArgb6666(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array((rgba.length / 4) * 3);
  for (let i = 0, o = 0; i < rgba.length; i += 4, o += 3) {
    const v =
      ((rgba[i + 3]! >> 2) << 18) |
      ((rgba[i]! >> 2) << 12) |
      ((rgba[i + 1]! >> 2) << 6) |
      (rgba[i + 2]! >> 2);
    out[o] = v & 0xff;
    out[o + 1] = (v >> 8) & 0xff;
    out[o + 2] = v >> 16;
  }
  return out;
}

/** The face's alpha format back to 8-bit RGBA, for previews. */
export function argb6666ToRgba(pixels: Uint8Array): Uint8Array {
  const out = new Uint8Array((pixels.length / 3) * 4);
  const wide = (v: number) => (v << 2) | (v >> 4);
  for (let i = 0, o = 0; i < pixels.length; i += 3, o += 4) {
    const v = pixels[i]! | (pixels[i + 1]! << 8) | (pixels[i + 2]! << 16);
    out[o] = wide((v >> 12) & 63);
    out[o + 1] = wide((v >> 6) & 63);
    out[o + 2] = wide(v & 63);
    out[o + 3] = wide((v >> 18) & 63);
  }
  return out;
}

/** RGB565 back to opaque 8-bit RGBA. */
export function rgb565ToRgba(pixels: Uint8Array): Uint8Array {
  const out = new Uint8Array((pixels.length / 2) * 4);
  for (let i = 0, o = 0; i < pixels.length; i += 2, o += 4) {
    const v = pixels[i]! | (pixels[i + 1]! << 8);
    out[o] = ((v >> 11) * 255 + 15) / 31;
    out[o + 1] = (((v >> 5) & 63) * 255 + 31) / 63;
    out[o + 2] = ((v & 31) * 255 + 15) / 31;
    out[o + 3] = 255;
  }
  return out;
}

/** Any face image as 8-bit RGBA. */
export const faceImageToRgba = (image: FaceImage): Uint8Array =>
  image.format === FACE_IMAGE_FORMAT.rgb565
    ? rgb565ToRgba(image.pixels)
    : argb6666ToRgba(image.pixels);
