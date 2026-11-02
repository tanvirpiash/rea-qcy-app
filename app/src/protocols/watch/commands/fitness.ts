/** Goals, user info, summary and the fitness frames (spec 6a.5, 6a.6, 6a.8). */

import { readU16be, readU32be } from "../../../lib/bytes";
import { ackFd, bare, type Command, frag, query, short } from "../command";
import { clampInt, lengthPrefixed, parseTlv, tlv2, tlvMap, u16, u32, u8 } from "../codec";
import { UNVERIFIED_UNKNOWN_FEATURE_BYTES } from "../constants";

const GOAL = 0x01c1;
const USER = 0x01c2;

export interface MotionGoal {
  motionType?: number;
  /** 1 day, 2 week, 3 workout. */
  goalType?: number;
  steps: number;
  calories: number;
  /** Metres. */
  distance: number;
  /** Seconds. */
  duration?: number;
}

export function encodeMotionGoal(g: MotionGoal): Uint8Array {
  return Uint8Array.from([
    ...tlv2(0xab, 0x01, [u8(g.motionType ?? 1)]),
    ...tlv2(0xab, 0x02, [u8(g.goalType ?? 1)]),
    ...tlv2(0xab, 0x03, u16(g.steps)),
    ...tlv2(0xab, 0x04, u16(g.calories)),
    ...tlv2(0xab, 0x05, u16(g.distance)),
    ...tlv2(0xab, 0x06, u16(g.duration ?? 3600)),
  ]);
}

export const setMotionGoal = (g: MotionGoal): Command<void> =>
  ackFd(frag(GOAL, 0xabab, encodeMotionGoal(g)), GOAL, 0xabab);

export const GENDER = { male: 1, female: 2 } as const;

export interface UserProfile {
  /** 1 male, 2 female. */
  gender: number;
  age?: number;
  heightCm: number;
  weightKg: number;
  birthYear?: number;
  birthMonth?: number;
  birthDay?: number;
  vo2max?: number;
  vo2maxTime?: number;
  runStepLength?: number;
  walkStepLength?: number;
}

const DEFAULT_AGE = 20;

/** Vendor clamps, except weight > 255 which it sends as 300 and overflows the byte (spec 5d.6). */
export function encodeUserProfile(p: UserProfile): Uint8Array {
  return Uint8Array.from([
    ...tlv2(0xab, 0x01, [u8(p.age || DEFAULT_AGE)]),
    ...tlv2(0xab, 0x02, [...u16(p.birthYear ?? 0), u8(p.birthMonth ?? 0), u8(p.birthDay ?? 0)]),
    ...tlv2(0xab, 0x03, [p.gender === GENDER.female ? 2 : 1]),
    ...tlv2(0xab, 0x04, [clampInt(p.heightCm, 67, 240)]),
    ...tlv2(0xab, 0x05, [u8(p.vo2max ?? 0)]),
    ...tlv2(0xab, 0x06, u32(p.vo2maxTime ?? 0)),
    ...tlv2(0xab, 0x07, [u8(p.runStepLength ?? 0)]),
    ...tlv2(0xab, 0x08, [u8(p.walkStepLength ?? 0)]),
    ...tlv2(0xab, 0x09, [clampInt(p.weightKg, 10, 255)]),
  ]);
}

export const setUserPhysicalInfo = (p: UserProfile): Command<void> =>
  ackFd(frag(USER, 0xabab, encodeUserProfile(p)), USER, 0xabab);

// ---- Today summary ----

export interface MotionDetail {
  /** 0 unknown, 1 walk, 2 running, 3 climb, 4 ride, 5 stand, 6 light, 7 deep, 8 awake, 9 swim. */
  motionType: number;
  calorie: number;
  distance: number;
  elevation: number;
  sleepTime: number;
  step: number;
}

export interface MotionSummary {
  calorieSum: number;
  heartRate: number;
  heartRateTime: number;
  details: MotionDetail[];
  /** The vendor sums every detail. */
  steps: number;
  distance: number;
  calories: number;
}

const DETAIL_TYPES = new Map([
  [0xaa04, 8],
  [0xaa05, 3],
  [0xaa06, 7],
  [0xaa07, 6],
  [0xaa08, 4],
  [0xaa09, 2],
  [0xaa0a, 5],
  [0xaa0b, 9],
  [0xaa0c, 1],
  [0xaa0d, 0],
]);

