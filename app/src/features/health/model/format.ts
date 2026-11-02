/** Display formatting. Pure: canonical values come in, text goes out. */

import { type Calendar, fromCalendar, kmToMiles } from "@/health";

export const NO_VALUE = "--";

export type Units = "metric" | "imperial";

/** "7h 20m", "45m". Null and negative read as no value. */
export function formatMinutes(minutes: number | null): string {
  if (minutes === null || minutes < 0) return NO_VALUE;
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  if (h === 0) return `${m}m`;
  return m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`;
}

/** Minute of day as a clock time. */
export function clockLabel(minuteOfDay: number, clock24h: boolean): string {
  const m = ((Math.round(minuteOfDay) % 1440) + 1440) % 1440;
  const hour = Math.floor(m / 60);
  const minute = String(m % 60).padStart(2, "0");
  if (clock24h) return `${String(hour).padStart(2, "0")}:${minute}`;
  return `${hour % 12 === 0 ? 12 : hour % 12}:${minute} ${hour < 12 ? "am" : "pm"}`;
}

export const minuteOfDay = (epochSeconds: number): number => {
  const d = new Date(epochSeconds * 1000);
  return d.getHours() * 60 + d.getMinutes();
};

export const timeOf = (epochSeconds: number, clock24h: boolean): string =>
  clockLabel(minuteOfDay(epochSeconds), clock24h);

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const monthName = (monthIndex: number): string => MONTHS[monthIndex] ?? "";

/** With the year, for a date that may be decades away. */
export function fullDate(calendar: Calendar): string {
  const d = fromCalendar(calendar);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function dayLabel(calendar: Calendar): string {
  const d = fromCalendar(calendar);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export const shortDay = (calendar: Calendar): string => {
  const d = fromCalendar(calendar);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

export const weekdayLetter = (calendar: Calendar): string =>
  WEEKDAYS[fromCalendar(calendar).getDay()]!.slice(0, 1);

export const weekdayShort = (calendar: Calendar): string =>
  WEEKDAYS[fromCalendar(calendar).getDay()]!;

export const dayOfMonth = (calendar: Calendar): string => String(fromCalendar(calendar).getDate());

export function monthLabel(calendar: Calendar): string {
  const d = fromCalendar(calendar);
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export const hourLabel = (hour: number, clock24h: boolean): string =>
  clock24h
    ? String(hour).padStart(2, "0")
    : `${hour % 12 === 0 ? 12 : hour % 12}${hour < 12 ? "a" : "p"}`;

export interface Quantity {
  value: string;
  unit: string;
}

export function distance(km: number, units: Units): Quantity {
  return units === "imperial"
    ? { value: kmToMiles(km).toFixed(2), unit: "mi" }
    : { value: km.toFixed(2), unit: "km" };
}

export const distanceText = (km: number, units: Units): string => {
  const q = distance(km, units);
  return `${q.value} ${q.unit}`;
};

const LB_PER_KG = 2.2046226;
const CM_PER_INCH = 2.54;

export const kgToLb = (kg: number): number => kg * LB_PER_KG;
export const lbToKg = (lb: number): number => lb / LB_PER_KG;
export const cmToInches = (cm: number): number => cm / CM_PER_INCH;
export const inchesToCm = (inches: number): number => inches * CM_PER_INCH;

export const weightText = (kg: number, units: Units): string =>
  units === "imperial" ? `${kgToLb(kg).toFixed(1)} lb` : `${kg.toFixed(1)} kg`;

export function heightText(cm: number, units: Units): string {
  if (units === "metric") return `${Math.round(cm)} cm`;
  const total = Math.round(cmToInches(cm));
  return `${Math.floor(total / 12)}'${total % 12}"`;
}

/** "Just now", "12 min ago", "3 h ago", "2 days ago". */
export function ageLabel(thenMs: number, nowMs: number): string {
  const minutes = Math.floor((nowMs - thenMs) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Yesterday" : `${days} days ago`;
}
