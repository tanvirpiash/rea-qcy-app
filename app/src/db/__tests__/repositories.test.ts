import { beforeEach, describe, expect, test } from "bun:test";

import { migrate, MIGRATIONS } from "../migrations";
import {
  type BoundDevice,
  createRepositories,
  DevicesRepository,
  type LocalTime,
  HealthRepository,
  type Repositories,
  type SleepSessionRow,
} from "../repositories";
import { serialTransactions } from "../serial";
import type { Db, SqlParam } from "../types";
import { createRawDb, createTestDb } from "./bunDb";

/** UTC, so the expected calendars do not depend on the machine. */
const utc: LocalTime = (t) => {
  const d = new Date(t * 1000);
  const iso = d.toISOString();
  return {
    calendar: iso.slice(0, 10).replaceAll("-", ""),
    minute: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
};

const JAN1 = Date.UTC(2026, 0, 1) / 1000;

let db: Db;
let repos: Repositories;
let health: HealthRepository;

beforeEach(async () => {
  db = await createTestDb();
  repos = createRepositories(db);
  health = new HealthRepository(db, utc);
});

describe("migrations", () => {
  test("are idempotent and set user_version", async () => {
    const raw = createRawDb();
    await migrate(raw);
    await migrate(raw);
    const row = await raw.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
    expect(row?.user_version).toBe(MIGRATIONS.length);
  });

  test("a later version upgrades an existing db and keeps rows", async () => {
    const raw = createRawDb();
    await migrate(raw, ["CREATE TABLE t (a INTEGER)"]);
    await raw.runAsync("INSERT INTO t VALUES (1)");
    await migrate(raw, ["CREATE TABLE t (a INTEGER)", "ALTER TABLE t ADD COLUMN b INTEGER"]);
    expect(await raw.getFirstAsync("SELECT a, b FROM t")).toEqual({ a: 1, b: null });
  });

  test("a failed version rolls back and stays retryable", async () => {
    const raw = createRawDb();
    await expect(migrate(raw, ["CREATE TABLE ok (a INTEGER); NOT SQL"])).rejects.toThrow();
    const row = await raw.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
    expect(row?.user_version).toBe(0);
  });
});

describe("devices", () => {
  const watch = {
    kind: "watch" as const,
    deviceId: "AA:BB",
    modelId: 47860,
    name: "QCY Active GT",
    productName: "QCY Active GT",
    classicMac: null,
    otherMac: null,
    colorIndex: null,
    firmwareVersion: null,
    boundAt: 1,
    lastConnectedAt: null,
    lastBattery: null,
  };

  test("one row per kind, update merges", async () => {
    await repos.devices.save(watch);
    await repos.devices.save({ ...watch, deviceId: "CC:DD" });
    expect(await repos.devices.list()).toHaveLength(1);
    await repos.devices.update("watch", { lastBattery: 80 });
    expect(await repos.devices.get("watch")).toMatchObject({ deviceId: "CC:DD", lastBattery: 80 });
    await repos.devices.remove("watch");
    expect(await repos.devices.get("watch")).toBeNull();
  });

  test("cursors default to null", async () => {
    await repos.devices.setCursor("sleep", 123);
    expect(await repos.devices.cursors()).toEqual({
      fitness: null,
      sleep: 123,
      stress: null,
    });
  });
});

describe("health", () => {
  test("samples upsert on time, overlapping sync does not duplicate", async () => {
    const rows = [{ time: JAN1 + 60, rate: 70 }];
    await health.saveHeartRates(rows);
    await health.saveHeartRates([{ time: JAN1 + 60, rate: 72 }]);
    const stored = await health.heartRates("20260101", "20260101");
    expect(stored).toEqual([{ time: JAN1 + 60, calendar: "20260101", minute: 1, rate: 72 }]);
  });

  test("vendor heart rate filter", async () => {
    await health.saveHeartRates([
      { time: JAN1, rate: 0 },
      { time: JAN1 + 1, rate: 254 },
      { time: JAN1 + 2, rate: 253 },
    ]);
    expect(await health.heartRates("20260101", "20260101")).toHaveLength(1);
  });

  test("range is inclusive and ordered", async () => {
    await health.saveOxygen([
      { time: JAN1 + 86400 * 2, value: 97 },
      { time: JAN1, value: 98 },
      { time: JAN1 + 86400, value: 99 },
    ]);
    const values = await health.oxygen("20260101", "20260102");
    expect(values.map((v) => v.value)).toEqual([98, 99]);
    expect((await health.latestOxygen())?.value).toBe(97);
  });

  test("steps round trip with camelCase", async () => {
    await health.saveSteps([{ time: JAN1, steps: 10, calories: 1.5, distance: 7 }]);
    expect(await health.steps("20260101", "20260101")).toEqual([
      { time: JAN1, calendar: "20260101", minute: 0, steps: 10, calories: 1.5, distanceM: 7 },
    ]);
  });

  test("a re-synced night replaces its stages", async () => {
    const night = {
      start: JAN1,
      end: JAN1 + 28800,
      calendar: "20260101",
      totalMinutes: 480,
      deepMinutes: 100,
      lightMinutes: 300,
      remMinutes: 80,
      awakeMinutes: 0,
      awakeCount: 0,
      isNap: false,
      stages: [
        { type: 1, start: JAN1, end: JAN1 + 100 },
        { type: 2, start: JAN1 + 100, end: JAN1 + 28800 },
      ],
    };
    await health.saveSleep([night]);
    await health.saveSleep([{ ...night, stages: [night.stages[0]!] }]);
    const [stored] = await health.sleep("20260101", "20260101");
    expect(stored?.stages).toHaveLength(1);
    expect(stored?.isNap).toBe(false);
  });

  const session = (start: number, end: number): SleepSessionRow => ({
    start,
    end,
    calendar: "20260101",
    totalMinutes: Math.round((end - start) / 60),
    deepMinutes: 0,
    lightMinutes: 0,
    remMinutes: 0,
    awakeMinutes: 0,
    awakeCount: 0,
    isNap: false,
    stages: [{ type: 1, start, end }],
  });
  const stored = async () =>
    (await health.sleep("20260101", "20260101", { includeNaps: true })).map((s) => [
      s.start,
      s.end,
      s.stages.length,
    ]);

  test("a night whose start moved replaces the old row and its stages", async () => {
    await health.saveSleep([session(JAN1 + 600, JAN1 + 28800)]);
    await health.saveSleep([session(JAN1, JAN1 + 28800)]);
    expect(await stored()).toEqual([[JAN1, JAN1 + 28800, 1]]);
    const orphans = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM sleep_stages");
    expect(orphans?.n).toBe(1);
  });

  test("two sessions that merged in a later sync leave no stale row", async () => {
    await health.saveSleep([session(JAN1, JAN1 + 3600), session(JAN1 + 7200, JAN1 + 14400)]);
    await health.saveSleep([session(JAN1, JAN1 + 14400)]);
    expect(await stored()).toEqual([[JAN1, JAN1 + 14400, 1]]);
  });

  test("one session split in a later sync replaces the merged row", async () => {
    await health.saveSleep([session(JAN1, JAN1 + 14400)]);
    await health.saveSleep([session(JAN1, JAN1 + 3600), session(JAN1 + 7200, JAN1 + 14400)]);
    expect(await stored()).toEqual([
      [JAN1, JAN1 + 3600, 1],
      [JAN1 + 7200, JAN1 + 14400, 1],
    ]);
  });

  test("sessions that only touch both stay, a night split at 20:00 is two", async () => {
    await health.saveSleep([session(JAN1, JAN1 + 3600)]);
    await health.saveSleep([session(JAN1 + 3600, JAN1 + 7200)]);
    expect(await stored()).toHaveLength(2);
  });

  test("a zero length row left inside a night is removed with it", async () => {
    await health.saveSleep([session(JAN1 + 100, JAN1 + 100)]);
    await health.saveSleep([session(JAN1 + 100, JAN1 + 3600)]);
    expect(await stored()).toEqual([[JAN1 + 100, JAN1 + 3600, 1]]);
  });

  test("a session and its stages read in one statement, stages in order", async () => {
    const statements: string[] = [];
    const counted: Db = {
      ...db,
      getAllAsync: <T>(sql: string, params?: SqlParam[]) => {
        statements.push(sql);
        return db.getAllAsync<T>(sql, params);
      },
    };
    const night = session(JAN1, JAN1 + 7200);
    await health.saveSleep([
      {
        ...night,
        stages: [
          { type: 2, start: JAN1 + 3600, end: JAN1 + 7200 },
          { type: 1, start: JAN1, end: JAN1 + 3600 },
        ],
      },
      { ...session(JAN1 + 10000, JAN1 + 11000), stages: [] },
    ]);
    const rows = await new HealthRepository(counted, utc).sleep("20260101", "20260101");
    expect(statements).toHaveLength(1);
    expect(rows.map((r) => r.stages.map((s) => s.type))).toEqual([[1, 2], []]);
  });

  test("more rows than one statement carries all land, and repeats keep the last", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({ time: JAN1 + i * 60, rate: 60 }));
    await health.saveHeartRates([...rows, { time: JAN1, rate: 99 }]);
    const saved = await health.heartRates("20260101", "20260101");
    expect(saved).toHaveLength(250);
    expect(saved[0]!.rate).toBe(99);
  });

  test("a large save takes few statements", async () => {
    const statements: string[] = [];
    const counted: Db = {
      ...db,
      withTransactionAsync: (work) =>
        db.withTransactionAsync((tx) =>
          work({
            ...tx,
            runAsync: (sql, params) => {
              statements.push(sql);
              return tx.runAsync(sql, params);
            },
          }),
        ),
    };
    const rows = Array.from({ length: 1000 }, (_, i) => ({ time: JAN1 + i * 60, rate: 60 }));
    await new HealthRepository(counted, utc).saveHeartRates(rows);
    expect(statements).toHaveLength(10);
  });

  test("an empty save opens no transaction", async () => {
    let opened = 0;
    const counted: Db = {
      ...db,
      withTransactionAsync: (work) => {
        opened += 1;
        return db.withTransactionAsync(work);
      },
    };
    const repo = new HealthRepository(counted, utc);
    await repo.saveSteps([]);
    await repo.saveHeartRates([{ time: 1, rate: 0 }]);
    await repo.saveStress([]);
    await repo.saveSleep([]);
    expect(opened).toBe(0);
  });

  test("since reads only the recent rows", async () => {
    await health.saveStress([
      { time: 100, value: 10 },
      { time: 200, value: 20 },
    ]);
    expect((await health.stressSince(200)).map((s) => s.value)).toEqual([20]);
  });

  test("naps are left out unless asked for", async () => {
    const nap = {
      start: JAN1,
      end: JAN1 + 3600,
      calendar: "20260101",
      totalMinutes: 60,
      deepMinutes: 0,
      lightMinutes: 60,
      remMinutes: 0,
      awakeMinutes: 0,
      awakeCount: 0,
      isNap: true,
      stages: [],
    };
    await health.saveSleep([nap]);
    expect(await health.sleep("20260101", "20260101")).toHaveLength(0);
    expect(await health.sleep("20260101", "20260101", { includeNaps: true })).toHaveLength(1);
  });
});

