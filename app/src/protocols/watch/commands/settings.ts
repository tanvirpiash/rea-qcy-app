/** Time, device info, general settings, DND, world clock (spec 5a.1 to 5a.7, 5a.9). */

import { ack, ackFd, bare, byte5, type Command, frag, query, setByte, short } from "../command";
import {
  ascii,
  bool,
  decodeAscii,
  decodeUtf16be,
  lengthPrefixed,
  parseTlv,
  readBe,
  tlvMap,
  u32,
  u8,
  utf16be,
} from "../codec";
import { WatchParameterError } from "../errors";
import type { InboundMessage } from "../framing";

const GENERAL = 0x01a5;

// ---- Time ----

export interface ClockZone {
  /** Whole hours, truncated toward zero. */
  zoneHours: number;
  /** Signed minutes within the hour. */
  zoneMinutes: number;
}

export const zoneFromOffsetSeconds = (offsetSeconds: number): ClockZone => ({
  zoneHours: Math.trunc(offsetSeconds / 3600),
  zoneMinutes: Math.trunc((offsetSeconds % 3600) / 60),
});

const zoneBytes = ({ zoneHours, zoneMinutes }: ClockZone): number[] => [
  (zoneHours >= 0 ? zoneHours + 0x80 : Math.abs(zoneHours)) & 0xff,
  Math.abs(Math.trunc((zoneMinutes * 100) / 60)) & 0xff,
];

export interface TimeClockInfo extends ClockZone {
  timeSeconds: number;
}

/** `01 A3` has no flag: byte 2 is a TLV type, and the ack is matched on it. */
export const setTimeClock = (time: TimeClockInfo): Command<void> => ({
  out: short(0x01, 0xa3, 0x01, 0x04, u32(time.timeSeconds), 0x10, 0x02, zoneBytes(time)),
  expect: { head: 0x01a3, test: (m) => m.packet[2] === 0x01 },
  decode: () => undefined,
});

export interface TimeClockReading {
  timeSeconds: number;
  zoneHours: number;
  /** Raw hundredths of an hour, not reconverted (spec 5a.1). */
  zoneHundredths: number;
}

export function decodeTimeClock(packet: Uint8Array): TimeClockReading {
  const out: TimeClockReading = { timeSeconds: 0, zoneHours: 0, zoneHundredths: 0 };
  for (const t of parseTlv(packet, 3, 1)) {
    if (t.type === 0x01) out.timeSeconds = readBe(t.value, 0, 4);
    if (t.type === 0x10 && t.value.length >= 2) {
      const raw = t.value[0]!;
      out.zoneHours = raw >= 0x80 ? raw - 128 : -raw;
      out.zoneHundredths = t.value[1]!;
    }
  }
  return out;
}

export const getTimeClock = (): Command<TimeClockReading> => ({
  out: short(0x01, 0xa3, 0xaa),
  expect: { head: 0x01a3, test: (m) => m.packet[2] === 0xaa },
  decode: (m) => decodeTimeClock(m.packet),
});

export const DATE_FORMAT = { yyyyMmDd: 1, mmDdYyyy: 2, ddMmYyyy: 3, mmDdE: 4 } as const;
export const TIME_FORMAT = { system: 0, hour12: 1, hour24: 2 } as const;

/** Vendor always sends date format 1. A date format of 0 omits it. */
export const setTimeDisplay = (timeFormat: number, dateFormat = 1): Command<void> => {
  const expected = dateFormat !== 0 ? 0x04 : 0x08;
  return {
    out:
      dateFormat !== 0
        ? short(0x01, 0xa3, 0x04, 0x01, dateFormat, 0x08, 0x01, timeFormat)
        : short(0x01, 0xa3, 0x08, 0x01, timeFormat),
    expect: { head: 0x01a3, test: (m) => m.packet[2] === expected },
    decode: () => undefined,
  };
};

// ---- Battery and device info ----

export interface BatteryInfo {
  percents: number;
  /** 0 idle, 1 charging, 2 full. */
  status: number;
  otherPercents: number;
  lastFullChargedTime: number;
  lastChargedDurationTime: number;
  lastChargedTime: number;
}

export function decodeBattery(packet: Uint8Array): BatteryInfo {
  const t = tlvMap(parseTlv(packet, 5, 1));
  const v = (type: number) => t.get(type)?.num ?? 0;
  return {
    percents: v(1),
    status: v(2),
    otherPercents: v(3),
    lastFullChargedTime: v(4),
    lastChargedDurationTime: v(5),
    lastChargedTime: v(6),
  };
}

export const getBatteryInfo = (): Command<BatteryInfo> =>
  query(bare(0x01a4, 0xaa16), 0x01a4, 0xaa16, (m) => decodeBattery(m.packet));

