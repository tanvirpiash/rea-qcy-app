import { expect, test } from "bun:test";

import { bumpPatch } from "./build-apk";

test("bumps only the patch number", () => {
  expect(bumpPatch("1.0.0")).toBe("1.0.1");
  expect(bumpPatch("1.2.9")).toBe("1.2.10");
});

test("refuses a version it can't read", () => {
  expect(() => bumpPatch("1.0")).toThrow();
});