export function decodeMotionSummary(payload: Uint8Array): MotionSummary {
  const out: MotionSummary = {
    calorieSum: 0,
    heartRate: 0,
    heartRateTime: 0,
    details: [],
    steps: 0,
    distance: 0,
    calories: 0,
  };
  for (const t of parseTlv(payload, 0, 2)) {
    if (t.type === 0xaa01) out.calorieSum = t.num;
    else if (t.type === 0xaa02) out.heartRate = t.num;
    else if (t.type === 0xaa03) out.heartRateTime = t.num;
    const motionType = DETAIL_TYPES.get(t.type);
    if (motionType === undefined) continue;
    const d = tlvMap(parseTlv(t.value, 0, 1));
    const detail: MotionDetail = {
      motionType,
      calorie: d.get(1)?.num ?? 0,
      distance: d.get(2)?.num ?? 0,
      elevation: d.get(3)?.num ?? 0,
      sleepTime: d.get(4)?.num ?? 0,
      step: d.get(5)?.num ?? 0,
    };
    out.details.push(detail);
    out.steps += detail.step;
    out.distance += detail.distance;
    out.calories += detail.calorie;
  }
  return out;
}

export const getMotionSummaryData = () =>
  query(bare(0x01c3, 0xaaaa), 0x01c3, 0xaaaa, (m) => decodeMotionSummary(m.payload));

// ---- Frames ----

export interface MinuteFeatures {
  step: number;
  calorie: number;
  distance: number;
  restingHeartRate: number;
  heartRateMax: number;
  heartRateMin: number;
  dynamicHeartRate: number;
  bloodOxygen: number;
  restingHeartRateV2: number;
  height: number;
  heartRateAvg: number;
  restingHeartRateV3: number;
  systolicPressure: number;
  diastolicPressure: number;
  emotionStatus: number;
}

const EMPTY_FEATURES: MinuteFeatures = {
  step: 0,
  calorie: 0,
  distance: 0,
  restingHeartRate: 0,
  heartRateMax: 0,
  heartRateMin: 0,
  dynamicHeartRate: 0,
  bloodOxygen: 0,
  restingHeartRateV2: 0,
  height: 0,
  heartRateAvg: 0,
  restingHeartRateV3: 0,
  systolicPressure: 0,
  diastolicPressure: 0,
  emotionStatus: 0,
};

const U8_FEATURES: Record<number, keyof MinuteFeatures> = {
  1: "step",
  2: "calorie",
  4: "restingHeartRate",
  5: "heartRateMax",
  6: "heartRateMin",
  7: "dynamicHeartRate",
  9: "bloodOxygen",
  10: "restingHeartRateV2",
  12: "heartRateAvg",
  13: "restingHeartRateV3",
};

const U16_FEATURES: Record<number, keyof MinuteFeatures> = {
  3: "distance",
  11: "height",
  18: "emotionStatus",
};

/** Feature bitmap, then values in ascending feature order (spec 6a.5.1). Throws past the end. */
export function parseFeatures(
  data: Uint8Array,
  start: number,
): { features: MinuteFeatures; next: number } {
  const numbers: number[] = [];
  let pos = start;
  for (let byteIndex = 0; byteIndex < 8; byteIndex++) {
    if (pos >= data.length) throw new RangeError("bitmap past end of frame");
    const byte = data[pos++]!;
    for (let bit = 0; bit < 7; bit++) {
      if (byte & (1 << bit)) numbers.push(byteIndex * 8 + bit + 1);
    }
    if (byte < 0x80) break;
  }
  const features = { ...EMPTY_FEATURES };
  const need = (bytes: number) => {
    if (pos + bytes > data.length) throw new RangeError("feature past end of frame");
  };
  for (const n of numbers) {
    const narrow = U8_FEATURES[n];
    if (narrow) {
      need(1);
      features[narrow] = data[pos++]!;
    } else if (n === 17) {
      need(2);
      features.systolicPressure = data[pos]!;
      features.diastolicPressure = data[pos + 1]!;
      pos += 2;
    } else {
      const width = U16_FEATURES[n] ? 2 : UNVERIFIED_UNKNOWN_FEATURE_BYTES;
      need(width);
      const wide = U16_FEATURES[n];
      if (wide) features[wide] = readU16be(data, pos);
      pos += width;
    }
  }
  return { features, next: pos };
}

export interface MotionItem {
  offset: number;
  features: MinuteFeatures;
}

export interface MotionFrame {
  index: number;
  startTime: number;
  items: MotionItem[];
}

export function decodeMotionFrame(payload: Uint8Array): MotionFrame {
  const frame: MotionFrame = {
    index: readU16be(payload, 0),
    startTime: readU32be(payload, 2),
    items: [],
  };
  let pos = 6;
  while (pos < payload.length) {
    if (pos + 2 > payload.length) throw new RangeError("item past end of frame");
    const offset = readU16be(payload, pos);
    const { features, next } = parseFeatures(payload, pos + 2);
    frame.items.push({ offset, features });
    pos = next;
  }
  return frame;
}