export interface DeviceInfo {
  address?: string;
  certModel?: string;
  deviceBtModel?: string;
  deviceIdToServerType?: number;
  deviceType?: number;
  deviceUdId?: string;
  deviceUdIdParameter?: string;
  deviceVersion?: string;
  deviceVersionType?: string;
  emmc?: string;
  imei?: string;
  linkId?: string;
  model?: string;
  opensourceVersion?: number;
  otaArea?: number;
  otaPackageName?: string;
  phoneNumber?: string;
  powerSaveModel?: number;
  protocolVersion?: string;
  serialNumber?: string;
  /** Also the firmware version. */
  systemVersion?: string;
}

const DEVICE_TEXT: Record<number, keyof DeviceInfo> = {
  0xaa02: "certModel",
  0xaa03: "deviceBtModel",
  0xaa06: "deviceUdId",
  0xaa07: "deviceUdIdParameter",
  0xaa08: "deviceVersion",
  0xaa09: "deviceVersionType",
  0xaa0a: "emmc",
  0xaa0b: "imei",
  0xaa0c: "linkId",
  0xaa0d: "model",
  0xaa10: "otaPackageName",
  0xaa11: "phoneNumber",
  0xaa13: "protocolVersion",
  0xaa14: "serialNumber",
  0xaa15: "systemVersion",
};

const DEVICE_INT: Record<number, keyof DeviceInfo> = {
  0xaa04: "deviceIdToServerType",
  0xaa05: "deviceType",
  0xaa0e: "opensourceVersion",
  0xaa0f: "otaArea",
  0xaa12: "powerSaveModel",
};

export function decodeDeviceInfo(payload: Uint8Array): DeviceInfo {
  const out: Record<string, string | number> = {};
  for (const t of parseTlv(payload, 0, 2)) {
    if (t.type === 0xaa01) {
      if (t.value.length === 6) {
        out.address = Array.from(t.value, (b) => b.toString(16).padStart(2, "0"))
          .join(":")
          .toUpperCase();
      }
      continue;
    }
    const text = DEVICE_TEXT[t.type];
    if (text) out[text] = decodeAscii(t.value);
    const int = DEVICE_INT[t.type];
    if (int) out[int] = t.num;
  }
  return out as DeviceInfo;
}

export const getDeviceInfo = (): Command<DeviceInfo> =>
  query(bare(0x01a4, 0xaaaa), 0x01a4, 0xaaaa, (m) => decodeDeviceInfo(m.payload));

// ---- General settings ----

export const setScreenAutoLight = (on: boolean) => setByte(GENERAL, 0xab01, bool(on));
export const resetFactory = (mode = 0) => setByte(GENERAL, 0xab02, mode);
export const CAMERA_STATUS = { enter: 1, entered: 0, exit: 2 } as const;
export const setCameraStatus = (status: number) => setByte(GENERAL, 0xab03, status);
export const FIND_STATE = { close: 0, open: 1, deviceClosed: 2 } as const;
export const setFindWear = (state: number) => setByte(GENERAL, 0xab04, state);
/** Same packet as setFindWear, with 2 remapped to 0 (spec 5a.3). */
export const setFindMyPhone = (state: number) => setFindWear(state === 2 ? 0 : state);
// 0xAB05 is not sent: the spec's 'disconnect remind' set general-config slot 5 on the Active GT
// (read back by getDefaultConfiguration), 0 did not clear it, and the link degraded after it.
export const setLanguage = (language: number) => setByte(GENERAL, 0xab06, language);
/** Spec 5d.17. 0 follows the phone, 2 is English. */
export const WATCH_LANGUAGE = { followPhone: 0, english: 2 } as const;
export const LENGTH_UNIT = { metric: 0, imperial: 1 } as const;
export const setLengthUnits = (unit: number) => setByte(GENERAL, 0xab07, unit);
export const setScreenOnDuration = (seconds: number) => setByte(GENERAL, 0xab08, u8(seconds));
export const setWeightUnit = (unit: number) => setByte(GENERAL, 0xab09, unit);
export const sendFindPhoneSwitchStatus = (on: boolean) => setByte(GENERAL, 0xab0a, bool(on));
export const sendCameraPermission = (on: boolean) => setByte(GENERAL, 0xab0b, bool(on));

export const setLanguageAndUnit = (language: number, unit: number): Command<void> =>
  ackFd(frag(GENERAL, 0xabab, [0xab, 0x06, 1, language, 0xab, 0x07, 1, unit]), GENERAL, 0xabab);

