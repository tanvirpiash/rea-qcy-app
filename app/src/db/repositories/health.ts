import type { Db, SqlParam } from "../types";
import { insertMany } from "./batch";

/** Splits epoch seconds into the local day and minute. Injectable for tests. */
export type LocalTime = (epochSeconds: number) => { calendar: string; minute: number };

export const deviceLocalTime: LocalTime = (epochSeconds) => {
  const d = new Date(epochSeconds * 1000);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return {
    calendar: `${d.getFullYear()}${month}${day}`,
    minute: d.getHours() * 60 + d.getMinutes(),
  };
};

export interface StepSample {
  time: number;
  calendar: string;
  minute: number;
  steps: number;
  /** kcal. */
  calories: number;
  distanceM: number;
}

export interface DailyTotal {
  calendar: string;
  steps: number;
  calories: number;
  distanceM: number;
}

export interface HeartRateSample {
  time: number;
  calendar: string;
  minute: number;
  rate: number;
}

export interface ValueSample {
  time: number;
  calendar: string;
  minute: number;
  value: number;
}

export interface SleepStageRow {
  type: number;
  start: number;
  end: number;
}

export interface SleepSessionRow {
  start: number;
  end: number;
  /** Wake-up day. */
  calendar: string;
  totalMinutes: number;
  deepMinutes: number;
  lightMinutes: number;
  remMinutes: number;
  awakeMinutes: number;
  awakeCount: number;
  isNap: boolean;
  stages: SleepStageRow[];
}

const between = "WHERE calendar >= ? AND calendar <= ? ORDER BY time";

interface SessionDbRow {
  start: number;
  end: number;
  calendar: string;
  total_minutes: number;
  deep_minutes: number;
  light_minutes: number;
  rem_minutes: number;
  awake_minutes: number;
  awake_count: number;
  is_nap: number;
  stage_type: number | null;
  stage_start: number | null;
  stage_end: number | null;
}

export interface DayActivityRow {
  calendar: string;
  steps: number;
  /** kcal. */
  calories: number;
  distanceM: number;
}

/** One day of samples, reduced by SQL. */
export interface VitalDayRow {
  calendar: string;
  count: number;
  sum: number;
  min: number;
  max: number;
  /** Samples per band, lowest first. */
  bands: number[];
}

export interface TableExtent {
  count: number;
  /** First day with data in the range. */
  first: string | null;
}

const HEALTH_TABLE = {
  steps: "step_samples",
  heartRate: "heart_rate_samples",
  oxygen: "oxygen_samples",
  stress: "stress_samples",
  sleep: "sleep_sessions",
} as const;

export type HealthTable = keyof typeof HEALTH_TABLE;

/**
 * Sync ranges overlap on purpose, so every write here is an upsert keyed on time. An upsert keeps
 * the stored `calendar` and `minute`: a sample re-read after a time zone change stays on its day.
 */
export class HealthRepository {
  constructor(
    private readonly db: Db,
    private readonly local: LocalTime = deviceLocalTime,
  ) {}

  // ---- Writes, from sync ----

