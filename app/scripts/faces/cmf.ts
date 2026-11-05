/**
 * Reads CMF Watch Pro 2 / 3 face files (the .bin the FMC market at fmc.freethinkel.dev shares), so
 * their artwork can be rebuilt for this watch. Our own reader; the layout, learned from FMC's
 * public notes:
 *
 *   36-byte header | 0x20 <u16 len> TLV tree | images | the 36-byte header again
 *
 * TLV: <tag u8><len u16 LE><value>, nested. An element (tag 0x01) is x i16, y i16, 14 meta bytes,
 * then <ref type u8><count u16><offset u32><count x u16 block sizes>: `count` images back to back
 * from `offset` (from the start of the file). An image is <u32: format 5 bits, width 11, height
 * 11><u32 size><LZ4 block>. Formats (LVGL): 4 RGB565, 5 RGB565 + alpha byte, 14 8-bit alpha mask.
 */
import {
  FACE_DIGITS,
  FACE_IMAGE_FORMAT,
  type FaceImage,
  lz4DecompressBlock,
  rgbaToArgb6666,
  rgbaToRgb565,
} from "../../src/protocols/watch";

const HEADER = 36;

export interface CmfImage {
  format: number;
  width: number;
  height: number;
  data: Uint8Array;
}

export interface CmfNode {
  tag: number;
  value: Uint8Array;
  children: CmfNode[];
  /** Tag 0x01 only. */
  x?: number;
  y?: number;
  /** Tag 0x01 only: indexes into `images`. */
  images?: number[];
}

export interface CmfFace {
  /** The main screen's nodes (tag 0x21); the always-on screen (0x22) is left out. */
  main: CmfNode[];
  images: CmfImage[];
}

/** Values of these tags are fixed records, never nested TLV. */
const LEAVES = new Set([0x01, 0x02, 0x40, 0x48, 0x5a, 0x5b, 0x5f, 0x86]);

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at, true);

/** Where each image starts in the file, and how long its data is. */
interface ImageIndex {
  byOffset: Map<number, number>;
  sizes: number[];
}

function parseTlv(b: Uint8Array, index: ImageIndex): CmfNode[] {
  const nodes: CmfNode[] = [];
  for (let at = 0; at + 3 <= b.length;) {
    const tag = b[at]!;
    const length = u16(b, at + 1);
    const value = b.subarray(at + 3, at + 3 + length);
    const node: CmfNode = { tag, value, children: [] };
    if (tag === 0x01 && value.length >= 18) {
      const view = new DataView(value.buffer, value.byteOffset, value.length);
      node.x = view.getInt16(0, true);
      node.y = view.getInt16(2, true);
      if (value.length >= 25) {
        const count = u16(value, 19);
        let offset = u32(value, 21);
        node.images = [];
        for (let k = 0; k < count; k++) {
          const image = index.byOffset.get(offset);
          if (image === undefined) break;
          node.images.push(image);
          offset += 8 + index.sizes[image]!;
        }
      }
    } else if (!LEAVES.has(tag) && length >= 3) {
      node.children = parseTlv(value, index);
    }
    nodes.push(node);
    at += 3 + length;
  }
  return nodes;
}

export function readCmfFace(file: Uint8Array): CmfFace {
  if (file[4] !== 1) throw new Error("not a CMF face file");
  const body = file.subarray(HEADER, file.length - HEADER);
  if (body[0] !== 0x20) throw new Error("no layout tree");
  const treeLength = u16(body, 1);
  const images: CmfImage[] = [];
  const byOffset = new Map<number, number>();
  const sizes: number[] = [];
  for (let at = 3 + treeLength; at + 8 <= body.length;) {
    const head = u32(body, at);
    const size = u32(body, at + 4);
    byOffset.set(HEADER + at, images.length);
    sizes.push(size);
    images.push({
      format: head & 0x1f,
      width: (head >>> 10) & 0x7ff,
      height: (head >>> 21) & 0x7ff,
      data: body.subarray(at + 8, at + 8 + size),
    });
    at += 8 + size;
  }
  const screens = parseTlv(body.subarray(3, 3 + treeLength), { byOffset, sizes });
  const main = screens.find((s) => s.tag === 0x21);
  if (!main) throw new Error("no main screen");
  return { main: main.children, images };
}

