import { describe, expect, test } from "bun:test";

import captured from "../../../../docs/re/captured/firmware-watch.json";
import { parseFirmwareRelease } from "../../protocols/watch/firmware";
import { watchFirmwareLabel, watchFirmwareParam, watchFirmwareVerdict } from "../firmware";

const release = (currentVersion: string, firmwareUrl = "http://x/f.bin") => ({
  currentVersion,
  firmwareUrl,
  remarks: "",
});

describe("watch firmware version", () => {
  test("the request carries no V, the label does", () => {
    expect(watchFirmwareParam("V002464")).toBe("002464");
    expect(watchFirmwareParam("002464")).toBe("002464");
    expect(watchFirmwareLabel("002464")).toBe("V002464");
    expect(watchFirmwareLabel("V002464")).toBe("V002464");
    expect(watchFirmwareLabel("")).toBe("");
  });
});

describe("firmware verdict", () => {
  test("the real null response is unknown, never up to date", () => {
    expect(watchFirmwareVerdict("002464", parseFirmwareRelease(captured.data))).toBe("unknown");
  });

  test("a failed lookup is unknown", () => {
    expect(watchFirmwareVerdict("002464", null)).toBe("unknown");
  });

  test("compares against a real record", () => {
    expect(watchFirmwareVerdict("002464", release("002500"))).toBe("updateAvailable");
    expect(watchFirmwareVerdict("002464", release("V002500"))).toBe("updateAvailable");
    expect(watchFirmwareVerdict("002464", release("002464"))).toBe("upToDate");
    expect(watchFirmwareVerdict("002464", release("002400"))).toBe("upToDate");
  });

  test("a record with no file or a different version shape proves nothing", () => {
    expect(watchFirmwareVerdict("002464", release("002500", ""))).toBe("unknown");
    expect(watchFirmwareVerdict("002464", release(""))).toBe("unknown");
    expect(watchFirmwareVerdict("002464", release("2.5.0"))).toBe("unknown");
  });

  test("no version from the watch yet is unknown", () => {
    expect(watchFirmwareVerdict("", release("002500"))).toBe("unknown");
  });
});
