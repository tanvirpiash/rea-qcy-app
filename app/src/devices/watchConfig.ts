/**
 * Watch configuration, kept in step in both directions. Each item maps local state to the command
 * that applies it, and `reconcile` sends only what differs from what the watch last accepted. The
 * same path serves a new connection, a settings change made while connected and a change made
 * offline, so screens just update a store.
 *
 * The watch can change settings too. `read` items are read at each session (`readWatchConfig`) and
 * pushed changes arrive through `subscribeWatchSettings`; both update the store and the applied
 * map together, so a value that came from the watch is never sent back. On the first session after
 * a bind nothing has been applied yet, so the watch's values win over the product defaults.
 */

import {
  DATE_FORMAT,
  LENGTH_UNIT,
  TEMPERATURE_UNIT,
  TIME_FORMAT,
  type ActivityRemind,
  type DoNotDisturb,
  type RemindConfig,
  S7_CAPABILITIES,
  type WatchClient,
  WatchTimeoutError,
} from "../protocols/watch";
import { toWatchProfile, type UserProfileState } from "../store/profileModel";
import { type AppSettings, isWeekDays } from "../store/settingsModel";

export interface DesiredInputs {
  settings: AppSettings;
  profile: UserProfileState;
  currentYear: number;
}

interface ConfigItem<T> {
  name: string;
  value(input: DesiredInputs): T;
  apply(client: WatchClient, value: T): Promise<unknown>;
  /** The watch's current value as settings. Absent where the protocol has no read. */
  read?(client: WatchClient): Promise<Partial<AppSettings>>;
}

const item = <T>(config: ConfigItem<T>): ConfigItem<unknown> => config as ConfigItem<unknown>;

const split = (minute: number) => ({ hour: Math.floor(minute / 60), minute: minute % 60 });

const ALL_DAY_END = 1439;

/** A watch that has never stored a limit reports 0. */
const plausibleHeartRate = (limit: number) => limit >= 30 && limit <= 240;

const fromHeartRateRemind = (
  switchKey: "alertHighHeartRate" | "alertLowHeartRate",
  limitKey: "maxHeart" | "minHeart",
  r: RemindConfig,
): Partial<AppSettings> => ({
  [switchKey]: r.enable,
  ...(plausibleHeartRate(r.limit) ? { [limitKey]: r.limit } : {}),
});

/** Only the documented thresholds are adopted: anything else is a watch that never stored one. */
const fromOxygenRemind = (r: RemindConfig): Partial<AppSettings> => ({
  oxygenLowAlert: r.enable,
  ...((S7_CAPABILITIES.oxygenAlertPercents as readonly number[]).includes(r.limit)
    ? { oxygenLowLimit: r.limit }
    : {}),
});

const positive = <K extends keyof AppSettings>(key: K, value: number): Partial<AppSettings> =>
  value > 0 ? ({ [key]: value } as Partial<AppSettings>) : {};

function fromActivityRemind(r: ActivityRemind): Partial<AppSettings> {
  const start = r.fromHour * 60 + r.fromMinute;
  const end = r.toHour * 60 + r.toMinute;
  return {
    sedentaryOpen: r.enable,
    ...positive("sedentaryDuration", r.intervalMinutes),
    ...(isWeekDays(r.cycle) ? { sedentaryDays: r.cycle } : {}),
    // 00:00 to 00:00 is the empty reply of a watch with no schedule.
    ...(start === 0 && end === 0 ? {} : { sedentaryStartMinute: start, sedentaryEndMinute: end }),
  };
}

/**
 * All day is the watch's own Do not disturb toggle as well as ours. While it is on, a window of
 * the whole day or of nothing is not a schedule, so the saved one is kept for when it ends.
 */
function fromDoNotDisturb(d: DoNotDisturb): Partial<AppSettings> {
  const start = d.fromHour * 60 + d.fromMinute;
  const end = d.toHour * 60 + d.toMinute;
  const noSchedule = start === 0 && (end === 0 || end === ALL_DAY_END);
  if (d.allDay && noSchedule) return { disturbAllDay: true };
  return {
    disturbAllDay: d.allDay,
    disturbOpen: d.timing,
    disturbStartMinute: start,
    disturbEndMinute: end,
  };
}

