/** The Day/Week/Month period a metric screen shows. Local data goes back as far as it exists. */

import {
  addDays,
  type Calendar,
  type DateRange,
  fromCalendar,
  monthOf,
  toCalendar,
  weekOf,
} from "@/health";

import { dayLabel, monthLabel, shortDay } from "./format";

export type PeriodKind = "day" | "week" | "month";

export const PERIOD_OPTIONS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
] as const;

export function periodOf(kind: PeriodKind, anchor: Calendar): DateRange {
  if (kind === "day") return { from: anchor, to: anchor };
  return kind === "week" ? weekOf(anchor) : monthOf(anchor);
}

/** The anchor one period earlier or later. Months land on the 1st, so 31 Mar never skips Feb. */
export function shiftAnchor(kind: PeriodKind, anchor: Calendar, direction: -1 | 1): Calendar {
  if (kind === "day") return addDays(anchor, direction);
  if (kind === "week") return addDays(anchor, direction * 7);
  const d = fromCalendar(anchor);
  return toCalendar(new Date(d.getFullYear(), d.getMonth() + direction, 1));
}

/** The next period starts after today: the future holds no data. */
export const canGoForward = (kind: PeriodKind, anchor: Calendar, today: Calendar): boolean =>
  periodOf(kind, shiftAnchor(kind, anchor, 1)).from <= today;

export function periodLabel(kind: PeriodKind, anchor: Calendar, today: Calendar): string {
  if (kind === "day") return anchor === today ? "Today" : dayLabel(anchor);
  if (kind === "month") return monthLabel(anchor);
  const { from, to } = weekOf(anchor);
  return weekOf(today).from === from ? "This week" : `${shortDay(from)} – ${shortDay(to)}`;
}
