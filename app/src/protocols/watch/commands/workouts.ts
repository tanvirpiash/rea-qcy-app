/** Workouts, realtime data, sport list, GPS (spec 5c.8, 6b). */

import { readU16be, readU32be } from "../../../lib/bytes";
import { ack, ackFd, bare, byte5, type Command, frag, query, setByte, short } from "../command";
import {
  bool,
  i16,
  i32,
  parseTlv,
  readI16be,
  readI32be,
  tlv2,
  type Tlv,
  tlvMap,
  u16,
  u24,
  u32,
  u8,
} from "../codec";
import { UNVERIFIED_REALTIME_TAG22_KEEPS_BAD_LENGTH } from "../constants";

const OPERATOR = 0x01e5;
const RECORDS = 0x01e8;
const MANAGE = 0x01ec;
const GPS = 0x01e9;

export const WORKOUT_OPERATOR = {
  none: 0,
  start: 1,
  pause: 2,
  resume: 3,
  finish: 4,
  started: 5,
  paused: 6,
  notStarted: 7,
} as const;

export const SPORT_RUNNING = 1;

/** App sport state, spec 7.3: 0 stopped, 1 running, 2 paused, 3 resumed, 4 other. */
export function sportStateOf(operatorType: number): number {
  return ([0, 1, 2, 3, 0, 1, 2, 0] as const)[operatorType] ?? 4;
}

// ---- Operator ----

export interface DeviceOperatorState {
  monitorState: number;
  operatorType: number;
  sportType: number;
  startDate: number;
  workoutType: number;
}

export function decodeOperatorState(payload: Uint8Array): DeviceOperatorState {
  const t = tlvMap(parseTlv(payload, 0, 2));
  return {
    monitorState: t.get(0xab01)?.num ?? 0,
    operatorType: t.get(0xab02)?.num ?? 0,
    sportType: t.get(0xab03)?.num ?? 0,
    startDate: t.get(0xab04)?.num ?? 0,
    workoutType: t.get(0xab05)?.num ?? 0,
  };
}

export const getDeviceOperatorState = () =>
  query(bare(OPERATOR, 0xaaaa), OPERATOR, 0xaaaa, (m) => decodeOperatorState(m.payload));

export interface DeviceOperatorConfig {
  operatorType: number;
  sportType?: number;
  planStartDate?: number;
  workoutType?: number;
  operationTime?: number;
  /** Metres. */
  goalDistance?: number;
  /** Small calories, kcal x 1000. */
  goalCalorie?: number;
  goalDuration?: number;
  version?: number;
  startTime?: number;
  runCourseVersion?: number;
  forbidPause?: boolean;
}

export function encodeDeviceOperator(c: DeviceOperatorConfig): Uint8Array {
  return Uint8Array.from([
    ...tlv2(0xab, 0x02, [u8(c.operatorType)]),
    ...tlv2(0xab, 0x03, [u8(c.sportType ?? 0)]),
    ...tlv2(0xab, 0x04, u32(c.planStartDate ?? 0)),
    ...tlv2(0xab, 0x05, [u8(c.workoutType ?? 0)]),
    ...tlv2(0xab, 0x06, u32(c.operationTime ?? 0)),
    ...tlv2(0xab, 0x07, [
      0x01,
      3,
      ...u24(c.goalDistance ?? 0),
      0x02,
      3,
      ...u24(c.goalCalorie ?? 0),
      0x03,
      3,
      ...u24(c.goalDuration ?? 0),
    ]),
    ...tlv2(0xab, 0x08, [u8(c.version ?? 0)]),
    ...tlv2(0xab, 0x09, u32(c.startTime ?? 0)),
    ...tlv2(0xab, 0x0a, [u8(c.runCourseVersion ?? 0)]),
    ...tlv2(0xab, 0x0b, [bool(c.forbidPause ?? false)]),
  ]);
}

export const setDeviceOperator = (c: DeviceOperatorConfig): Command<void> =>
  ackFd(frag(OPERATOR, 0xabab, encodeDeviceOperator(c)), OPERATOR, 0xabab);

export const setIsOpenWorkoutOperatorReport = (on: boolean) => setByte(RECORDS, 0xab02, bool(on));

export const getWorkoutAbility = () => query(bare(RECORDS, 0xaa07), RECORDS, 0xaa07, byte5);

export const setWorkoutAbility = (ability: number, enable: boolean): Command<void> =>
  ack(short(0x01, 0xe8, 0xab, 0x03, 0x02, ability, bool(enable)), RECORDS, 0xab03);