test("alarms replace as a list", async () => {
  await repos.alarms.replaceAll([{ index: 1, hour: 7, minute: 0, cycle: 62, enable: true }]);
  await repos.alarms.replaceAll([
    { index: 2, hour: 8, minute: 30, cycle: 0, enable: false, name: "x" },
  ]);
  expect(await repos.alarms.list()).toEqual([
    { index: 2, hour: 8, minute: 30, cycle: 0, enable: false, name: "x" },
  ]);
});

test("contacts are per list and unique by phone", async () => {
  await repos.contacts.add("favorite", "A", "1");
  await repos.contacts.add("favorite", "A2", "1");
  await repos.contacts.add("emergency", "B", "1");
  expect(await repos.contacts.list("favorite")).toHaveLength(1);
  expect((await repos.contacts.list("favorite"))[0]?.name).toBe("A2");
  expect(await repos.contacts.list("emergency")).toHaveLength(1);
});

test("seeding notification apps keeps user toggles", async () => {
  const apps = [{ package: "com.whatsapp", name: "WhatsApp", appType: 7, enabled: true }];
  await repos.notificationApps.seed(apps);
  await repos.notificationApps.setEnabled("com.whatsapp", false);
  await repos.notificationApps.seed(apps);
  expect((await repos.notificationApps.list())[0]?.enabled).toBe(false);
});

