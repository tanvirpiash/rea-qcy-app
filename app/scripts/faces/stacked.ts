/**
 * The "stacked" face (owner's photo, 2026-11-05): orange hour over a lavender minute, digits laid
 * sideways, a weekday ring with today at the top, seconds in an orange dot, "AUG 15". Our own
 * digits, drawn as heavy rounded strokes.
 *
 *   bun scripts/faces/stacked.ts
 */
import {
  FACE_DIGITS,
  FACE_ELEMENT,
  type FaceElement,
  type FaceImage,
} from "../../src/protocols/watch";
import {
  alphaImage,
  CENTRE,
  digitIndexes,
  opaqueImage,
  rasterize,
  SIZE,
  textDigitSet,
  writeFace,
} from "./lib";

const FACE_ID = 901;

const ORANGE = "#FF5A2C";
const LAVENDER = "#DCD7EA";
const GREY = "#8E8E93";
const INK = "#141414";

// ---- Digits: heavy rounded strokes in a 100 x 140 box ----

const STROKE = 40;

/** Centre lines of each glyph; the stroke and round caps give the pill look. */
const GLYPHS: Record<string, string> = {
  "0": "M17,50 A33,33 0 0 1 83,50 L83,90 A33,33 0 0 1 17,90 Z",
  "1": "M30,36 L54,17 L54,123",
  "2": "M17,48 A33,31 0 0 1 83,48 C83,72 60,86 17,123 L83,123",
  "3": "M19,17 L81,17 L44,60 A34,32 0 1 1 17,112",
  "4": "M62,17 L17,92 L88,92 M64,60 L64,123",
  "5": "M81,17 L23,17 L20,64 A34,32 0 1 1 17,112",
  "6": "M70,17 L30,72 M17,90 A33,33 0 1 0 83,90 A33,33 0 1 0 17,90",
  "7": "M17,17 L83,17 L38,123",
  "8": "M50,17 A28,25 0 1 0 50,67 A28,25 0 1 0 50,17 Z M50,67 A33,28 0 1 0 50,123 A33,28 0 1 0 50,67 Z",
  "9": "M30,123 L70,68 M83,50 A33,33 0 1 0 17,50 A33,33 0 1 0 83,50",
  "-": "M25,70 L75,70",
  ".": "M50,123 L50,123",
  "/": "M78,17 L22,123",
  ":": "M50,45 L50,45 M50,100 L50,100",
};

/**
 * One digit filling a `width` x `height` cell. `sideways` turns it a quarter left, as the photo's
 * zeros, so the glyph's height runs across the cell.
 */
function digit(ch: string, width: number, height: number, colour: string, sideways: boolean) {
  const [w, h] = sideways ? [height, width] : [width, height];
  const scale = Math.min(w / 100, h / 140);
  const path = `<path d="${GLYPHS[ch]}" fill="none" stroke="${colour}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const place = sideways
    ? `translate(${width / 2},${height / 2}) rotate(-90) scale(${scale}) translate(-50,-70)`
    : `translate(${width / 2},${height / 2}) scale(${scale}) translate(-50,-70)`;
  return alphaImage(`<g transform="${place}">${path}</g>`, width, height);
}

const digitSet = (width: number, height: number, colour: string, sideways = false) =>
  [...FACE_DIGITS].map((ch) => digit(ch, width, height, colour, sideways));

// ---- Text pictures ----

const DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
const RING_RADIUS = 218;
/** Monday at 8 o'clock round to Sunday at 2, as in the photo; the lower right stays free. */
const RING_STEP = 31;
const RING_MONDAY = -4 * RING_STEP;

/** The whole ring for one day: the days stay put, today's is orange. */
function weekdayRing(today: number): FaceImage {
  const words = DAYS.map((name, day) => {
    const angle = RING_MONDAY + ((day + 6) % 7) * RING_STEP;
    const colour = day === today ? ORANGE : GREY;
    return `<text transform="rotate(${angle} ${CENTRE} ${CENTRE})" x="${CENTRE}" y="${CENTRE - RING_RADIUS}" text-anchor="middle" font-family="Manrope" font-weight="600" font-size="13" letter-spacing="1" fill="${colour}">${name}</text>`;
  });
  return alphaImage(words.join(""), SIZE, SIZE);
}

const word = (text: string, width: number, height: number, colour: string, size: number) =>
  alphaImage(
    `<text x="0" y="${height - 4}" font-family="Manrope" font-weight="600" font-size="${size}" letter-spacing="1" fill="${colour}">${text}</text>`,
    width,
    height,
  );

// ---- Layout ----

const HOUR = { x: 62, y: 66, w: 118, h: 108 };
const MINUTE = { x: 128, y: 166, w: 110, h: 102 };
const DOT = { cx: 376, cy: 218, r: 26 };
const SECOND = { w: 14, h: 24 };
const DATE = { x: 280, y: 326, monthW: 38, h: 22, dayW: 12 };

function background(): Uint8Array {
  return rasterize(
    `<rect width="${SIZE}" height="${SIZE}" fill="#000"/><circle cx="${DOT.cx}" cy="${DOT.cy}" r="${DOT.r}" fill="${ORANGE}"/>`,
    SIZE,
    SIZE,
  );
}

function elements(): FaceElement[] {
  const months = MONTHS.map((m) => word(m, DATE.monthW, DATE.h, LAVENDER, 15));
  const rings = DAYS.map((_, day) => weekdayRing(day));
  return [
    { type: FACE_ELEMENT.background, x: 0, y: 0, images: [opaqueImage(background(), SIZE, SIZE)] },
    {
      type: FACE_ELEMENT.hour,
      x: HOUR.x,
      y: HOUR.y,
      images: digitSet(HOUR.w, HOUR.h, ORANGE, true),
    },
    {
      type: FACE_ELEMENT.minute,
      x: MINUTE.x,
      y: MINUTE.y,
      images: digitSet(MINUTE.w, MINUTE.h, LAVENDER, true),
    },
    {
      type: FACE_ELEMENT.second,
      x: DOT.cx - SECOND.w,
      y: DOT.cy - SECOND.h / 2,
      images: textDigitSet(SECOND.w, SECOND.h, INK, 19, 800),
    },
    // Chinese half first, then English: the watch runs in English, so both halves are English.
    { type: FACE_ELEMENT.monthName, x: DATE.x, y: DATE.y, images: [...months, ...months] },
    {
      type: FACE_ELEMENT.day,
      x: DATE.x + DATE.monthW + 4,
      y: DATE.y,
      images: textDigitSet(DATE.dayW, DATE.h, LAVENDER, 15, 600),
    },
    { type: FACE_ELEMENT.weekday, x: 0, y: 0, images: [...rings, ...rings] },
  ];
}

// Preview at 02:03:23, Friday 15 August.
writeFace("stacked", FACE_ID, elements(), {
  [FACE_ELEMENT.weekday]: [7 + 5],
  [FACE_ELEMENT.hour]: digitIndexes("02"),
  [FACE_ELEMENT.minute]: digitIndexes("03"),
  [FACE_ELEMENT.second]: digitIndexes("23"),
  [FACE_ELEMENT.monthName]: [12 + 7],
  [FACE_ELEMENT.day]: digitIndexes("15"),
});
