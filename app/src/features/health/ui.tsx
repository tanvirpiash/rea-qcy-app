/** Pieces shared by the health and Me screens. */

import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react-native";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { Card, IconButton, Sheet, Text } from "@/components";
import type { Calendar } from "@/health";
import { haptic } from "@/lib/haptics";
import { iconSize, MIN_TAP, radius, space, useTheme } from "@/theme";

import { holdDelay, holdStride } from "./holdRepeat";
import { MonthCalendar } from "./MonthCalendar";
import type { Stat } from "./model/metricView";

/** Label-value tiles, two or three to a row. */
export function StatGrid({ stats, columns = 3 }: { stats: Stat[]; columns?: number }) {
  if (stats.length === 0) return null;
  return (
    <Card style={{ flexDirection: "row", flexWrap: "wrap", rowGap: space.lg }}>
      {stats.map((s) => (
        <View key={s.label} style={{ width: `${100 / columns}%`, gap: space.xs }}>
          <Text variant="label" tone="muted" numberOfLines={1}>
            {s.label}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: space.xs }}>
            <Text variant="heading" numeric numberOfLines={1}>
              {s.value}
            </Text>
            {s.unit !== undefined && s.unit !== "" && (
              <Text variant="caption" tone="muted">
                {s.unit}
              </Text>
            )}
          </View>
        </View>
      ))}
    </Card>
  );
}

export interface ShareRow {
  label: string;
  percent: number;
  detail?: string;
  /** 0..1, how strong the bar's tint is. */
  emphasis: number;
}

/** Labelled percentage bars: heart bands and sleep stages. */
export function ShareBars({ rows, color }: { rows: ShareRow[]; color: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: space.md }}>
      {rows.map((row) => (
        <View key={row.label} style={{ gap: space.xs }}>
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Text variant="label" style={{ flex: 1 }}>
              {row.label}
            </Text>
            {row.detail && (
              <Text variant="label" tone="muted" numeric>
                {row.detail}
              </Text>
            )}
            <Text variant="label" numeric style={{ minWidth: 36, textAlign: "right" }}>
              {Math.round(row.percent)}%
            </Text>
          </View>
          <View
            style={{ height: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised }}
          >
            <View
              style={{
                height: 6,
                width: `${Math.min(100, Math.max(0, row.percent))}%`,
                borderRadius: radius.pill,
                backgroundColor: color,
                opacity: 0.45 + 0.55 * row.emphasis,
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Previous, label, next. Used for days, weeks, months and calendar pages. */
export function Pager({
  label,
  onPrevious,
  onNext,
  canGoNext = true,
  onLabelPress,
}: {
  label: string;
  onPrevious(): void;
  onNext(): void;
  canGoNext?: boolean;
  onLabelPress?(): void;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <IconButton
        icon={ChevronLeft}
        label="Previous"
        onPress={() => {
          haptic.select();
          onPrevious();
        }}
      />
      <Pressable
        accessibilityRole={onLabelPress ? "button" : "text"}
        accessibilityHint={onLabelPress ? "Pick a date" : undefined}
        disabled={!onLabelPress}
        onPress={onLabelPress}
        style={{ flex: 1, minHeight: MIN_TAP, alignItems: "center", justifyContent: "center" }}
      >
        <Text numeric>{label}</Text>
      </Pressable>
      <IconButton
        icon={ChevronRight}
        label="Next"
        disabled={!canGoNext}
        onPress={() => {
          haptic.select();
          onNext();
        }}
      />
    </View>
  );
}

/** A date picked from a month grid. `max` greys out later days. */
export function DateSheet({
  visible,
  title,
  value,
  min,
  max,
  onPick,
  onClose,
}: {
  visible: boolean;
  title: string;
  value: Calendar;
  /** With this, the month label opens a month and year picker. */
  min?: Calendar;
  max: Calendar;
  onPick(calendar: Calendar): void;
  onClose(): void;
}) {
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <MonthCalendar
        selected={value}
        min={min}
        max={max}
        onPress={(calendar) => {
          onPick(calendar);
          onClose();
        }}
      />
    </Sheet>
  );
}

/** A number changed by tapping or holding its buttons: goals, lengths, profile values. */
export function Stepper({
  value,
  min,
  max,
  step = 1,
  format = String,
  onChange,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  format?(value: number): string;
  onChange(value: number): void;
  label: string;
}) {
  // A hold outlives renders: each repeat needs the value and handler as they are by then.
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const release = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
  };
  useEffect(() => release, []);

  /** False when it is already at the limit. */
  const bump = (by: number): boolean => {
    const { value: current, onChange: change } = latest.current;
    const next = Math.min(max, Math.max(min, Math.round((current + by) * 10) / 10));
    if (next === current) return false;
    haptic.select();
    change(next);
    return true;
  };

  /** Repeats until release. At the limit the button is disabled and may not report the release. */
  const repeat = (by: number, tick = 0) => {
    release();
    if (!bump(by * holdStride(tick))) return;
    hold.current = setTimeout(() => repeat(by, tick + 1), holdDelay(tick));
  };

  const button = (icon: typeof Plus, by: number, name: string, off: boolean) => (
    <IconButton
      filled
      icon={icon}
      label={`${name} ${label}`}
      size={iconSize.md}
      disabled={off}
      onPress={() => bump(by)}
      onLongPress={() => repeat(by)}
      onPressOut={release}
    />
  );
  return (
    <View
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: format(value) }}
      style={{ flexDirection: "row", alignItems: "center", gap: space.md }}
    >
      {button(Minus, -step, "Decrease", value <= min)}
      <Text variant="heading" numeric style={{ flex: 1, textAlign: "center" }}>
        {format(value)}
      </Text>
      {button(Plus, step, "Increase", value >= max)}
    </View>
  );
}

/** Soft card used for a short explanation or a prompt. */
export function NoteCard({ children }: { children: ReactNode }) {
  return <Card raised>{children}</Card>;
}

export function useOpen() {
  const [open, setOpen] = useState(false);
  return { open, show: () => setOpen(true), hide: () => setOpen(false) };
}