test("quick replies seed once", async () => {
  await repos.quickReplies.seedIfEmpty(["a", "b"]);
  await repos.quickReplies.seedIfEmpty(["c"]);
  expect((await repos.quickReplies.list()).map((r) => r.text)).toEqual(["a", "b"]);
});

test("a quick reply list the user emptied stays empty", async () => {
  await repos.quickReplies.seedIfEmpty(["a"]);
  await repos.quickReplies.replaceAll([]);
  await repos.quickReplies.seedIfEmpty(["a"]);
  expect(await repos.quickReplies.list()).toEqual([]);
});

describe("contact lists change in one step", () => {
  test("replacing the emergency contact swaps it and leaves favorites", async () => {
    await repos.contacts.add("emergency", "Old", "1");
    await repos.contacts.add("favorite", "Fav", "2");
    await repos.contacts.replaceList("emergency", [{ name: "New", phone: "3" }]);
    expect((await repos.contacts.list("emergency")).map((c) => c.name)).toEqual(["New"]);
    expect(await repos.contacts.list("favorite")).toHaveLength(1);
  });

  test("a failed replace keeps the old contact", async () => {
    await repos.contacts.add("emergency", "Old", "1");
    const bad = [{ name: null as unknown as string, phone: "3" }];
    await expect(repos.contacts.replaceList("emergency", bad)).rejects.toThrow();
    expect((await repos.contacts.list("emergency")).map((c) => c.name)).toEqual(["Old"]);
  });

  test("addMany lands whole or not at all", async () => {
    await repos.contacts.addMany("favorite", [
      { name: "A", phone: "1" },
      { name: "B", phone: "2" },
    ]);
    expect(await repos.contacts.list("favorite")).toHaveLength(2);
    const bad = [
      { name: "C", phone: "3" },
      { name: null as unknown as string, phone: "4" },
    ];
    await expect(repos.contacts.addMany("favorite", bad)).rejects.toThrow();
    expect(await repos.contacts.list("favorite")).toHaveLength(2);
  });
});

