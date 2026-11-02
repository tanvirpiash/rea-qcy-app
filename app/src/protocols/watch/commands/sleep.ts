/** Sleep records and the session pipeline (spec 6a.3, 6a.5.5, 6a.7), plus vendor totals (5d.16). */

import { readU16be, readU32be } from "../../../lib/bytes";
import { query, short } from "../command";
import { u32 } from "../codec";

export const SLEEP_TYPE = {
  deep: 1,
  light: 2,
  awake: 3,
  rem: 4,
  snooze: 5,
  snore: 6,
  start: 7,
  end: 8,
} as const;

export interface SleepRecord {
  start: number;
  end: number;
  minutes: number;
  type: number;
}

/** Whole records only, so a non-multiple length is guarded rather than thrown (spec 6a.5.5). */
export function decodeSleepRecords(payload: Uint8Array): SleepRecord[] {
  const out: SleepRecord[] = [];
  for (let p = 2; p + 7 <= payload.length; p += 7) {
    const start = readU32be(payload, p);
    const minutes = readU16be(payload, p + 4);
    out.push({ start, end: start + minutes * 60, minutes, type: payload[p + 6]! });
  }
  return out;
}

export const getSleepHistory = (start: number, end: number) =>
  query(short(0x01, 0xc6, 0xaa, 0x04, 0x08, u32(start), u32(end)), 0x01c6, 0xaa04, (m) =>
    decodeSleepRecords(m.payload),
  );

/** Local UTC offset in seconds at a given instant. Injectable so results are deterministic. */
export type ZoneOffset = (epochSeconds: number) => number;
export const deviceZoneOffset: ZoneOffset = (t) => -new Date(t * 1000).getTimezoneOffset() * 60;

const DAY_SPLIT = 72000;
const H22 = 79200;
const H6 = 21600;
const H8 = 28800;
const NAP_MINUTES = 180;

const mod = (value: number, by: number): number => ((value % by) + by) % by;

/** Spec 6a.7 step 1. Quirks are reproduced so totals match the vendor. */
function integrity(records: SleepRecord[]): SleepRecord[] {
  let seg: SleepRecord[] = [];
  const out: SleepRecord[] = [];
  const flush = () => {
    if (seg.length <= 1) return;
    const first = seg[0]!;
    const marker = (type: number): SleepRecord => ({
      type,
      start: first.start,
      end: first.start,
      minutes: 0,
    });
    if (first.type !== SLEEP_TYPE.start) seg.unshift(marker(SLEEP_TYPE.start));
    if (seg[seg.length - 1]!.type !== SLEEP_TYPE.end) seg.push(marker(SLEEP_TYPE.end));
    if (seg.length > 2) out.push(...seg);
  };
  for (const record of records) {
    seg.push(record);
    if (record.type === SLEEP_TYPE.start) {
      flush();
      seg = [record];
    } else if (record.type === SLEEP_TYPE.end) {
      flush();
      seg = [];
    }
  }
  flush();
  return out;
}

/** Spec 6a.7 step 2. */
function splitAt20(records: SleepRecord[], tod: (t: number) => number): SleepRecord[] {
  if (records.length <= 1) return records;
  return records.flatMap((r) => {
    if (!(tod(r.start) < DAY_SPLIT && tod(r.end) > DAY_SPLIT)) return [r];
    const d = DAY_SPLIT - tod(r.start);
    const cut = r.start + d;
    const aMinutes = Math.floor(d / 60);
    return [
      { ...r, end: cut, minutes: aMinutes },
      { type: SLEEP_TYPE.end, start: cut, end: cut, minutes: 0 },
      { type: SLEEP_TYPE.start, start: cut, end: cut, minutes: 0 },
      { ...r, start: cut, minutes: r.minutes - aMinutes },
    ];
  });
}

/** Spec 6a.7 step 3. */
function groupAndMerge(records: SleepRecord[], tod: (t: number) => number): SleepRecord[][] {
  const groups: SleepRecord[][] = [];
  let current: SleepRecord[] = [];
  for (const r of records) {
    current.push(r);
    if (r.type === SLEEP_TYPE.end) {
      groups.push(current);
      current = [];
    }
  }
  if (groups.length === 0) return [];
  const startOf = (g: SleepRecord[]) => g[0]!.start;
  const endOf = (g: SleepRecord[]) => g[g.length - 1]!.end;
  const sessions: SleepRecord[][] = [];
  let cur = [...groups[0]!];
  let prev = groups[0]!;
  for (const next of groups.slice(1)) {
    const ps = tod(startOf(prev));
    const pe = tod(endOf(prev));
    const ns = tod(startOf(next));
    const gap = startOf(next) - endOf(prev);
    let merge: boolean;
    if (ns === DAY_SPLIT) merge = false;
    else if (gap === 0) merge = true;
    else if (gap > H6 || endOf(next) - startOf(prev) > DAY_SPLIT) merge = false;
    else if (pe < H6 && ns < H6) merge = true;
    else if (gap < 7200 && ps >= H22 && pe < H8) merge = true;
    else if (gap < 1800 && ps >= H8 && pe < H22) merge = true;
    else merge = gap < (pe >= H8 && pe < H22 ? 1800 : 7200);
    if (merge) cur.push(...next);
    else {
      sessions.push(cur);
      cur = [...next];
    }
    prev = next;
  }
  if (cur.length > 0) sessions.push(cur);
  return sessions;
}

