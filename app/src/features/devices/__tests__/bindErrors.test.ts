import { expect, test } from "bun:test";

import { WatchBindError } from "../../../protocols/watch/errors";
import { bindErrorText } from "../bindErrors";

test("each bind failure has its own words, none show the raw reason", () => {
  const reasons = [
    "cancelled-on-watch",
    "confirm-timeout",
    "pairing-no-response",
    "no-restart-after-account-change",
    "gatt-setup-failed",
  ] as const;
  const texts = reasons.map((reason) => bindErrorText(new WatchBindError(reason)));
  expect(new Set(texts).size).toBe(reasons.length);
  for (const [i, text] of texts.entries()) expect(text).not.toContain(reasons[i]!);
});

test("anything else is a generic retry", () => {
  expect(bindErrorText(new Error("boom"))).toContain("try again");
});
