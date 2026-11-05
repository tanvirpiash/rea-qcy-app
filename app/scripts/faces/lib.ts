/** Shared by the face scripts: drawing with resvg, image formats, preview and output. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";

import {
  argb6666ToRgba,
  crc32,
  encodeFaceBin,
  FACE_DIGITS,
  FACE_ELEMENT,
  FACE_IMAGE_FORMAT,
  type FaceElement,
  type FaceImage,
  parseFaceFile,
  rgbaToArgb6666,
  rgbaToRgb565,
} from "../../src/protocols/watch";

const APP = join(import.meta.dir, "../..");
const OUT = join(APP, "../dist/faces");
const FONTS = join(APP, "node_modules/@expo-google-fonts/manrope");
const FONT_FILES = ["600SemiBold", "700Bold", "800ExtraBold"].map((w) =>
  join(FONTS, `${w}/Manrope_${w}.ttf`),
);

export const SIZE = 466;

/** The watch only draws images at an even x and an even number of pixels wide. */
export const even = (n: number) => Math.round(n / 2) * 2;
export const CENTRE = SIZE / 2;

/** Straight (not premultiplied) RGBA from an SVG drawn at exactly width x height. */
export function rasterize(svg: string, width: number, height: number): Uint8Array {
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${svg}</svg>`;
  const image = new Resvg(doc, {
    font: { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: "Manrope" },
  }).render();
  if (image.width !== width || image.height !== height) throw new Error("render size");
  return new Uint8Array(image.pixels);
}

export const alphaImage = (svg: string, width: number, height: number): FaceImage => ({
  width,
  height,
  format: FACE_IMAGE_FORMAT.argb6666,
  pixels: rgbaToArgb6666(rasterize(svg, width, height)),
});

export const opaqueImage = (rgba: Uint8Array, width: number, height: number): FaceImage => ({
  width,
  height,
  format: FACE_IMAGE_FORMAT.rgb565,
  pixels: rgbaToRgb565(rgba),
});

/** Plain digits in the text font, centred in their cell. */
export const textDigitSet = (
  width: number,
  height: number,
  colour: string,
  size: number,
  weight: number,
) =>
  [...FACE_DIGITS].map((ch) =>
    alphaImage(
      `<text x="${width / 2}" y="${height - Math.round(size * 0.22)}" text-anchor="middle" font-family="Manrope" font-weight="${weight}" font-size="${size}" fill="${colour}">${ch}</text>`,
      width,
      height,
    ),
  );

export const digitIndexes = (text: string) => [...text].map((ch) => FACE_DIGITS.indexOf(ch));

// ---- Preview ----

function over(base: Uint8Array, image: FaceImage, x: number, y: number) {
  const rgba =
    image.format === FACE_IMAGE_FORMAT.argb6666
      ? argb6666ToRgba(image.pixels)
      : rgb565ToRgba(image.pixels);
  for (let row = 0; row < image.height; row++) {
    for (let col = 0; col < image.width; col++) {
      const s = (row * image.width + col) * 4;
      const d = ((y + row) * SIZE + x + col) * 4;
      const a = rgba[s + 3]! / 255;
      for (let c = 0; c < 3; c++) base[d + c] = rgba[s + c]! * a + base[d + c]! * (1 - a);
      base[d + 3] = 255;
    }
  }
}

function rgb565ToRgba(pixels: Uint8Array): Uint8Array {
  const out = new Uint8Array((pixels.length / 2) * 4);
  for (let i = 0, o = 0; i < pixels.length; i += 2, o += 4) {
    const v = pixels[i]! | (pixels[i + 1]! << 8);
    out[o] = ((v >> 11) * 255) / 31;
    out[o + 1] = (((v >> 5) & 63) * 255) / 63;
    out[o + 2] = ((v & 31) * 255) / 31;
    out[o + 3] = 255;
  }
  return out;
}

/**
 * The face as the watch would draw it: `shown` maps element type to the image indexes to draw,
 * side by side from the element's position, as the watch lays out numbers.
 */
export function composite(
  elements: readonly FaceElement[],
  shown: Record<number, number[]>,
  keepOrder = false,
) {
  const face = new Uint8Array(SIZE * SIZE * 4);
  // Background first, then the rest in table order.
  const order = [...elements].sort((a, b) =>
    a.type === FACE_ELEMENT.background
      ? -1
      : b.type === FACE_ELEMENT.background
        ? 1
        : keepOrder
          ? 0
          : a.type - b.type,
  );
  for (const e of order) {
    const indexes = e.type === FACE_ELEMENT.background ? [0] : shown[e.type];
    indexes?.forEach((index, n) => {
      const image = e.images[index]!;
      over(face, image, e.x + n * image.width, e.y);
    });
  }
  return face;
}

/** The gallery's preview: the face at 298 x 298, centred on a black 382 x 298 picture. */
export function galleryPreview(face: Uint8Array): FaceImage {
  const data = Buffer.from(encodePng(face, SIZE, SIZE)).toString("base64");
  const rgba = rasterize(
    `<rect width="382" height="298" fill="#000"/><image x="42" y="0" width="298" height="298" xlink:href="data:image/png;base64,${data}"/>`,
    382,
    298,
  );
  return opaqueImage(rgba, 382, 298);
}

/** Minimal PNG writer (RGBA, no filter). */
export function encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const rows = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

/** Adds the preview, checks the file and writes `<name>-<id>.bin` and a PNG of the face. */
export function writeFace(
  name: string,
  id: number,
  elements: FaceElement[],
  shown: Record<number, number[]>,
  options: { keepOrder?: boolean } = {},
) {
  const face = composite(elements, shown, options.keepOrder);
  const all = [
    ...elements,
    { type: FACE_ELEMENT.preview, x: 0, y: 0, images: [galleryPreview(face)] },
  ];
  const file = encodeFaceBin({ id, width: SIZE, height: SIZE, elements: all }, options);
  const check = parseFaceFile(file);
  if (!check.ok) throw new Error(`built file fails its check: ${check.reason}`);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${name}-${id}.bin`), file);
  writeFileSync(join(OUT, `${name}-${id}-preview.png`), encodePng(face, SIZE, SIZE));
  console.log(`${name}-${id}.bin ${(file.length / 1024).toFixed(1)} KB`);
}
