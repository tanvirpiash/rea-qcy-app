/** Device events: every NotifyType this SDK build emits (spec 7.1) as typed payloads. */

import type { Unsubscribe } from "../../ble/types";
import { readU32be } from "../../lib/bytes";
import { byte5 } from "./command";
import {
  decodeAscii,
  decodeUtf16be,
  lengthPrefixed,
  parseTlv,
  readBe,
  readI16be,
  tlvMap,
} from "./codec";
import { decodeLiveMinute, type LiveMinute } from "./commands/fitness";
import {
  type ActivityRemind,
  decodeActivityRemind,
  decodeBloodOxygenRemind,
  decodeRemind,
  type RemindConfig,
} from "./commands/health";
import {
  type BatteryInfo,
  decodeBattery,
  decodeDoNotDisturb,
  type DoNotDisturb,
} from "./commands/settings";
import {
  decodeOperatorState,
  decodeRealTimeReport,
  decodeRecordSummaryReport,
  decodeWorkoutManageInfo,
  type RecordSummaryReport,
  type WorkoutManageInfo,
  type WorkoutRealTimeReport,
} from "./commands/workouts";
import type { InboundMessage } from "./framing";

export const NOTIFY_TYPE = {
  batteryReport: 264,
  cameraControl: 297,
  checkAppPermission: 312,
  screenAutoLight: 323,
  findWearState: 325,
  devicePairedState: 604,
  timeFollowsApp: 605,
  languageFollowsApp: 606,
  jlOtaSecondMode: 607,
  motionGame: 608,
  chatGptStatus: 609,
  activityRemind: 610,
  motionCurrentMinute: 611,
  deviceSetLanguage: 612,
  deviceScreenOnDuration: 613,
  continuousBloodOxygen: 614,
  bloodOxygenLowestRemind: 615,
  heartRateHighestRemind: 616,
  heartRateLowestRemind: 617,
  heartRateInterval: 618,
  oxygenInterval: 619,
  stressInterval: 620,
  moodInterval: 621,
  autoBpInterval: 622,
  continuousHeartRate: 623,
  autoStressSwitch: 624,
  autoMoodSwitch: 625,
  autoBpSwitch: 626,
  doNotDisturb: 627,
  incomingCallOperation: 1025,
  incomingCallReject: 1026,
  fitnessDataUpdate: 1807,
  otaConfirmDownload: 2321,
  deviceEventReport: 2571,
  findMyPhone: 2817,
  atmosPressureRequired: 3843,
  weatherDataRequired: 3844,
  workoutOperatorReport: 5890,
  workoutSummaryReport: 5897,
  workoutManageReport: 5898,
  workoutRealTimeReport: 5905,
  gpsDeviceParam: 6146,
  gpsNetworkParam: 6150,
  heartRateReport: 6403,
  heartRateRriReport: 6405,
  electronicCardActivation: 6659,
  ephemerisRequired: 7937,
  musicAppStatus: 9473,
  musicDeviceControl: 9475,
  watchFaceReport: 9989,
  fileUploadRequired: 10241,
  getMenstrualModifyTime: 12802,
  getMenstrualCycleData: 12803,
  deviceReset: 15364,
} as const;

export const FITNESS_UPDATE = {
  motionSummary: 1,
  motionRealTime: 2,
  sciSleep: 4,
  workout: 8,
  fallAsleep: 16,
} as const;

export const MUSIC_CONTROL = {
  play: 1,
  pause: 2,
  previous: 3,
  next: 4,
  volumeUp: 5,
  volumeDown: 6,
  none: 100,
} as const;

export interface MotionGameRecord {
  x: number;
  y: number;
  speed: number;
  xThrow: number;
  yThrow: number;
  speedThrow: number;
  countThrow: number;
  xMoveDistance: number;
  yMoveDistance: number;
}

export interface WorkoutOperatorReport {
  operatorType: number;
  sportType: number;
  runPlanStartDate: number;
  workoutType: number;
  operationTime: number;
}

