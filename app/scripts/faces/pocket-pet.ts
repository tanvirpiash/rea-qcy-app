/**
 * "Pocket Pet" (astronaut, fmc.freethinkel.dev/market/qdaxk8ptz4fzatl; owner's pick), rebuilt for
 * this watch from the CMF file's own artwork. The artwork is not kept here: download the CMF .bin
 * and pass its path.
 *
 *   bun scripts/faces/pocket-pet.ts <pocket-pet.bin>
 *
 * The CMF face switches the pet at 1,000 / 5,000 / 9,000 steps. This watch picks a picture by
 * progress towards the step goal (11 steps, 0 to 100 %), so the pet changes at 10, 50 and 90 % of
 * the goal: the same counts with a 10,000-step goal.
 */
import { readFileSync } from "node:fs";

import { FACE_ELEMENT, type FaceElement } from "../../src/protocols/watch";
import { alpha, blank, cmfElement, cmfPicture, digitSet, opaque, paste, readCmfFace } from "./cmf";
import { digitIndexes, even, SIZE, writeFace } from "./lib";

const FACE_ID = 904;

const [path] = process.argv.slice(2);
if (!path) throw new Error("usage: bun scripts/faces/pocket-pet.ts <pocket-pet.bin>");
const cmf = readCmfFace(new Uint8Array(readFileSync(path)));
const picture = (index: number) => cmfPicture(cmf, index);

// ---- The CMF layout ----

/** Value the CMF element is bound to (tag 0x02): weekday 0-6 or a step threshold. */
const binding = (node: (typeof cmf.main)[number]) => {
  const bind = node.children.find((c) => c.tag === 0x02)?.value;
  return bind ? { kind: bind[1]!, test: bind[2]!, value: bind[3]! | (bind[4]! << 8) } : null;
};

const numbers = cmf.main.filter((n) => n.tag === 0x60).map(cmfElement);
const [hour, minute, day, steps] = numbers;
const pictures = cmf.main.filter((n) => n.tag === 0x30);
const backdrop = cmfElement(pictures[0]!);
/** Weekday words, bound 0-6 from Sunday. */
const weekdays = pictures
  .filter((n) => binding(n)?.kind === 0x18)
  .map((n) => ({ weekday: binding(n)!.value & 0xff, ...cmfElement(n) }))
  .sort((a, b) => a.weekday - b.weekday);
/** Pets by step threshold: asleep below 1,000, then idle, happy and crowned from 1,000/5,000/9,000. */
const pets = pictures
  .filter((n) => binding(n)?.kind === 0x19)
  .map((n) => ({ from: binding(n)!.test === 4 ? 0 : binding(n)!.value, ...cmfElement(n) }))
  .sort((a, b) => a.from - b.from);
if (!steps || weekdays.length !== 7 || pets.length !== 4)
  throw new Error("not the Pocket Pet layout");

// ---- Our elements ----

function background() {
  const face = blank(SIZE, SIZE);
  for (let i = 3; i < face.rgba.length; i += 4) face.rgba[i] = 255;
  paste(face, picture(backdrop.images[0]!), backdrop.x, backdrop.y);
  return face;
}

/** Progress pictures 0..10 (tenths of the goal): the pet for that many steps of a 10,000 goal. */
function petByProgress() {
  return Array.from({ length: 11 }, (_, tenth) => {
    const reached = tenth * 1000;
    const pet = pets.filter((p) => p.from <= reached).at(-1)!;
    return alpha(picture(pet.images[0]!));
  });
}

const digits = (e: NonNullable<typeof hour>) => digitSet(e.images.map(picture));

function elements(): FaceElement[] {
  const words = weekdays.map((w) => alpha(picture(w.images[0]!)));
  return [
    { type: FACE_ELEMENT.background, x: 0, y: 0, images: [opaque(background())] },
    { type: FACE_ELEMENT.hour, x: even(hour!.x + 1), y: hour!.y, images: digits(hour!) },
    { type: FACE_ELEMENT.minute, x: even(minute!.x + 1), y: minute!.y, images: digits(minute!) },
    {
      type: FACE_ELEMENT.weekday,
      x: even(weekdays[0]!.x + 1),
      y: weekdays[0]!.y,
      images: [...words, ...words],
    },
    { type: FACE_ELEMENT.day, x: even(day!.x + 1), y: day!.y, images: digits(day!) },
    { type: FACE_ELEMENT.steps, x: even(steps.x), y: steps.y, images: digits(steps) },
    {
      type: FACE_ELEMENT.stepsProgress,
      x: even(pets[0]!.x + 1),
      y: pets[0]!.y,
      images: petByProgress(),
    },
  ];
}

// Preview: Thursday 6th, 10:09, 6,120 steps (the happy pet).
writeFace(
  "pocket-pet",
  FACE_ID,
  elements(),
  {
    [FACE_ELEMENT.hour]: digitIndexes("10"),
    [FACE_ELEMENT.minute]: digitIndexes("09"),
    [FACE_ELEMENT.weekday]: [7 + 4],
    [FACE_ELEMENT.day]: digitIndexes("06"),
    [FACE_ELEMENT.steps]: digitIndexes("6120"),
    [FACE_ELEMENT.stepsProgress]: [6],
  },
  { keepOrder: true },
);
