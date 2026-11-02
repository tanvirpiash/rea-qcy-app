/** Building blocks shared by the watch screens. */

import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { Button, Notice, Sheet, Text } from "../../components";
import { DeviceNotice } from "../devices/DeviceLink";
import { haptic } from "../../lib/haptics";
import { useWatchStore } from "../../store";
import { radius, space, useTheme } from "../../theme";
import { pad2 } from "./format";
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

const WHEEL_ROW = 48;
const WHEEL_ROWS = 3;

function Wheel({
  count,
  value,
  onChange,
  label,
}: {
  count: number;
  value: number;
  onChange(value: number): void;
  label: string;
}) {
  const { colors } = useTheme();
  const settle = (y: number) => {
    const next = Math.min(count - 1, Math.max(0, Math.round(y / WHEEL_ROW)));
    if (next !== value) {
      haptic.select();
      onChange(next);
    }
  };
  return (
    <View style={{ width: 88, height: WHEEL_ROW * WHEEL_ROWS }}>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: WHEEL_ROW,
          left: 0,
          right: 0,
          height: WHEEL_ROW,
          borderRadius: radius.pill,
          backgroundColor: colors.surfaceRaised,
        }}
      />
      <ScrollView
        accessibilityLabel={label}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        snapToInterval={WHEEL_ROW}
        decelerationRate="fast"
        contentOffset={{ x: 0, y: value * WHEEL_ROW }}
        contentContainerStyle={{ paddingVertical: WHEEL_ROW }}
        onMomentumScrollEnd={(e) => settle(e.nativeEvent.contentOffset.y)}
        onScrollEndDrag={(e) => settle(e.nativeEvent.contentOffset.y)}
      >
        {Array.from({ length: count }, (_, n) => (
          <View
            key={n}
            style={{ height: WHEEL_ROW, alignItems: "center", justifyContent: "center" }}
          >
            <Text variant="heading" numeric tone={n === value ? "text" : "muted"}>
              {pad2(n)}
            </Text>
          </View>
        ))}
      </ScrollView>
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
      <Wheel count={24} value={hour} label="Hour" onChange={(h) => onChange(h * 60 + rest)} />
      <Text variant="heading">:</Text>
      <Wheel count={60} value={rest} label="Minute" onChange={(m) => onChange(hour * 60 + m)} />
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
  const [draft, setDraft] = useState(minute);
  useEffect(() => {
    if (visible) setDraft(minute);
  }, [visible, minute]);
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View style={{ gap: space.md }}>
        {visible && <TimeWheels minute={draft} onChange={setDraft} />}
        <Button
          label="Save"
          onPress={() => {
            onSave(draft);
            onClose();
          }}
        />
      </View>
    </Sheet>
  );
}
