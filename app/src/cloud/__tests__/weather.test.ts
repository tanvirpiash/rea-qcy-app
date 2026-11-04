import { expect, test } from "bun:test";

import capture from "../../../../docs/re/captured/weather.json";
import {
  moonPhase,
  placeTime,
  toInt,
  toWatchWeather,
  type WeatherBean,
  windDirection,
  windLevel,
} from "../weather";

const bean = capture.data as unknown as WeatherBean;
const options = { fahrenheit: false, now: 1_793_600_460 };

test("real capture converts, numbers arrive as strings", () => {
  const result = toWatchWeather(bean, options)!;
  expect(result.today).toMatchObject({
    unit: 0,
    current: 32,
    highest: 33,
    lowest: 25,
    aqi: 2,
    pm25: 26,
    humidity: 55,
    city: "Tongi",
    code: 1,
  });
  expect(result.future?.hours).toHaveLength(24);
  expect(result.future?.days).toHaveLength(6);
  // The capture has a real hourly forecast, so it is not a flat fill.
  expect(new Set(result.future?.hours.map((h) => h.temperature)).size).toBeGreaterThan(1);
  expect(result.future?.hours[0]?.timestamp).toBeGreaterThan(1_793_000_000);
});

test("neutral defaults for missing values", () => {
  const { today } = toWatchWeather({ nowWeather: { temp: "20", icon: "100" } }, options)!;
  expect(today).toMatchObject({ pm25: 5, aqi: 200, humidity: 50, highest: 20 });
});

test("no hourly data falls back to the current conditions", () => {
  const days = Array.from({ length: 7 }, () => ({
    fxDate: "",
    tempMax: 1,
    tempMin: 0,
    iconDay: "100",
    textDay: "",
  }));
  const future = toWatchWeather({ nowWeather: { temp: 5 }, weather: days }, options)?.future;
  expect(future?.hours.every((h) => h.temperature === 5)).toBe(true);
});

test("fewer than 7 days skips the future call", () => {
  expect(toWatchWeather({ nowWeather: { temp: 1 }, weather: [] }, options)?.future).toBeNull();
});

test("fahrenheit converts locally", () => {
  const { today } = toWatchWeather(
    { nowWeather: { temp: "20" } },
    { ...options, fahrenheit: true },
  )!;
  expect(today).toMatchObject({ unit: 1, current: 68 });
});

test("no current weather is nothing to push", () => {
  expect(toWatchWeather({ nowWeather: null }, options)).toBeNull();
});

test("toInt", () => {
  expect(toInt("26.804", 0)).toBe(26);
  expect(toInt(undefined, 5)).toBe(5);
  expect(toInt("bad", 5)).toBe(5);
});

test("the capture fills wind, UV, sun and moon", () => {
  const result = toWatchWeather(bean, options)!;
  // wind360 339 is nearest north; 9 km/h is force 2, the watch's breeze; UV from today's forecast.
  expect(result.today).toMatchObject({ windDirection: 8, windLevel: 0, uv: 3 });
  const tomorrow = result.future!.days[0]!;
  // 2026-11-03 at +06:00.
  expect(tomorrow.sunrise).toBe(Date.parse("2026-11-03T06:05:00+06:00") / 1000);
  expect(tomorrow.sunset).toBe(Date.parse("2026-11-03T17:18:00+06:00") / 1000);
  expect(tomorrow.moonRise).toBe(Date.parse("2026-11-03T00:22:00+06:00") / 1000);
  expect(tomorrow.moonSet).toBe(Date.parse("2026-11-03T13:34:00+06:00") / 1000);
  expect(tomorrow).toMatchObject({ moonPhase: 8, humidity: 71, uv: 5 });
});

test("wind direction", () => {
  expect(windDirection({ wind360: "45", windSpeed: "10" })).toBe(1);
  expect(windDirection({ wind360: "180", windSpeed: "10" })).toBe(4);
  expect(windDirection({ wind360: "350", windSpeed: "10" })).toBe(8);
  expect(windDirection({ wind360: "300", windSpeed: "10" })).toBe(7);
  expect(windDirection({ windDir: "SW", windSpeed: "10" })).toBe(5);
  expect(windDirection({ wind360: "90", windSpeed: "0" })).toBe(0);
  expect(windDirection({ wind360: "-1" })).toBe(0);
  expect(windDirection({})).toBe(0);
});

test("wind level", () => {
  expect(windLevel({ windSpeed: "9" })).toBe(0);
  expect(windLevel({ windSpeed: "15" })).toBe(1);
  expect(windLevel({ windSpeed: "45" })).toBe(4);
  expect(windLevel({ windSpeed: "200" })).toBe(9);
  expect(windLevel({ windScale: "4-5" })).toBe(3);
  expect(windLevel({})).toBe(0);
});

test("place times and moon phases", () => {
  expect(placeTime("2026-11-03", "06:05", "2026-11-02T12:21+06:00")).toBe(1_793_664_300);
  expect(placeTime("2026-11-03", undefined, "")).toBe(0);
  expect(placeTime("bad", "06:05")).toBe(0);
  expect(moonPhase("800")).toBe(1);
  expect(moonPhase("807")).toBe(8);
  expect(moonPhase("900")).toBe(0);
  expect(moonPhase(undefined)).toBe(0);
});