export const WATCH_CONFIG: ConfigItem<unknown>[] = [
  item({
    name: "profile",
    value: ({ profile, currentYear }) => toWatchProfile(profile, currentYear),
    apply: (c, v) => c.setUserPhysicalInfo(v),
  }),
  item({
    name: "goals",
    value: ({ settings: s }) => ({
      motionType: 1,
      goalType: 1,
      steps: s.stepTask,
      calories: s.calTask,
      distance: Math.trunc(s.distanceTarget * 1000),
      duration: 3600,
    }),
    apply: (c, v) => c.setMotionGoal(v),
  }),
  item({
    name: "lengthUnit",
    value: ({ settings: s }) =>
      s.units === "imperial" ? LENGTH_UNIT.imperial : LENGTH_UNIT.metric,
    apply: (c, v) => c.setLengthUnits(v),
  }),
  item({
    name: "temperatureUnit",
    value: ({ settings: s }) =>
      s.fahrenheit ? TEMPERATURE_UNIT.fahrenheit : TEMPERATURE_UNIT.celsius,
    apply: (c, v) => c.setTemperatureUnit(v),
  }),
  item({
    name: "timeFormat",
    value: ({ settings: s }) => ({
      time: s.clock24h ? TIME_FORMAT.hour24 : TIME_FORMAT.hour12,
      date: DATE_FORMAT[s.dateFormat],
    }),
    apply: (c, v) => c.setTimeDisplay(v.time, v.date),
  }),
  item({
    name: "continuousHeartRate",
    value: ({ settings: s }) => s.autoRateCheck,
    apply: (c, v) => c.setContinuousHeartRate(v),
    read: async (c) => ({ autoRateCheck: await c.queryContinuousHeartRate() }),
  }),
  item({
    name: "heartRateInterval",
    // The command also carries the auto switch, so it only goes out while that is on. Unverified
    // on S7: the vendor hides the setting, and only a read-back proves the watch kept it.
    value: ({ settings: s }) => ({ on: s.autoRateCheck, interval: s.heartRateInterval }),
    apply: async (c, v) => {
      if (v.on) await c.setHeartRateInterval(true, v.interval);
    },
    read: async (c) => positive("heartRateInterval", await c.queryHeartRateInterval()),
  }),
  item({
    name: "highHeartRateAlert",
    value: ({ settings: s }) => ({ enable: s.alertHighHeartRate, limit: s.maxHeart }),
    apply: (c, v) => c.setHighestRemind(v),
    read: async (c) =>
      fromHeartRateRemind("alertHighHeartRate", "maxHeart", await c.queryHighestRemind()),
  }),
  item({
    name: "lowHeartRateAlert",
    value: ({ settings: s }) => ({ enable: s.alertLowHeartRate, limit: s.minHeart }),
    apply: (c, v) => c.setLowestRemind(v),
    read: async (c) =>
      fromHeartRateRemind("alertLowHeartRate", "minHeart", await c.queryLowestRemind()),
  }),
  item({
    name: "oxygen",
    value: ({ settings: s }) => ({ on: s.oxygenOpen, interval: s.oxygenInterval }),
    apply: async (c, v) => {
      await c.setContinuousBloodOxygen(v.on);
      if (v.on) await c.setAutoOxygenInterval(v.interval);
    },
    read: async (c) => ({
      oxygenOpen: await c.queryContinuousBloodOxygen(),
      ...positive("oxygenInterval", await c.queryAutoOxygenInterval()),
    }),
  }),
  item({
    name: "oxygenLowAlert",
    // Unverified on S7: no vendor app sends it, and whether 0 turns it off is untested.
    value: ({ settings: s }) => ({ enable: s.oxygenLowAlert, limit: s.oxygenLowLimit }),
    apply: (c, v) => c.setBloodOxygenLowestRemind(v),
    read: async (c) => fromOxygenRemind(await c.queryBloodOxygenLowestRemind()),
  }),
  item({
    name: "stress",
    value: ({ settings: s }) => ({ on: s.moodPressureOpen, interval: s.moodPressureInterval }),
    apply: (c, v) => c.setStressMonitoring(v.on, v.interval),
    read: async (c) => ({
      moodPressureOpen: await c.queryAutoStress(),
      ...positive("moodPressureInterval", await c.queryAutoStressInterval()),
    }),
  }),
  item({
    name: "sleepTracking",
    // Read through the default configuration, the only place the watch reports it. The Active GT
    // came with it off (2026-11-04), and the vendor never sends it.
    value: ({ settings: s }) => s.sleepTracking,
    apply: (c, v) => c.setSciSleep(v),
    read: async (c) => ({ sleepTracking: (await c.getDefaultConfiguration()).sciSleep }),
  }),
  item({
    name: "sedentary",
    value: ({ settings: s }) => {
      const from = split(s.sedentaryStartMinute);
      const to = split(s.sedentaryEndMinute);
      return {
        enable: s.sedentaryOpen,
        intervalMinutes: s.sedentaryDuration,
        fromHour: from.hour,
        fromMinute: from.minute,
        toHour: to.hour,
        toMinute: to.minute,
        cycle: s.sedentaryDays,
      };
    },
    apply: (c, v) => c.setActivityRemind(v),
    read: async (c) => fromActivityRemind(await c.getActivityRemind()),
  }),
  item({
    name: "doNotDisturb",
    value: ({ settings: s }) => {
      const from = split(s.disturbStartMinute);
      const to = split(s.disturbEndMinute);
      return {
        allDay: s.disturbAllDay,
        timing: s.disturbOpen,
        fromHour: from.hour,
        fromMinute: from.minute,
        toHour: to.hour,
        toMinute: to.minute,
        closeVibration: true,
        closeMessageRemind: true,
      };
    },
    apply: (c, v) => c.setDoNotDisturb(v),
    read: async (c) => fromDoNotDisturb(await c.queryDoNotDisturb()),
  }),
  item({
    name: "raiseToWake",
    value: ({ settings: s }) => s.handBrightScreen,
    apply: (c, v) => c.setScreenAutoLight(v),
    read: async (c) => ({ handBrightScreen: await c.getScreenAutoLightState() }),
  }),
  item({
    name: "screenOnSeconds",
    value: ({ settings: s }) => s.offScreenTime,
    // 0 means never read: there is nothing to send yet.
    apply: async (c, v) => {
      if (v > 0) await c.setScreenOnDuration(v);
    },
    read: async (c) => positive("offScreenTime", await c.queryScreenOnDuration()),
  }),
  item({
    name: "findPhone",
    value: ({ settings: s }) => s.findPhoneSwitch,
    apply: (c, v) => c.sendFindPhoneSwitchStatus(v),
  }),
  item({
    name: "smsQuickReply",
    value: ({ settings: s }) => s.quickReplyEnabled,
    apply: (c, v) => c.setSmsReplyEnable(v),
  }),
];

