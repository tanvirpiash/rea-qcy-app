/**
 * "Digits time", the CMF Watch 3 Pro face (owner's pick from fmc.freethinkel.dev/market/
 * x5vq036lqa3zewa), rebuilt for this watch from the CMF file's own artwork. The artwork is not kept
 * here: download the CMF .bin and pass its path.
 *
 *   bun scripts/faces/digits.ts <digits-time.bin> [--minute=light|dark]
 *
 * One difference the watch forces: CMF draws each minute digit on its own, the tens light grey and
 * the ones dark grey; this watch draws a number with one digit set, so both minute digits take one
 * of the two greys.
 */
import { readFileSync } from "node:fs";

import { FACE_ELEMENT, type FaceElement, type FaceImage } from "../../src/protocols/watch";
import {
  alpha,
  blank,
  cmfElement as element,
  cmfPicture,
  crop,
  digitSet,
  opaque,
  paste,
  readCmfFace,
  type Rgba,
  tint,
} from "./cmf";
import { digitIndexes, even, SIZE, writeFace } from "./lib";

const FACE_ID = 903;
/** The CMF face's red, read from its preview. */
const RED: [number, number, number] = [255, 44, 0];

const [path, ...flags] = process.argv.slice(2);
if (!path) throw new Error("usage: bun scripts/faces/digits.ts <digits-time.bin> [--minute=dark]");
const minuteSet = flags.includes("--minute=dark") ? "dark" : "light";
const cmf = readCmfFace(new Uint8Array(readFileSync(path)));

const picture = (index: number) => cmfPicture(cmf, index);

// ---- The CMF layout ----

const parts = cmf.main.filter((n) => n.tag === 0x30).map(element);
const [hourTens, hourOnes, minuteTens, minuteOnes, dotShadow, dotMask, month, day] = parts.slice(7);
const words = parts.slice(0, 7);
const seconds = element(cmf.main.find((n) => n.tag === 0x60)!);
/** Today's word: a mask per weekday (0 = Sunday) in a frame at its word's place. */
const highlights = cmf.main
  .filter((n) => n.tag === 0x68)
  .map((group) => {
    const frame = group.children.find((c) => c.tag === 0x48)!.value;
    const bind = group.children.find((c) => c.tag === 0x02)!.value;
    const view = new DataView(frame.buffer, frame.byteOffset);
    const mask = group.children.find((c) => c.tag === 0x30)!;
    return {
      weekday: bind[3]!,
      x: view.getUint16(0, true),
      y: view.getUint16(2, true),
      image: element(mask).images[0]!,
    };
  });
if (!hourTens || !day || highlights.length !== 7) throw new Error("not the Digits time layout");

// ---- Our elements ----

function background(): Rgba {
  const face = blank(SIZE, SIZE);
  for (let i = 3; i < face.rgba.length; i += 4) face.rgba[i] = 255;
  for (const w of words) paste(face, picture(w.images[0]!), w.x, w.y);
  return face;
}

/** One picture per weekday, the size of all the words together, with that day's word in red. */
function weekdays(): { x: number; y: number; images: FaceImage[] } {
  const x = even(Math.min(...words.map((w) => w.x)));
  const y = Math.min(...words.map((w) => w.y));
  const right = Math.max(...words.map((w) => w.x + cmf.images[w.images[0]!]!.width));
  const bottom = Math.max(...words.map((w) => w.y + cmf.images[w.images[0]!]!.height));
  const width = even(right - x + 1);
  const days = Array.from({ length: 7 }, (_, weekday) => {
    const canvas = blank(width, bottom - y);
    const h = highlights.find((g) => g.weekday === weekday)!;
    paste(canvas, tint(picture(h.image), RED), h.x - x, h.y - y);
    return alpha(canvas);
  });
  return { x, y, images: [...days, ...days] };
}

/** A single fixed picture: type 18 in dial 116. */
const STATIC_PICTURE = 18;
const DAY_DIGIT = 14;

/** The red dot with its shadow, as one picture. */
function dot(): Rgba {
  const shadow = picture(dotShadow!.images[0]!);
  const canvas = blank(shadow.width, shadow.height);
  paste(canvas, shadow, 0, 0);
  paste(
    canvas,
    tint(picture(dotMask!.images[0]!), RED),
    dotMask!.x - dotShadow!.x,
    dotMask!.y - dotShadow!.y,
  );
  return canvas;
}

/** The hour masks carry 2 px of space each side; trimmed, the digits sit where CMF puts them. */
const HOUR_TRIM = 2;

function elements(): FaceElement[] {
  const hourDigits = hourTens!.images.map((i) => {
    const p = picture(i);
    return tint(crop(p, HOUR_TRIM, 0, p.width - 2 * HOUR_TRIM, p.height), RED);
  });
  const minuteDigits = (minuteSet === "light" ? minuteTens! : minuteOnes!).images.map(picture);
  // Day pictures are "01".."31" (picture 0 repeats 01); a single digit is a picture's right half.
  const days = day!.images.map(picture);
  const half = days[1]!.width / 2;
  // The right digit sits at x 16..26 of its picture: a 14 px cell from 16 holds it whole.
  const dayDigits = [10, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => {
    const p = days[d]!;
    return crop(p, half + 1, 0, DAY_DIGIT, p.height);
  });
  // CMF counts months from December; this watch from January.
  const cmfMonths = month!.images.map((i) => alpha(picture(i)));
  const months = cmfMonths.map((_, m) => cmfMonths[(m + 1) % 12]!);
  const week = weekdays();
  return [
    { type: FACE_ELEMENT.background, x: 0, y: 0, images: [opaque(background())] },
    {
      type: FACE_ELEMENT.hour,
      x: even(hourTens!.x + HOUR_TRIM),
      y: hourTens!.y,
      images: digitSet(hourDigits),
    },
    {
      type: FACE_ELEMENT.minute,
      x: even(minuteTens!.x),
      y: minuteTens!.y,
      images: digitSet(minuteDigits),
    },
    // CMF draws the dot over the minute digits; the background is always under them, so the dot
    // is a fixed picture of its own (type 18, as in dial 116), one pixel right for an even x. Listed
    // between minute and seconds, and the table kept in this order: sorted by type, the watch drew
    // the dot over the seconds.
    { type: STATIC_PICTURE, x: even(dotShadow!.x + 1), y: dotShadow!.y, images: [alpha(dot())] },
    {
      type: FACE_ELEMENT.second,
      x: even(seconds.x),
      y: seconds.y,
      images: digitSet(seconds.images.map(picture)),
    },
    {
      type: FACE_ELEMENT.monthName,
      x: even(month!.x),
      y: month!.y,
      images: [...months, ...months],
    },
    // CMF's tens digit starts 3 px into its picture.
    { type: FACE_ELEMENT.day, x: even(day!.x + 3), y: day!.y, images: digitSet(dayDigits) },
    { type: FACE_ELEMENT.weekday, x: week.x, y: week.y, images: week.images },
  ];
}

// Preview as on the market page: Thursday, 10:09:36, JAN 08.
writeFace(
  `digits-${minuteSet}`,
  FACE_ID,
  elements(),
  {
    [STATIC_PICTURE]: [0],
    [FACE_ELEMENT.weekday]: [7 + 4],
    [FACE_ELEMENT.hour]: digitIndexes("10"),
    [FACE_ELEMENT.minute]: digitIndexes("09"),
    [FACE_ELEMENT.second]: digitIndexes("36"),
    [FACE_ELEMENT.monthName]: [12 + 0],
    [FACE_ELEMENT.day]: digitIndexes("08"),
  },
  { keepOrder: true },
);
