import { expect, test } from "bun:test";

import { fromHex } from "../../lib/bytes";
import { describeWatchEvent } from "../eventContext";

test("an event carries its bytes and what was going on", () => {
  const now = new Date(2026, 10, 3, 9, 1, 0).getTime();
  const text = describeWatchEvent(
    { eventType: 0, eventInfo: 0, raw: fromHex("01 D1 AC 01 04") },
    {
      now,
      battery: { percent: 61, charging: false },
      lastMovementAt: now - 30_000,
      heartRate: { rate: 72, time: (now - 300_000) / 1000 },
      musicPlaying: true,
      findWatch: 0,
      lastForegroundAt: null,
    },
  );
  expect(text).toBe(
    "device event: type 0 info 0, raw 01 D1 AC 01 04 | phone Tue 09:01:00 | battery 61% | " +
      "last steps push 30 s ago | heart 72 5 min ago | music playing | find watch 0 | app opened never",
  );
});

test("unknowns say so", () => {
  const text = describeWatchEvent(
    { eventType: 3, eventInfo: 4, raw: fromHex("01 D1 AC 01 02 03 04") },
    {
      now: 0,
      battery: { percent: 100, charging: true },
      lastMovementAt: null,
      heartRate: null,
      musicPlaying: false,
      findWatch: 1,
      lastForegroundAt: 0,
    },
  );
  expect(text).toContain("battery 100% charging");
  expect(text).toContain("last steps push never");
  expect(text).toContain("heart none");
  expect(text).toContain("app opened 0 s ago");
});
