/**
 * "line-number" (Kamal Sabry, fmc.freethinkel.dev/market/1jgi2sdwfjo11fp; owner's pick): white
 * double-line digits, hour over minute on black. Rebuilt from the CMF file's own artwork, which is
 * not kept here: download the CMF .bin and pass its path.
 *
 *   bun scripts/faces/line-number.ts <line-number.bin>
 */
import { readFileSync } from "node:fs";

import { FACE_ELEMENT, type FaceElement } from "../../src/protocols/watch";
import { blank, cmfElement, cmfPicture, crop, digitSet, opaque, readCmfFace } from "./cmf";
import { digitIndexes, even, SIZE, writeFace } from "./lib";

const FACE_ID = 905;

const [path] = process.argv.slice(2);
if (!path) throw new Error("usage: bun scripts/faces/line-number.ts <line-number.bin>");
const cmf = readCmfFace(new Uint8Array(readFileSync(path)));

/** CMF draws each digit on its own: hour tens, hour ones, minute tens, minute ones. */
const group = cmf.main.find((n) => n.tag === 0x68);
const [hourTens, hourOnes, minuteTens] = (group?.children ?? [])
  .filter((n) => n.tag === 0x60)
  .map(cmfElement);
if (!hourTens || !hourOnes || !minuteTens) throw new Error("not the line-number layout");

/**
 * Digits are 133 px wide and CMF sets them 137 apart. Cells here must be even, so 136: the ones
 * digits land exactly where CMF puts them, the tens 1 px right.
 */
const CELL = even(hourOnes.x - hourTens.x - 1);
const digits = (images: number[]) =>
  digitSet(
    images.map((i) => {
      const p = cmfPicture(cmf, i);
      return crop(p, 0, 0, CELL, p.height);
    }),
  );

function elements(): FaceElement[] {
  const black = blank(SIZE, SIZE);
  for (let i = 3; i < black.rgba.length; i += 4) black.rgba[i] = 255;
  return [
    { type: FACE_ELEMENT.background, x: 0, y: 0, images: [opaque(black)] },
    {
      type: FACE_ELEMENT.hour,
      x: hourOnes.x - CELL,
      y: hourTens.y,
      images: digits(hourTens.images),
    },
    {
      type: FACE_ELEMENT.minute,
      x: hourOnes.x - CELL,
      y: minuteTens.y,
      images: digits(minuteTens.images),
    },
  ];
}

// Preview as the CMF file's own thumbnail: 12:20.
writeFace("line-number", FACE_ID, elements(), {
  [FACE_ELEMENT.hour]: digitIndexes("12"),
  [FACE_ELEMENT.minute]: digitIndexes("20"),
});
