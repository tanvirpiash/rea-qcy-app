import { describe, expect, test } from "bun:test";

import { WatchDisconnectedError, WatchParameterError } from "../../../protocols/watch/errors";
import { canRetryFace, faceFailureText } from "../faceJob";
import { lockedCallModes } from "../format";

describe("faceFailureText", () => {
  test("a drop never claims the watch is unchanged", () => {
    const text = faceFailureText(new WatchDisconnectedError(), false);
    expect(text).toContain("not installed");
    expect(text).not.toContain("Nothing was changed");
  });

  test("warns when the replaced face was deleted first", () => {
    expect(faceFailureText(new WatchDisconnectedError(), true)).toContain("may be gone");
  });
});

describe("canRetryFace", () => {
  test("a drop can be retried, a file too large cannot", () => {
    expect(canRetryFace(new WatchDisconnectedError())).toBe(true);
    expect(canRetryFace(new WatchParameterError("too large"))).toBe(false);
  });
});

describe("lockedCallModes", () => {
  test("online nothing is locked", () => {
    expect(lockedCallModes("bluetooth", true)).toEqual([]);
  });

  test("offline only the watch's own switch is locked", () => {
    expect(lockedCallModes("reminder", false)).toEqual(["bluetooth"]);
    expect(lockedCallModes("off", false)).toEqual(["bluetooth"]);
    expect(lockedCallModes("bluetooth", false)).toEqual(["off", "reminder"]);
  });
});
