/** A month of days. The cycle screen colours them; the date sheet just picks one. */

import { useState } from "react";
import { Pressable, View } from "react-native";

import { Text } from "@/components";
import { type Calendar, fromCalendar } from "@/health";
import { haptic } from "@/lib/haptics";
import { radius, space, useTheme } from "@/theme";

import { dayOfMonth, monthName, weekdayLetter } from "./model/format";
import { monthGrid, shiftMonth } from "./model/cycle";
import { Pager } from "./ui";

export interface DayMark {
  background?: string;
  /** Solid mark, or a ring for a prediction: never colour alone. */
  outline?: string;
  /** Used with `background`. */
  onBackground?: string;
}

export function MonthCalendar({
  selected,
  max,
  min,
  mark,
  onPress,
  onMonthChange,
}: {
  selected?: Calendar;
  /** Later days are disabled. */
  max?: Calendar;
  min?: Calendar;
  mark?(calendar: Calendar): DayMark | null;
  onPress?(calendar: Calendar): void;
  onMonthChange?(year: number, monthIndex: number): void;
}) {
  const { colors } = useTheme();
  const [page, setPage] = useState(() => {
    const d = selected ? fromCalendar(selected) : new Date();
    return { year: d.getFullYear(), monthIndex: d.getMonth() };
  });
  const go = (by: number) => {
    const next = shiftMonth(page.year, page.monthIndex, by);
    setPage(next);
    onMonthChange?.(next.year, next.monthIndex);
  };
  const cells = monthGrid(page.year, page.monthIndex);
  const nextFirst = shiftMonth(page.year, page.monthIndex, 1);
  const canGoNext =
    !max || `${nextFirst.year}${String(nextFirst.monthIndex + 1).padStart(2, "0")}01` <= max;
  return (
    <View style={{ gap: space.sm }}>
      <Pager
        label={`${monthName(page.monthIndex)} ${page.year}`}
        onPrevious={() => go(-1)}
        onNext={() => go(1)}
        canGoNext={canGoNext}
      />
      <View style={{ flexDirection: "row" }}>
        {cells.slice(0, 7).map((cell) => (
          <Text
            key={cell.calendar}
            variant="caption"
            tone="muted"
            style={{ flex: 1, textAlign: "center" }}
          >
            {weekdayLetter(cell.calendar)}
          </Text>
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {cells.map((cell) => {
          const disabled =
            (max !== undefined && cell.calendar > max) ||
            (min !== undefined && cell.calendar < min) ||
            !onPress;
          const dayMark = cell.outside ? null : (mark?.(cell.calendar) ?? null);
          const isSelected = cell.calendar === selected;
          return (
            <View key={cell.calendar} style={{ width: `${100 / 7}%`, alignItems: "center" }}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected, disabled }}
                disabled={disabled}
                onPress={() => {
                  haptic.select();
                  onPress?.(cell.calendar);
                }}
                style={{
                  width: 40,
                  height: 40,
                  margin: 2,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: radius.pill,
                  opacity: cell.outside ? 0.35 : disabled && !dayMark ? 0.45 : 1,
                  backgroundColor: isSelected ? colors.accent : dayMark?.background,
                  borderWidth: dayMark?.outline ? 1.5 : 0,
                  borderColor: dayMark?.outline,
                }}
              >
                <Text
                  variant="label"
                  numeric
                  style={{
                    color: isSelected ? colors.onAccent : (dayMark?.onBackground ?? colors.text),
                  }}
                >
                  {dayOfMonth(cell.calendar)}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}