  async saveSteps(
    rows: { time: number; steps: number; calories: number; distance: number }[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await this.db.withTransactionAsync((tx) =>
      insertMany(
        tx,
        "INSERT INTO step_samples (time, calendar, minute, steps, calories, distance_m)",
        rows.map((r) => {
          const { calendar, minute } = this.local(r.time);
          return [r.time, calendar, minute, r.steps, r.calories, r.distance];
        }),
        `ON CONFLICT (time) DO UPDATE SET steps = excluded.steps,
           calories = excluded.calories, distance_m = excluded.distance_m`,
      ),
    );
  }

  /** Today's totals from the watch summary, which beat a sum of partly synced minutes. */
  async saveDailyTotal(total: DailyTotal, now: number): Promise<void> {
    await this.db.runAsync(
      "INSERT OR REPLACE INTO daily_totals (calendar, steps, calories, distance_m, updated_at) VALUES (?, ?, ?, ?, ?)",
      [total.calendar, total.steps, total.calories, total.distanceM, now],
    );
  }

  /** 0 and 254+ are the watch's no-reading markers. */
  async saveHeartRates(
    rows: {
      time: number;
      rate: number;
      max?: number;
      min?: number;
      resting?: number;
      avg?: number;
    }[],
  ): Promise<void> {
    const readings = rows.filter((r) => r.rate > 0 && r.rate < 254);
    if (readings.length === 0) return;
    await this.db.withTransactionAsync((tx) =>
      insertMany(
        tx,
        "INSERT INTO heart_rate_samples (time, calendar, minute, rate, max, min, resting, avg)",
        readings.map((r) => {
          const { calendar, minute } = this.local(r.time);
          return [
            r.time,
            calendar,
            minute,
            r.rate,
            r.max ?? null,
            r.min ?? null,
            r.resting ?? null,
            r.avg ?? null,
          ];
        }),
        `ON CONFLICT (time) DO UPDATE SET rate = excluded.rate, max = excluded.max,
           min = excluded.min, resting = excluded.resting, avg = excluded.avg`,
      ),
    );
  }

  private async saveValues(
    table: "oxygen_samples" | "stress_samples",
    rows: { time: number; value: number }[],
  ) {
    // Both are percentages. Anything else is a no-reading marker, as with heart rate.
    const readings = rows.filter((r) => r.value > 0 && r.value <= 100);
    if (readings.length === 0) return;
    await this.db.withTransactionAsync((tx) =>
      insertMany(
        tx,
        `INSERT INTO ${table} (time, calendar, minute, value)`,
        readings.map((r) => {
          const { calendar, minute } = this.local(r.time);
          return [r.time, calendar, minute, r.value];
        }),
        "ON CONFLICT (time) DO UPDATE SET value = excluded.value",
      ),
    );
  }

  saveOxygen(rows: { time: number; value: number }[]): Promise<void> {
    return this.saveValues("oxygen_samples", rows);
  }

  saveStress(rows: { time: number; value: number }[]): Promise<void> {
    return this.saveValues("stress_samples", rows);
  }

  /**
   * A night's sessions depend on the range they were read with: two can merge, or a start can move.
   * So an incoming session replaces every stored one it overlaps, not only one with its start.
   * Touching at an edge is not overlap: a session split at 20:00 stays two. Stages cascade.
   */
  async saveSleep(sessions: SleepSessionRow[]): Promise<void> {
    if (sessions.length === 0) return;
    await this.db.withTransactionAsync(async (tx) => {
      for (const s of sessions) {
        await tx.runAsync("DELETE FROM sleep_sessions WHERE start = ? OR (start < ? AND end > ?)", [
          s.start,
          s.end,
          s.start,
        ]);
        await tx.runAsync(
          `INSERT INTO sleep_sessions (start, end, calendar, total_minutes, deep_minutes, light_minutes,
             rem_minutes, awake_minutes, awake_count, is_nap) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            s.start,
            s.end,
            s.calendar,
            s.totalMinutes,
            s.deepMinutes,
            s.lightMinutes,
            s.remMinutes,
            s.awakeMinutes,
            s.awakeCount,
            s.isNap ? 1 : 0,
          ],
        );
        await insertMany(
          tx,
          "INSERT OR REPLACE INTO sleep_stages (session_start, start, end, type)",
          s.stages.map((stage) => [s.start, stage.start, stage.end, stage.type]),
        );
      }
    });
  }

  // ---- Reads, for screens. Ranges are inclusive yyyyMMdd. ----

  async steps(from: string, to: string): Promise<StepSample[]> {
    const rows = await this.db.getAllAsync<{
      time: number;
      calendar: string;
      minute: number;
      steps: number;
      calories: number;
      distance_m: number;
    }>(`SELECT * FROM step_samples ${between}`, [from, to]);
    return rows.map(({ distance_m, ...r }) => ({ ...r, distanceM: distance_m }));
  }

  /** One row per day that has samples. */
  async activityDays(from: string, to: string): Promise<DayActivityRow[]> {
    return this.db.getAllAsync<DayActivityRow>(
      `SELECT calendar, SUM(steps) AS steps, SUM(calories) AS calories, SUM(distance_m) AS distanceM
       FROM step_samples WHERE calendar >= ? AND calendar <= ? GROUP BY calendar ORDER BY calendar`,
      [from, to],
    );
  }

  async dailyTotal(calendar: string): Promise<DailyTotal | null> {
    const row = await this.db.getFirstAsync<{
      calendar: string;
      steps: number;
      calories: number;
      distance_m: number;
    }>("SELECT calendar, steps, calories, distance_m FROM daily_totals WHERE calendar = ?", [
      calendar,
    ]);
    return (
      row && {
        calendar: row.calendar,
        steps: row.steps,
        calories: row.calories,
        distanceM: row.distance_m,
      }
    );
  }

  heartRates(from: string, to: string): Promise<HeartRateSample[]> {
    return this.db.getAllAsync<HeartRateSample>(
      `SELECT time, calendar, minute, rate FROM heart_rate_samples ${between}`,
      [from, to],
    );
  }

  oxygen(from: string, to: string): Promise<ValueSample[]> {
    return this.db.getAllAsync<ValueSample>(
      `SELECT time, calendar, minute, value FROM oxygen_samples ${between}`,
      [from, to],
    );
  }

  stress(from: string, to: string): Promise<ValueSample[]> {
    return this.db.getAllAsync<ValueSample>(
      `SELECT time, calendar, minute, value FROM stress_samples ${between}`,
      [from, to],
    );
  }

  /**
   * One row per day for week and month views, so history never has to reach JS to be charted.
   * `edges` are the ascending band edges: a value belongs to the first band whose edge is above it.
   */
  private async vitalDays(
    table: string,
    column: string,
    from: string,
    to: string,
    edges: readonly number[],
  ): Promise<VitalDayRow[]> {
    const bandCount = edges.length + 1;
    const bands = Array.from({ length: bandCount }, (_, band) => {
      const tests = [
        ...(band > 0 ? [`${column} >= ?`] : []),
        ...(band < edges.length ? [`${column} < ?`] : []),
      ];
      return `SUM(${tests.join(" AND ") || "1"}) AS band${band}`;
    });
    const bandParams: SqlParam[] = Array.from({ length: bandCount }, (_, band) => [
      ...(band > 0 ? [edges[band - 1]!] : []),
      ...(band < edges.length ? [edges[band]!] : []),
    ]).flat();
    const rows = await this.db.getAllAsync<
      Omit<VitalDayRow, "bands"> & Record<`band${number}`, number>
    >(
      `SELECT calendar, COUNT(*) AS count, SUM(${column}) AS sum, MIN(${column}) AS min,
         MAX(${column}) AS max, ${bands.join(", ")}
       FROM ${table} WHERE calendar >= ? AND calendar <= ? GROUP BY calendar ORDER BY calendar`,
      [...bandParams, from, to],
    );
    return rows.map((row) => ({
      calendar: row.calendar,
      count: row.count,
      sum: row.sum,
      min: row.min,
      max: row.max,
      bands: Array.from({ length: bandCount }, (_, band) => row[`band${band}` as const]),
    }));
  }

  heartRateDays(from: string, to: string, edges: readonly number[]): Promise<VitalDayRow[]> {
    return this.vitalDays("heart_rate_samples", "rate", from, to, edges);
  }

  oxygenDays(from: string, to: string): Promise<VitalDayRow[]> {
    return this.vitalDays("oxygen_samples", "value", from, to, []);
  }

  stressDays(from: string, to: string, edges: readonly number[]): Promise<VitalDayRow[]> {
    return this.vitalDays("stress_samples", "value", from, to, edges);
  }

  heartRatesSince(time: number): Promise<HeartRateSample[]> {
    return this.db.getAllAsync<HeartRateSample>(
      "SELECT time, calendar, minute, rate FROM heart_rate_samples WHERE time >= ? ORDER BY time",
      [time],
    );
  }

  oxygenSince(time: number): Promise<ValueSample[]> {
    return this.db.getAllAsync<ValueSample>(
      "SELECT time, calendar, minute, value FROM oxygen_samples WHERE time >= ? ORDER BY time",
      [time],
    );
  }

  stressSince(time: number): Promise<ValueSample[]> {
    return this.db.getAllAsync<ValueSample>(
      "SELECT time, calendar, minute, value FROM stress_samples WHERE time >= ? ORDER BY time",
      [time],
    );
  }

  /** How much a table holds in a range, and its first day: an export pages from there. */
  async extent(table: HealthTable, from: string, to: string): Promise<TableExtent> {
    const row = await this.db.getFirstAsync<TableExtent>(
      `SELECT COUNT(*) AS count, MIN(calendar) AS first FROM ${HEALTH_TABLE[table]}
       WHERE calendar >= ? AND calendar <= ?`,
      [from, to],
    );
    return row ?? { count: 0, first: null };
  }

  async latestHeartRate(): Promise<HeartRateSample | null> {
    return this.db.getFirstAsync<HeartRateSample>(
      "SELECT time, calendar, minute, rate FROM heart_rate_samples ORDER BY time DESC LIMIT 1",
    );
  }

  latestOxygen(): Promise<ValueSample | null> {
    return this.db.getFirstAsync<ValueSample>(
      "SELECT time, calendar, minute, value FROM oxygen_samples ORDER BY time DESC LIMIT 1",
    );
  }

  latestStress(): Promise<ValueSample | null> {
    return this.db.getFirstAsync<ValueSample>(
      "SELECT time, calendar, minute, value FROM stress_samples ORDER BY time DESC LIMIT 1",
    );
  }

  /** One statement, so a session and its stages always come from the same moment. */
  async sleep(
    from: string,
    to: string,
    options: { includeNaps?: boolean } = {},
  ): Promise<SleepSessionRow[]> {
    const nap = options.includeNaps ? "" : "AND s.is_nap = 0";
    const rows = await this.db.getAllAsync<SessionDbRow>(
      `SELECT s.*, st.type AS stage_type, st.start AS stage_start, st.end AS stage_end
       FROM sleep_sessions s LEFT JOIN sleep_stages st ON st.session_start = s.start
       WHERE s.calendar >= ? AND s.calendar <= ? ${nap} ORDER BY s.start, st.start`,
      [from, to],
    );
    const out: SleepSessionRow[] = [];
    for (const s of rows) {
      let session = out.at(-1);
      if (session?.start !== s.start) {
        session = {
          start: s.start,
          end: s.end,
          calendar: s.calendar,
          totalMinutes: s.total_minutes,
          deepMinutes: s.deep_minutes,
          lightMinutes: s.light_minutes,
          remMinutes: s.rem_minutes,
          awakeMinutes: s.awake_minutes,
          awakeCount: s.awake_count,
          isNap: s.is_nap === 1,
          stages: [],
        };
        out.push(session);
      }
      if (s.stage_type !== null) {
        session.stages.push({ type: s.stage_type, start: s.stage_start!, end: s.stage_end! });
      }
    }
    return out;
  }

  /**
   * Unbinding does not call this: deleting history is the user's separate choice. `WHERE 1`
   * matters: a bare DELETE takes SQLite's truncate path, which skips the update hook, so the
   * live queries on screen would go on showing the deleted data.
   */
  async clearAll(): Promise<void> {
    const tables = [
      "step_samples",
      "daily_totals",
      "heart_rate_samples",
      "oxygen_samples",
      "stress_samples",
      "sleep_stages",
      "sleep_sessions",
    ];
    await this.db.withTransactionAsync(async (tx) => {
      for (const table of tables) await tx.runAsync(`DELETE FROM ${table} WHERE 1`);
    });
  }
}
