/** Static S7 capabilities (spec 8) and runtime function-list decoding (spec 2.5, 8.5). */

import { readU16be } from "../../lib/bytes";
import { readBe } from "./codec";
import { DEFAULT_MAX_PACKET } from "./constants";

/**
 * What the vendor app offers on S7, from section 8. Every app gate is a constant, so this does
 * not depend on the watch. False means "the vendor app does not offer it", not "firmware lacks it".
 * Limits come from docs/re/captured/products-two-devices.json where a real value exists.
 */
export const S7_CAPABILITIES = {
  modelId: 47860,
  isS7: true,
  isUserIdRestartDevice: true,
  lcdFullType: 1,

  heartRateSwitch: true,
  heartRateTime: false,
  heartRateAlert: true,
  heartRateMinAlert: true,
  heartSportWarn: false,
  oxygen: true,
  oxygenTest: false,
  oxygenSwitch: true,
  oxygenTime: false,
  moodPressure: true,
  moodPressureTest: false,
  moodPressureSwitch: true,
  moodPressureTime: false,
  moodPressureFatigue: false,
  /** Stress is the only real metric on S7. */
  mood: false,
  breathe: false,
  breathRate: false,
  bloodPressure: false,
  sedentaryReminder: true,
  contacts: true,
  sosContacts: true,
  customSmsReply: true,
  bt3: true,
  callReminder: true,
  multipleSports: true,
  musicControl: true,
  queryLanguage: true,
  /** Find-phone is still sent, this only hides a legacy row. */
  bandFindPhoneRow: false,
  bandQuickSwitch: false,
  sports110Modes: false,
  todayWeatherForecast: false,
  upToStandard: false,
  accountIdBind: true,
  newParameterSettings: true,
  readWatchInfo: false,
  readRateSetting: false,
  readSitSetting: false,
  readTimeSystem: false,
  readOxygenSetting: true,
  readBreatheSetting: false,
  /** Not on S7 at all, there is nothing to send: password, menu order, schedule, drink, reboot. */
  password: false,
  menuOrdering: false,
  schedule: false,
  drinkReminder: false,
  reboot: false,

  limits: {
    alarmSlots: 5,
    alarmNameLength: 6,
    contacts: 100,
    sosContacts: 1,
    smsReplies: 5,
    /** App policy before an install deletes one, not a watch limit. */
    userFaces: 2,
  },
  screenOnSeconds: [5, 10, 15],
  sedentaryIntervalMinutes: [60],
  stressIntervalMinutes: [10, 30, 60, 120, 180, 240, 360, 480],
  /**
   * Automatic SpO2, stress and heart-rate intervals the app offers. The set commands carry one byte,
   * so the vendor's longer stress choices cannot be sent; the watch itself reports 10.
   */
  measureIntervalMinutes: [10, 30, 60, 120, 180, 240],
  /** Low SpO2 alert thresholds the SDK documents (spec 6a.8). */
  oxygenAlertPercents: [75, 80, 85, 90],
  /** Sports with a GPS track on the app side. */
  gpsSports: [1, 2, 8, 35, 36],
  /** Sports the SDK fetches a GPS track for during sync. */
  syncGpsSports: [1, 2, 9, 35],
  swimSports: [4, 141, 207, 208, 209, 210],
  defaults: {
    heartRateMax: 160,
    heartRateMin: 60,
    stepGoal: 8000,
    calorieGoal: 300,
    stressInterval: 10,
    screenShape: 1,
  },
} as const;

export interface FunctionLists {
  /** Index 1..13; index 0 is unused. Lists are 24-bit, list 7 is 16-bit. */
  lists: number[];
  /** Big-endian bytes 0..1 of 34F1, the watch's max write length. */
  phoneMtu: number;
  /** False when a read was not the 20 bytes the SDK requires. */
  complete: boolean;
}

