import { describe, expect, test } from "bun:test";

import { watchNotificationText } from "../phoneBridge";

describe("watchNotificationText", () => {
  test("keeps a title and text as they are", () => {
    expect(watchNotificationText("Ann", "hello", "Chat")).toEqual({
      title: "Ann",
      content: "hello",
    });
  });

  test("an empty title becomes the app's label", () => {
    expect(watchNotificationText("", "hello", "Chat")).toEqual({
      title: "Chat",
      content: "hello",
    });
  });

  test("with no label the text stands in for the title", () => {
    for (const label of [null, undefined, "", "  "]) {
      expect(watchNotificationText("", "hello", label)).toEqual({
        title: "hello",
        content: "hello",
      });
    }
  });

  test("a title alone also fills the body, which the watch has always had", () => {
    expect(watchNotificationText("Ann", "", null)).toEqual({ title: "Ann", content: "Ann" });
  });

  test("only both empty is dropped, spaces counting as empty", () => {
    expect(watchNotificationText("", "", "Chat")).toBeNull();
    expect(watchNotificationText("  ", "\n", "Chat")).toBeNull();
  });
});
