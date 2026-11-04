/** Building blocks shared by the watch screens. */

import { useState } from "react";
import { Pressable, View } from "react-native";

import { Button, Chip, Notice, Sheet, Text, useOpenCount, Wheel } from "../../components";
import { DeviceNotice } from "../devices/DeviceLink";
import { haptic } from "../../lib/haptics";
import { useSettingsStore, useWatchStore } from "../../store";
import { radius, space, useTheme } from "../../theme";
import { pad2, weekDays } from "./format";
import { useWatchOnline } from "./session";

/** Shown instead of nothing at the top of every screen that needs the watch. */
export function ConnectionBanner({ offlineNote }: { offlineNote?: string }) {
  const online = useWatchOnline();
  const failed = useWatchStore((s) => s.configFailed);
  if (!online) return <DeviceNotice kind="watch" note={offlineNote} />;
  if (failed.length === 0) return null;
  return (
    <Notice messages={["The watch has not accepted your last change. It will be tried again."]} />
  );
}

/** True while the watch has refused the config item `name`. Retried at the next change or session. */
export const useConfigFailed = (name: string) =>
  useWatchStore((s) => s.configFailed.includes(name));

/** Subtitle for a row whose setting the watch has not taken. */
export const NOT_ACCEPTED = "The watch has not accepted this yet";

/** The day buttons are 42: this reaches the 48 tap target without touching their neighbours. */
const DAY_HIT_SLOP = { top: 3, bottom: 3, left: 2, right: 2 };

/**
 * Days of the week as toggles in the app's week order, with shortcut chips. The bits are the
 * watch's week bits (Sun 0x01 .. Sat 0x40) and do not move with the week start.
 */
export function DayPicker({
  title,
  days,
  presets,
  onChange,
}: {
  /** What the choice means, shown above the days. */
  title: string;
  days: number;
  presets: readonly { label: string; days: number }[];
  onChange(days: number): void;
}) {
  const { colors } = useTheme();
  const weekStart = useSettingsStore((s) => s.weekStart);
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="label" tone="muted">
        {title}
      </Text>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {weekDays(weekStart).map((day) => {
          const on = (days & day.bit) !== 0;
          return (
            <Pressable
              key={day.name}
              accessibilityRole="checkbox"
              accessibilityLabel={day.name}
              accessibilityState={{ checked: on }}
              hitSlop={DAY_HIT_SLOP}
              onPress={() => {
                haptic.select();
                onChange(days ^ day.bit);
              }}
              style={{
                width: 42,
                height: 42,
                borderRadius: radius.pill,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: on ? colors.accent : colors.surfaceRaised,
              }}
            >
              <Text variant="label" tone={on ? "onAccent" : "text"}>
                {day.short}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: "row", gap: space.sm }}>
        {presets.map((preset) => (
          <Chip
            key={preset.label}
            label={preset.label}
            selected={days === preset.days}
            onPress={() => onChange(preset.days)}
          />
        ))}
      </View>
    </View>
  );
}

/** Hour and minute wheels. Always 24 h: it is an input, not a display. */
export function TimeWheels({
  minute,
  onChange,
}: {
  minute: number;
  onChange(minute: number): void;
}) {
  const hour = Math.floor(minute / 60);
  const rest = minute % 60;
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "center",
        alignItems: "center",
        gap: space.md,
      }}
    >
      <Wheel
        count={24}
        value={hour}
        label="Hour"
        format={pad2}
        onChange={(h) => onChange(h * 60 + rest)}
      />
      <Text variant="heading">:</Text>
      <Wheel
        count={60}
        value={rest}
        label="Minute"
        format={pad2}
        onChange={(m) => onChange(hour * 60 + m)}
      />
    </View>
  );
}

function TimeForm({
  minute,
  onSave,
  onClose,
}: {
  minute: number;
  onSave(minute: number): void;
  onClose(): void;
}) {
  const [draft, setDraft] = useState(minute);
  return (
    <View style={{ gap: space.md }}>
      <TimeWheels minute={draft} onChange={setDraft} />
      <Button
        label="Save"
        onPress={() => {
          onSave(draft);
          onClose();
        }}
      />
    </View>
  );
}

export function TimeSheet({
  visible,
  title,
  minute,
  onSave,
  onClose,
}: {
  visible: boolean;
  title: string;
  minute: number;
  onSave(minute: number): void;
  onClose(): void;
}) {
  const opened = useOpenCount(visible);
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <TimeForm key={opened} minute={minute} onSave={onSave} onClose={onClose} />
    </Sheet>
  );
}