export interface WatchEventMap {
  batteryReport: BatteryInfo;
  /** 1 open, 2 take photo, 3 close. */
  cameraControl: { instruction: number };
  checkAppPermission: { permissionResults: number[] };
  screenAutoLight: { on: boolean };
  findWearState: { state: number };
  devicePairedState: { state: number };
  timeFollowsApp: { on: boolean };
  languageFollowsApp: { on: boolean };
  jlOtaSecondMode: { success: boolean };
  motionGame: { records: MotionGameRecord[] };
  chatGptStatus: { status: number };
  activityRemind: ActivityRemind;
  motionCurrentMinute: LiveMinute;
  deviceSetLanguage: { language: number };
  deviceScreenOnDuration: { seconds: number };
  continuousBloodOxygen: { enable: boolean };
  bloodOxygenLowestRemind: RemindConfig;
  heartRateHighestRemind: RemindConfig;
  heartRateLowestRemind: RemindConfig;
  heartRateInterval: { minutes: number };
  oxygenInterval: { minutes: number };
  stressInterval: { minutes: number };
  moodInterval: { minutes: number };
  autoBpInterval: { minutes: number };
  continuousHeartRate: { enable: boolean };
  autoStressSwitch: { enable: boolean };
  autoMoodSwitch: { enable: boolean };
  autoBpSwitch: { enable: boolean };
  doNotDisturb: DoNotDisturb;
  /** 1 hang up, 2 mute. */
  incomingCallOperation: { operation: number };
  incomingCallReject: { number?: string; content?: string };
  /** See FITNESS_UPDATE. */
  fitnessDataUpdate: { updateType: number };
  otaConfirmDownload: { networkConfirm: boolean };
  /**
   * `raw` is the whole packet: the S7 sent `01 D1 AC 01 04`, a layout the spec does not have
   * (2026-11-03 log), so the bytes are kept for the wire log until its meaning is known.
   */
  deviceEventReport: { eventType: number; eventInfo: number; raw: Uint8Array };
  findMyPhone: { ring: boolean };
  atmosPressureRequired: Record<string, never>;
  weatherDataRequired: Record<string, never>;
  workoutOperatorReport: WorkoutOperatorReport;
  workoutSummaryReport: RecordSummaryReport;
  workoutManageReport: Partial<WorkoutManageInfo>;
  workoutRealTimeReport: WorkoutRealTimeReport;
  gpsDeviceParam: { enable: boolean };
  gpsNetworkParam: { param: number };
  heartRateReport: { samples: { rate: number; timestamp: number }[] };
  /** Wire layout unknown, the SDK does not parse it, so the raw bytes are passed on. */
  heartRateRriReport: { raw: Uint8Array };
  electronicCardActivation: { operation: number };
  ephemerisRequired: { operatorType: number };
  musicAppStatus: { status: number };
  /** See MUSIC_CONTROL. */
  musicDeviceControl: { control: number; volume: number };
  watchFaceReport: { id: string; version: string; reportType: number };
  fileUploadRequired: { index: number };
  getMenstrualModifyTime: Record<string, never>;
  getMenstrualCycleData: { historySize: number; futureSize: number };
  deviceReset: { success: boolean };
}

export type WatchEventName = keyof WatchEventMap;

export type DeviceEvent = {
  [K in WatchEventName]: { type: K; notifyType: number; payload: WatchEventMap[K] };
}[WatchEventName];

type Decoder = (message: InboundMessage) => DeviceEvent | DeviceEvent[] | null;

const event = <K extends WatchEventName>(type: K, payload: WatchEventMap[K]): DeviceEvent =>
  ({ type, notifyType: NOTIFY_TYPE[type], payload }) as DeviceEvent;

const key = (head: number, flag: number): number => head * 0x10000 + flag;

const value = (m: InboundMessage): number => lengthPrefixed(m.packet, 4);
const enabled = (m: InboundMessage): boolean => value(m) === 1;
const empty = (): Record<string, never> => ({});

