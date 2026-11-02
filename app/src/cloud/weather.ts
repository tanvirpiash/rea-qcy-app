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
  obsTimeLong?: number;
  temp?: Num;
  feelsLike?: Num;
  icon?: string;
  text?: string;
  humidity?: Num;
  pressure?: Num;
  aqi?: Num;
  pm25?: Num;
  windDir?: string;
  windScale?: string;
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
  sunrise?: string;
  sunset?: string;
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
      })),
    },
  };
}
