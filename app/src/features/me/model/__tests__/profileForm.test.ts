import { describe, expect, test } from "bun:test";

import { birthBounds, birthIsValid, profileFormChanged } from "../profile";

describe("profileFormChanged", () => {
  const opened = {
    nickname: "Tanvir",
    gender: "male",
    birthDate: "20000101",
    height: 175,
    weight: 70,
    avatarUri: null,
  };

  test("the form as opened has nothing to lose", () => {
    expect(profileFormChanged({ ...opened }, opened)).toBe(false);
  });

  test("a space around the name is not a change", () => {
    expect(profileFormChanged({ ...opened, nickname: " Tanvir " }, opened)).toBe(false);
  });

  test("each field counts", () => {
    expect(profileFormChanged({ ...opened, nickname: "T" }, opened)).toBe(true);
    expect(profileFormChanged({ ...opened, gender: "female" }, opened)).toBe(true);
    expect(profileFormChanged({ ...opened, birthDate: "20000102" }, opened)).toBe(true);
    expect(profileFormChanged({ ...opened, height: 176 }, opened)).toBe(true);
    expect(profileFormChanged({ ...opened, weight: 70.5 }, opened)).toBe(true);
    expect(profileFormChanged({ ...opened, avatarUri: "file:///a.jpg" }, opened)).toBe(true);
  });
});

describe("birthBounds", () => {
  test("its limits are the first and last days birthIsValid takes", () => {
    const today = "20261102";
    const { min, max } = birthBounds(today);
    expect(min).toBe("19060101");
    expect(max).toBe("20261101");
    expect(birthIsValid(min, today)).toBe(true);
    expect(birthIsValid(max, today)).toBe(true);
    expect(birthIsValid("19051231", today)).toBe(false);
    expect(birthIsValid(today, today)).toBe(false);
  });
});