function decodeMotionGame(payload: Uint8Array): MotionGameRecord[] {
  const out: MotionGameRecord[] = [];
  const size = (payload[0] ?? 0) + 1;
  if (size < 18) return out;
  for (let p = 0; p + size <= payload.length; p += size) {
    out.push({
      x: readI16be(payload, p + 1),
      y: readI16be(payload, p + 3),
      speed: readI16be(payload, p + 5),
      xThrow: readI16be(payload, p + 7),
      yThrow: readI16be(payload, p + 9),
      speedThrow: readI16be(payload, p + 11),
      countThrow: (payload[p + 13]! << 24) >> 24,
      xMoveDistance: readI16be(payload, p + 14),
      yMoveDistance: readI16be(payload, p + 16),
    });
  }
  return out;
}

function decodeHeartRateReport(packet: Uint8Array): { rate: number; timestamp: number }[] {
  const count = Math.floor((packet[4] ?? 0) / 5);
  const out: { rate: number; timestamp: number }[] = [];
  for (let i = 0; i < count && 10 + i * 5 <= packet.length; i++) {
    const at = 5 + i * 5;
    out.push({ rate: packet[at]!, timestamp: readU32be(packet, at + 1) });
  }
  return out;
}

function decodeMusicTlv(packet: Uint8Array): DeviceEvent[] {
  const out: DeviceEvent[] = [];
  for (const t of parseTlv(packet, 4, 2)) {
    if (t.type === 0xac01) {
      const control = t.value[0] ?? 0;
      const volume = t.value.length === 2 ? t.value[1]! : 0;
      out.push(event("musicDeviceControl", { control, volume }));
    } else if (t.type === 0xac03) {
      out.push(event("musicAppStatus", { status: t.num }));
    }
  }
  return out;
}

function decodeReject(payload: Uint8Array): WatchEventMap["incomingCallReject"] {
  const t = tlvMap(parseTlv(payload, 0, 2));
  return {
    number: decodeUtf16be(t.get(0xac01)?.value ?? Uint8Array.of()),
    content: decodeUtf16be(t.get(0xac02)?.value ?? Uint8Array.of()),
  };
}

function decodeFaceReport(packet: Uint8Array): WatchEventMap["watchFaceReport"] {
  const t = tlvMap(parseTlv(packet, 5, 1));
  return {
    id: String(t.get(1)?.num ?? 0),
    version: decodeAscii(t.get(2)?.value ?? Uint8Array.of()),
    reportType: t.get(3)?.num ?? 0,
  };
}

const sized = (m: InboundMessage) => m.packet.subarray(5, 5 + (m.packet[4] ?? 0));

