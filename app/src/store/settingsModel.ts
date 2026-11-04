import { PRODUCTS } from "../data/products";
import { S7_CAPABILITIES } from "../protocols/watch/capabilities";
import { DEFAULT_WEEK_START, WEEK_STARTS, type WeekStart } from "../health/calendar";

const d = PRODUCTS.watch;

export const TODAY_CARDS = [
  "rings",
  "watchStatus",
  "budsControl",
  "heart",
  "sleep",
  "spo2",
  "stress",
  "cycle",
  "weather",
] as const;

export type TodayCard = (typeof TODAY_CARDS)[number];

/** How the watch writes dates. The names are the watch's `DATE_FORMAT` keys. */
export const DATE_FORMATS = ["yyyyMmDd", "ddMmYyyy", "mmDdYyyy", "mmDdE"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/** A place picked in the city search. The only location the app ever knows. */
export interface WeatherPlace {
  name: string;
  /** First-level region, such as a state. Empty when the search gave none. */
  region: string;
  country: string;
  latitude: number;
  longitude: number;
}

/**
 * App and watch settings, defaults from the real product entry. Change them with
 * `useSettingsStore().update`: DeviceManager reconciles the watch from this store, on change and
 * on every new session, so no screen sends a settings command itself.
 */
export interface AppSettings {
  /** Stable decimal id sent to the watch. Never changes once set. */
  watchUserId: string | null;

  stepTask: number;
  calTask: number;
  /** km. */
  distanceTarget: number;
  stepTaskSwitch: boolean;
  calTaskSwitch: boolean;
  distanceTargetSwitch: boolean;

  units: "metric" | "imperial";
  clock24h: boolean;
  dateFormat: DateFormat;
  fahrenheit: boolean;

  autoRateCheck: boolean;
  /** Minutes between automatic heart-rate readings. */
  heartRateInterval: number;
  /** The high and low alerts are separate on the watch: a low alert alone suits the night. */
  alertHighHeartRate: boolean;
  alertLowHeartRate: boolean;
  maxHeart: number;
  minHeart: number;
  oxygenOpen: boolean;
  oxygenInterval: number;
  oxygenLowAlert: boolean;
  /** Percent, one of `S7_CAPABILITIES.oxygenAlertPercents`. */
  oxygenLowLimit: number;
  oxygenStartMinute: number;
  oxygenEndMinute: number;
  moodPressureOpen: boolean;
  moodPressureInterval: number;
  moodPressureStartMinute: number;
  moodPressureEndMinute: number;

  sedentaryOpen: boolean;
  sedentaryDuration: number;
  sedentaryStartMinute: number;
  sedentaryEndMinute: number;
  /** Week bits as the watch stores them (Sun 0x01 .. Sat 0x40). Never 0. */
  sedentaryDays: number;

  /** Do not disturb now, until turned off. Overrides the schedule, which is kept for after. */
  disturbAllDay: boolean;
  disturbOpen: boolean;
  disturbStartMinute: number;
  disturbEndMinute: number;

  handBrightScreen: boolean;
  offScreenTime: number;
  findPhoneSwitch: boolean;
  /**
   * The watch alerts when it loses the phone. Null until chosen: the watch cannot report it and
   * the vendor never sends it, so nothing goes out before the owner decides.
   */
  disconnectRemind: boolean | null;
  /** Classic address for Bluetooth calls, from the watch. Unpaired on unbind. */
  watchClassicMac: string | null;

  /** Master switch for app notifications. */
  notifyMessageSwitch: boolean;
  /** Forward apps outside the list. */
  notifyOthers: boolean;
  callRemind: boolean;
  smsRemind: boolean;
  callDelayEnabled: boolean;
  /** Seconds, 3..30. */
  callDelaySeconds: number;
  quickReplyEnabled: boolean;

  /** Null until chosen: no weather is shown or sent to the watch without it. */
  weatherPlace: WeatherPlace | null;
  autoStart: boolean;
  appearance: "system" | "light" | "dark";
  /** First day of every week the app shows. Display and grouping only: never sent to the watch. */
  weekStart: WeekStart;

  /** Buds, persisted for the protocol client. */
  budsBaseMasterGainDb: number | null;
  /** Debug toggle for the first hardware run, buds-layer.md. */
  budsAuthOnTimeout: boolean;

  /** Today dashboard order. Cards left out are hidden. */
  todayCards: TodayCard[];
  /** One-time guides already shown. */
  seenGuides: string[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  watchUserId: null,
  stepTask: d.stepTask,
  calTask: d.calTask,
  distanceTarget: d.distanceTarget,
  stepTaskSwitch: d.stepTaskSwitch,
  calTaskSwitch: d.calTaskSwitch,
  distanceTargetSwitch: d.distanceTargetSwitch,
  units: "metric",
  clock24h: true,
  dateFormat: "yyyyMmDd",
  fahrenheit: d.fahrenheit === 1,
  autoRateCheck: d.autoRateCheck,
  heartRateInterval: 10,
  alertHighHeartRate: d.alertHeartRateOn,
  alertLowHeartRate: d.alertHeartRateOn,
  maxHeart: d.maxHeart,
  minHeart: d.minHeart,
  oxygenOpen: d.oxygenOpen,
  oxygenInterval: d.oxygenInterval,
  oxygenLowAlert: false,
  oxygenLowLimit: 90,
  oxygenStartMinute: d.oxygenStartMinute,
  oxygenEndMinute: d.oxygenEndMinute,
  moodPressureOpen: d.moodPressureOpen,
  moodPressureInterval: d.moodPressureInterval,
  moodPressureStartMinute: d.moodPressureStartMinute,
  moodPressureEndMinute: d.moodPressureEndMinute,
  sedentaryOpen: d.sedentaryOpen,
  sedentaryDuration: d.sedentaryDurationl,
  sedentaryStartMinute: d.sedentaryStartMinute,
  sedentaryEndMinute: d.sedentaryEndMinute,
  sedentaryDays: 127,
  disturbAllDay: false,
  disturbOpen: d.disturbOpen,
  disturbStartMinute: d.disturbStartMinute,
  disturbEndMinute: d.disturbEndMinute,
  handBrightScreen: d.handBrightScreenSwitchOpen,
  offScreenTime: 0,
  findPhoneSwitch: d.watchFindPhoneOpen,
  disconnectRemind: null,
  watchClassicMac: null,
  notifyMessageSwitch: false,
  notifyOthers: false,
  callRemind: true,
  smsRemind: true,
  callDelayEnabled: false,
  callDelaySeconds: 3,
  quickReplyEnabled: false,
  weatherPlace: null,
  autoStart: true,
  appearance: "system",
  weekStart: DEFAULT_WEEK_START,
  budsBaseMasterGainDb: null,
  budsAuthOnTimeout: false,
  todayCards: [...TODAY_CARDS],
  seenGuides: [],
};

const NULLABLE: ReadonlySet<keyof AppSettings> = new Set<keyof AppSettings>([
  "watchUserId",
  "watchClassicMac",
  "disconnectRemind",
  "weatherPlace",
  "budsBaseMasterGainDb",
]);

const NULLABLE_TYPE: Partial<Record<keyof AppSettings, string>> = {
  watchUserId: "string",
  watchClassicMac: "string",
  disconnectRemind: "boolean",
  budsBaseMasterGainDb: "number",
};

const ONE_OF: Partial<Record<keyof AppSettings, readonly unknown[]>> = {
  units: ["metric", "imperial"],
  dateFormat: DATE_FORMATS,
  oxygenLowLimit: S7_CAPABILITIES.oxygenAlertPercents,
  appearance: ["system", "light", "dark"],
  weekStart: WEEK_STARTS,
};

const isPlace = (value: unknown): value is WeatherPlace => {
  const place = value as Partial<WeatherPlace> | null;
  return (
    typeof place === "object" &&
    place !== null &&
    typeof place.name === "string" &&
    Number.isFinite(place.latitude) &&
    Number.isFinite(place.longitude)
  );
};

/** At least one day, and nothing but day bits. */
export const isWeekDays = (bits: number) => Number.isInteger(bits) && bits >= 1 && bits <= 0x7f;

function keeps(key: keyof AppSettings, value: unknown): boolean {
  if (value === null) return NULLABLE.has(key);
  if (key === "weatherPlace") return isPlace(value);
  const expected = NULLABLE_TYPE[key] ?? typeof DEFAULT_SETTINGS[key];
  if (typeof value !== expected) return false;
  if (typeof value === "number" && !Number.isFinite(value)) return false;
  if (key === "sedentaryDays") return isWeekDays(value as number);
  return ONE_OF[key]?.includes(value) ?? true;
}

/**
 * The saved fields worth keeping: an update may have renamed, removed or retyped any of them, and
 * a bad value must fall back to the default rather than reach a screen or the watch.
 */
export function sanitizeSettings(stored: unknown): Partial<AppSettings> {
  const source = (typeof stored === "object" && stored !== null ? stored : {}) as Record<
    string,
    unknown
  >;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]) {
    const value = source[key];
    if (value === undefined) continue;
    if (key === "todayCards") {
      if (Array.isArray(value)) {
        out[key] = [...new Set(value)].filter((card) => TODAY_CARDS.includes(card as TodayCard));
      }
    } else if (key === "seenGuides") {
      if (Array.isArray(value)) out[key] = value.filter((guide) => typeof guide === "string");
    } else if (keeps(key, value)) {
      out[key] = value;
    }
  }
  return out as Partial<AppSettings>;
}

/** Settings that do not concern the watch, so changing them must not wake reconcile. */
const APP_ONLY_SETTINGS: ReadonlySet<keyof AppSettings> = new Set<keyof AppSettings>([
  "appearance",
  "autoStart",
  "budsAuthOnTimeout",
  "budsBaseMasterGainDb",
  "seenGuides",
  "todayCards",
  "weatherPlace",
  "weekStart",
]);

const NOTIFICATION_FILTER_SETTINGS: readonly (keyof AppSettings)[] = [
  "notifyMessageSwitch",
  "notifyOthers",
];

/** What a store change means for the devices. Compared by identity, which `update` preserves. */
export function settingsImpact(next: AppSettings, previous: AppSettings) {
  const keys = (Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]).filter(
    (key) => next[key] !== previous[key],
  );
  return {
    watch: keys.some((key) => !APP_ONLY_SETTINGS.has(key)),
    notificationFilter: NOTIFICATION_FILTER_SETTINGS.some((key) => keys.includes(key)),
    weatherPlace: keys.includes("weatherPlace"),
  };
}
