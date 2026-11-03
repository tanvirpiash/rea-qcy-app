import { hex } from "../lib/bytes";

/**
 * Wire log text for a watch event whose meaning is not known yet. The S7 sent `01 D1 AC 01 04`
 * once in the 2026-11-03 log, a layout the spec does not have, with nothing to say what caused
 * it. Each one now carries what was going on, so later logs can match it to something done on
 * the watch. The watch may also hold an event until the phone wakes: that one came 11 ms after
 * an alarm woke the phone.
 */
export interface EventContext {
  /** Epoch ms. */
  now: number;
  battery: { percent: number; charging: boolean } | null;
  /** Epoch ms of the last live step push, which only comes while moving. */
  lastMovementAt: number | null;
  heartRate: { rate: number; time: number } | null;
  musicPlaying: boolean;
  /** 0 off, 1 ringing, 2 stopped on the watch. */
  findWatch: number;
  /** Epoch ms the app was last brought to the front. */
  lastForegroundAt: number | null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Phone local time, which is what the owner remembers. */
function localTime(ms: number): string {
  const d = new Date(ms);
  return `${DAYS[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function ago(now: number, at: number | null): string {
  if (at === null) return "never";
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  return seconds < 120 ? `${seconds} s ago` : `${Math.round(seconds / 60)} min ago`;
}

export function describeWatchEvent(
  event: { eventType: number; eventInfo: number; raw: Uint8Array },
  context: EventContext,
): string {
  const { now, battery, heartRate } = context;
  return [
    `device event: type ${event.eventType} info ${event.eventInfo}, raw ${hex(event.raw)}`,
    `phone ${localTime(now)}`,
    battery
      ? `battery ${battery.percent}%${battery.charging ? " charging" : ""}`
      : "battery unknown",
    `last steps push ${ago(now, context.lastMovementAt)}`,
    heartRate ? `heart ${heartRate.rate} ${ago(now, heartRate.time * 1000)}` : "heart none",
    `music ${context.musicPlaying ? "playing" : "stopped"}`,
    `find watch ${context.findWatch}`,
    `app opened ${ago(now, context.lastForegroundAt)}`,
  ].join(" | ");
}
