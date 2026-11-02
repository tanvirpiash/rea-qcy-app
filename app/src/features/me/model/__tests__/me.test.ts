import { describe, expect, test } from "bun:test";

import { exportFiles, rowCount, toCsv } from "../exportData";
import { missingEssential, nextMissing, permissionItems } from "../permissions";
import {
  birthIsValid,
  heightFromInput,
  heightInput,
  weightFromInput,
  weightInput,
} from "../profile";

describe("export", () => {
  test("csv escapes and unions columns", () => {
    expect(
      toCsv([
        { a: 1, b: 'x,"y"' },
        { a: 2, c: null },
      ]),
    ).toBe('a,b,c\n1,"x,""y""",\n2,,\n');
    expect(toCsv([])).toBe("");
  });
  test("objects stay readable in a cell", () => {
    expect(toCsv([{ stages: [1, 2] }])).toBe('stages\n"[1,2]"\n');
  });
  test("json is one file, csv one per non-empty table", () => {
    const bundle = { steps: [{ a: 1 }], sleep: [] };
    const now = new Date("2026-11-02T10:00:00Z");
    expect(exportFiles(bundle, "json", now)).toHaveLength(1);
    const csv = exportFiles(bundle, "csv", now);
    expect(csv.map((f) => f.name)).toEqual(["qcy-steps-2026-11-02T10-00-00.csv"]);
    expect(rowCount(bundle)).toBe(1);
  });
});

describe("permissions", () => {
  const health = {
    nearbyDevices: true,
    postNotifications: true,
    notificationAccess: false,
    batteryExempt: false,
    calls: true,
    sms: true,
    serviceRunning: true,
  };
  test("counts essentials and walks missing items", () => {
    const items = permissionItems(health);
    expect(missingEssential(items)).toBe(1);
    expect(nextMissing(items, [])?.key).toBe("batteryExempt");
    expect(nextMissing(items, ["batteryExempt"])?.key).toBe("notificationAccess");
    expect(nextMissing(items, ["batteryExempt", "notificationAccess"])).toBeNull();
  });
});

describe("profile", () => {
  test("round trips stay in canonical units", () => {
    expect(heightFromInput(heightInput(180, "metric"), "metric")).toBe(180);
    expect(Math.abs(heightFromInput(heightInput(180, "imperial"), "imperial") - 180)).toBeLessThan(
      2,
    );
    expect(Math.abs(weightFromInput(weightInput(70, "imperial"), "imperial") - 70)).toBeLessThan(
      0.1,
    );
  });
  test("birth date", () => {
    expect(birthIsValid("19900101", "20261102")).toBe(true);
    expect(birthIsValid("20270101", "20261102")).toBe(false);
    expect(birthIsValid("18000101", "20261102")).toBe(false);
  });
});