/** Spec 6a.7 step 4. */
function finalise(session: SleepRecord[]): SleepRecord[] {
  const total = session.reduce((sum, r) => sum + r.minutes, 0);
  if (total < NAP_MINUTES) return session;
  const filled: SleepRecord[] = [];
  session.forEach((r, i) => {
    const prev = session[i - 1];
    if (prev && prev.end !== r.start) {
      filled.push({
        type: SLEEP_TYPE.awake,
        start: prev.end,
        end: r.start,
        minutes: Math.floor((r.start - prev.end) / 60),
      });
    }
    filled.push(r);
  });
  const body = filled.filter((r) => r.type !== SLEEP_TYPE.start && r.type !== SLEEP_TYPE.end);
  const first = filled[0]!.start;
  const last = filled[filled.length - 1]!.end;
  return [
    { type: SLEEP_TYPE.start, start: first, end: first, minutes: 0 },
    ...body,
    { type: SLEEP_TYPE.end, start: last, end: last, minutes: 0 },
  ];
}

export interface SleepRow extends SleepRecord {
  /** Local yyyyMMdd of the sleep day, which rolls at 20:00. */
  calendar: string;
  /** Local minute of day. */
  time: number;
  isSnooze: boolean;
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/** Local calendar parts from an instant, without depending on the host time zone. */
export function localParts(epoch: number, offset: number) {
  const d = new Date((epoch + offset) * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

export function calendarOf(epoch: number, offset: number): string {
  const p = localParts(epoch, offset);
  return `${p.year}${pad(p.month)}${pad(p.day)}`;
}

/** The SDK pipeline. Only complete START..END runs are emitted (spec 6a.7 step 5). */
export function buildSleepRows(
  records: SleepRecord[],
  zone: ZoneOffset = deviceZoneOffset,
): SleepRow[] {
  const tod = (t: number) => Math.floor(mod(t + zone(t), 86400) / 60) * 60;
  const sessions = groupAndMerge(splitAt20(integrity(records), tod), tod).map(finalise);
  const out: SleepRow[] = [];
  let buffer: SleepRecord[] = [];
  for (const record of sessions.flat()) {
    if (record.type === SLEEP_TYPE.start) buffer = [];
    buffer.push(record);
    if (record.type !== SLEEP_TYPE.end) continue;
    const total = buffer.reduce((sum, r) => sum + r.minutes, 0);
    const offset = zone(record.start);
    const end = localParts(record.start, offset);
    const rolls = end.hour > 20 || (end.hour === 20 && end.minute > 0);
    const calendar = calendarOf(record.start + (rolls ? 86400 : 0), offset);
    for (const row of buffer) {
      const t = row.type === SLEEP_TYPE.start ? row.start - 1 : row.start;
      out.push({
        ...row,
        calendar,
        time: Math.floor(mod(t + zone(t), 86400) / 60),
        isSnooze: total < NAP_MINUTES,
      });
    }
    buffer = [];
  }
  return out;
}

export interface SleepStage {
  type: number;
  start: number;
  end: number;
}

export interface SleepSession {
  /** Wake-up day, yyyyMMdd. */
  calendar: string;
  start: number;
  end: number;
  /** Excludes awake time. */
  totalMinutes: number;
  deepMinutes: number;
  lightMinutes: number;
  remMinutes: number;
  awakeMinutes: number;
  awakeCount: number;
  /** Under 180 minutes the vendor stores a nap with the stages dropped. */
  isNap: boolean;
  stages: SleepStage[];
}

/** Vendor totals: each stage lasts until the next row's start (spec 5d.16). */
export function summarizeSleep(rows: SleepRow[]): SleepSession[] {
  const out: SleepSession[] = [];
  let open: SleepRow[] = [];
  for (const row of rows) {
    if (row.type === SLEEP_TYPE.start) open = [row];
    else if (open.length > 0) open.push(row);
    if (row.type !== SLEEP_TYPE.end || open.length === 0) continue;
    const seconds = { [SLEEP_TYPE.deep]: 0, [SLEEP_TYPE.light]: 0, [SLEEP_TYPE.rem]: 0, awake: 0 };
    let awakeCount = 0;
    const stages: SleepStage[] = [];
    open.forEach((r, i) => {
      const next = open[i + 1];
      if (!next) return;
      const span = next.start - r.start;
      if (r.type === SLEEP_TYPE.awake) {
        awakeCount++;
        seconds.awake += span;
      } else if (r.type === SLEEP_TYPE.deep || r.type === SLEEP_TYPE.light) {
        seconds[r.type] += span;
      } else if (r.type === SLEEP_TYPE.rem) {
        seconds[r.type] += span;
      } else return;
      stages.push({ type: r.type, start: r.start, end: next.start });
    });
    const enter = open[0]!.start;
    const quit = row.start;
    const totalMinutes = Math.trunc((quit - enter - seconds.awake) / 60);
    const isNap = totalMinutes < NAP_MINUTES;
    out.push({
      calendar: row.calendar,
      start: enter,
      end: quit,
      totalMinutes,
      deepMinutes: Math.trunc(seconds[SLEEP_TYPE.deep] / 60),
      lightMinutes: Math.trunc(seconds[SLEEP_TYPE.light] / 60),
      remMinutes: Math.trunc(seconds[SLEEP_TYPE.rem] / 60),
      awakeMinutes: Math.trunc(seconds.awake / 60),
      awakeCount,
      isNap,
      stages: isNap ? [] : stages,
    });
    open = [];
  }
  return out;
}
