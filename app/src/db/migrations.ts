/**
 * Schema, one entry per version, applied in order and tracked in PRAGMA user_version. Never edit a
 * shipped entry: add a new one.
 *
 * There is exactly one watch, so health rows have no device column. Time is epoch seconds. Each
 * sample also stores its local day (`calendar`, yyyyMMdd) and `minute` as written: a day's history
 * must stay on the day it happened after the phone changes time zone.
 */

import type { Db } from "./types";

export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE bound_devices (
    kind TEXT PRIMARY KEY CHECK (kind IN ('watch', 'buds')),
    device_id TEXT NOT NULL,
    model_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    product_name TEXT NOT NULL,
    classic_mac TEXT,
    other_mac TEXT,
    color_index INTEGER,
    firmware_version TEXT,
    bound_at INTEGER NOT NULL,
    last_connected_at INTEGER,
    last_battery INTEGER
  );

  CREATE TABLE sync_cursors (
    kind TEXT PRIMARY KEY CHECK (kind IN ('fitness', 'sleep', 'stress')),
    cursor INTEGER NOT NULL
  );

  CREATE TABLE step_samples (
    time INTEGER PRIMARY KEY,
    calendar TEXT NOT NULL,
    minute INTEGER NOT NULL,
    steps INTEGER NOT NULL,
    calories REAL NOT NULL,
    distance_m REAL NOT NULL
  );
  CREATE INDEX step_samples_calendar ON step_samples (calendar);

  CREATE TABLE daily_totals (
    calendar TEXT PRIMARY KEY,
    steps INTEGER NOT NULL,
    calories REAL NOT NULL,
    distance_m REAL NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE heart_rate_samples (
    time INTEGER PRIMARY KEY,
    calendar TEXT NOT NULL,
    minute INTEGER NOT NULL,
    rate INTEGER NOT NULL,
    max INTEGER,
    min INTEGER,
    resting INTEGER,
    avg INTEGER
  );
  CREATE INDEX heart_rate_samples_calendar ON heart_rate_samples (calendar);

  CREATE TABLE oxygen_samples (
    time INTEGER PRIMARY KEY,
    calendar TEXT NOT NULL,
    minute INTEGER NOT NULL,
    value INTEGER NOT NULL
  );
  CREATE INDEX oxygen_samples_calendar ON oxygen_samples (calendar);

  CREATE TABLE stress_samples (
    time INTEGER PRIMARY KEY,
    calendar TEXT NOT NULL,
    minute INTEGER NOT NULL,
    value INTEGER NOT NULL
  );
  CREATE INDEX stress_samples_calendar ON stress_samples (calendar);

  CREATE TABLE sleep_sessions (
    start INTEGER PRIMARY KEY,
    end INTEGER NOT NULL,
    calendar TEXT NOT NULL,
    total_minutes INTEGER NOT NULL,
    deep_minutes INTEGER NOT NULL,
    light_minutes INTEGER NOT NULL,
    rem_minutes INTEGER NOT NULL,
    awake_minutes INTEGER NOT NULL,
    awake_count INTEGER NOT NULL,
    is_nap INTEGER NOT NULL
  );
  CREATE INDEX sleep_sessions_calendar ON sleep_sessions (calendar);

  CREATE TABLE sleep_stages (
    session_start INTEGER NOT NULL REFERENCES sleep_sessions (start) ON DELETE CASCADE,
    start INTEGER NOT NULL,
    end INTEGER NOT NULL,
    type INTEGER NOT NULL,
    PRIMARY KEY (session_start, start)
  );

  CREATE TABLE alarms (
    slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 5),
    hour INTEGER NOT NULL,
    minute INTEGER NOT NULL,
    cycle INTEGER NOT NULL,
    enabled INTEGER NOT NULL,
    name TEXT
  );

  CREATE TABLE contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    list TEXT NOT NULL CHECK (list IN ('favorite', 'emergency')),
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (list, phone)
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE menstrual_cycle (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    start_calendar TEXT NOT NULL,
    period_days INTEGER NOT NULL,
    cycle_days INTEGER NOT NULL,
    reminder INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE notification_apps (
    package TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    app_type INTEGER NOT NULL,
    enabled INTEGER NOT NULL,
    custom INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE quick_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE custom_dials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    image_uri TEXT NOT NULL,
    text_color TEXT,
    position_index INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE weight_records (
    calendar TEXT PRIMARY KEY,
    weight_kg REAL NOT NULL,
    bmi REAL
  );

  CREATE TABLE wire_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    device TEXT NOT NULL,
    direction TEXT NOT NULL,
    characteristic TEXT,
    data TEXT,
    note TEXT
  );
  `,
];

/** Idempotent. Each version commits with its user_version, so a crash cannot half-apply one. */
export async function migrate(db: Db, migrations: readonly string[] = MIGRATIONS): Promise<number> {
  await db.execAsync("PRAGMA foreign_keys = ON");
  const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  const from = row?.user_version ?? 0;
  for (let version = from; version < migrations.length; version++) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(migrations[version]!);
      await db.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
  }
  return migrations.length;
}
