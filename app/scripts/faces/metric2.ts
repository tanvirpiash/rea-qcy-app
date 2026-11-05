/**
 * "Metric 2" (Anirban Biswas, fmc.freethinkel.dev/market/xdy931tq0hugg0r; owner's pick), rebuilt
 * from the CMF file's own artwork, which is not kept here: download the CMF .bin and pass its path.
 *
 *   bun scripts/faces/metric2.ts <metric-2.bin>
 *
 * What differs, because this watch works differently:
 * - CMF's three slots each switch between seven readings; here they are fixed to the face's
 *   defaults: distance, steps, heart rate.
 * - CMF centres each slot's text; here numbers start at a fixed x, placed for "5.8", "6789", "80".
 * - CMF has no weather condition, so its pixel weather icons follow the battery level there. This
 *   watch has real weather, so the icons are matched to its weather codes instead.
 */
import { readFileSync } from "node:fs";

import {
  FACE_DIGITS,
  FACE_ELEMENT,
  type FaceElement,
  type FaceImage,
} from "../../src/protocols/watch";
import { alpha, blank, cmfPicture, crop, opaque, paste, readCmfFace, type Rgba } from "./cmf";
import { digitIndexes, even, SIZE, writeFace } from "./lib";

const FACE_ID = 906;

const [path] = process.argv.slice(2);
if (!path) throw new Error("usage: bun scripts/faces/metric2.ts <metric-2.bin>");
const cmf = readCmfFace(new Uint8Array(readFileSync(path)));
if (cmf.images.length !== 120) throw new Error("not the Metric 2 file");
const picture = (index: number) => cmfPicture(cmf, index);

/** Pictures in the CMF file, by index (read from its layout tree). */
const ART = {
  background: 1,
  day: 2,
  weekday: 12,
  temperatureMinus: 19,
  temperature: 20,
  degree: 30,
  weather: 31,
  slotDigits: 58,
  slotDot: 69,
  km: 70,
  mi: 71,
  steps: 72,
  slotMinus: 73,
  bolt: 74,
  colon: 88,
  second: 89,
  minute: 99,
  hour: 109,
};

/** Widens a picture to an even width (the watch skips odd ones), keeping it left-aligned. */
const evenWidth = (p: Rgba) => crop(p, 0, 0, p.width + (p.width % 2), p.height);

/** A digit set: 0-9 from ten pictures in a row, plus optional `-` and `.`. */
function digits(first: number, signs: { minus?: number; dot?: number } = {}): FaceImage[] {
  const ten = Array.from({ length: 10 }, (_, n) => evenWidth(picture(first + n)));
  const { width, height } = ten[0]!;
  const sign = (index: number | undefined) =>
    index === undefined ? blank(width, height) : crop(picture(index), 0, 0, width, height);
  return [...FACE_DIGITS].map((ch) => {
    if (ch === "-") return alpha(sign(signs.minus));
    if (ch === ".") return alpha(sign(signs.dot));
    const n = "0123456789".indexOf(ch);
    return alpha(n >= 0 ? ten[n]! : blank(width, height));
  });
}

/**
 * This watch's 34 weather pictures, by its weather code (0 clear, 1 cloudy, 2 overcast, 3 showers,
 * 4 thunder, 5 hail, 7-12 rain light to extreme, 13-17 and 26-28 snow, 18 fog, 19 freezing rain,
 * 20 sandstorm, 21-25 rain, 29 dust, 30 sand; the rest unknown), to the CMF icon that fits.
 */
/** Positions in CMF's 27 icons; the others are copies of one wavy filler. */
const ICON = {
  sun: 1,
  cloud: 2,
  clouds: 3,
  rain: 4,
  snow: 5,
  fog: 6,
  thunder: 9,
  heavyRain: 14,
  wind: 21,
  sunCloud: 26,
};
const WEATHER: number[] = [
  ICON.sun,
  ICON.sunCloud,
  ICON.cloud,
  ICON.rain,
  ICON.thunder,
  ICON.heavyRain,
  ICON.cloud,
  ICON.rain,
  ICON.rain,
  ICON.heavyRain,
  ICON.heavyRain,
  ICON.heavyRain,
  ICON.heavyRain,
  ICON.snow,
  ICON.snow,
  ICON.snow,
  ICON.snow,
  ICON.snow,
  ICON.fog,
  ICON.heavyRain,
  ICON.wind,
  ICON.rain,
  ICON.rain,
  ICON.heavyRain,
  ICON.heavyRain,
  ICON.heavyRain,
  ICON.snow,
  ICON.snow,
  ICON.snow,
  ICON.fog,
  ICON.wind,
  ICON.clouds,
  ICON.clouds,
  ICON.clouds,
];