const DECODERS = new Map<number, Decoder>([
  [key(0x01a2, 0xac01), (m) => event("electronicCardActivation", { operation: byte5(m) })],
  [key(0x01a4, 0xac01), (m) => event("batteryReport", decodeBattery(m.packet))],
  [key(0x01a5, 0xac01), (m) => event("cameraControl", { instruction: byte5(m) })],
  [key(0x01a5, 0xac02), (m) => event("findMyPhone", { ring: byte5(m) === 1 })],
  [
    key(0x01a5, 0xac03),
    (m) => {
      const n = m.packet[4] ?? 0;
      const results = n === 1 || n === 2 ? [...m.packet.subarray(5, 5 + n)] : [];
      return event("checkAppPermission", { permissionResults: results });
    },
  ],
  [key(0x01a5, 0xac04), (m) => event("screenAutoLight", { on: byte5(m) === 1 })],
  [key(0x01a5, 0xac05), (m) => event("findWearState", { state: byte5(m) })],
  [key(0x01a5, 0xac06), (m) => event("timeFollowsApp", { on: byte5(m) === 1 })],
  [key(0x01a5, 0xac07), (m) => event("languageFollowsApp", { on: byte5(m) === 1 })],
  [key(0x01a5, 0xac08), (m) => event("deviceSetLanguage", { language: value(m) })],
  [key(0x01a5, 0xac09), (m) => event("deviceScreenOnDuration", { seconds: value(m) })],
  [key(0x01c0, 0xac01), (m) => event("incomingCallReject", { number: decodeUtf16be(sized(m)) })],
  [key(0x01c0, 0xac02), (m) => event("incomingCallReject", { content: decodeUtf16be(sized(m)) })],
  [key(0x01c0, 0xac03), (m) => event("incomingCallOperation", { operation: byte5(m) })],
  [key(0x01c0, 0xacac), (m) => event("incomingCallReject", decodeReject(m.payload))],
  [key(0x01c4, 0xac01), (m) => event("activityRemind", decodeActivityRemind(m.packet))],
  [key(0x01c4, 0xac02), (m) => event("continuousBloodOxygen", { enable: enabled(m) })],
  [key(0x01c4, 0xac03), (m) => event("bloodOxygenLowestRemind", decodeBloodOxygenRemind(m.packet))],
  [key(0x01c5, 0xacac), (m) => event("fitnessDataUpdate", { updateType: value(m) })],
  [key(0x01c6, 0xac01), (m) => event("motionCurrentMinute", decodeLiveMinute(m.payload))],
  [key(0x01c8, 0xac01), (m) => event("otaConfirmDownload", { networkConfirm: byte5(m) === 1 })],
  [key(0x01c8, 0xac02), (m) => event("jlOtaSecondMode", { success: byte5(m) === 1 })],
  [
    key(0x01d1, 0xac01),
    (m) => {
      const n = m.packet[4] ?? 0;
      return event("deviceEventReport", {
        eventType: n === 1 || n === 2 ? byte5(m) : 0,
        eventInfo: n === 2 ? (m.packet[6] ?? 0) : 0,
        raw: m.packet,
      });
    },
  ],
  [key(0x01e0, 0xac01), () => event("atmosPressureRequired", empty())],
  [key(0x01e0, 0xac02), () => event("weatherDataRequired", empty())],
  [
    key(0x01e1, 0xac03),
    (m) => event("heartRateReport", { samples: decodeHeartRateReport(m.packet) }),
  ],
  [key(0x01e1, 0xac04), (m) => event("heartRateRriReport", { raw: m.packet.slice(4) })],
  [key(0x01e1, 0xac05), (m) => event("heartRateHighestRemind", decodeRemind(m.packet))],
  [key(0x01e1, 0xac06), (m) => event("heartRateLowestRemind", decodeRemind(m.packet))],
  [key(0x01e1, 0xac07), (m) => event("heartRateInterval", { minutes: value(m) })],
  [key(0x01e1, 0xac08), (m) => event("oxygenInterval", { minutes: value(m) })],
  [key(0x01e1, 0xac09), (m) => event("stressInterval", { minutes: value(m) })],
  [key(0x01e1, 0xac0a), (m) => event("moodInterval", { minutes: value(m) })],
  [key(0x01e1, 0xac0b), (m) => event("autoBpInterval", { minutes: value(m) })],
  [key(0x01e1, 0xac0c), (m) => event("continuousHeartRate", { enable: enabled(m) })],
  [key(0x01e1, 0xac0d), (m) => event("autoStressSwitch", { enable: enabled(m) })],
  [key(0x01e1, 0xac0e), (m) => event("autoMoodSwitch", { enable: enabled(m) })],
  [key(0x01e1, 0xac0f), (m) => event("autoBpSwitch", { enable: enabled(m) })],
  [
    key(0x01e2, 0xac01),
    (m) => {
      const n = m.packet[4] ?? 0;
      return event("musicDeviceControl", {
        control: n === 1 || n === 2 ? byte5(m) : 0,
        volume: n === 2 ? (m.packet[6] ?? 0) : 0,
      });
    },
  ],
  [key(0x01e2, 0xac03), (m) => event("musicAppStatus", { status: byte5(m) })],
  [key(0x01e2, 0xacac), (m) => decodeMusicTlv(m.packet)],
  [key(0x01e3, 0xac01), (m) => event("watchFaceReport", decodeFaceReport(m.packet))],
  [
    key(0x01e4, 0xac01),
    (m) => event("fileUploadRequired", { index: readBe(m.packet, 5, m.packet[4] ?? 0) }),
  ],
  [
    key(0x01e5, 0xacac),
    (m) => {
      const s = decodeOperatorState(m.payload);
      const t = tlvMap(parseTlv(m.payload, 0, 2));
      return event("workoutOperatorReport", {
        operatorType: s.operatorType,
        sportType: s.sportType,
        runPlanStartDate: s.startDate,
        workoutType: s.workoutType,
        operationTime: t.get(0xab06)?.num ?? 0,
      });
    },
  ],
  [key(0x01e6, 0xac01), () => event("getMenstrualModifyTime", empty())],
  [
    key(0x01e6, 0xac02),
    (m) => {
      const n = m.packet[4] ?? 0;
      return event("getMenstrualCycleData", {
        historySize: n >= 1 ? byte5(m) : 0,
        futureSize: n >= 2 ? (m.packet[6] ?? 0) : 0,
      });
    },
  ],
  [key(0x01e7, 0xac01), (m) => event("deviceReset", { success: byte5(m) === 0 })],
  [key(0x01e7, 0xac02), (m) => event("devicePairedState", { state: byte5(m) })],
  [
    key(0x01e8, 0xac01),
    (m) =>
      m.payload.length === 0
        ? null
        : event("workoutSummaryReport", decodeRecordSummaryReport(m.payload)),
  ],
  [
    key(0x01e8, 0xac02),
    (m) =>
      m.payload.length === 0
        ? null
        : event("workoutRealTimeReport", decodeRealTimeReport(m.payload)),
  ],
  [key(0x01e9, 0xac01), (m) => event("gpsDeviceParam", { enable: byte5(m) === 1 })],
  [key(0x01e9, 0xac02), (m) => event("gpsNetworkParam", { param: byte5(m) })],
  [key(0x01e9, 0xac03), (m) => event("ephemerisRequired", { operatorType: byte5(m) })],
  [key(0x01ea, 0xac01), (m) => event("doNotDisturb", decodeDoNotDisturb(m.packet))],
  [
    key(0x01ec, 0xacac),
    (m) => event("workoutManageReport", decodeWorkoutManageInfo(m.payload, 0xac00)),
  ],
  [
    key(0x01ec, 0xac04),
    (m) => event("workoutManageReport", { addedSportsList: [...m.payload.subarray(2)] }),
  ],
  [key(0x01ee, 0xac01), (m) => event("motionGame", { records: decodeMotionGame(m.payload) })],
  [key(0x01ef, 0xac01), (m) => event("chatGptStatus", { status: byte5(m) })],
]);