// ---- Records ----

export interface WorkoutRecordRef {
  id: number;
  /** Number of detail pages. */
  pages: number;
  paceIndex: number;
  sectionIndex: number;
  bloodOxygen: number;
  number: number;
}

export function decodeRecordList(payload: Uint8Array): WorkoutRecordRef[] {
  const out: WorkoutRecordRef[] = [];
  for (let p = 2; p + 8 <= payload.length; p += 8) {
    out.push({
      id: readU16be(payload, p),
      pages: readU16be(payload, p + 2),
      paceIndex: payload[p + 4]!,
      sectionIndex: payload[p + 5]!,
      bloodOxygen: payload[p + 6]!,
      number: payload[p + 7]!,
    });
  }
  return out;
}

export const getRecordList = (start: number, end: number) =>
  query(short(0x01, 0xe8, 0xaa, 0x01, 0x08, u32(start), u32(end)), RECORDS, 0xaa01, (m) =>
    decodeRecordList(m.payload),
  );

const SUMMARY_FIELDS = [
  "id",
  "status",
  "startTime",
  "endTime",
  "calorie",
  "distance",
  "step",
  "totalTime",
  "speed",
  "totalRiseHeight",
  "hrAbsMinPeak",
  "hrAbsMaxPeak",
  "sportsLoad",
  "sportsEffect",
  "epoc",
  "maxMet",
  "recoveryTime",
  "sportsTime",
  "type",
  "swimType",
  "swimPullTimes",
  "swimPullRate",
  "swimPoolLength",
  "tripTimes",
  "swimAverageSwolf",
  "totalDropHeight",
  "highestAltitude",
  "lowestAltitude",
  "swolfBaseKilometer",
  "swolfBaseMile",
  "anaerobicSportsEffect",
  "halfMarathonTime",
  "totalMarathonTime",
  "recordFlag",
  "heartRateType",
  "courseId",
  "activeTime",
  "jumpTimes",
  "jumpHeight",
  "maxJumpTime",
  "maxRunSpeed",
  "runScore",
  "moveScore",
  "jumpScore",
  "totalScore",
  "maxAccelerationScore",
  "lowerExtremityStrengthScore",
  "highestBloodOxygen",
  "lowestBloodOxygen",
  "golfSwingCount",
  "golfAvgBackSwingTime",
  "golfAvgDownSwingTime",
  "golfAvgSwingSpeed",
  "golfMaxSwingSpeed",
  "golfTempo",
  "skiMaxSlopeDegree",
  "skiMaxSlopePercent",
  "skiTotalTime",
  "skiTotalDistance",
  "temperature",
  "weather",
  "circleNumber",
  "maxCadence",
  "avgCadence",
  "targetPercent",
  "targetPercentType",
  "longestStreak",
  "tripped",
  "algType",
  "fatConsumption",
  "fatPercentage",
  "fatWeight",
  "fitnessAge",
  "",
  "avgPace",
  "stepFrequency",
  "avgStride",
  "pullTime",
  "freeTime",
  "floorsUp",
  "floorsDown",
] as const;

export type RecordSummary = Partial<Record<Exclude<(typeof SUMMARY_FIELDS)[number], "">, number>>;

export function decodeRecordSummary(payload: Uint8Array): RecordSummary {
  const out: RecordSummary = {};
  for (const t of parseTlv(payload, 0, 1)) {
    const name = SUMMARY_FIELDS[t.type - 1];
    if (name) out[name] = t.num;
  }
  return out;
}

export const getRecordSummary = (id: number) =>
  query(short(0x01, 0xe8, 0xaa, 0x02, 0x02, u16(id)), RECORDS, 0xaa02, (m) =>
    decodeRecordSummary(m.payload),
  );

/** Tags outside the report's set are ignored; field names follow RecordSummaryReport (6b). */
const REPORT_RENAMES: Partial<Record<keyof RecordSummary, string>> = {
  id: "recordId",
  totalRiseHeight: "climb",
  sportsLoad: "loadPeak",
  sportsEffect: "trainingEffect",
  epoc: "oxygenConsumption",
  maxMet: "oxygenUptake",
  sportsTime: "duration",
  type: "workoutType",
  tripped: "trippedCount",
};

export type RecordSummaryReport = Record<string, number>;

