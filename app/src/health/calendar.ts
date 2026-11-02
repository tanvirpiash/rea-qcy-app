/** yyyyMMdd helpers. All local-time and DST-safe: they work on calendar dates, not on 86400 s. */

export type Calendar = string;

export const toCalendar = (date: Date): Calendar =>
  `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;

export const fromCalendar = (calendar: Calendar): Date =>
  new Date(
    Number(calendar.slice(0, 4)),
    Number(calendar.slice(4, 6)) - 1,
    Number(calendar.slice(6, 8)),
  );

export function addDays(calendar: Calendar, days: number): Calendar {
  const d = fromCalendar(calendar);
  d.setDate(d.getDate() + days);
  return toCalendar(d);
}

export function daysBetween(from: Calendar, to: Calendar): number {
  const utc = (c: Calendar) =>
    Date.UTC(Number(c.slice(0, 4)), Number(c.slice(4, 6)) - 1, Number(c.slice(6, 8)));
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

export function calendarRange(from: Calendar, to: Calendar): Calendar[] {
  const out: Calendar[] = [];
  for (let c = from; c <= to; c = addDays(c, 1)) out.push(c);
  return out;
}

export interface DateRange {
  from: Calendar;
  to: Calendar;
}

/** Every week in the app starts here, as `Date.getDay` counts: Saturday to Friday (owner). */
export const WEEK_START = 6;

/** `Date.getDay` values in the order the app shows a week. */
export const WEEK_ORDER: readonly number[] = Array.from(
  { length: 7 },
  (_, i) => (WEEK_START + i) % 7,
);

/** How far into its week a day is: 0 on the first day, 6 on the last. */
export const dayOfWeek = (calendar: Calendar): number =>
  (fromCalendar(calendar).getDay() - WEEK_START + 7) % 7;

export function weekOf(calendar: Calendar): DateRange {
  const from = addDays(calendar, -dayOfWeek(calendar));
  return { from, to: addDays(from, 6) };
}

export function monthOf(calendar: Calendar): DateRange {
  const d = fromCalendar(calendar);
  return {
    from: toCalendar(new Date(d.getFullYear(), d.getMonth(), 1)),
    to: toCalendar(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
  };
}

/** Selector lists of the detail screens: newest last (`get14Date`, `get8Week`, `get12Month`). */
export const last14Days = (today: Calendar): Calendar[] =>
  Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));

export const last8Weeks = (today: Calendar): DateRange[] =>
  Array.from({ length: 8 }, (_, i) => weekOf(addDays(today, (i - 7) * 7)));

export function last12Months(today: Calendar): DateRange[] {
  const d = fromCalendar(today);
  return Array.from({ length: 12 }, (_, i) =>
    monthOf(toCalendar(new Date(d.getFullYear(), d.getMonth() + i - 11, 1))),
  );
}
