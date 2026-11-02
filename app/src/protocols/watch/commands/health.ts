/** Health monitor settings, warning events, stress history (spec 5b, 6a.8 C4 family). */

import {
  ack,
  ackFd,
  bare,
  type Command,
  frag,
  type Outbound,
  query,
  setByte,
  short,
} from "../command";
import { bool, lengthPrefixed, u16, u32, u8 } from "../codec";
import {
  UNVERIFIED_ACTIVITY_REMIND_SENDS_ENABLE,
  UNVERIFIED_HR_ZONE_TAG4_IS_ANAEROBIC_RATE,
  UNVERIFIED_SPO2_REMIND_SENDS_ENABLE,
} from "../constants";
import { readU16be, readU32be } from "../../../lib/bytes";
import type { InboundMessage } from "../framing";

const HEALTH = 0x01e1;
const REMINDERS = 0x01c4;

/** Spec 5b value reader: `[L] [value]`. */
const healthValue = (m: InboundMessage): number =>
  m.packet.length < 5 ? 0 : lengthPrefixed(m.packet, 4);
const healthFlag = (m: InboundMessage): boolean => m.packet[5] === 1;
const queryValue = (flag: number) => query(bare(HEALTH, flag), HEALTH, flag, healthValue);
const queryFlag = (flag: number) => query(bare(HEALTH, flag), HEALTH, flag, healthFlag);

/** Heart rate. */
export const setAutoHeartRate = (on: boolean) => setByte(HEALTH, 0xab01, bool(on));
export const setContinuousHeartRate = (on: boolean) => setByte(HEALTH, 0xab02, bool(on));
export const queryContinuousHeartRate = () => queryFlag(0xaa10);
export const queryHeartRateInterval = () => queryValue(0xaa0b);

const composite = (data: number[]): Command<void> =>
  ackFd(frag(HEALTH, 0xabab, data), HEALTH, 0xabab);

export const setHeartRateInterval = (enable: boolean, interval: number): Command<void> =>
  interval <= 0
    ? setContinuousHeartRate(enable)
    : composite([0xab, 0x02, 1, bool(enable), 0xab, 0x0b, 1, u8(interval)]);

export interface HeartRateZones {
  warmUpRate: number;
  fatBurnRate: number;
  aerobicRate: number;
  anaerobicRate: number;
  lowerLimitRate: number;
  upperLimitRate: number;
  rateWarnSwitch: boolean;
  rateWarnMaxRate: number;
  /** 0 max, 1 reserve. */
  heartRateType: number;
  maxHeartRate: number;
  restHeartRate: number;
  aerobicBase: number;
  aerobicAdvance: number;
  lacticAcid: number;
  anaerobicBase: number;
  anaerobicAdvance: number;
}

export function encodeHeartRateZones(z: HeartRateZones): Uint8Array {
  const values = [
    z.warmUpRate,
    z.fatBurnRate,
    z.aerobicRate,
    UNVERIFIED_HR_ZONE_TAG4_IS_ANAEROBIC_RATE ? z.anaerobicRate : z.anaerobicAdvance,
    z.lowerLimitRate,
    z.upperLimitRate,
    bool(z.rateWarnSwitch),
    z.rateWarnMaxRate,
    z.heartRateType,
    z.maxHeartRate,
    z.restHeartRate,
    z.aerobicBase,
    z.aerobicAdvance,
    z.lacticAcid,
    z.anaerobicBase,
    z.anaerobicAdvance,
  ];
  return Uint8Array.from([values.length * 3, ...values.flatMap((v, i) => [i + 1, 1, u8(v)])]);
}

export const setHeartRateZone = (z: HeartRateZones): Command<void> =>
  ackFd(frag(HEALTH, 0xab08, encodeHeartRateZones(z)), HEALTH, 0xab08);

export const setRestHeartRateMeasureType = (type: number) => setByte(HEALTH, 0xab09, type);
export const setRestHeartRateMeasureType2 = (type: number) => setByte(HEALTH, 0xab0a, type);

export interface RemindConfig {
  enable: boolean;
  limit: number;
}

const remind = (flag: number, r: RemindConfig): Command<void> =>
  ack(short(0x01, 0xe1, flag >> 8, flag & 0xff, 2, bool(r.enable), u8(r.limit)), HEALTH, flag);

