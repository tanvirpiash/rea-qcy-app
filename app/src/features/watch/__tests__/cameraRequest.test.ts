import { describe, expect, test } from "bun:test";

import { CAMERA_CLOSE, CAMERA_OPEN, cameraRequestToOpen } from "../cameraRequest";

const open = { instruction: CAMERA_OPEN, seq: 3 };

describe("cameraRequestToOpen", () => {
  test("opens for a new request", () => {
    expect(cameraRequestToOpen(open, 2, false)).toEqual({ open: true, handledSeq: 3 });
  });

  test("waits behind the lock, without marking it handled", () => {
    expect(cameraRequestToOpen(open, 2, true)).toEqual({ open: false, handledSeq: 2 });
    expect(cameraRequestToOpen(open, 2, false).open).toBe(true);
  });

  test("a close that came while locked cancels the wait", () => {
    const close = { instruction: CAMERA_CLOSE, seq: 4 };
    expect(cameraRequestToOpen(close, 2, false)).toEqual({ open: false, handledSeq: 4 });
  });

  test("a handled request never reopens, such as on each later unlock", () => {
    expect(cameraRequestToOpen(open, 3, false).open).toBe(false);
  });

  test("forgets the number when the store is cleared, since it restarts", () => {
    expect(cameraRequestToOpen(null, 3, false)).toEqual({ open: false, handledSeq: undefined });
    expect(cameraRequestToOpen({ ...open, seq: 1 }, undefined, false).open).toBe(true);
  });
});