export function decodeRecordSummaryReport(payload: Uint8Array): RecordSummaryReport {
  const out: RecordSummaryReport = {};
  for (const t of parseTlv(payload, 0, 1)) {
    const inRange =
      t.type <= 28 || (t.type >= 67 && t.type <= 73) || (t.type >= 75 && t.type <= 81);
    const name = inRange ? SUMMARY_FIELDS[t.type - 1] : undefined;
    if (name) out[REPORT_RENAMES[name] ?? name] = t.num;
  }
  return out;
}

export interface WorkoutSample {
  speed: number;
  calorie: number;
  stepFrequency: number;
  heartRate: number;
  elevation: number;
  trashFrequency: number;
  swimEfficiency: number;
  jumpSpeed: number;
  fatBurnRate: number;
  sugarBurnRate: number;
  pace: number;
}

export interface RecordDetailPage {
  id: number;
  page: number;
  interval: number;
  startTime: number;
  samples: WorkoutSample[];
}

const SAMPLE_U8: [number, keyof WorkoutSample][] = [
  [0, "speed"],
  [1, "calorie"],
  [2, "stepFrequency"],
  [3, "heartRate"],
];

const SAMPLE_U8_LATE: [number, keyof WorkoutSample][] = [
  [5, "trashFrequency"],
  [6, "swimEfficiency"],
  [8, "jumpSpeed"],
  [9, "fatBurnRate"],
  [10, "sugarBurnRate"],
];

/** One self-describing sample (spec 6b). Bits 13-15 consume nothing. */
export function decodeWorkoutSample(
  data: Uint8Array,
  start: number,
): { sample: WorkoutSample; next: number } {
  const first = data[start]!;
  const mask = first >= 0x80 ? first | (data[start + 1]! << 8) : first;
  let p = start + (first >= 0x80 ? 2 : 1);
  const s: WorkoutSample = {
    speed: 0,
    calorie: 0,
    stepFrequency: 0,
    heartRate: 0,
    elevation: 0,
    trashFrequency: 0,
    swimEfficiency: 0,
    jumpSpeed: 0,
    fatBurnRate: 0,
    sugarBurnRate: 0,
    pace: 0,
  };
  for (const [bit, name] of SAMPLE_U8) if (mask & (1 << bit)) s[name] = data[p++]!;
  if (mask & 0x10) {
    // i16 BE is the intended value, the SDK's sign extension is a bug (spec 6b).
    s.elevation = readI16be(data, p);
    p += 2;
  }
  for (const [bit, name] of SAMPLE_U8_LATE) if (mask & (1 << bit)) s[name] = data[p++]!;
  if (mask & 0x800) p += 1;
  if (mask & 0x1000) {
    s.pace = readU16be(data, p);
    p += 2;
  }
  if (p > data.length) throw new RangeError("sample past end of page");
  return { sample: s, next: p };
}

export function decodeRecordDetail(payload: Uint8Array): RecordDetailPage {
  const page: RecordDetailPage = {
    id: readU16be(payload, 0),
    page: readU16be(payload, 2),
    interval: payload[4]!,
    startTime: readU32be(payload, 5),
    samples: [],
  };
  let p = 9;
  while (p < payload.length) {
    const { sample, next } = decodeWorkoutSample(payload, p);
    page.samples.push(sample);
    p = next;
  }
  return page;
}

export const getRecordDetail = (id: number, page: number, newAlgorithm = false) =>
  query(
    short(0x01, 0xe8, 0xaa, 0x03, 0x05, u16(id), u16(page), bool(newAlgorithm)),
    RECORDS,
    0xaa03,
    (m) => decodeRecordDetail(m.payload),
  );

export interface PaceEntry {
  distance: number;
  /** 0 km, 1 mile. */
  unit: number;
  pace: number;
  pointIndex: number;
  distanceTail: number;
}

export interface WorkoutPace {
  recordId: number;
  paceIndex: number;
  entries: PaceEntry[];
}

/** The intended layout. The SDK reads the last two fields from the wrong buffer (spec 6b). */
export function decodeWorkoutPace(payload: Uint8Array): WorkoutPace {
  const out: WorkoutPace = {
    recordId: readU16be(payload, 0),
    paceIndex: payload[2]!,
    entries: [],
  };
  for (let p = 3; p + 7 <= payload.length; p += 7) {
    out.entries.push({
      distance: payload[p]!,
      unit: payload[p + 1]!,
      pace: payload[p + 2]!,
      pointIndex: readU16be(payload, p + 3),
      distanceTail: readU16be(payload, p + 5),
    });
  }
  return out;
}