export const decodeRemind = (packet: Uint8Array): RemindConfig =>
  packet.length >= 7 ? { enable: packet[5] === 1, limit: packet[6]! } : { enable: false, limit: 0 };

export const setHighestRemind = (r: RemindConfig) => remind(0xab03, r);
export const setLowestRemind = (r: RemindConfig) => remind(0xab04, r);
const queryRemind = (flag: number) =>
  query(bare(HEALTH, flag), HEALTH, flag, (m) => decodeRemind(m.packet));
export const queryHighestRemind = () => queryRemind(0xaa15);
export const queryLowestRemind = () => queryRemind(0xaa16);

/** SpO2. */
export const setContinuousBloodOxygen = (on: boolean) => setByte(REMINDERS, 0xab03, bool(on));
export const queryContinuousBloodOxygen = () => queryFlag(0xaa11);
export const setAutoOxygenInterval = (minutes: number) => setByte(HEALTH, 0xab0c, minutes & 0xff);
export const queryAutoOxygenInterval = () => queryValue(0xaa0c);

export function decodeBloodOxygenRemind(packet: Uint8Array): RemindConfig {
  const len = packet[4] ?? 0;
  return {
    enable: len >= 1 && packet[5] === 1,
    limit: len >= 2 ? (packet[6] ?? 0) : 0,
  };
}

export const queryBloodOxygenLowestRemind = () =>
  query(bare(REMINDERS, 0xaa03), REMINDERS, 0xaa03, (m) => decodeBloodOxygenRemind(m.packet));

export const setBloodOxygenLowestRemind = (r: RemindConfig): Command<void> =>
  ack(
    short(
      0x01,
      0xc4,
      0xab,
      0x04,
      0x02,
      UNVERIFIED_SPO2_REMIND_SENDS_ENABLE ? bool(r.enable) : 1,
      u8(r.limit),
    ),
    REMINDERS,
    0xab04,
  );

/** Stress and mood. */
export const setAutoStressEnable = (on: boolean) => setByte(HEALTH, 0xab07, bool(on));
export const queryAutoStress = () => queryFlag(0xaa12);
export const queryAutoStressInterval = () => queryValue(0xaa0d);

/** Only 1..255 fits on the wire (spec 5b), so larger UI choices clamp rather than truncate. */
export const setAutoStress = (enable: boolean, interval: number): Command<void> =>
  interval <= 0
    ? setAutoStressEnable(enable)
    : composite([0xab, 0x07, 1, bool(enable), 0xab, 0x0d, 1, u8(interval)]);

export const setAutoMoodEnable = (on: boolean) => setByte(HEALTH, 0xab0e, bool(on));
export const queryAutoMoodEnable = () => queryFlag(0xaa13);
export const setAutoMoodInterval = (minutes: number): Command<void> =>
  ack(short(0x01, 0xe1, 0xab, 0x0f, 0x02, u16(minutes)), HEALTH, 0xab0f);
export const queryAutoMoodInterval = () => queryValue(0xaa0e);

/** Blood pressure. S7's vendor app does not offer it, the commands exist in the SDK. */
export const setAutoBpEnable = (on: boolean) => setByte(HEALTH, 0xab10, bool(on));
export const queryAutoBpEnable = () => queryFlag(0xaa14);
export const setAutoBpInterval = (minutes: number): Command<void> =>
  ack(short(0x01, 0xe1, 0xab, 0x11, 0x02, u16(minutes)), HEALTH, 0xab11);
export const queryAutoBpInterval = () => queryValue(0xaa0f);

/** Sedentary reminder and other C4 settings. */
export const REMIND_CYCLE_EVERYDAY = 0x7f;

export interface ActivityRemind {
  enable: boolean;
  intervalMinutes: number;
  fromHour: number;
  fromMinute: number;
  toHour: number;
  toMinute: number;
  /** Week bits, 0x80 once. */
  cycle: number;
}

export const setActivityRemind = (r: ActivityRemind): Command<void> =>
  ack(
    short(
      0x01,
      0xc4,
      0xab,
      0x01,
      0x08,
      UNVERIFIED_ACTIVITY_REMIND_SENDS_ENABLE ? bool(r.enable) : 1,
      u16(r.intervalMinutes),
      u8(r.fromHour),
      u8(r.fromMinute),
      u8(r.toHour),
      u8(r.toMinute),
      u8(r.cycle),
    ),
    REMINDERS,
    0xab01,
  );