export interface DefaultConfiguration {
  sciSleep: boolean;
  continuousHeartRate: boolean;
  runningCourse: boolean;
  autoHeartRate: boolean;
  jumpRope: boolean;
  scientificFatLoss: boolean;
  fitnessAge: boolean;
}

export function decodeDefaultConfiguration(payload: Uint8Array): DefaultConfiguration {
  const t = tlvMap(parseTlv(payload, 0, 1));
  const on = (type: number) => t.get(type)?.num === 1;
  return {
    sciSleep: on(1),
    continuousHeartRate: on(2),
    runningCourse: on(3),
    autoHeartRate: on(4),
    jumpRope: on(5),
    scientificFatLoss: on(6),
    fitnessAge: on(7),
  };
}

export const getDefaultConfiguration = () =>
  query(bare(GENERAL, 0xaa01), GENERAL, 0xaa01, (m) => decodeDefaultConfiguration(m.payload));

/** Byte 0 is skipped, then one language id per byte (spec 5a.3). */
export const queryDeviceSupportLanguage = () =>
  query(bare(GENERAL, 0xaa03), GENERAL, 0xaa03, (m) => [...m.payload.subarray(1)]);

export const sendPermissionResultList = (results: [number?, number?]): Command<void> =>
  ack(short(0x01, 0xa5, 0xaa, 0x05, 0x02, results[0] ?? 0, results[1] ?? 0), GENERAL, 0xaa05);

export const getScreenAutoLightState = () =>
  query(bare(GENERAL, 0xaa06), GENERAL, 0xaa06, (m) => byte5(m) === 1);
export const getFindWearState = () => query(bare(GENERAL, 0xaa07), GENERAL, 0xaa07, byte5);
export const queryDeviceCurrentLanguage = () =>
  query(bare(GENERAL, 0xaa08), GENERAL, 0xaa08, byte5);
export const queryScreenOnDuration = () => query(bare(GENERAL, 0xaa09), GENERAL, 0xaa09, byte5);

export function decodeScreenOnDurationList(packet: Uint8Array): number[] {
  const count = Math.floor((packet[4] ?? 0) / 2);
  return Array.from({ length: count }, (_, i) => readBe(packet, 5 + i * 2, 2));
}

export const queryScreenOnDurationList = () =>
  query(bare(GENERAL, 0xaa0b), GENERAL, 0xaa0b, (m) => decodeScreenOnDurationList(m.packet));

export const queryJlLanguageSizeMax = () =>
  query(bare(GENERAL, 0xaa0d), GENERAL, 0xaa0d, (m) => lengthPrefixed(m.packet, 4));

// ---- Two-way settings ----

const TWO_WAY = [
  "heartInterval",
  "bloodOxygenInterval",
  "pressureInterval",
  "emotionInterval",
  "bloodPressureInterval",
  "heartAutoTesting",
  "bloodOxygenAutoTesting",
  "pressureAutoTesting",
  "emotionAutoTesting",
  "bloodPressureAutoTesting",
  "heartHighestRemind",
  "heartLowestRemind",
  "bloodOxygenLowestRemind",
  "raiseTheWristSwitch",
  "notDisturbSetting",
  "displayTimeSetting",
  "languageSetting",
] as const;

export type TwoWaySettings = Partial<Record<(typeof TWO_WAY)[number], number>>;

export function decodeTwoWaySettings(payload: Uint8Array): TwoWaySettings {
  const out: TwoWaySettings = {};
  for (const t of parseTlv(payload, 0, 1)) {
    const name = TWO_WAY[t.type - 1];
    if (name) out[name] = t.num;
  }
  return out;
}

export const queryTwoWaySetting = () =>
  query(bare(0x01a6, 0xaa01), 0x01a6, 0xaa01, (m) => decodeTwoWaySettings(m.payload));

// ---- Do not disturb ----

export interface DoNotDisturb {
  allDay: boolean;
  timing: boolean;
  fromHour: number;
  fromMinute: number;
  toHour: number;
  toMinute: number;
  closeVibration: boolean;
  closeMessageRemind: boolean;
}

export const DND_DEFAULTS: DoNotDisturb = {
  allDay: false,
  timing: false,
  fromHour: 22,
  fromMinute: 0,
  toHour: 8,
  toMinute: 0,
  closeVibration: false,
  closeMessageRemind: false,
};

export const setDoNotDisturb = (d: DoNotDisturb): Command<void> =>
  ack(
    short(
      0x01,
      0xea,
      0xab,
      0x01,
      0x08,
      bool(d.allDay),
      bool(d.timing),
      u8(d.fromHour),
      u8(d.fromMinute),
      u8(d.toHour),
      u8(d.toMinute),
      bool(d.closeVibration),
      bool(d.closeMessageRemind),
    ),
    0x01ea,
    0xab01,
  );