/** Spec 2.5. Bytes were read in the same order on both characteristics. */
export function parseFunctionLists(cap35: Uint8Array, cmd34: Uint8Array): FunctionLists {
  const lists = Array.from({ length: 14 }, () => 0);
  if (cap35.length === 20) {
    lists[7] = readU16be(cap35, 0);
    for (let i = 0; i < 6; i++) lists[6 - i] = readBe(cap35, 2 + i * 3, 3);
  }
  if (cmd34.length === 20) {
    for (let i = 0; i < 6; i++) lists[13 - i] = readBe(cmd34, 2 + i * 3, 3);
  }
  return {
    lists,
    phoneMtu: cmd34.length >= 2 ? readU16be(cmd34, 0) : DEFAULT_MAX_PACKET,
    complete: cap35.length === 20 && cmd34.length === 20,
  };
}

export const hasFunction = (lists: number[], list: number, mask: number): boolean =>
  ((lists[list] ?? 0) & mask) === mask;

/** Spec 2.4: the watch value clamped by the negotiated MTU. */
export function effectiveMaxPacket(phoneMtu: number, negotiatedMtu: number): number {
  const limit = negotiatedMtu - 3;
  const value = phoneMtu > 0 && phoneMtu < limit ? phoneMtu : limit;
  return Math.max(DEFAULT_MAX_PACKET, value);
}

/** Bit order for lists 1 then 2, spec 8.5. The best runtime capability source. */
const SERVICE_BITS = [
  "ACCOUNT",
  "ALARM",
  "APPLICATION",
  "CALL",
  "COMMON_FILE",
  "CONTACT_PERSON",
  "DEVICE_MANAGE",
  "ECG",
  "EPHEMERIS",
  "ESIM",
  "FILE_MANAGER",
  "FILE_UPLOAD",
  "FITNESS",
  "FONT",
  "HEART_RATE",
  "HONOR_ACCOUNT",
  "HTTP_PROXY",
  "LOCATION",
  "LOST",
  "MAINTENANCE",
  "MENSTRUAL",
  "MID_WARE",
  "MUSIC",
  "NOTIFICATION",
  "OTA",
  "P2P",
  "PHD_KIT",
  "SLEEP_APNEA",
  "SOCKET_NETWORK",
  "STRESS",
  "SYNERGY",
  "THIRD_PARTY_APPLICATION_SERVICE",
  "VOICE_ASSISTANT",
  "WATCH_FACE",
  "WEAR_ENGINE_MESSAGE",
  "WEATHER",
  "WEB_SOCKET_PROXY",
  "WORKOUT",
] as const;

export function supportedServices(lists: number[]): string[] {
  return SERVICE_BITS.filter((_, n) => {
    const word = n < 24 ? lists[1] : lists[2];
    return (((word ?? 0) >> (n < 24 ? n : n - 24)) & 1) === 1;
  });
}

/** The named function bits with a known list (spec 8.5). */
export const NAMED_FUNCTION_BITS = [
  { name: "IS_SUPPORT_HID_SERVICE", list: 2, mask: 0x4000 },
  { name: "IS_SUPPORT_WORLD_CLOCK", list: 2, mask: 0x8000 },
  { name: "IS_SUPPORT_LANGUAGE_PACK", list: 2, mask: 0x10000 },
  { name: "IS_SUPPORT_HEALTH_DATA_EXPANSION", list: 2, mask: 0x20000 },
  { name: "IS_SUPPORT_BLOOD_PRESSURE", list: 2, mask: 0x40000 },
  { name: "IS_SUPPORT_EMOTIONAL", list: 2, mask: 0x80000 },
  { name: "IS_SUPPORT_SM_GAME", list: 2, mask: 0x100000 },
  { name: "IS_SUPPORT_CHAT_GPT", list: 2, mask: 0x200000 },
  { name: "IS_SUPPORT_TWO_WAY_SETTINGS", list: 2, mask: 0x400000 },
  { name: "IS_PLATFORM_JLAC701", list: 7, mask: 0x4000 },
  { name: "IS_PLATFORM_JXATS3085L", list: 7, mask: 0x8000 },
  { name: "IS_PLATFORM_JXATS3085S", list: 13, mask: 0x10000 },
  { name: "IS_SUPPORT_EPHEMERIS_SERVICE", list: 1, mask: 0x100 },
] as const;