export function decodeActivityRemind(packet: Uint8Array): ActivityRemind {
  const len = packet[4] ?? 0;
  const at = (need: number, offset: number) => (len >= need ? (packet[offset] ?? 0) : 0);
  return {
    enable: len >= 1 && packet[5] === 1,
    intervalMinutes: len >= 3 ? readU16be(packet, 6) : 0,
    fromHour: at(4, 8),
    fromMinute: at(5, 9),
    toHour: at(6, 10),
    toMinute: at(7, 11),
    cycle: at(8, 12),
  };
}

export const getActivityRemind = () =>
  query(bare(REMINDERS, 0xaa01), REMINDERS, 0xaa01, (m) => decodeActivityRemind(m.packet));

export const setSciSleep = (on: boolean) => setByte(REMINDERS, 0xab02, bool(on));

export const setPhoneState = (locked: boolean) => setByte(REMINDERS, 0xab06, bool(locked));

export interface PaceZones {
  easy: number;
  marathon: number;
  lacticAcid: number;
  anaerobic: number;
  highIntensity: number;
  upperHighIntensity: number;
}

export const setPaceZoneConfig = (p: PaceZones): Command<void> => {
  const half = (v: number) => u16(Math.trunc(v / 2));
  return ack(
    short(
      0x01,
      0xc4,
      0xab,
      0x05,
      0x0c,
      half(p.easy),
      half(p.marathon),
      half(p.lacticAcid),
      half(p.anaerobic),
      half(p.highIntensity),
      half(p.upperHighIntensity),
    ),
    REMINDERS,
    0xab05,
  );
};

// ---- Warning events ----

export interface WarningSample {
  timestamp: number;
  heartRate: number;
}

export interface WarningRecord {
  startTime: number;
  endTime: number;
  minHeartRate: number;
  maxHeartRate: number;
  warningLimit: number;
  samples: WarningSample[];
}

export interface WarningEvents {
  eventType: number;
  records: WarningRecord[];
}

export function decodeWarningEvents(payload: Uint8Array): WarningEvents {
  const out: WarningEvents = { eventType: payload[0] ?? 0, records: [] };
  let p = 1;
  while (p + 13 <= payload.length) {
    const count = readU16be(payload, p + 11);
    const end = p + 13 + count * 5;
    if (end > payload.length) break;
    const samples: WarningSample[] = [];
    for (let i = 0; i < count; i++) {
      const at = p + 13 + i * 5;
      samples.push({ timestamp: readU32be(payload, at), heartRate: payload[at + 4]! });
    }
    out.records.push({
      startTime: readU32be(payload, p),
      endTime: readU32be(payload, p + 4),
      minHeartRate: payload[p + 8]!,
      maxHeartRate: payload[p + 9]!,
      warningLimit: payload[p + 10]!,
      samples,
    });
    p = end;
  }
  return out;
}

export const WARNING_TYPE = { high: 0, low: 1 } as const;

export const getWarningEvent = (start: number, end: number, type: number) =>
  query(
    short(0x01, 0xe1, 0xaa, 0x01, 0x09, u32(start), u32(end), type === 0 ? 0 : 1),
    HEALTH,
    0xaa01,
    (m) => decodeWarningEvents(m.payload),
  );

// ---- Stress history ----

export interface StressSample {
  timestamp: number;
  stress: number;
}

export const stressRequest = (start: number, end: number): Outbound =>
  short(0x01, 0xe1, 0xaa, 0x02, 0x08, u32(start), u32(end));

/** Day blocks. A value of 0 means no measurement. A bad block ends the walk (spec 5b). */
export function decodeStressHistory(payload: Uint8Array): StressSample[] {
  const out: StressSample[] = [];
  let p = 0;
  while (p + 6 <= payload.length) {
    const base = readU32be(payload, p);
    const interval = readU16be(payload, p + 4);
    if (interval === 0) break;
    const count = Math.floor(1440 / interval);
    if (p + 6 + count > payload.length) break;
    for (let i = 0; i < count; i++) {
      const stress = payload[p + 6 + i]!;
      if (stress !== 0) out.push({ timestamp: base + i * 60 * interval, stress });
    }
    p += 6 + count;
  }
  return out;
}

export const getStressHistory = (start: number, end: number) =>
  query(stressRequest(start, end), HEALTH, 0xaa02, (m) => decodeStressHistory(m.payload));