export interface StepRecord {
  time: number;
  steps: number;
  /** kcal. */
  calories: number;
  /** Metres. */
  distance: number;
}

export interface HeartRateRecord {
  time: number;
  rate: number;
  max: number;
  min: number;
  resting: number;
  dynamic: number;
  avg: number;
}

export interface OxygenRecord {
  time: number;
  value: number;
}

export interface FitnessRecords {
  steps: StepRecord[];
  heartRates: HeartRateRecord[];
  oxygen: OxygenRecord[];
}

const RATE_INVALID_FROM = 254;

/** Spec 6a.6, keyed by absolute time. A rate of 0, 254 or 255 is not saved (local-data 4). */
export function frameToRecords(frame: MotionFrame): FitnessRecords {
  const out: FitnessRecords = { steps: [], heartRates: [], oxygen: [] };
  for (const { offset, features: f } of frame.items) {
    const time = frame.startTime + offset * 60;
    if (f.bloodOxygen !== 0) out.oxygen.push({ time, value: f.bloodOxygen });
    if (f.calorie !== 0 || f.distance !== 0 || f.step !== 0) {
      out.steps.push({ time, steps: f.step, calories: f.calorie, distance: f.distance });
    }
    if (f.heartRateAvg !== 0) {
      const rate = f.dynamicHeartRate !== 0 ? f.dynamicHeartRate : f.restingHeartRate;
      if (rate > 0 && rate < RATE_INVALID_FROM) {
        out.heartRates.push({
          time,
          rate,
          max: f.heartRateMax,
          min: f.heartRateMin,
          resting: f.restingHeartRate,
          dynamic: f.dynamicHeartRate,
          avg: f.heartRateAvg,
        });
      }
    }
  }
  return out;
}

export interface LiveMinute extends MinuteFeatures {
  timestamp: number;
}

export function decodeLiveMinute(payload: Uint8Array): LiveMinute {
  return { timestamp: readU32be(payload, 1), ...parseFeatures(payload, 5).features };
}

export interface MotionState {
  /** Status enum for status frames, MotionTypes for state frames. */
  type: number;
  startTime: number;
  duration: number;
}

export interface StateFrame {
  index: number;
  items: MotionState[];
}

/** Status and state frames share a layout (spec 6a.5.3, 6a.5.4). */
export function decodeStateFrame(payload: Uint8Array): StateFrame {
  const out: StateFrame = { index: readU16be(payload, 0), items: [] };
  for (let p = 2; p + 7 <= payload.length; p += 7) {
    out.items.push({
      type: payload[p]!,
      startTime: readU32be(payload, p + 1),
      duration: readU16be(payload, p + 5),
    });
  }
  return out;
}

/** Byte 3 is chosen by function list 2 bit 17 (spec 6a.2); the reply reads the same. */
export const getMotionFrameIndex = (start: number, end: number, expansion: boolean) => {
  const flag = expansion ? 0xaa04 : 0xaa01;
  return query(
    short(0x01, 0xc5, flag >> 8, flag & 0xff, 0x08, u32(start), u32(end)),
    0x01c5,
    flag,
    (m) => lengthPrefixed(m.packet, 4),
  );
};

export const getStatusFrameCount = (start: number, end: number) =>
  query(short(0x01, 0xc5, 0xaa, 0x02, 0x08, u32(start), u32(end)), 0x01c5, 0xaa02, (m) =>
    lengthPrefixed(m.packet, 4),
  );

export const getStateFrameIndex = (start: number, end: number, frameType: number) =>
  query(
    short(0x01, 0xc5, 0xaa, 0x03, 0x09, u32(start), u32(end), u8(frameType)),
    0x01c5,
    0xaa03,
    (m) => lengthPrefixed(m.packet, 4),
  );

const frameRequest = (flag: number, start: number, end: number, index: number) =>
  short(0x01, 0xc6, flag >> 8, flag & 0xff, 0x0a, u32(start), u32(end), u16(index));

export const getMotionFrame = (start: number, end: number, index: number) =>
  query(frameRequest(0xaa01, start, end, index), 0x01c6, 0xaa01, (m) =>
    decodeMotionFrame(m.payload),
  );

export const getStatusFrame = (start: number, end: number, index: number) =>
  query(frameRequest(0xaa02, start, end, index), 0x01c6, 0xaa02, (m) =>
    decodeStateFrame(m.payload),
  );

export const getStateFrame = (start: number, end: number, index: number) =>
  query(frameRequest(0xaa03, start, end, index), 0x01c6, 0xaa03, (m) =>
    decodeStateFrame(m.payload),
  );
