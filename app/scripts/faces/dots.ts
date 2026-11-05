/**
 * The "dots" face (owner's picture, 2026-11-05): white dot-matrix hour over minute on black, a red
 * calories ring with "156 KCAL" inside, a white disc with the steps. Sizes and positions are
 * measured from the picture, scaled from its 185 px face to 466. Every digit and letter is the
 * owner's font, Doto (Óliver Lalan, SIL OFL 1.1, fonts.google.com/specimen/Doto), its own outlines
 * at weight 900 and roundness 100, read with fontkit since resvg ignores variable-font axes.
 *
 *   bun scripts/faces/dots.ts [HH:MM]   (the preview's time)
 */
import { join } from "node:path";
import * as fontkit from "fontkit";

import { FACE_DIGITS, FACE_ELEMENT, type FaceElement } from "../../src/protocols/watch";
import { alphaImage, digitIndexes, even, opaqueImage, rasterize, SIZE, writeFace } from "./lib";

const FACE_ID = 902;

const WHITE = "#FFFFFF";
const RED = "#FF4A27";
const BLACK = "#000000";

// ---- Doto, drawn by the font itself: every letter and digit on the face ----

const DOTO_FILE = join(import.meta.dir, "fonts/doto/Doto[ROND,wght].ttf");
/** Heaviest weight, fully round dots: the closest instance to the picture. */
const DOTO = (fontkit.openSync(DOTO_FILE) as fontkit.Font).getVariation({ wght: 900, ROND: 100 });

/** Outlines of `text`, starting at x on baseline y, sized so capitals are `height` tall. */
function dotoPaths(text: string, x: number, y: number, height: number, colour: string) {
  const scale = height / DOTO.capHeight;
  let pen = x;
  return DOTO.layout(text)
    .glyphs.map((glyph) => {
      const path = `<path transform="translate(${pen},${y}) scale(${scale},${-scale})" d="${glyph.path.toSVG()}" fill="${colour}"/>`;
      pen += glyph.advanceWidth * scale;
      return path;
    })
    .join("");
}

const dotoWidth = (text: string, height: number) =>
  (DOTO.layout(text).advanceWidth * height) / DOTO.capHeight;

/** A word centred on x, baseline y. */
const dotoCentred = (text: string, x: number, y: number, height: number, colour: string) =>
  dotoPaths(text, x - dotoWidth(text, height) / 2, y, height, colour);

/** Digit set for a number element: Doto is monospaced, so every cell is one advance wide. */
function dotoDigits(height: number, colour: string) {
  const width = even(dotoWidth("0", height) + 1);
  return {
    width,
    images: [...FACE_DIGITS].map((ch) =>
      alphaImage(dotoPaths(ch, 0, height, height, colour), width, height),
    ),
  };
}

// ---- Layout (466 px face) ----

/** The picture's digit blocks start at (75, 110) and (75, 263); the watch needs an even x. */
const HOUR = { x: 76, y: 110 };
const MINUTE = { x: 76, y: 263 };
const RING = { cx: 331, cy: 155, r: 65, width: 12 };
const DISC = { cx: 329, cy: 309, r: 70 };
/** Cap heights, from the picture: the big digits, the numbers and the labels. */
const TIME_HEIGHT = 106;
const KCAL_HEIGHT = 24;
const STEPS_HEIGHT = 26;
const LABEL_HEIGHT = 14;

function background(): Uint8Array {
  return rasterize(
    `<rect width="${SIZE}" height="${SIZE}" fill="${BLACK}"/>` +
      `<circle cx="${DISC.cx}" cy="${DISC.cy}" r="${DISC.r}" fill="${WHITE}"/>` +
      dotoCentred("KCAL", RING.cx, RING.cy + 30, LABEL_HEIGHT, WHITE) +
      dotoCentred("STEPS", DISC.cx, DISC.cy + 32, LABEL_HEIGHT, BLACK),
    SIZE,
    SIZE,
  );
}

/** Ring images 0..10: the red arc from 12 o'clock clockwise to that tenth of the way round. */
function ringSet() {
  const size = 2 * (RING.r + RING.width);
  const c = size / 2;
  return Array.from({ length: 11 }, (_, step) => {
    if (step === 0) return alphaImage("", size, size);
    const end = (step / 10) * 2 * Math.PI;
    const arc =
      step === 10
        ? `<circle cx="${c}" cy="${c}" r="${RING.r}" fill="none" stroke="${RED}" stroke-width="${RING.width}"/>`
        : `<path d="M${c},${c - RING.r} A${RING.r},${RING.r} 0 ${end > Math.PI ? 1 : 0} 1 ${c + RING.r * Math.sin(end)},${c - RING.r * Math.cos(end)}" fill="none" stroke="${RED}" stroke-width="${RING.width}" stroke-linecap="round"/>`;
    return alphaImage(arc, size, size);
  });
}

/** Numbers are drawn left to right from x; placed so four steps digits, or three kcal, centre. */
function elements(): FaceElement[] {
  const ring = ringSet();
  const ringSize = ring[0]!.width;
  const time = dotoDigits(TIME_HEIGHT, WHITE);
  const steps = dotoDigits(STEPS_HEIGHT, BLACK);
  const kcal = dotoDigits(KCAL_HEIGHT, WHITE);
  return [
    { type: FACE_ELEMENT.background, x: 0, y: 0, images: [opaqueImage(background(), SIZE, SIZE)] },
    { type: FACE_ELEMENT.hour, x: HOUR.x, y: HOUR.y, images: time.images },
    { type: FACE_ELEMENT.minute, x: MINUTE.x, y: MINUTE.y, images: time.images },
    {
      type: FACE_ELEMENT.steps,
      x: even(DISC.cx - 2 * steps.width),
      y: DISC.cy - STEPS_HEIGHT + 4,
      images: steps.images,
    },
    {
      type: FACE_ELEMENT.calories,
      x: even(RING.cx - 1.5 * kcal.width),
      y: RING.cy - KCAL_HEIGHT + 2,
      images: kcal.images,
    },
    {
      type: FACE_ELEMENT.caloriesProgress,
      x: even(RING.cx - ringSize / 2),
      y: RING.cy - ringSize / 2,
      images: ring,
    },
  ];
}

// Preview as in the picture (22:10, 156 kcal at 85 %, 6240 steps), or at a time given as HH:MM.
const [hour = "22", minute = "10"] = (process.argv[2] ?? "").split(":").filter(Boolean);
writeFace("dots", FACE_ID, elements(), {
  [FACE_ELEMENT.hour]: digitIndexes(hour),
  [FACE_ELEMENT.minute]: digitIndexes(minute),
  [FACE_ELEMENT.calories]: digitIndexes("156"),
  [FACE_ELEMENT.caloriesProgress]: [8],
  [FACE_ELEMENT.steps]: digitIndexes("6240"),
});
