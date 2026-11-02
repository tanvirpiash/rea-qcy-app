/** When alarms may change. No React Native imports, so it is tested. */

import type { Alarm } from "../../protocols/watch/commands/alarms";
import { freeSlot, upsertAlarm } from "./format";

export type AlarmRead = "idle" | "reading" | "done" | "failed";

export interface AlarmAccess {
  /** Writes send the whole list, so one before a good read could wipe the watch's alarms. */
  editable: boolean;
  reading: boolean;
  failed: boolean;
}

export function alarmAccess(online: boolean, read: AlarmRead): AlarmAccess {
  return {
    editable: online && read === "done",
    reading: online && (read === "idle" || read === "reading"),
    failed: online && read === "failed",
  };
}

/** The slot is chosen against the current list. The same list back means there is no room. */
export function addAlarm(alarms: Alarm[], draft: Alarm, slots: number): Alarm[] {
  const index = freeSlot(alarms, slots);
  return index === null ? alarms : upsertAlarm(alarms, { ...draft, index });
}

/** Only this alarm's switch, so nothing else on it can go back to an older value. */
export const setAlarmEnabled = (alarms: Alarm[], index: number, enable: boolean): Alarm[] =>
  alarms.map((alarm) => (alarm.index === index ? { ...alarm, enable } : alarm));
