/** Incremental history sync (spec 5d.15, 6a.2 to 6a.4, 6b sync sequence). */

import { S7_CAPABILITIES } from "./capabilities";
import type { Command } from "./command";
import {
  type FitnessRecords,
  frameToRecords,
  getMotionFrame,
  getMotionFrameIndex,
  type HeartRateRecord,
  type OxygenRecord,
  type StepRecord,
} from "./commands/fitness";
import { getStressHistory, type StressSample } from "./commands/health";
import {
  buildSleepRows,
  deviceZoneOffset,
  getSleepHistory,
  SLEEP_TYPE,
  type SleepRecord,
  type SleepRow,
  type SleepSession,
  summarizeSleep,
  type ZoneOffset,
} from "./commands/sleep";
import {
  downloadRecordGpsFile,
  getRecordDetail,
  getRecordList,
  getRecordSummary,
  type GpsTrack,
  type RecordSummary,
  type WorkoutRecordRef,
  type WorkoutSample,
} from "./commands/workouts";
import {
  FRAME_FETCH_ATTEMPTS,
  FRAME_GIVE_UP_AFTER,
  SYNC_BAD_CURSOR_SECONDS,
  SYNC_CURSOR_BACKOFF_SECONDS,
  SYNC_FIRST_RUN_SECONDS,
  SYNC_OVERLAP_SECONDS,
  UNVERIFIED_DETAIL_START_IS_RECORD_START,
  UNVERIFIED_SYNC_GPS_FOR_APP_SPORTS,
} from "./constants";
import { WatchDisconnectedError } from "./errors";

export type SyncKind = "fitness" | "sleep" | "stress" | "workout";

/** Last successful read of each data type, epoch seconds. Null on first run. Owned by the app. */
export type SyncCursors = Record<SyncKind, number | null>;

export interface SyncRange {
  start: number;
  end: number;
}

/** Far enough back that a sync during the night still gets the whole of it. */
const SLEEP_LOOKBACK_SECONDS = 86400;
/** A range starts here, the hour least likely to fall inside any sleep. */
const LOCAL_NOON_SECONDS = 43200;

/**
 * Spec 5d.15. Ranges overlap on purpose, so callers upsert. Sleep starts at the last local noon at
 * least a day before the cursor. The vendor's 23:00 assumes a rare sync: at one every 20 minutes
 * the cursor passes midnight with the night already running, and an earlier bedtime would be lost.
 */
export function computeSyncRange(
  kind: SyncKind,
  cursor: number | null,
  now: number,
  zone: ZoneOffset = deviceZoneOffset,
): SyncRange {
  // A cursor ahead of the clock is left from a wrong clock. It would make an empty range that
  // syncs "successfully" and then moves the cursor over everything since the last real sync.
  if (cursor !== null && (!Number.isFinite(cursor) || cursor <= 0 || cursor > now)) {
    return { start: now - SYNC_BAD_CURSOR_SECONDS, end: now };
  }
  let from = cursor ?? now - SYNC_FIRST_RUN_SECONDS;
  if (kind === "sleep") {
    from -= SLEEP_LOOKBACK_SECONDS;
    const offset = zone(from);
    const days = Math.floor((from + offset - LOCAL_NOON_SECONDS) / 86400);
    return { start: days * 86400 + LOCAL_NOON_SECONDS - offset, end: now };
  }
  return { start: from - SYNC_OVERLAP_SECONDS, end: now };
}

/** Spec 5d.15: advance only on success. The vendor advances on failure too, which loses data. */
export const nextCursor = (now: number): number => now - SYNC_CURSOR_BACKOFF_SECONDS;

/** Runs one request. Each one goes through the queue so device-event replies can interleave. */
export type Run = <T>(command: Command<T>) => Promise<T>;

async function withRetry<T>(work: () => Promise<T>, attempts = FRAME_FETCH_ATTEMPTS): Promise<T> {
  let failure: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof WatchDisconnectedError) throw error;
      failure = error;
    }
  }
  throw failure;
}

const byTime = <T extends { time: number }>(items: T[]): T[] =>
  [...new Map(items.map((item) => [item.time, item])).values()].sort((a, b) => a.time - b.time);

export interface FitnessSyncResult {
  steps: StepRecord[];
  heartRates: HeartRateRecord[];
  oxygen: OxygenRecord[];
  frameCount: number;
  failedFrames: number[];
  /** True only when every frame arrived. Advance the cursor to `nextCursor` only then. */
  complete: boolean;
  nextCursor: number | null;
}

/** Spec 6a.2. A failed frame is retried, then recorded as a gap. */
export async function syncFitness(
  run: Run,
  range: SyncRange,
  expansion: boolean,
  now: number,
): Promise<FitnessSyncResult> {
  const count = await run(getMotionFrameIndex(range.start, range.end, expansion));
  const collected: FitnessRecords = { steps: [], heartRates: [], oxygen: [] };
  const failedFrames: number[] = [];
  let failedInARow = 0;
  for (let index = 0; index < count; index++) {
    try {
      const frame = await withRetry(() => run(getMotionFrame(range.start, range.end, index)));
      const records = frameToRecords(frame);
      collected.steps.push(...records.steps);
      collected.heartRates.push(...records.heartRates);
      collected.oxygen.push(...records.oxygen);
      failedInARow = 0;
    } catch (error) {
      if (error instanceof WatchDisconnectedError) throw error;
      failedFrames.push(index);
      // A silent watch costs 9 s a frame. The cursor stays put, so the next sync gets the rest.
      if (++failedInARow >= FRAME_GIVE_UP_AFTER) {
        for (let rest = index + 1; rest < count; rest++) failedFrames.push(rest);
        break;
      }
    }
  }
  const complete = failedFrames.length === 0;
  return {
    steps: byTime(collected.steps),
    heartRates: byTime(collected.heartRates),
    oxygen: byTime(collected.oxygen),
    frameCount: count,
    failedFrames,
    complete,
    nextCursor: complete ? nextCursor(now) : null,
  };
}

