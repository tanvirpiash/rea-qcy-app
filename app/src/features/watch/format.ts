/** Display text and pure rules for the control centre. No React Native imports, so it is testable. */

import { type WeekStart, weekOrder } from "../../health/calendar";
import { type Alarm, WEEK_CYCLE } from "../../protocols/watch/commands/alarms";

export type CallMode = "off" | "reminder" | "bluetooth";

/** Bluetooth calls switch on the watch itself, so going to or from that mode needs it live. */
export function lockedCallModes(mode: CallMode, online: boolean): CallMode[] {
  if (online) return [];
  return mode === "bluetooth" ? ["off", "reminder"] : ["bluetooth"];
}

export const pad2 = (n: number) => String(n).padStart(2, "0");

export const clockText = (hour: number, minute: number, is24h: boolean): string => {
  if (is24h) return `${pad2(hour)}:${pad2(minute)}`;
  return `${hour % 12 || 12}:${pad2(minute)} ${hour < 12 ? "AM" : "PM"}`;
};

export const minuteText = (minute: number, is24h: boolean): string =>
  clockText(Math.floor(minute / 60) % 24, minute % 60, is24h);

/** Indexed like `Date.getDay`. */
const DAYS = [
  { bit: WEEK_CYCLE.sun, short: "S", name: "Sun" },
  { bit: WEEK_CYCLE.mon, short: "M", name: "Mon" },
  { bit: WEEK_CYCLE.tue, short: "T", name: "Tue" },
  { bit: WEEK_CYCLE.wed, short: "W", name: "Wed" },
  { bit: WEEK_CYCLE.thu, short: "T", name: "Thu" },
  { bit: WEEK_CYCLE.fri, short: "F", name: "Fri" },
  { bit: WEEK_CYCLE.sat, short: "S", name: "Sat" },
] as const;

/** The order shown on screen. The bits are the watch's and do not move. */
export const weekDays = (weekStart: WeekStart) => weekOrder(weekStart).map((day) => DAYS[day]!);

export function repeatText(cycle: number, weekStart: WeekStart): string {
  if (cycle === WEEK_CYCLE.once) return "Once";
  if (cycle === WEEK_CYCLE.everyday) return "Every day";
  if (cycle === WEEK_CYCLE.workdays) return "Weekdays";
  return weekDays(weekStart)
    .filter((d) => cycle & d.bit)
    .map((d) => d.name)
    .join(", ");
}

/** Slot for a new alarm: the watch has five, 1..5, and a freed one is reused. Null when full. */
export function freeSlot(alarms: readonly Alarm[], slots: number): number | null {
  for (let index = 1; index <= slots; index++) {
    if (!alarms.some((a) => a.index === index)) return index;
  }
  return null;
}

export const upsertAlarm = (alarms: readonly Alarm[], alarm: Alarm): Alarm[] =>
  [...alarms.filter((a) => a.index !== alarm.index), alarm].sort((a, b) => a.index - b.index);

export const removeAlarm = (alarms: readonly Alarm[], index: number): Alarm[] =>
  alarms.filter((a) => a.index !== index);

/** An unused slot comes back from the watch as an all-zero, disabled, unnamed entry. */
export const realAlarms = (alarms: readonly Alarm[]): Alarm[] =>
  alarms.filter((a) => a.enable || a.hour !== 0 || a.minute !== 0 || a.cycle !== 0 || !!a.name);

/** How long ago a sync was, short enough for a tile: "Just now", "5 min ago", "Never". */
export function syncAgeText(at: number | null, now: number): string {
  if (at === null) return "Never";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export function lastSyncText(at: number | null, now: number): string {
  if (at === null) return "Not synced yet";
  const age = syncAgeText(at, now);
  return `Synced ${age === "Just now" ? "just now" : age}`;
}

/** Keeps the digits and a leading +. */
export const cleanPhone = (phone: string): string => phone.replace(/[^\d+]/g, "");
