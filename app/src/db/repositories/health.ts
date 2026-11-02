import type { Db } from "../types";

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
}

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
    await this.db.withTransactionAsync(async () => {
      for (const r of rows) {
        const { calendar, minute } = this.local(r.time);
        await this.db.runAsync(
          `INSERT INTO step_samples (time, calendar, minute, steps, calories, distance_m)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (time) DO UPDATE SET steps = excluded.steps,
             calories = excluded.calories, distance_m = excluded.distance_m`,
          [r.time, calendar, minute, r.steps, r.calories, r.distance],
        );
      }
    });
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
    await this.db.withTransactionAsync(async () => {
      for (const r of rows) {
        if (r.rate <= 0 || r.rate >= 254) continue;
        const { calendar, minute } = this.local(r.time);
        await this.db.runAsync(
          `INSERT INTO heart_rate_samples (time, calendar, minute, rate, max, min, resting, avg)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (time) DO UPDATE SET rate = excluded.rate, max = excluded.max,
             min = excluded.min, resting = excluded.resting, avg = excluded.avg`,
          [
            r.time,
            calendar,
            minute,
            r.rate,
            r.max ?? null,
            r.min ?? null,
            r.resting ?? null,
            r.avg ?? null,
          ],
        );
      }
    });
  }

  private async saveValues(
    table: "oxygen_samples" | "stress_samples",
    rows: { time: number; value: number }[],
  ) {
    await this.db.withTransactionAsync(async () => {
      for (const r of rows) {
        // Both are percentages. Anything else is a no-reading marker, as with heart rate.
        if (r.value <= 0 || r.value > 100) continue;
        const { calendar, minute } = this.local(r.time);
        await this.db.runAsync(
          `INSERT INTO ${table} (time, calendar, minute, value) VALUES (?, ?, ?, ?)
           ON CONFLICT (time) DO UPDATE SET value = excluded.value`,
          [r.time, calendar, minute, r.value],
        );
      }
    });
  }

  saveOxygen(rows: { time: number; value: number }[]): Promise<void> {
    return this.saveValues("oxygen_samples", rows);
  }

  saveStress(rows: { time: number; value: number }[]): Promise<void> {
    return this.saveValues("stress_samples", rows);
  }

  async saveSleep(sessions: SleepSessionRow[]): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      for (const s of sessions) {
        // Stages cascade, a re-synced night replaces the old one whole.
        await this.db.runAsync("DELETE FROM sleep_sessions WHERE start = ?", [s.start]);
        await this.db.runAsync(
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
        for (const stage of s.stages) {
          await this.db.runAsync(
            "INSERT OR REPLACE INTO sleep_stages (session_start, start, end, type) VALUES (?, ?, ?, ?)",
            [s.start, stage.start, stage.end, stage.type],
          );
        }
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

  async sleep(
    from: string,
    to: string,
    options: { includeNaps?: boolean } = {},
  ): Promise<SleepSessionRow[]> {
    const nap = options.includeNaps ? "" : "AND is_nap = 0";
    const sessions = await this.db.getAllAsync<SessionDbRow>(
      `SELECT * FROM sleep_sessions WHERE calendar >= ? AND calendar <= ? ${nap} ORDER BY start`,
      [from, to],
    );
    const out: SleepSessionRow[] = [];
    for (const s of sessions) {
      const stages = await this.db.getAllAsync<SleepStageRow>(
        "SELECT type, start, end FROM sleep_stages WHERE session_start = ? ORDER BY start",
        [s.start],
      );
      out.push({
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
        stages,
      });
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
    await this.db.withTransactionAsync(async () => {
      for (const table of tables) await this.db.runAsync(`DELETE FROM ${table} WHERE 1`);
    });
  }
}
