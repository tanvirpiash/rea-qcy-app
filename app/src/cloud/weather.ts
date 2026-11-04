/** The weather response and its conversion to the watch payload. Pure. */

import {
  type FutureWeather,
  TEMPERATURE_UNIT,
  type TodayWeather,
  weatherCodeFromQWeather,
} from "../protocols/watch";

/** The real API sends numbers as strings (captured/weather.json), so everything is lenient. */
type Num = number | string | undefined;

export interface NowWeather {
  cityName?: string;
  /** Local to the place, with its offset, such as `2026-11-02T12:21+06:00`. */
  obsTime?: string;
  obsTimeLong?: number;
  temp?: Num;
  feelsLike?: Num;
  icon?: string;
  text?: string;
  humidity?: Num;
  pressure?: Num;
  aqi?: Num;
  pm25?: Num;
  /** Degrees from north. */
  wind360?: Num;
  /** 16-point compass in English, such as `NNW`. */
  windDir?: string;
  /** Beaufort range, such as `1-3`. */
  windScale?: string;
  /** km/h. */
  windSpeed?: Num;
  weatherHour?: { fxTime: string; temp: Num; icon: string; text: string }[];
}

export interface DayForecast {
  fxDate: string;
  tempMax: Num;
  tempMin: Num;
  iconDay: string;
  iconNight?: string;
  textDay: string;
  textNight?: string;
  /** `HH:mm` local to the place, on `fxDate`. Absent on a day without one (moonrise often). */
  sunrise?: string;
  sunset?: string;
  moonrise?: string;
  moonset?: string;
  /** 800 new moon .. 807 waning crescent. */
  moonPhaseIcon?: string;
  humidity?: Num;
  uvIndex?: Num;
}

export interface WeatherBean {
  nowWeather?: NowWeather | null;
  weather?: DayForecast[] | null;
}

export const toInt = (value: Num, fallback: number): number => {
  const n = typeof value === "number" ? value : Number.parseFloat(value ?? "");
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};

const toFahrenheit = (celsius: number): number => Math.trunc(celsius * 1.8 + 32);

const HOURS = 24;

/** The real forecast when the server has one, otherwise the current conditions held flat. */
function hourlyForecast(
  now: NowWeather,
  code: number,
  current: number,
  temp: (celsius: number) => number,
  options: { now: number },
) {
  const forecast = (now.weatherHour ?? []).flatMap((hour) => {
    const timestamp = Date.parse(hour.fxTime);
    return Number.isNaN(timestamp)
      ? []
      : [
          {
            timestamp: timestamp / 1000,
            code: weatherCodeFromQWeather(hour.icon),
            temperature: temp(toInt(hour.temp, 0)),
          },
        ];
  });
  if (forecast.length >= HOURS) return forecast.slice(0, HOURS);
  return Array.from({ length: HOURS }, (_, hour) => ({
    timestamp: options.now + hour * 3600,
    code,
    temperature: current,
  }));
}

/** The watch's directions (spec 5a.14) for the 8 sectors clockwise from north. 0 is none. */
const SECTORS = [8, 1, 2, 3, 4, 5, 6, 7];
const COMPASS = "N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW".split(" ");

/** Watch wind direction from degrees, or the compass name when the degrees are missing. */
export function windDirection(now: NowWeather): number {
  if (toInt(now.windSpeed, -1) === 0) return 0;
  let degrees = Number.parseFloat(String(now.wind360 ?? ""));
  if (!Number.isFinite(degrees)) {
    const point = COMPASS.indexOf((now.windDir ?? "").trim().toUpperCase());
    if (point < 0) return 0;
    degrees = point * 22.5;
  }
  // Negative is the server's "variable": no single direction to show.
  if (degrees < 0) return 0;
  return SECTORS[Math.round((degrees % 360) / 45) % 8]!;
}

/** Lowest km/h of Beaufort forces 1..12. */
const BEAUFORT_KMH = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];

/**
 * Watch wind level: 0 is a breeze up to force 2, then 1 for force 3-4 up to 9 for 11-12. From the
 * speed when there is one, otherwise the top of the Beaufort range.
 */