/** Decodes one completed message. Empty for anything that is not a device event. */
export function decodeDeviceEvents(message: InboundMessage): DeviceEvent[] {
  const decoder = DECODERS.get(key(message.head, message.flag));
  if (!decoder) return [];
  const result = decoder(message);
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

/** Minimal typed emitter. A listener that throws never breaks the receive path. */
export class TypedEmitter<Events extends object> {
  private readonly listeners = new Map<keyof Events, Set<(payload: never) => void>>();

  constructor(private readonly onListenerError?: (error: unknown) => void) {}

  on<K extends keyof Events>(name: K, listener: (payload: Events[K]) => void): Unsubscribe {
    const set = this.listeners.get(name) ?? new Set();
    this.listeners.set(name, set);
    set.add(listener as (payload: never) => void);
    return () => set.delete(listener as (payload: never) => void);
  }

  once<K extends keyof Events>(name: K, listener: (payload: Events[K]) => void): Unsubscribe {
    const off = this.on(name, (payload) => {
      off();
      listener(payload);
    });
    return off;
  }

  emit<K extends keyof Events>(name: K, payload: Events[K]): void {
    for (const listener of Array.from(this.listeners.get(name) ?? [])) {
      try {
        (listener as (value: Events[K]) => void)(payload);
      } catch (error) {
        this.onListenerError?.(error);
      }
    }
  }
}