/** What the watch last accepted, item name to JSON of the value. */
export type AppliedConfig = Record<string, string>;

/**
 * Sends each changed item once. A failed item stays unapplied, so the next run retries it, and
 * does not block the others. Returns the new applied map.
 */
export async function reconcile(
  client: WatchClient,
  input: DesiredInputs,
  applied: AppliedConfig,
  onError: (name: string, error: unknown) => void,
): Promise<AppliedConfig> {
  const next = { ...applied };
  for (const { name, value, apply } of WATCH_CONFIG) {
    const desired = value(input);
    const encoded = JSON.stringify(desired);
    if (next[name] === encoded) continue;
    try {
      await apply(client, desired);
      next[name] = encoded;
    } catch (error) {
      onError(name, error);
    }
  }
  return next;
}

/** Applied map after the watch reported `changes`. Call before the store takes them. */
export function adoptWatchValues(
  input: DesiredInputs,
  changes: Partial<AppSettings>,
  applied: AppliedConfig,
): AppliedConfig {
  const next = { ...applied };
  const merged = { ...input, settings: { ...input.settings, ...changes } };
  for (const { name, value } of WATCH_CONFIG) {
    const before = JSON.stringify(value(input));
    const after = JSON.stringify(value(merged));
    if (before === after) continue;
    // Otherwise a phone change to the same item is still unsent: reconcile sends the merged value.
    if (next[name] === undefined || next[name] === before) next[name] = after;
  }
  return next;
}