/** A reply shorter than 8 still succeeds with the bean defaults (spec 5a.5). */
export function decodeDoNotDisturb(packet: Uint8Array): DoNotDisturb {
  if ((packet[4] ?? 0) < 8) return { ...DND_DEFAULTS };
  return {
    allDay: packet[5] === 1,
    timing: packet[6] === 1,
    fromHour: packet[7]!,
    fromMinute: packet[8]!,
    toHour: packet[9]!,
    toMinute: packet[10]!,
    closeVibration: packet[11] === 1,
    closeMessageRemind: packet[12] === 1,
  };
}

export const queryDoNotDisturb = () =>
  query(bare(0x01ea, 0xaa01), 0x01ea, 0xaa01, (m) => decodeDoNotDisturb(m.packet));

// ---- World clock ----

export interface WorldClock {
  city: string;
  /** Signed hours, fractions allowed. */
  offsetHours: number;
}

export function encodeWorldClockData(clocks: WorldClock[]): Uint8Array {
  const body: number[] = [];
  for (const clock of clocks) {
    const city = utf16be(clock.city).subarray(0, 254);
    const whole = Math.trunc(clock.offsetHours);
    body.push(0x01, city.length, ...city, 0x02, 0x02);
    body.push((whole >= 0 ? whole + 0x80 : Math.abs(whole)) & 0xff);
    body.push(Math.abs(Math.trunc((clock.offsetHours * 100) % 100)));
  }
  return Uint8Array.from([body.length >> 8, body.length & 0xff, ...body]);
}

export const setWorldClock = (clocks: WorldClock[]): Command<void> =>
  ackFd(frag(0x01ed, 0xab01, encodeWorldClockData(clocks)), 0x01ed, 0xab01);

export function decodeWorldClocks(payload: Uint8Array): WorldClock[] {
  const out: WorldClock[] = [];
  for (const t of parseTlv(payload, 2, 1)) {
    if (t.type === 1) out.push({ city: decodeUtf16be(t.value), offsetHours: 0 });
    const current = out[out.length - 1];
    if (t.type === 2 && current && t.value.length >= 2) {
      const raw = t.value[0]!;
      const fraction = t.value[1]! / 100;
      current.offsetHours = raw >= 0x80 ? raw - 128 + fraction : -raw - fraction;
    }
  }
  return out;
}

export const queryWorldClock = () =>
  query(bare(0x01ed, 0xaa01), 0x01ed, 0xaa01, (m) => decodeWorldClocks(m.payload));
export const querySupportWorldClockCount = () => query(bare(0x01ed, 0xaa02), 0x01ed, 0xaa02, byte5);

// ---- Pairing and BT3 (spec 4.2, 4.4) ----

export const requestDevicePairing = (): Command<void> =>
  ack(short(0x01, 0xe7, 0xab, 0x02, 0x01, 0x01), 0x01e7, 0xab02);

export const ACCOUNT_STATUS = { same: 0, different: 1, none: 2 } as const;

export const setHonorAccount = (userId: string): Command<number> => {
  const value = ascii(userId);
  if (value.length === 0) throw new WatchParameterError("empty user id");
  return query(short(0x01, 0xe7, 0xab, 0x01, value.length, value), 0x01e7, 0xab01, byte5);
};

export interface Bt3State {
  switchOn: boolean;
  paired: boolean;
  connected: boolean;
  /** Classic address as received, uppercased. */
  address?: string;
  name?: string;
}

export function decodeBt3State(payload: Uint8Array): Bt3State {
  const state: Bt3State = {
    switchOn: payload[1] === 1,
    paired: payload[2] === 1,
    connected: payload[3] === 1,
  };
  if (payload.length >= 10) {
    state.address = Array.from(payload.subarray(4, 10), (b) => b.toString(16).padStart(2, "0"))
      .join(":")
      .toUpperCase();
  }
  if (payload.length >= 30) state.name = decodeAscii(payload.subarray(10, 30));
  return state;
}

export const queryDeviceBt3State = () =>
  query(bare(0x01eb, 0xaa01), 0x01eb, 0xaa01, (m) => decodeBt3State(m.payload));
export const openDeviceBt3 = (on: boolean) => setByte(0x01eb, 0xab02, bool(on));

// ---- Runtime log (spec 5a.9, 5c.9) ----

export const downloadRuntimeLog = (): Command<Uint8Array> => ({
  ...query(bare(0x01d1, 0xaa04), 0x01d1, 0xaa04, (m: InboundMessage) => m.payload),
  timeoutMs: 10000,
});
