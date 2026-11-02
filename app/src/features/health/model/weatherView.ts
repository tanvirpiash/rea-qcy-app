/** The weather response as a screen shows it. Pure, and null with no current conditions. */

import { celsiusToFahrenheit } from "@/health";
import type { WeatherBean } from "@/cloud/weather";

import { shortDay, weekdayShort } from "./format";

/** Mapped onto lucide icons in the UI. Codes are QWeather's, as the server sends them. */
export type WeatherKind =
  | "clear"
  | "partly"
  | "cloudy"
  | "rain"
  | "storm"
  | "snow"
  | "fog"
  | "wind"
  | "unknown";

export function weatherKind(icon: string | undefined): WeatherKind {
  const code = Number(icon);
  if (!Number.isFinite(code) || !icon) return "unknown";
  if (code === 100 || code === 150) return "clear";
  if ((code >= 101 && code <= 103) || (code >= 151 && code <= 153)) return "partly";
  if (code === 104) return "cloudy";
  if (code >= 302 && code <= 304) return "storm";
  if (code >= 300 && code < 400) return "rain";
  if (code >= 400 && code < 500) return "snow";
  if (code >= 500 && code <= 502) return "fog";
  if (code >= 503 && code < 600) return "wind";
  return "unknown";
}

const number = (value: number | string | undefined): number | null => {
  const n = typeof value === "number" ? value : Number.parseFloat(value ?? "");
  return Number.isFinite(n) ? n : null;
};

export interface HourForecast {
  key: string;
  label: string;
  temp: string;
  kind: WeatherKind;
}

export interface DayRow {
  key: string;
  label: string;
  text: string;
  high: string;
  low: string;
  kind: WeatherKind;
}

export interface WeatherFact {
  label: string;
  value: string;
}

export interface WeatherView {
  city: string;
  temp: string;
  text: string;
  kind: WeatherKind;
  high: string | null;
  low: string | null;
  hours: HourForecast[];
  days: DayRow[];
  facts: WeatherFact[];
}

export function temperature(
  celsius: number | string | undefined,
  fahrenheit: boolean,
): string | null {
  const c = number(celsius);
  if (c === null) return null;
  return `${fahrenheit ? celsiusToFahrenheit(c) : Math.trunc(c)}°`;
}

/** `2026-11-02T18:00+06:00`: the hour as written, which is already the place's local time. */
const hourOf = (fxTime: string): string => fxTime.slice(11, 16);

const fact = (label: string, value: string | null): WeatherFact[] =>
  value === null ? [] : [{ label, value }];

export function weatherView(
  bean: WeatherBean | null | undefined,
  options: { fahrenheit: boolean; nowMs: number },
): WeatherView | null {
  const now = bean?.nowWeather;
  if (!now) return null;
  const temp = temperature(now.temp, options.fahrenheit);
  if (temp === null) return null;
  const { fahrenheit, nowMs } = options;
  const week = bean?.weather ?? [];
  const today = week[0];
  // The server sends hours out of order and starts in the past.
  const hours = (now.weatherHour ?? [])
    .flatMap((h) => {
      const at = Date.parse(h.fxTime);
      return Number.isNaN(at) || at < nowMs - 3_600_000 ? [] : [{ at, h }];
    })
    .sort((a, b) => a.at - b.at)
    .slice(0, 24)
    .map(({ at, h }) => ({
      key: String(at),
      label: hourOf(h.fxTime),
      temp: temperature(h.temp, fahrenheit) ?? "--",
      kind: weatherKind(h.icon),
    }));
  // A day the server sent without a date can't be labelled, and must not take the screen down.
  const days = week.flatMap((d, i) => {
    if (typeof d.fxDate !== "string") return [];
    const compact = d.fxDate.replaceAll("-", "");
    return [
      {
        key: d.fxDate,
        label: i === 0 ? "Today" : `${weekdayShort(compact)} ${shortDay(compact)}`,
        text: d.textDay ?? "",
        high: temperature(d.tempMax, fahrenheit) ?? "--",
        low: temperature(d.tempMin, fahrenheit) ?? "--",
        kind: weatherKind(d.iconDay),
      },
    ];
  });
  const humidity = number(now.humidity);
  const pressure = number(now.pressure);
  const uv = number(today?.uvIndex);
  return {
    city: now.cityName ?? "",
    temp,
    text: now.text ?? "",
    kind: weatherKind(now.icon),
    high: temperature(today?.tempMax, fahrenheit),
    low: temperature(today?.tempMin, fahrenheit),
    hours,
    days,
    facts: [
      ...fact("Feels like", temperature(now.feelsLike, fahrenheit)),
      ...fact("Humidity", humidity === null ? null : `${humidity}%`),
      ...fact("Wind", now.windDir ? `${now.windDir} ${now.windScale ?? ""}`.trim() : null),
      ...fact("Pressure", pressure === null ? null : `${pressure} hPa`),
      ...fact("UV index", uv === null ? null : String(uv)),
      ...fact("Sunrise", today?.sunrise ?? null),
      ...fact("Sunset", today?.sunset ?? null),
    ],
  };
}