export const getWorkoutPace = (id: number, paceIndex: number) =>
  query(short(0x01, 0xe8, 0xaa, 0x04, 0x03, u16(id), u8(paceIndex)), RECORDS, 0xaa04, (m) =>
    decodeWorkoutPace(m.payload),
  );

// ---- GPS track ----

export interface GpsPoint {
  speed: number;
  distance: number;
  altitude: number;
  totalDistance: number;
  startTime: number;
  endTime: number;
  /** Degrees. */
  latitude: number;
  longitude: number;
  gcj02Latitude: number;
  gcj02Longitude: number;
  bearing: number;
  accuracy: number;
  /** Seconds since the previous point. */
  timeStamp: number;
  /** Header start plus the accumulated deltas, as the SDK writer does (spec 6b). */
  time: number;
}

export interface GpsTrack {
  startTime: number;
  endTime: number;
  fileSize: number;
  points: GpsPoint[];
}

const EMPTY_POINT: Omit<GpsPoint, "time"> = {
  speed: 0,
  distance: 0,
  altitude: 0,
  totalDistance: 0,
  startTime: 0,
  endTime: 0,
  latitude: 0,
  longitude: 0,
  gcj02Latitude: 0,
  gcj02Longitude: 0,
  bearing: 0,
  accuracy: 0,
  timeStamp: 0,
};

const degrees = (t: Tlv): number => (t.value.length === 4 ? readI32be(t.value, 0) / 1e7 : 0);

/** Null when the buffer holds no track (spec 6b: 4 bytes or fewer is "no data"). */
export function decodeGpsTrack(payload: Uint8Array): GpsTrack | null {
  if (payload.length <= 4 || payload.length < 12) return null;
  const track: GpsTrack = {
    startTime: readU32be(payload, 0),
    endTime: readU32be(payload, 4),
    fileSize: readU32be(payload, 8),
    points: [],
  };
  let point = { ...EMPTY_POINT };
  let time = track.startTime;
  for (const t of parseTlv(payload, 12, 1)) {
    switch (t.type) {
      case 1:
        point.speed = t.num;
        break;
      case 2:
        point.distance = t.num;
        break;
      case 3:
        point.altitude = t.value.length === 2 ? readI16be(t.value, 0) : t.num;
        break;
      case 4:
        point.totalDistance = t.num;
        break;
      case 5:
        point.startTime = t.num;
        break;
      case 6:
        point.endTime = t.num;
        break;
      case 7:
        point.latitude = degrees(t);
        break;
      case 8:
        point.longitude = degrees(t);
        break;
      case 9:
        point.gcj02Latitude = degrees(t);
        break;
      case 10:
        point.gcj02Longitude = degrees(t);
        break;
      case 11:
        point.bearing = t.num;
        break;
      case 12:
        point.accuracy = t.num;
        break;
      case 13:
        time += t.num;
        track.points.push({ ...point, timeStamp: t.num, time });
        point = { ...EMPTY_POINT };
        break;
    }
  }
  return track;
}

export const downloadRecordGpsFile = (id: number, timeoutMs: number): Command<GpsTrack | null> => ({
  ...query(short(0x01, 0xe8, 0xaa, 0x09, 0x00, 0x02, u16(id)), RECORDS, 0xaa09, (m) =>
    decodeGpsTrack(m.payload),
  ),
  timeoutMs,
});

// ---- Realtime ----

export interface WorkoutRealTimeData {
  workoutDuration?: number;
  distance?: number;
  calorie?: number;
  speed?: number;
  pace?: number;
  realTimeHeartRate?: number;
  avgSpeed?: number;
  avgPace?: number;
  totalRise?: number;
  totalDescend?: number;
  altitude?: number;
  aerobicEffect?: number;
  anaerobicEffect?: number;
  benefitIndex?: number;
  operator?: number;
  runCourseNumber?: number;
  runCourseActionCount?: number;
  runCourseLeftType?: number;
  runCourseContent?: number;
  stepCadence?: number;
  steps?: number;
  speedNew?: number;
  avgSpeedNew?: number;
  linkageCadence?: number;
  linkagePulpFrequency?: number;
  linkageSlurry?: number;
  linkagePower?: number;
  linkageResistanceLevel?: number;
  linkageResistanceRange?: number;
  fatBurnRate?: number;
  fatGlycogen?: number;
  fatPercent?: number;
  fatCalorie?: number;
}

