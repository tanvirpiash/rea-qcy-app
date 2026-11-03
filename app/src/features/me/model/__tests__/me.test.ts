import { describe, expect, test } from "bun:test";

import {
  type ExportBundle,
  type ExportIo,
  type ExportRow,
  type ExportTable,
  monthPages,
  rowCount,
  toCsv,
  writeExport,
} from "../exportData";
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

  const now = new Date("2026-11-02T10:00:00Z");
  const row = (calendar: string, value: number): ExportRow => ({ calendar, value });
  const data: Partial<Record<ExportTable, ExportRow[]>> = {
    steps: [row("20260115", 1), row("20260115", 2), row("20260320", 3)],
    sleep: [],
    weight: [{ calendar: "20260201", stages: [{ a: 1 }, { a: 2 }], note: 'x"\ny' }],
  };
  const bundle: ExportBundle = {
    to: "20260401",
    tables: {
      steps: { count: 3, first: "20260115" },
      sleep: { count: 0, first: null },
      weight: { count: 1, first: "20260201" },
    },
  };

  function harness(failOn?: string) {
    const files = new Map<string, string>();
    const reads: string[] = [];
    const io: ExportIo = {
      create: (name) => {
        files.set(name, "");
        return {
          append: async (text) => {
            if (failOn && text.includes(failOn)) throw new Error("disk full");
            files.set(name, files.get(name)! + text);
          },
        };
      },
      read: async (table, from, to) => {
        reads.push(`${table} ${from}`);
        return (data[table] ?? []).filter((r) => {
          const day = r.calendar as string;
          return day >= from && day <= to;
        });
      },
      pause: async () => undefined,
    };
    return { files, reads, io };
  }

  test("json is one file, the same text as stringifying everything at once", async () => {
    const h = harness();
    expect(await writeExport(bundle, "json", now, h.io)).toBe(1);
    expect([...h.files.keys()]).toEqual(["qcy-health-2026-11-02T10-00-00.json"]);
    expect([...h.files.values()][0]).toBe(
      JSON.stringify({ app: "qcy", version: 1, exportedAt: now.toISOString(), ...data }, null, 2),
    );
  });

  test("csv is one file per table with rows, one header however many pages", async () => {
    const h = harness();
    expect(await writeExport(bundle, "csv", now, h.io)).toBe(2);
    expect(h.files.get("qcy-steps-2026-11-02T10-00-00.csv")).toBe(toCsv(data.steps!));
    expect(h.files.get("qcy-weight-2026-11-02T10-00-00.csv")).toBe(toCsv(data.weight!));
  });

  test("rows are read a month at a time, from the table's first day", async () => {
    const h = harness();
    await writeExport(bundle, "csv", now, h.io);
    expect(h.reads.filter((r) => r.startsWith("steps"))).toEqual([
      "steps 20260115",
      "steps 20260201",
      "steps 20260301",
      "steps 20260401",
    ]);
  });

  test("a failed write reaches the caller", async () => {
    const h = harness("20260320");
    await expect(writeExport(bundle, "json", now, h.io)).rejects.toThrow("disk full");
  });

  test("the count covers every table", () => {
    expect(rowCount(bundle)).toBe(4);
    expect(rowCount({ to: "20260101", tables: { steps: { count: 0, first: null } } })).toBe(0);
  });

  test("month pages cross a year and end on the last day", () => {
    expect(monthPages("20251220", "20260105")).toEqual([
      { from: "20251220", to: "20251231" },
      { from: "20260101", to: "20260105" },
    ]);
    expect(monthPages("20260110", "20260120")).toEqual([{ from: "20260110", to: "20260120" }]);
  });
});

test("a height left alone is not rewritten by the inch rounding", () => {
  const shown = heightInput(171, "imperial");
  expect(heightFromInput(shown, "imperial")).toBe(170);
  expect(heightFromInput(shown, "imperial", 171)).toBe(171);
  expect(heightFromInput(shown + 1, "imperial", 171)).toBe(173);
  expect(heightFromInput(180, "metric", 171)).toBe(180);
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

  test("the battery item moves on when the phone's own page cannot grant it", () => {
    const battery = (stage?: "request" | "list" | "noList") =>
      permissionItems(health, stage).find((item) => item.key === "batteryExempt")!;
    expect(battery()).toMatchObject({ action: "battery" });
    expect(battery().actionLabel).toBeUndefined();
    expect(battery("list")).toMatchObject({
      action: "batteryList",
      actionLabel: "Open battery optimization",
    });
    expect(battery("list").steps).toContain("Don't optimize");
    expect(battery("noList").steps).toContain("adb shell dumpsys deviceidle whitelist");
    // The list row keeps saying what it is for, whatever the stage.
    expect(battery("list").why).toBe(battery().why);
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
