import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DevicesRepository, type BoundDevice } from "../repositories/devices";
import { classifyDatabaseError, probeDatabase, resetDatabase, type ResetSteps } from "../reset";
import { createRawDb, createTestDb } from "./bunDb";

const device = (kind: BoundDevice["kind"], over: Partial<BoundDevice> = {}): BoundDevice => ({
  kind,
  deviceId: `AA:${kind}`,
  modelId: 1,
  name: kind,
  productName: kind,
  classicMac: null,
  otherMac: null,
  colorIndex: null,
  firmwareVersion: null,
  boundAt: 1,
  lastConnectedAt: null,
  lastBattery: null,
  ...over,
});

function steps(over: Partial<ResetSteps> = {}) {
  const log: string[] = [];
  const mark = (name: string) => async () => {
    log.push(name);
  };
  const flow: ResetSteps = {
    hold: async () => {
      log.push("hold");
      return true;
    },
    readDevices: async () => {
      log.push("read");
      return [device("watch"), device("buds")];
    },
    close: mark("close"),
    remove: mark("remove"),
    reopen: mark("reopen"),
    saveDevice: async (d) => {
      log.push(`save ${d.kind}`);
    },
    release: () => log.push("release"),
    ...over,
  };
  return { flow, log };
}

describe("reset order", () => {
  test("reads the devices before the file goes, and puts them back after", async () => {
    const { flow, log } = steps();
    expect(await resetDatabase(flow)).toEqual({ status: "done", kept: ["watch", "buds"] });
    expect(log).toEqual([
      "hold",
      "read",
      "close",
      "remove",
      "reopen",
      "save watch",
      "save buds",
      "release",
    ]);
  });

  test("an active transaction stops it before anything is touched", async () => {
    const { flow, log } = steps({ hold: async () => false });
    expect(await resetDatabase(flow)).toEqual({ status: "busy" });
    expect(log).toEqual([]);
  });

  test("unreadable devices do not stop the reset, and mean adding them again", async () => {
    const { flow, log } = steps({
      readDevices: async () => {
        throw new Error("file is not a database");
      },
    });
    expect(await resetDatabase(flow)).toEqual({ status: "done", kept: [] });
    expect(log).toContain("remove");
  });

  test("what the running app holds stands in for an unreadable table", async () => {
    const { flow } = steps({ readDevices: async () => null });
    expect(await resetDatabase(flow, [device("buds")])).toEqual({ status: "done", kept: ["buds"] });
  });

  test("the file wins over memory when it can be read", async () => {
    const { flow } = steps({ readDevices: async () => [] });
    expect(await resetDatabase(flow, [device("buds")])).toEqual({ status: "done", kept: [] });
  });

  test("a damaged record is dropped, the other kept", async () => {
    const { flow } = steps({
      readDevices: async () => [device("watch", { deviceId: "" }), device("buds")],
    });
    expect(await resetDatabase(flow)).toEqual({ status: "done", kept: ["buds"] });
    const { flow: failing } = steps({
      saveDevice: async (d) => {
        if (d.kind === "watch") throw new Error("constraint");
      },
    });
    expect(await resetDatabase(failing)).toEqual({ status: "done", kept: ["buds"] });
  });

  test("a failed delete reports it, reopens what is there and releases waiting work", async () => {
    const error = new Error("no delete");
    const { flow, log } = steps({
      remove: async () => {
        throw error;
      },
    });
    expect(await resetDatabase(flow)).toEqual({ status: "failed", error });
    expect(log.slice(-2)).toEqual(["reopen", "release"]);
  });

  test("a failed reopen after the delete still releases", async () => {
    const error = new Error("no open");
    const { flow, log } = steps({
      reopen: async () => {
        throw error;
      },
    });
    expect(await resetDatabase(flow)).toEqual({ status: "failed", error });
    expect(log.at(-1)).toBe("release");
  });
});

describe("what counts as damage", () => {
  test.each([
    ["Error code 5: database is locked"],
    ["SQLITE_BUSY"],
    ["database table is locked"],
    ["database or disk is full"],
    ["out of memory"],
    ["Timed out"],
  ])("%s passes by itself", (message) => {
    expect(classifyDatabaseError(new Error(message))).toBe("transient");
  });

  test.each([
    ["file is not a database"],
    ["database disk image is malformed"],
    ["no such table: bound_devices"],
  ])("%s is damage", (message) => {
    expect(classifyDatabaseError(new Error(message))).toBe("damaged");
  });

  test("a clean check and a locked one are not damage, a bad check is", async () => {
    expect(await probeDatabase(async () => ({ quick_check: "ok" }))).toBe("ok");
    expect(await probeDatabase(async () => ({ quick_check: "*** page 3 bad" }))).toBe("damaged");
    expect(
      await probeDatabase(async () => {
        throw new Error("database is locked");
      }),
    ).toBe("transient");
  });

  test("PRAGMA quick_check really answers under that column name", async () => {
    const db = await createTestDb();
    expect(
      await probeDatabase(() =>
        db.getFirstAsync<{ quick_check: unknown }>("PRAGMA quick_check(1)"),
      ),
    ).toBe("ok");
  });
});

describe("on real files", () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  test("devices survive from a readable file, and garbage reads as none", async () => {
    dir = mkdtempSync(join(tmpdir(), "qcy-reset-"));
    const readable = await createTestDb();
    const repo = new DevicesRepository(readable);
    await repo.save(device("watch"));
    expect((await repo.list()).map((d) => d.kind)).toEqual(["watch"]);

    const path = join(dir, "broken.db");
    writeFileSync(path, "this is not a sqlite file, not even close, and it never was.".repeat(200));
    const broken = new DevicesRepository(createRawDb(path));
    await expect(broken.list()).rejects.toThrow();

    const fresh = await createTestDb();
    const { flow } = steps({
      readDevices: () => broken.list(),
      saveDevice: (d) => new DevicesRepository(fresh).save(d),
    });
    expect(await resetDatabase(flow, [])).toEqual({ status: "done", kept: [] });
    expect(await new DevicesRepository(fresh).list()).toEqual([]);
  });
});