const BYTES: Record<number, number> = { 4: 2, 5: 3, 14: 1 };

/** Straight 8-bit RGBA. A mask (format 14) comes out white, ready to be tinted. */
export function cmfRgba(image: CmfImage): Uint8Array {
  const { format, width, height } = image;
  const bpp = BYTES[format];
  if (!bpp) throw new Error(`CMF image format ${format} not supported`);
  const raw = lz4DecompressBlock(image.data, width * height * bpp);
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (format === 14) {
      out.set([255, 255, 255, raw[i]!], o);
      continue;
    }
    const v = u16(raw, i * bpp);
    out[o] = ((v >> 11) * 255 + 15) / 31;
    out[o + 1] = (((v >> 5) & 63) * 255 + 31) / 63;
    out[o + 2] = ((v & 31) * 255 + 15) / 31;
    out[o + 3] = format === 5 ? raw[i * 3 + 2]! : 255;
  }
  return out;
}

/** The element (tag 0x01) inside a node, with its position and images. */
export const cmfElement = (node: CmfNode) => {
  const e = node.children.find((c) => c.tag === 0x01);
  if (!e?.images) throw new Error(`node ${node.tag.toString(16)} has no element`);
  return e as Required<Pick<CmfNode, "x" | "y" | "images">>;
};

// ---- Pixels, for rebuilding CMF artwork ----

export interface Rgba {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export const cmfPicture = (face: CmfFace, index: number): Rgba => {
  const image = face.images[index]!;
  return { width: image.width, height: image.height, rgba: cmfRgba(image) };
};

export const blank = (width: number, height: number): Rgba => ({
  width,
  height,
  rgba: new Uint8Array(width * height * 4),
});

export function crop(p: Rgba, x: number, y: number, width: number, height: number): Rgba {
  const out = blank(width, height);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const sx = x + col;
      const sy = y + row;
      if (sx < 0 || sy < 0 || sx >= p.width || sy >= p.height) continue;
      out.rgba.set(
        p.rgba.subarray((sy * p.width + sx) * 4, (sy * p.width + sx) * 4 + 4),
        (row * width + col) * 4,
      );
    }
  }
  return out;
}

/** A mask in one colour. */
export function tint(p: Rgba, [r, g, b]: [number, number, number]): Rgba {
  const rgba = new Uint8Array(p.rgba);
  for (let i = 0; i < rgba.length; i += 4) rgba.set([r, g, b], i);
  return { ...p, rgba };
}

/** `top` over `base` at (x, y), straight alpha. */
export function paste(base: Rgba, top: Rgba, x: number, y: number) {
  for (let row = 0; row < top.height; row++) {
    for (let col = 0; col < top.width; col++) {
      const bx = x + col;
      const by = y + row;
      if (bx < 0 || by < 0 || bx >= base.width || by >= base.height) continue;
      const s = (row * top.width + col) * 4;
      const d = (by * base.width + bx) * 4;
      const a = top.rgba[s + 3]! / 255;
      const under = base.rgba[d + 3]! / 255;
      const out = a + under * (1 - a);
      for (let c = 0; c < 3; c++) {
        base.rgba[d + c] = out
          ? (top.rgba[s + c]! * a + base.rgba[d + c]! * under * (1 - a)) / out
          : 0;
      }
      base.rgba[d + 3] = out * 255;
    }
  }
}

export const alpha = (p: Rgba): FaceImage => ({
  width: p.width,
  height: p.height,
  format: FACE_IMAGE_FORMAT.argb6666,
  pixels: rgbaToArgb6666(p.rgba),
});

export const opaque = (p: Rgba): FaceImage => ({
  width: p.width,
  height: p.height,
  format: FACE_IMAGE_FORMAT.rgb565,
  pixels: rgbaToRgb565(p.rgba),
});

/** Our digit sets hold `- . / 0-9 :`; CMF has only 0-9, so the signs are left empty. */
export const digitSet = (digits: Rgba[]): FaceImage[] =>
  [...FACE_DIGITS].map((ch) => {
    const n = "0123456789".indexOf(ch);
    return alpha(n >= 0 ? digits[n]! : blank(digits[0]!.width, digits[0]!.height));
  });
