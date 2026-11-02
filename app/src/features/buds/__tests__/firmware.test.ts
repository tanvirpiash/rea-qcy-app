import { describe, expect, test } from "bun:test";

import { classifyBudsFirmware } from "@/cloud/budsFirmware";

import { firmwareCopy } from "../firmwareStatus";

describe("classifyBudsFirmware", () => {
  test("the real null response is unknown, never up to date", () => {
    expect(classifyBudsFirmware("2.0.5", null).verdict).toBe("unknown");
  });
  test("a newer released version is an update", () => {
    const result = classifyBudsFirmware("2.0.5", {
      state: "1",
      currentVersion: "2.0.6",
      remarks: "Fixes",
    });
    expect(result).toEqual({ verdict: "updateAvailable", latest: "2.0.6", remarks: "Fixes" });
  });
  test("a named release no newer than ours supports up to date", () => {
    expect(classifyBudsFirmware("2.0.5", { state: "0", currentVersion: "2.0.5" }).verdict).toBe(
      "upToDate",
    );
    expect(classifyBudsFirmware("2.0.5", { currentVersion: "2.0.4" }).verdict).toBe("upToDate");
  });
  test("a newer version in an unreleased state claims nothing", () => {
    expect(classifyBudsFirmware("2.0.5", { state: "0", currentVersion: "2.0.6" }).verdict).toBe(
      "unknown",
    );
  });
  test("a numeric state counts", () => {
    expect(classifyBudsFirmware("2.0.5", { state: 1, currentVersion: "3.0.0" }).verdict).toBe(
      "updateAvailable",
    );
  });
  test("blank or unreadable versions are unknown", () => {
    expect(classifyBudsFirmware("2.0.5", { currentVersion: "" }).verdict).toBe("unknown");
    expect(classifyBudsFirmware("2.0.5", { currentVersion: "beta" }).verdict).toBe("unknown");
    expect(classifyBudsFirmware("", { currentVersion: "2.0.6" }).verdict).toBe("unknown");
  });
});

describe("firmwareCopy", () => {
  test("an update points at the QCY app and nothing else", () => {
    expect(firmwareCopy("updateAvailable", "2.0.6")).toEqual({
      title: "Version 2.0.6 is available",
      detail: "Update using the QCY app",
    });
  });
  test("only upToDate says up to date", () => {
    expect(firmwareCopy("upToDate", "").title).toBe("Up to date");
    for (const check of ["unknown", "checking"] as const) {
      expect(firmwareCopy(check, "").title).not.toContain("Up to date");
    }
  });
});
