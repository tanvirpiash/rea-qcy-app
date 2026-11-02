import { expect, test } from "bun:test";

import capture from "../../../../docs/re/captured/weather.json";
import { toInt, toWatchWeather, type WeatherBean } from "../weather";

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
