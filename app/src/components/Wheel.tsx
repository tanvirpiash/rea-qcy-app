import { useRef, useState } from "react";
import { ScrollView, type ScrollViewInstance, View } from "react-native";

import { haptic } from "../lib/haptics";
import { radius, useTheme } from "../theme";
import { Text } from "./Text";

const WHEEL_ROW = 48;
const WHEEL_ROWS = 3;

/** One scrolling column, for times and dates. `value` is a row number. */
export function Wheel({
  count,
  value,
  onChange,
  label,
  format,
}: {
  count: number;
  value: number;
  onChange(value: number): void;
  label: string;
  format(row: number): string;
}) {
  const { colors } = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  // Set once: writing it back while the wheel moves would stop a fling. A form is keyed by opening.
  const [start] = useState({ x: 0, y: value * WHEEL_ROW });
  const [centred, setCentred] = useState(value);
  const rowAt = (y: number) => Math.min(count - 1, Math.max(0, Math.round(y / WHEEL_ROW)));
  const settle = (y: number) => {
    const next = rowAt(y);
    if (next !== value) {
      haptic.select();
      onChange(next);
    }
  };
  /** TalkBack cannot fling a wheel, so one step moves it and saves at once. */
  const adjust = (by: number) => {
    const next = (value + by + count) % count;
    scroll.current?.scrollTo({ y: next * WHEEL_ROW, animated: false });
    setCentred(next);
    onChange(next);
  };
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: format(centred) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => adjust(e.nativeEvent.actionName === "increment" ? 1 : -1)}
      style={{ width: 88, height: WHEEL_ROW * WHEEL_ROWS }}
    >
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
        ref={scroll}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        snapToInterval={WHEEL_ROW}
        decelerationRate="fast"
        contentOffset={start}
        contentContainerStyle={{ paddingVertical: WHEEL_ROW }}
        scrollEventThrottle={32}
        onScroll={(e) => setCentred(rowAt(e.nativeEvent.contentOffset.y))}
        onMomentumScrollEnd={(e) => settle(e.nativeEvent.contentOffset.y)}
        onScrollEndDrag={(e) => {
          // A fling is still moving and ends in `onMomentumScrollEnd`.
          if (!e.nativeEvent.velocity?.y) settle(e.nativeEvent.contentOffset.y);
        }}
      >
        {Array.from({ length: count }, (_, n) => (
          <View
            key={n}
            style={{ height: WHEEL_ROW, alignItems: "center", justifyContent: "center" }}
          >
            <Text variant="heading" numeric tone={n === centred ? "text" : "muted"}>
              {format(n)}
            </Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