export interface WatchReadback {
  /** For the settings store. Empty when the watch agrees. */
  changes: Partial<AppSettings>;
  applied: AppliedConfig;
  /** Changed on both sides since the last session. The phone's change goes out. */
  conflicts: string[];
  /** Timed out: the firmware does not answer this read, so it is skipped from now on. */
  unanswered: string[];
}

/**
 * Reads every setting the watch can report. The first session adopts them all. Later ones adopt a
 * value changed on the watch while the app was away, unless the same item also has a phone change
 * waiting. A read that fails counts as in step, so a value the phone has never had from the watch
 * is not pushed over it: the setting goes out when the user next changes it.
 */
export async function readWatchConfig(
  client: WatchClient,
  input: DesiredInputs,
  applied: AppliedConfig,
  skip: ReadonlySet<string>,
  onError: (name: string, error: unknown) => void,
): Promise<WatchReadback> {
  const next = { ...applied };
  const changes: Partial<AppSettings> = {};
  const conflicts: string[] = [];
  const unanswered: string[] = [];
  for (const { name, value, read } of WATCH_CONFIG) {
    if (!read) continue;
    const local = JSON.stringify(value(input));
    let reported: Partial<AppSettings> | null = null;
    if (!skip.has(name)) {
      try {
        reported = await read(client);
      } catch (error) {
        onError(name, error);
        if (error instanceof WatchTimeoutError) unanswered.push(name);
      }
    }
    if (!reported) {
      next[name] ??= local;
      continue;
    }
    const watch = JSON.stringify(value({ ...input, settings: { ...input.settings, ...reported } }));
    const base = next[name];
    if (base !== undefined && base !== local) {
      if (watch !== base && watch !== local) conflicts.push(name);
      continue;
    }
    next[name] = watch;
    if (watch !== local) Object.assign(changes, reported);
  }
  return { changes, applied: next, conflicts, unanswered };
}

/** Changes made on the watch itself, as they happen. */
export function subscribeWatchSettings(
  client: WatchClient,
  adopt: (changes: Partial<AppSettings>) => void,
): void {
  client.on("screenAutoLight", ({ on }) => adopt({ handBrightScreen: on }));
  client.on("deviceScreenOnDuration", ({ seconds }) => adopt(positive("offScreenTime", seconds)));
  client.on("continuousHeartRate", ({ enable }) => adopt({ autoRateCheck: enable }));
  client.on("heartRateInterval", ({ minutes }) => adopt(positive("heartRateInterval", minutes)));
  client.on("heartRateHighestRemind", (r) =>
    adopt(fromHeartRateRemind("alertHighHeartRate", "maxHeart", r)),
  );
  client.on("heartRateLowestRemind", (r) =>
    adopt(fromHeartRateRemind("alertLowHeartRate", "minHeart", r)),
  );
  client.on("bloodOxygenLowestRemind", (r) => adopt(fromOxygenRemind(r)));
  client.on("continuousBloodOxygen", ({ enable }) => adopt({ oxygenOpen: enable }));
  client.on("oxygenInterval", ({ minutes }) => adopt(positive("oxygenInterval", minutes)));
  client.on("autoStressSwitch", ({ enable }) => adopt({ moodPressureOpen: enable }));
  client.on("stressInterval", ({ minutes }) => adopt(positive("moodPressureInterval", minutes)));
  client.on("activityRemind", (remind) => adopt(fromActivityRemind(remind)));
  client.on("doNotDisturb", (dnd) => adopt(fromDoNotDisturb(dnd)));
}