/**
 * Only whole sleeps go further, because a saved session replaces the stored ones it overlaps. A run
 * with no END is a night still in progress: it comes back complete once the watch closes it. A
 * first run with no START was cut by the range, and an earlier sync has the whole of it.
 */
export function completeSleepRuns(records: SleepRecord[]): SleepRecord[] {
  const out: SleepRecord[] = [];
  let run: SleepRecord[] = [];
  for (const record of records) {
    if (record.type === SLEEP_TYPE.start) run = [record];
    else run.push(record);
    if (record.type !== SLEEP_TYPE.end) continue;
    if (out.length > 0 || run[0]!.type === SLEEP_TYPE.start) out.push(...run);
    run = [];
  }
  return out;
}

export interface SleepSyncResult {
  rows: SleepRow[];
  sessions: SleepSession[];
  nextCursor: number;
}

export async function syncSleep(
  run: Run,
  range: SyncRange,
  now: number,
  zone: ZoneOffset = deviceZoneOffset,
): Promise<SleepSyncResult> {
  const records = await run(getSleepHistory(range.start, range.end));
  const rows = buildSleepRows(completeSleepRuns(records), zone);
  return { rows, sessions: summarizeSleep(rows), nextCursor: nextCursor(now) };
}

export interface StressSyncResult {
  samples: StressSample[];
  nextCursor: number;
}

export async function syncStress(
  run: Run,
  range: SyncRange,
  now: number,
): Promise<StressSyncResult> {
  const samples = await run(getStressHistory(range.start, range.end));
  return { samples, nextCursor: nextCursor(now) };
}

export interface TimedWorkoutSample extends WorkoutSample {
  time: number;
}

export interface WorkoutRecord {
  ref: WorkoutRecordRef;
  summary: RecordSummary | null;
  track: GpsTrack | null;
  samples: TimedWorkoutSample[];
  /** Mean of the non-zero sample heart rates, the SDK derivation. */
  avgHeartRate: number;
  complete: boolean;
}

export interface WorkoutSyncResult {
  workouts: WorkoutRecord[];
  complete: boolean;
  nextCursor: number | null;
}

const GPS_SYNC_SPORTS = new Set<number>([
  ...S7_CAPABILITIES.syncGpsSports,
  ...(UNVERIFIED_SYNC_GPS_FOR_APP_SPORTS ? S7_CAPABILITIES.gpsSports : []),
]);

async function syncOneWorkout(run: Run, ref: WorkoutRecordRef, gpsTimeout: number) {
  let complete = true;
  let summary: RecordSummary | null = null;
  try {
    summary = await withRetry(() => run(getRecordSummary(ref.id)));
  } catch (error) {
    if (error instanceof WatchDisconnectedError) throw error;
    complete = false;
  }
  let track: GpsTrack | null = null;
  if (summary?.type !== undefined && GPS_SYNC_SPORTS.has(summary.type)) {
    try {
      track = await run(downloadRecordGpsFile(ref.id, gpsTimeout));
    } catch (error) {
      if (error instanceof WatchDisconnectedError) throw error;
      complete = false;
    }
  }
  const samples: TimedWorkoutSample[] = [];
  let k = 0;
  // Step 5 runs even if the summary failed (spec 6b).
  for (let page = 0; page < ref.pages; page++) {
    try {
      const detail = await withRetry(() => run(getRecordDetail(ref.id, page)));
      if (!UNVERIFIED_DETAIL_START_IS_RECORD_START) k = 0;
      for (const sample of detail.samples) {
        k++;
        samples.push({ ...sample, time: detail.startTime + detail.interval * k });
      }
    } catch (error) {
      if (error instanceof WatchDisconnectedError) throw error;
      complete = false;
    }
  }
  const rates = samples.map((s) => s.heartRate).filter((r) => r !== 0);
  const avgHeartRate =
    rates.length === 0 ? 0 : Math.trunc(rates.reduce((a, b) => a + b, 0) / rates.length);
  return { ref, summary, track, samples, avgHeartRate, complete };
}

/** Spec 6b sync sequence. Records stay on the watch, key them by summary startTime. */
export async function syncWorkouts(
  run: Run,
  range: SyncRange,
  now: number,
  gpsTimeout: number,
): Promise<WorkoutSyncResult> {
  const refs = await run(getRecordList(range.start, range.end));
  const workouts: WorkoutRecord[] = [];
  for (const ref of refs) workouts.push(await syncOneWorkout(run, ref, gpsTimeout));
  const complete = workouts.every((w) => w.complete);
  return { workouts, complete, nextCursor: complete ? nextCursor(now) : null };
}