/** The colon and the slots' fixed labels go in the background, after the numbers they follow. */
function background(): Rgba {
  const face = picture(ART.background);
  paste(face, picture(ART.colon), 148, 144);
  paste(face, picture(ART.steps), 282, 268);
  paste(face, picture(ART.bolt), 294, 308);
  return face;
}

function elements(): FaceElement[] {
  const slot = digits(ART.slotDigits, { minus: ART.slotMinus, dot: ART.slotDot });
  // CMF's icons are 40 or 41 px wide; one element needs one size, and an even width.
  const weatherIcons = Array.from({ length: 27 }, (_, n) =>
    alpha(crop(picture(ART.weather + n), 0, 0, 42, 40)),
  );
  const label = (index: number) => alpha(evenWidth(picture(index)));
  const km = label(ART.km);
  const mi = label(ART.mi);
  const degree = label(ART.degree);
  return [
    { type: FACE_ELEMENT.background, x: 0, y: 0, images: [opaque(background())] },
    { type: FACE_ELEMENT.hour, x: 42, y: 130, images: digits(ART.hour) },
    { type: FACE_ELEMENT.minute, x: 194, y: 131, images: digits(ART.minute) },
    { type: FACE_ELEMENT.second, x: 328, y: 149, images: digits(ART.second) },
    { type: FACE_ELEMENT.day, x: 90, y: 79, images: digits(ART.day) },
    {
      type: FACE_ELEMENT.weekday,
      x: 156,
      y: 76,
      images: Array.from({ length: 14 }, (_, n) => label(ART.weekday + (n % 7))),
    },
    // Slot 1: distance and its unit (km / mi, Chinese and English halves alike).
    { type: FACE_ELEMENT.distance, x: 242, y: 228, images: slot },
    { type: FACE_ELEMENT.distanceUnit, x: 302, y: 228, images: [km, mi, km, mi] },
    // Slot 2: steps.
    { type: FACE_ELEMENT.steps, x: 202, y: 268, images: slot },
    // Slot 3: heart rate, with the face's bolt.
    { type: FACE_ELEMENT.heartRate, x: 254, y: 308, images: slot },
    // Weather: temperature, degree sign for both units, condition.
    {
      type: FACE_ELEMENT.temperature,
      x: 284,
      y: 356,
      images: digits(ART.temperature, { minus: ART.temperatureMinus }),
    },
    { type: FACE_ELEMENT.temperatureUnit, x: 328, y: 356, images: [degree, degree] },
    {
      type: FACE_ELEMENT.weather,
      x: 358,
      y: 356,
      images: WEATHER.map((icon) => weatherIcons[icon]!),
    },
  ];
}

// Preview as on the market page: 06 Thu, 21:21:30, 5.8 mi, 6789 steps, 80 bpm, 25° cloudy.
writeFace("metric2", FACE_ID, elements(), {
  [FACE_ELEMENT.hour]: digitIndexes("21"),
  [FACE_ELEMENT.minute]: digitIndexes("21"),
  [FACE_ELEMENT.second]: digitIndexes("30"),
  [FACE_ELEMENT.day]: digitIndexes("06"),
  [FACE_ELEMENT.weekday]: [7 + 4],
  [FACE_ELEMENT.distance]: digitIndexes("5.8"),
  [FACE_ELEMENT.distanceUnit]: [3],
  [FACE_ELEMENT.steps]: digitIndexes("6789"),
  [FACE_ELEMENT.heartRate]: digitIndexes("80"),
  [FACE_ELEMENT.temperature]: digitIndexes("25"),
  [FACE_ELEMENT.temperatureUnit]: [0],
  [FACE_ELEMENT.weather]: [1],
});