const REALTIME_TAGS: [number, 1 | 2 | 4, keyof WorkoutRealTimeData][] = [
  [0x01, 4, "workoutDuration"],
  [0x02, 4, "distance"],
  [0x03, 4, "calorie"],
  [0x04, 1, "speed"],
  [0x05, 2, "pace"],
  [0x06, 1, "realTimeHeartRate"],
  [0x07, 1, "avgSpeed"],
  [0x08, 2, "avgPace"],
  [0x09, 2, "totalRise"],
  [0x0a, 2, "totalDescend"],
  [0x0b, 2, "altitude"],
  [0x0c, 1, "aerobicEffect"],
  [0x0d, 1, "anaerobicEffect"],
  [0x0e, 1, "benefitIndex"],
  [0x0f, 1, "operator"],
  [0x10, 2, "runCourseNumber"],
  [0x11, 2, "runCourseActionCount"],
  [0x13, 1, "runCourseLeftType"],
  [0x14, 2, "runCourseContent"],
  [0x15, 1, "stepCadence"],
  [0x16, 2, "steps"],
  [0x17, 2, "speedNew"],
  [0x18, 2, "avgSpeedNew"],
  [0x19, 1, "linkageCadence"],
  [0x1a, 1, "linkagePulpFrequency"],
  [0x1b, 1, "linkageSlurry"],
  [0x1c, 1, "linkagePower"],
  [0x1d, 1, "linkageResistanceLevel"],
  [0x1e, 1, "linkageResistanceRange"],
  [0x1f, 1, "fatBurnRate"],
  [0x20, 1, "fatGlycogen"],
  [0x21, 1, "fatPercent"],
];

export function encodeWorkoutRealTimeData(d: WorkoutRealTimeData): Uint8Array {
  const out: number[] = [];
  for (const [tag, length, name] of REALTIME_TAGS) {
    const value = d[name] ?? 0;
    out.push(tag, length);
    if (length === 1) out.push(u8(value));
    else if (length === 2) out.push(...(name === "altitude" ? i16(value) : u16(value)));
    else out.push(...u32(value));
  }
  out.push(0x22, UNVERIFIED_REALTIME_TAG22_KEEPS_BAD_LENGTH ? 1 : 4, ...u32(d.fatCalorie ?? 0));
  return Uint8Array.from(out);
}

export const setWorkoutRealTimeData = (d: WorkoutRealTimeData): Command<void> =>
  ackFd(frag(RECORDS, 0xab01, encodeWorkoutRealTimeData(d)), RECORDS, 0xab01);

const REALTIME_REPORT_FIELDS = [
  "duration",
  "heartRate",
  "heartRateZone",
  "step",
  "cadence",
  "pace",
  "distance",
  "calorie",
  "totalRise",
  "totalAltitude",
  "aerobicEffect",
  "anaerobicEffect",
  "performanceCondition",
  "timeInfo",
  "avgPace",
  "operatorType",
  "recoveryTime",
  "oxygenUptake",
  "eteType",
  "jumpRopeFrequency",
  "fatBurnRate",
  "fatGlycogen",
  "fatPercent",
  "fatCalorie",
  "totalDescend",
  "stride",
  "tripTimes",
  "swimPullTimes",
  "swimPullRate",
  "swimType",
  "swimSwolf",
  "pullTime",
  "freeTime",
  "tripped",
  "maxRopeCombo",
  "currRopeCombo",
  "floorsUp",
  "floorsDown",
] as const;

/** Calorie is small calories and distance is 0.1 m here, unlike the summary (spec 6b). */
export type WorkoutRealTimeReport = Partial<
  Record<(typeof REALTIME_REPORT_FIELDS)[number], number>
>;

export function decodeRealTimeReport(payload: Uint8Array): WorkoutRealTimeReport {
  const out: WorkoutRealTimeReport = {};
  for (const t of parseTlv(payload, 0, 1)) {
    const name = REALTIME_REPORT_FIELDS[t.type - 1];
    if (name) out[name] = t.num;
  }
  return out;
}

/** The vendor echo of every realtime report (spec 7.4). */
export function realTimeEcho(r: WorkoutRealTimeReport): WorkoutRealTimeData {
  const pace = r.avgPace ?? 0;
  const speed = pace === 0 ? 0 : Math.trunc(10000 / pace);
  return {
    workoutDuration: r.duration,
    calorie: r.calorie,
    distance: r.distance,
    avgPace: pace,
    pace,
    speed,
    speedNew: speed,
    avgSpeed: speed,
    avgSpeedNew: speed,
    realTimeHeartRate: r.heartRate,
    totalRise: r.totalRise,
    totalDescend: r.totalDescend,
    altitude: r.totalAltitude,
    aerobicEffect: r.aerobicEffect,
    anaerobicEffect: r.anaerobicEffect,
    benefitIndex: r.performanceCondition,
    operator: r.operatorType,
    stepCadence: r.cadence,
    steps: r.step,
    linkageSlurry: r.fatBurnRate,
    linkagePower: r.fatCalorie,
    linkageResistanceLevel: r.fatPercent,
    linkageResistanceRange: r.fatCalorie,
  };
}

