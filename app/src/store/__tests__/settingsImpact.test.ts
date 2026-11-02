import { expect, test } from "bun:test";

import { DEFAULT_SETTINGS, settingsImpact } from "../settingsModel";

test("buds gain changes during an EQ edit wake nothing", () => {
  const next = { ...DEFAULT_SETTINGS, budsBaseMasterGainDb: -3 };
  expect(settingsImpact(next, DEFAULT_SETTINGS)).toEqual({
    watch: false,
    notificationFilter: false,
    weatherPlace: false,
    budsReady: false,
  });
});

test("a watch setting reaches reconcile only", () => {
  const next = { ...DEFAULT_SETTINGS, clock24h: !DEFAULT_SETTINGS.clock24h };
  expect(settingsImpact(next, DEFAULT_SETTINGS)).toMatchObject({
    watch: true,
    notificationFilter: false,
  });
});

test("notification switches update the filter too", () => {
  const next = { ...DEFAULT_SETTINGS, notifyOthers: !DEFAULT_SETTINGS.notifyOthers };
  expect(settingsImpact(next, DEFAULT_SETTINGS).notificationFilter).toBe(true);
});

test("appearance is the app's alone and defaults to system", () => {
  expect(DEFAULT_SETTINGS.appearance).toBe("system");
  const next = { ...DEFAULT_SETTINGS, appearance: "dark" as const };
  expect(settingsImpact(next, DEFAULT_SETTINGS).watch).toBe(false);
});

test("the week start is the app's alone and defaults to Saturday", () => {
  expect(DEFAULT_SETTINGS.weekStart).toBe(6);
  const next = { ...DEFAULT_SETTINGS, weekStart: 1 as const };
  expect(settingsImpact(next, DEFAULT_SETTINGS)).toEqual({
    watch: false,
    notificationFilter: false,
    weatherPlace: false,
    budsReady: false,
  });
});

test("a new weather place pushes weather and is not a watch setting", () => {
  const place = { name: "Dhaka", region: "", country: "", latitude: 1, longitude: 2 };
  expect(settingsImpact({ ...DEFAULT_SETTINGS, weatherPlace: place }, DEFAULT_SETTINGS)).toEqual({
    watch: false,
    notificationFilter: false,
    weatherPlace: true,
    budsReady: false,
  });
});
