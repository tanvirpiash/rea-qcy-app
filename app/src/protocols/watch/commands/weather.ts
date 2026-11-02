/** Weather (spec 5a.14, 5d.8). */

import { ack, ackFd, bare, type Command, frag, query, setByte, short } from "../command";
import { fitU8Length, i16, tlv2, u16, u32, u8, utf16be } from "../codec";

const WEATHER = 0x01e0;

export const TEMPERATURE_UNIT = { celsius: 0, fahrenheit: 1 } as const;
export const setTemperatureUnit = (unit: number) => setByte(WEATHER, 0xab02, unit);

export const WEATHER_ERROR = { network: 0, position: 1, switchOff: 2 } as const;
export const setWeatherError = (type: number) => setByte(WEATHER, 0xab03, type);

/** Unit 1 is mb. The decimal scale is unknown (spec 5a.14). */
export const setAtmospherePressure = (pressure: number, unit = 1, decimal = 0): Command<void> =>
  ack(short(0x01, 0xe0, 0xab, 0x01, 0x05, u16(pressure), u8(unit), u16(decimal)), WEATHER, 0xab01);

export const getFutureWeatherSupport = (): Command<number[]> =>
  query(bare(WEATHER, 0xaa01), WEATHER, 0xaa01, (m) => {
    const n = m.packet[4] ?? 0;
    if (n === 0) return [0];
    return n > 2 ? [] : [...m.packet.subarray(5, 5 + n)];
  });

export interface TodayWeather {
  /** 0 C, 1 F. */
  unit: number;
  aqi: number;
  city: string;
  current: number;
  highest: number;
  lowest: number;
  /** Weather code, see weatherCodeFromQWeather. */
  code: number;
  pm25: number;
  publishTime: number;
  windDirection?: number;
  windLevel?: number;
  humidity: number;
  uv?: number;
}

export function encodeTodayWeather(w: TodayWeather): Uint8Array {
  return Uint8Array.from([
    ...tlv2(0xab, 0x02, [u8(w.unit)]),
    ...tlv2(0xab, 0x04, u16(w.aqi)),
    ...tlv2(0xab, 0x05, fitU8Length(utf16be(w.city))),
    ...tlv2(0xab, 0x06, i16(w.current)),
    ...tlv2(0xab, 0x07, i16(w.highest)),
    ...tlv2(0xab, 0x08, i16(w.lowest)),
    ...tlv2(0xab, 0x09, [u8(w.code)]),
    ...tlv2(0xab, 0x0a, [u8(w.pm25)]),
    ...tlv2(0xab, 0x0b, u32(w.publishTime)),
    ...tlv2(0xab, 0x0c, [u8(w.windDirection ?? 0), u8(w.windLevel ?? 0)]),
    ...tlv2(0xab, 0x0f, [u8(w.humidity), u8(w.uv ?? 0)]),
  ]);
}

export const setTodayWeather = (w: TodayWeather): Command<void> =>
  ackFd(frag(WEATHER, 0xabab, encodeTodayWeather(w)), WEATHER, 0xabab);

export interface HourWeather {
  timestamp: number;
  code: number;
  temperature: number;
}

export interface DayWeather {
  timestamp: number;
  highest: number;
  lowest: number;
  code: number;
  moonPhase?: number;
  moonRise?: number;
  moonSet?: number;
  sunrise?: number;
  sunset?: number;
  humidity?: number;
  uv?: number;
}

export interface FutureWeather {
  updateTime: number;
  hours: HourWeather[];
  days: DayWeather[];
}

export function encodeFutureWeather(w: FutureWeather): Uint8Array {
  const out: number[] = [0xab, 0x0b, 4, ...u32(w.updateTime)];
  for (const h of w.hours) {
    out.push(0xab, 0x0d, 0x0d, 0x01, 4, ...u32(h.timestamp));
    out.push(0x02, 1, u8(h.code), 0x03, 2, ...i16(h.temperature));
  }
  for (const d of w.days) {
    out.push(0xab, 0x0e, 0x32, 0x01, 2, ...i16(d.highest), 0x02, 2, ...i16(d.lowest));
    out.push(0x03, 1, u8(d.moonPhase ?? 0));
    out.push(0x04, 4, ...u32(d.moonRise ?? 0), 0x05, 4, ...u32(d.moonSet ?? 0));
    out.push(0x06, 1, u8(d.code));
    out.push(0x07, 4, ...u32(d.sunrise ?? 0), 0x08, 4, ...u32(d.sunset ?? 0));
    out.push(0x09, 4, ...u32(d.timestamp));
    out.push(0x0a, 1, u8(d.humidity ?? 0), 0x0b, 1, u8(d.uv ?? 0));
  }
  return Uint8Array.from(out);
}

/** A clone can wait for the FD ack of the one outstanding push (spec 5a.14). */
export const setFutureWeather = (w: FutureWeather): Command<void> =>
  ackFd(frag(WEATHER, 0xabab, encodeFutureWeather(w)), WEATHER, 0xabab);

const ICON_TO_CODE: [number[], number][] = [
  [[100, 150], 0],
  [[101, 102, 103, 151, 152, 153], 1],
  [[104], 2],
  [[300, 301, 350, 351], 3],
  [[302, 303], 4],
  [[304], 5],
  [[305], 7],
  [[306], 8],
  [[307], 9],
  [[310], 10],
  [[311], 11],
  [[312], 12],
  [[457], 13],
  [[400], 14],
  [[401], 15],
  [[402], 16],
  [[403], 17],
  [[501], 18],
  [[313], 19],
  [[507, 508], 20],
  [[314], 21],
  [[315], 22],
  [[316], 23],
  [[317], 24],
  [[318], 25],
  [[408], 26],
  [[409], 27],
  [[410], 28],
  [[504], 29],
  [[503], 30],
  [[502], 53],
];

/** QWeather icon code to watch code. Non-numeric input counts as 101, unknown as 99. */
export function weatherCodeFromQWeather(icon: string): number {
  const value = /^\d+$/.test(icon) ? Number(icon) : 101;
  return ICON_TO_CODE.find(([icons]) => icons.includes(value))?.[1] ?? 99;
}
