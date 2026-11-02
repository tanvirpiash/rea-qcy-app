/** A month of days. The cycle screen colours them; the date sheet just picks one. */

import { useState } from "react";
import { Pressable, View } from "react-native";

import { Text } from "@/components";
import { type Calendar, fromCalendar } from "@/health";
import { haptic } from "@/lib/haptics";
import { useSettingsStore } from "@/store";
import { radius, space, useTheme } from "@/theme";

import { dayLabel, dayOfMonth, monthName, weekdayLetter } from "./model/format";
import { clampMonth, monthGrid, shiftMonth } from "./model/cycle";
import { MonthYearSheet } from "./MonthYearSheet";
import { Pager } from "./ui";

export interface DayMark {
  background?: string;
  /** Solid mark, or a ring for a prediction: never colour alone. */
  outline?: string;
  /** Used with `background`. */
  onBackground?: string;
  /** What the mark means, for TalkBack. */
  label?: string;
}

/** Keeps a 40 circle clear of its neighbours on a 360 dp card, where a column is about 40 wide. */
const DAY_HIT_SLOP = { top: 4, bottom: 4 };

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
  const weekStart = useSettingsStore((s) => s.weekStart);
  const [page, setPage] = useState(() => {
    const d = selected ? fromCalendar(selected) : new Date();
    return { year: d.getFullYear(), monthIndex: d.getMonth() };
  });
  const [picking, setPicking] = useState(false);
  const turnTo = (next: { year: number; monthIndex: number }) => {
    setPage(next);
    onMonthChange?.(next.year, next.monthIndex);
  };
  const go = (by: number) => turnTo(shiftMonth(page.year, page.monthIndex, by));
  // Limits on both sides give the picker its range of years.
  const range = min !== undefined && max !== undefined ? { min, max } : null;
  const cells = monthGrid(page.year, page.monthIndex, weekStart);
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
        onLabelPress={range ? () => setPicking(true) : undefined}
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
                accessibilityLabel={[dayLabel(cell.calendar), dayMark?.label]
                  .filter(Boolean)
                  .join(", ")}
                accessibilityState={{ selected: isSelected, disabled }}
                hitSlop={DAY_HIT_SLOP}
                disabled={disabled}
                onPress={() => {
                  haptic.select();
                  onPress?.(cell.calendar);
                }}
                style={{
                  width: 40,
                  height: 40,
                  marginVertical: 2,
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
      {range && (
        <MonthYearSheet
          visible={picking}
          year={page.year}
          monthIndex={page.monthIndex}
          min={range.min}
          max={range.max}
          onPick={(year, monthIndex) => turnTo(clampMonth(year, monthIndex, range.min, range.max))}
          onClose={() => setPicking(false)}
        />
      )}
    </View>
  );
}
