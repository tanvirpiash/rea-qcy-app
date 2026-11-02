import { describe, expect, test } from "bun:test";

import { MUSIC_CONTROL } from "../../protocols/watch";
import { mediaCommandFor } from "../phoneBridge";

describe("watch music button", () => {
  test("a stale play press pauses music that is already playing", () => {
    expect(mediaCommandFor(MUSIC_CONTROL.play, true)).toBe("pause");
  });

  test("a stale pause press starts music that is stopped", () => {
    expect(mediaCommandFor(MUSIC_CONTROL.pause, false)).toBe("play");
  });

  test("matching presses do what they say", () => {
    expect(mediaCommandFor(MUSIC_CONTROL.play, false)).toBe("play");
    expect(mediaCommandFor(MUSIC_CONTROL.pause, true)).toBe("pause");
  });

  test("skip ignores the state, volume is not a media command", () => {
    expect(mediaCommandFor(MUSIC_CONTROL.next, true)).toBe("next");
    expect(mediaCommandFor(MUSIC_CONTROL.previous, false)).toBe("previous");
    expect(mediaCommandFor(MUSIC_CONTROL.volumeUp, true)).toBeNull();
  });
});