// ---- Sport list ----

export interface WorkoutManageInfo {
  maxCount: number;
  minCount: number;
  supportsSportsList: number[];
  addedSportsList: number[];
}

export function decodeWorkoutManageInfo(payload: Uint8Array, base: number): WorkoutManageInfo {
  const t = tlvMap(parseTlv(payload, 0, 2));
  const list = (type: number) => [...(t.get(type)?.value.subarray(1) ?? [])];
  return {
    maxCount: t.get(base + 1)?.num ?? 0,
    minCount: t.get(base + 2)?.num ?? 0,
    supportsSportsList: list(base + 3),
    addedSportsList: list(base + 4),
  };
}

export const queryWorkoutManageInfo = () =>
  query(bare(MANAGE, 0xaaaa), MANAGE, 0xaaaa, (m) => decodeWorkoutManageInfo(m.payload, 0xaa00));

export const setWorkoutManageInfo = (added: number[]): Command<void> => {
  const data = added.length === 0 ? [0] : [0xab, 0x04, added.length + 1, added.length, ...added];
  return {
    out: frag(MANAGE, 0xabab, data),
    expect: {
      head: MANAGE,
      fdOnly: true,
      test: (m) => m.flag === 0xabab || m.flag === 0xab04,
    },
    decode: () => undefined,
  };
};

// ---- Phone GPS to watch ----

export interface GpsFix {
  /** 0.1 m/s. */
  speed: number;
  /** 0.1 m since last fix. */
  distance: number;
  /** Metres. */
  altitude: number;
  /** 0.1 m. */
  totalDistance: number;
  startTime: number;
  endTime: number;
  /** Degrees. */
  latitude: number;
  longitude: number;
  gcj02Latitude?: number;
  gcj02Longitude?: number;
  /** 0.1 degree. */
  bearing: number;
  /** 0.01 m. */
  accuracy: number;
}

const scaled = (degreesValue: number): number[] => i32(Math.round(degreesValue * 1e7));

export function encodeGpsParams(fixes: GpsFix[]): Uint8Array {
  const out: number[] = [];
  for (const f of fixes) {
    out.push(0x01, 1, u8(f.speed), 0x02, 2, ...u16(f.distance), 0x03, 2, ...i16(f.altitude));
    out.push(0x04, 4, ...u32(f.totalDistance));
    out.push(0x05, 4, ...u32(f.startTime), 0x06, 4, ...u32(f.endTime));
    out.push(0x07, 4, ...scaled(f.latitude), 0x08, 4, ...scaled(f.longitude));
    out.push(0x09, 4, ...scaled(f.gcj02Latitude ?? f.latitude));
    out.push(0x0a, 4, ...scaled(f.gcj02Longitude ?? f.longitude));
    out.push(0x0b, 2, ...u16(f.bearing), 0x0c, 2, ...u16(f.accuracy));
  }
  return Uint8Array.from(out);
}

export const setGpsParams = (fixes: GpsFix[]): Command<void> =>
  ackFd(frag(GPS, 0xab01, encodeGpsParams(fixes)), GPS, 0xab01);

export const sendGpsCoordinates = (time: number, lat: number, lon: number): Command<void> =>
  ack(short(0x01, 0xe9, 0xab, 0x02, 0x0c, u32(time), scaled(lat), scaled(lon)), GPS, 0xab02);

/** Spec 5c.8. The S7 flow never pushes ephemeris, so only the payload encoder exists. */
export function encodeEphemerisPayload(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const nameBlock: number[] = [];
  let total = 0;
  for (const file of files) {
    const name = [...file.name].map((c) => c.charCodeAt(0) & 0xff);
    nameBlock.push(name.length, ...name, ...u32(file.data.length));
    total += file.data.length;
  }
  const out: number[] = [...u16(nameBlock.length), ...nameBlock, ...u32(total)];
  for (const file of files) out.push(...file.data);
  return Uint8Array.from(out);
}
