import { expect, test } from "bun:test";

import { formatString, t, tArray } from "./index";

test("format specifiers", () => {
  expect(formatString("%s of %d", ["a", 2.9])).toBe("a of 2");
  expect(formatString("%2$s %1$s", ["a", "b"])).toBe("b a");
  expect(formatString("%.1f km", [1.24])).toBe("1.2 km");
  expect(formatString("%d%%", [50])).toBe("50%");
  expect(formatString("%s", [])).toBe("%s");
});

test("real strings", () => {
  expect(t("add_device")).toBe("Add device");
  expect(t("about_curversion", "1.0")).toBe("Current version: V1.0");
  expect(tArray("quick_reply").length).toBeGreaterThan(0);
});
