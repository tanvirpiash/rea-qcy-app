import { describe, expect, test } from "bun:test";

import { WatchDisconnectedError, WatchParameterError } from "../../../protocols/watch/errors";
import { FaceFileError } from "../faceFile";
import { canRetryFace, deleteSavedFaceText, faceFailureText } from "../faceJob";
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

describe("a face file that fails its check", () => {
  test("says why and cannot be retried", () => {
    const error = new FaceFileError("damaged");
    expect(faceFailureText(error, false)).toBe("This face file is damaged. Download it again.");
    expect(canRetryFace(error)).toBe(false);
  });
});

describe("deleteSavedFaceText", () => {
  test("a gallery face can come back from the internet", () => {
    expect(deleteSavedFaceText("gallery", false)).toBe(
      "Installing it again will need the internet.",
    );
  });

  test("a face only from a file warns it is the only copy", () => {
    expect(deleteSavedFaceText("file", true)).toBe(
      "The face stays on your watch. This is the only copy: the gallery does not have this face.",
    );
  });

  test("without a gallery answer it still warns", () => {
    expect(deleteSavedFaceText("unknown", false)).toContain("only copy");
  });
});