test("settings round trip json", async () => {
  await repos.settings.set("x", { a: 1 });
  expect(await repos.settings.get<{ a: number }>("x")).toEqual({ a: 1 });
  expect(await repos.settings.get("missing")).toBeNull();
});

test("menstrual, weight, location", async () => {
  await repos.menstrual.save({
    startCalendar: "20260101",
    periodDays: 5,
    cycleDays: 28,
    reminder: true,
  });
  expect(await repos.menstrual.get()).toMatchObject({ cycleDays: 28, reminder: true });
  await repos.weight.save({ calendar: "20260101", weightKg: 60 });
  expect(await repos.weight.list("20260101", "20260101")).toEqual([
    { calendar: "20260101", weightKg: 60 },
  ]);
  expect(await repos.weight.extent("20260101", "20260131")).toEqual({
    count: 1,
    first: "20260101",
  });
});

describe("concurrency and re-sync", () => {
  const device: BoundDevice = {
    kind: "watch",
    deviceId: "A",
    modelId: 1,
    name: "n",
    productName: "p",
    classicMac: null,
    otherMac: null,
    colorIndex: null,
    firmwareVersion: null,
    boundAt: 1,
    lastConnectedAt: null,
    lastBattery: null,
  };

  test("transactions from two writers do not collide", async () => {
    const db = serialTransactions(await createTestDb());
    const health = new HealthRepository(db, utc);
    await Promise.all([
      health.saveHeartRates([{ time: 1000, rate: 70 }]),
      health.saveOxygen([{ time: 1000, value: 98 }]),
      health.saveStress([{ time: 1000, value: 30 }]),
    ]);
    expect(await health.latestHeartRate()).not.toBeNull();
    expect(await health.latestOxygen()).not.toBeNull();
    expect(await health.latestStress()).not.toBeNull();
  });

  test("a failed transaction does not stop the next one", async () => {
    const db = serialTransactions(await createTestDb());
    await expect(
      db.withTransactionAsync(async () => {
        throw new Error("no");
      }),
    ).rejects.toThrow("no");
    await db.withTransactionAsync(async (tx) => {
      await tx.runAsync("DELETE FROM alarms WHERE 1");
    });
  });

  test("a late field update cannot bring back a device that was removed", async () => {
    const repo = new DevicesRepository(await createTestDb());
    await repo.save(device);
    await Promise.all([repo.update("watch", { lastBattery: 50 }), repo.remove("watch")]);
    expect(await repo.get("watch")).toBeNull();
  });

  test("two field updates at once both land", async () => {
    const repo = new DevicesRepository(await createTestDb());
    await repo.save(device);
    await Promise.all([
      repo.update("watch", { lastBattery: 50 }),
      repo.update("watch", { firmwareVersion: "9" }),
    ]);
    const saved = await repo.get("watch");
    expect(saved?.lastBattery).toBe(50);
    expect(saved?.firmwareVersion).toBe("9");
  });

  test("a re-sync after a time zone change leaves a sample on the day it happened", async () => {
    const db = await createTestDb();
    const before = new HealthRepository(db, () => ({ calendar: "20260101", minute: 1430 }));
    const after = new HealthRepository(db, () => ({ calendar: "20260102", minute: 10 }));
    await before.saveSteps([{ time: 5000, steps: 10, calories: 1, distance: 2 }]);
    await after.saveSteps([{ time: 5000, steps: 12, calories: 1, distance: 2 }]);
    await before.saveHeartRates([{ time: 5000, rate: 70 }]);
    await after.saveHeartRates([{ time: 5000, rate: 71 }]);
    await before.saveOxygen([{ time: 5000, value: 98 }]);
    await after.saveOxygen([{ time: 5000, value: 97 }]);
    const steps = await before.steps("20260101", "20260101");
    expect(steps.map((s) => [s.steps, s.minute])).toEqual([[12, 1430]]);
    expect((await before.heartRates("20260101", "20260101"))[0]?.rate).toBe(71);
    expect((await before.oxygen("20260101", "20260101"))[0]?.value).toBe(97);
  });

  test("impossible SpO2 and stress readings are not stored", async () => {
    const health = new HealthRepository(await createTestDb(), utc);
    await health.saveOxygen([{ time: 1, value: 255 }]);
    await health.saveStress([{ time: 1, value: 255 }]);
    expect(await health.latestOxygen()).toBeNull();
    expect(await health.latestStress()).toBeNull();
  });

  test("clearing history reaches every table, in a form the change listener sees", async () => {
    const raw = await createTestDb();
    const statements: string[] = [];
    const logged = {
      ...raw,
      execAsync: (sql: string) => {
        statements.push(sql);
        return raw.execAsync(sql);
      },
      runAsync: (sql: string, params?: SqlParam[]) => {
        statements.push(sql);
        return raw.runAsync(sql, params);
      },
    };
    const db: Db = {
      ...logged,
      withTransactionAsync: (work) => raw.withTransactionAsync(() => work(logged)),
    };
    const health = new HealthRepository(db, utc);
    await health.saveHeartRates([{ time: 1, rate: 70 }]);
    statements.length = 0;
    await health.clearAll();
    expect(await health.latestHeartRate()).toBeNull();
    expect(statements.length).toBeGreaterThan(0);
    // SQLite's truncate optimisation skips the update hook for a DELETE with no WHERE.
    for (const sql of statements.join(";").split(";")) {
      if (/DELETE/i.test(sql)) expect(sql).toMatch(/WHERE/i);
    }
  });
});
