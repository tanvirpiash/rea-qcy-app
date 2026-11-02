import { describe, expect, test } from "bun:test";

import { revealOffset } from "../keyboardMath";

const base = { top: 100, bottom: 148, offset: 0, viewport: 300, margin: 16 };

describe("revealOffset", () => {
  test("leaves a field alone when it is already in view", () => {
    expect(revealOffset(base)).toBe(0);
  });

  test("scrolls down just enough for a field below the frame", () => {
    expect(revealOffset({ ...base, top: 400, bottom: 448 })).toBe(164);
  });

  test("scrolls up for a field above the frame, never past the top", () => {
    expect(revealOffset({ ...base, top: 200, bottom: 248, offset: 500 })).toBe(184);
    expect(revealOffset({ ...base, top: 4, bottom: 52, offset: 500 })).toBe(0);
  });

  test("shows the top of a field taller than the frame", () => {
    expect(revealOffset({ ...base, top: 400, bottom: 900 })).toBe(384);
  });

  test("does nothing before the frame has been measured", () => {
    expect(revealOffset({ ...base, top: 400, bottom: 448, viewport: 0, offset: 7 })).toBe(7);
  });
});