export function windLevel(now: NowWeather): number {
  const speed = Number.parseFloat(String(now.windSpeed ?? ""));
  const force = Number.isFinite(speed)
    ? BEAUFORT_KMH.filter((kmh) => speed >= kmh).length
    : toInt(now.windScale?.split("-").pop(), 0);
  return Math.min(9, Math.max(0, force - 2));
}

const ZONE = /(?:[+-]\d{2}:\d{2}|Z)$/;

/**
 * Unix seconds for a place's `HH:mm` on `date`, in the place's own offset (taken from the
 * observation time), or the phone's when the server gave none. 0 when absent: the watch's "none".
 */
export function placeTime(date: string, time: string | undefined, obsTime?: string): number {
  if (!time || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,2}:\d{2}$/.test(time)) return 0;
  const zone = ZONE.exec(obsTime ?? "")?.[0] ?? "";
  const ms = Date.parse(`${date}T${time.padStart(5, "0")}:00${zone}`);
  return Number.isNaN(ms) ? 0 : Math.floor(ms / 1000);
}

/** Server moon icons 800..807 are the watch's phases 1..8 in the same order. 0 is unknown. */
export function moonPhase(icon: string | undefined): number {
  const phase = toInt(icon, 0) - 799;
  return phase >= 1 && phase <= 8 ? phase : 0;
}

/** Neutral values: the payload has no way to say "unknown". */
const NOW_DEFAULTS = { pm25: 5, aqi: 200, humidity: 50 };

export interface WatchWeather {
  today: TodayWeather;
  /** Atmospheric pressure in mb, 0 when unknown. */
  pressure: number;
  /** Null with fewer than 7 days: the payload needs 6 days after today. */
  future: FutureWeather | null;
}

/**
 * The server answers in Celsius, so `fahrenheit` converts here.
 */
export function toWatchWeather(
  bean: WeatherBean,
  options: { fahrenheit: boolean; now: number },
): WatchWeather | null {
  const now = bean.nowWeather;
  if (!now) return null;
  const temp = options.fahrenheit ? toFahrenheit : (c: number) => c;
  const days = bean.weather ?? [];
  const current = temp(toInt(now.temp, 0));
  const code = weatherCodeFromQWeather(now.icon ?? "");
  const today: TodayWeather = {
    unit: options.fahrenheit ? TEMPERATURE_UNIT.fahrenheit : TEMPERATURE_UNIT.celsius,
    aqi: toInt(now.aqi, NOW_DEFAULTS.aqi),
    city: now.cityName ?? "",
    current,
    highest: days[0] ? temp(toInt(days[0].tempMax, 0)) : current,
    lowest: days[0] ? temp(toInt(days[0].tempMin, 0)) : current,
    code,
    pm25: toInt(now.pm25, NOW_DEFAULTS.pm25),
    publishTime: Math.floor((now.obsTimeLong ?? options.now * 1000) / 1000),
    humidity: toInt(now.humidity, NOW_DEFAULTS.humidity),
    windDirection: windDirection(now),
    windLevel: windLevel(now),
    uv: Math.max(0, toInt(days[0]?.uvIndex, 0)),
  };
  const pressure = toInt(now.pressure, 0);
  if (days.length < 7) return { today, pressure, future: null };
  return {
    today,
    pressure,
    future: {
      updateTime: options.now,
      hours: hourlyForecast(now, code, current, temp, options),
      days: days.slice(1, 7).map((day, i) => ({
        timestamp: options.now + (i + 1) * 86400,
        code: weatherCodeFromQWeather(day.iconDay ?? ""),
        highest: temp(toInt(day.tempMax, 0)),
        lowest: temp(toInt(day.tempMin, 0)),
        sunrise: placeTime(day.fxDate, day.sunrise, now.obsTime),
        sunset: placeTime(day.fxDate, day.sunset, now.obsTime),
        moonRise: placeTime(day.fxDate, day.moonrise, now.obsTime),
        moonSet: placeTime(day.fxDate, day.moonset, now.obsTime),
        moonPhase: moonPhase(day.moonPhaseIcon),
        humidity: Math.max(0, toInt(day.humidity, 0)),
        uv: Math.max(0, toInt(day.uvIndex, 0)),
      })),
    },
  };
}
