import type { Db } from "../types";
import type { TableExtent } from "./health";

export interface MenstrualCycleRow {
  /** Last period start, yyyyMMdd. */
  startCalendar: string;
  /** 3..8. */
  periodDays: number;
  /** 24..40. */
  cycleDays: number;
  reminder: boolean;
}

export interface WeightRecord {
  calendar: string;
  weightKg: number;
}

export interface CustomDial {
  id: number;
  imageUri: string;
  textColor: string | null;
  positionIndex: number | null;
  createdAt: number;
}

/** Typed key/value store. Add a key to `SettingsSchema` in src/store/settings for app settings. */
export class SettingsRepository {
  constructor(private readonly db: Db) {}

  async get<T>(key: string): Promise<T | null> {
    const row = await this.db.getFirstAsync<{ value: string }>(
      "SELECT value FROM settings WHERE key = ?",
      [key],
    );
    return row ? (JSON.parse(row.value) as T) : null;
  }

  async getString(key: string): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ value: string }>(
      "SELECT value FROM settings WHERE key = ?",
      [key],
    );
    return row?.value ?? null;
  }

  async set(key: string, value: unknown, now = Date.now()): Promise<void> {
    await this.setString(key, JSON.stringify(value), now);
  }

  async setString(key: string, value: string, now = Date.now()): Promise<void> {
    await this.db.runAsync(
      "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
      [key, value, now],
    );
  }

  async remove(key: string): Promise<void> {
    await this.db.runAsync("DELETE FROM settings WHERE key = ?", [key]);
  }
}

export class MenstrualRepository {
  constructor(private readonly db: Db) {}

  async get(): Promise<MenstrualCycleRow | null> {
    const row = await this.db.getFirstAsync<{
      start_calendar: string;
      period_days: number;
      cycle_days: number;
      reminder: number;
    }>("SELECT * FROM menstrual_cycle WHERE id = 1");
    return (
      row && {
        startCalendar: row.start_calendar,
        periodDays: row.period_days,
        cycleDays: row.cycle_days,
        reminder: row.reminder === 1,
      }
    );
  }

  async save(c: MenstrualCycleRow, now = Date.now()): Promise<void> {
    await this.db.runAsync(
      "INSERT OR REPLACE INTO menstrual_cycle (id, start_calendar, period_days, cycle_days, reminder, updated_at) VALUES (1, ?, ?, ?, ?, ?)",
      [c.startCalendar, c.periodDays, c.cycleDays, c.reminder ? 1 : 0, now],
    );
  }
}

export class WeightRepository {
  constructor(private readonly db: Db) {}

  async list(from: string, to: string): Promise<WeightRecord[]> {
    const rows = await this.db.getAllAsync<{
      calendar: string;
      weight_kg: number;
    }>("SELECT * FROM weight_records WHERE calendar >= ? AND calendar <= ? ORDER BY calendar", [
      from,
      to,
    ]);
    return rows.map((r) => ({ calendar: r.calendar, weightKg: r.weight_kg }));
  }

  /** BMI is not stored: it depends on the height, so it is worked out when shown. */

  async save(r: WeightRecord): Promise<void> {
    await this.db.runAsync(
      "INSERT OR REPLACE INTO weight_records (calendar, weight_kg) VALUES (?, ?)",
      [r.calendar, r.weightKg],
    );
  }

  async extent(from: string, to: string): Promise<TableExtent> {
    const row = await this.db.getFirstAsync<TableExtent>(
      `SELECT COUNT(*) AS count, MIN(calendar) AS first FROM weight_records
       WHERE calendar >= ? AND calendar <= ?`,
      [from, to],
    );
    return row ?? { count: 0, first: null };
  }
}

export class CustomDialsRepository {
  constructor(private readonly db: Db) {}

  async list(): Promise<CustomDial[]> {
    const rows = await this.db.getAllAsync<{
      id: number;
      image_uri: string;
      text_color: string | null;
      position_index: number | null;
      created_at: number;
    }>("SELECT * FROM custom_dials ORDER BY created_at DESC");
    return rows.map((r) => ({
      id: r.id,
      imageUri: r.image_uri,
      textColor: r.text_color,
      positionIndex: r.position_index,
      createdAt: r.created_at,
    }));
  }

  async add(imageUri: string, now = Date.now()): Promise<void> {
    await this.db.runAsync("INSERT INTO custom_dials (image_uri, created_at) VALUES (?, ?)", [
      imageUri,
      now,
    ]);
  }

  async remove(id: number): Promise<void> {
    await this.db.runAsync("DELETE FROM custom_dials WHERE id = ?", [id]);
  }
}
