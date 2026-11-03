/** Interactive primitives: Switch, SegmentedControl, Chip, Slider. All give haptic feedback. */

import { type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { haptic } from "../lib/haptics";
import { useLatestCallback } from "../lib/useLatestCallback";
import { DISABLED_OPACITY, MIN_TAP, motion, radius, space, useTheme } from "../theme";
import { ScalePressable } from "./Pressable";
import { adjustedValue } from "./sliderMath";
import { Text } from "./Text";

const timing = { duration: motion.fast, reduceMotion: ReduceMotion.System };

export interface SwitchProps {
  value: boolean;
  onChange(value: boolean): void;
  disabled?: boolean;
  label?: string;
}

const TRACK_W = 48;
const TRACK_H = 28;
const THUMB = 22;

export function Switch({ value, onChange, disabled, label }: SwitchProps) {
  const { colors } = useTheme();
  const x = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    x.set(withTiming(value ? 1 : 0, timing));
  }, [value, x]);
  const thumb = useAnimatedStyle(() => ({
    transform: [{ translateX: 3 + x.get() * (TRACK_W - THUMB - 6) }],
  }));
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={10}
      onPress={() => {
        haptic.select();
        onChange(!value);
      }}
      style={{ opacity: disabled ? DISABLED_OPACITY : 1 }}
    >
      <View
        style={{
          width: TRACK_W,
          height: TRACK_H,
          borderRadius: radius.pill,
          justifyContent: "center",
          backgroundColor: value ? colors.accent : colors.surfaceRaised,
        }}
      >
        <Animated.View
          style={[
            { width: THUMB, height: THUMB, borderRadius: radius.pill },
            { backgroundColor: value ? colors.onAccent : colors.textMuted },
            thumb,
          ]}
        />
      </View>
    </Pressable>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange(value: T): void;
  /** Options that cannot be chosen right now. */
  disabled?: readonly T[];
}

/** Day/Week/Month, ANC modes. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  disabled = [],
}: SegmentedControlProps<T>) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const segment = width / Math.max(1, options.length);
  const index = options.findIndex((o) => o.value === value);
  const x = useSharedValue(0);
  useEffect(() => {
    x.set(withTiming(Math.max(0, index) * segment, timing));
  }, [index, segment, x]);
  const indicator = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e) => setWidth(e.nativeEvent.layout.width - space.xs * 2)}
      style={{
        flexDirection: "row",
        padding: space.xs,
        minHeight: MIN_TAP,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      {width > 0 && index >= 0 && (
        <Animated.View
          style={[
            {
              position: "absolute",
              top: space.xs,
              bottom: space.xs,
              left: space.xs,
              width: segment,
              borderRadius: radius.pill,
              backgroundColor: colors.surface,
            },
            indicator,
          ]}
        />
      )}
      {options.map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="tab"
          accessibilityState={{
            selected: option.value === value,
            disabled: disabled.includes(option.value),
          }}
          disabled={disabled.includes(option.value)}
          onPress={() => {
            if (option.value === value) return;
            haptic.select();
            onChange(option.value);
          }}
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: space.xs,
            opacity: disabled.includes(option.value) ? DISABLED_OPACITY : 1,
          }}
        >
          <Text variant="label" tone={option.value === value ? "text" : "muted"} numberOfLines={1}>
            {option.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export interface ChipProps {
  label: string;
  /** Sits before the label, such as a small picture. */
  leading?: ReactNode;
  selected?: boolean;
  onPress?(): void;
}

export function Chip({ label, leading, selected, onPress }: ChipProps) {
  const { colors } = useTheme();
  return (
    <ScalePressable
      accessibilityState={{ selected }}
      hitSlop={6}
      onPress={() => {
        haptic.select();
        onPress?.();
      }}
      style={{
        minHeight: 36,
        paddingHorizontal: space.lg,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: space.sm,
        borderRadius: radius.pill,
        backgroundColor: selected ? colors.accent : colors.surfaceRaised,
      }}
    >
      {leading}
      {/*
       * One line, sized to the text. Android's default high-quality breaking measured "Classic
       * clock" too narrow, so it wrapped, and "Modern and simple" too wide, leaving a gap.
       */}
      <Text
        variant="label"
        tone={selected ? "onAccent" : "text"}
        numberOfLines={1}
        textBreakStrategy="simple"
      >
        {label}
      </Text>
    </ScalePressable>
  );
}

export interface SliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** While dragging. */
  onChange?(value: number): void;
  /** On release: send to the device here. */
  onCommit(value: number): void;
  /** A drag taken over by a scroll: nothing was committed, so drop any readout from `onChange`. */
  onCancel?(): void;
  color?: string;
  label?: string;
}

const THUMB_SIZE = 24;

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
  onCancel,
  color,
  label,
}: SliderProps) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const shown = dragging ?? value;
  const span = Math.max(1, width - THUMB_SIZE);
  const ratio = max === min ? 0 : (shown - min) / (max - min);

  const fromX = (x: number) => {
    const t = Math.min(1, Math.max(0, (x - THUMB_SIZE / 2) / span));
    return Math.min(max, Math.max(min, min + Math.round((t * (max - min)) / step) * step));
  };
  const move = (x: number) => {
    const next = fromX(x);
    if (next !== dragging) {
      haptic.select();
      setDragging(next);
      onChange?.(next);
    }
  };
  // `onDeactivate` runs only for a pan that activated. A tap with no movement fails instead and a
  // scroll cancels it: only `onFinalize` always runs, or the thumb stays on a value never sent.
  const release = (x: number, commit: boolean) => {
    setDragging(null);
    if (commit) onCommit(fromX(x));
    else onCancel?.();
  };
  const moveTo = useLatestCallback(move);
  const finish = useLatestCallback(release);
  // `canceled` is also true for that tap, so it cannot tell the two apart. Native cancels the
  // touches just before a gesture ends with a finger still down, and a tap has already lifted.
  const takenOver = useSharedValue(false);
  const gesture = usePanGesture({
    minDistance: 0,
    onBegin: (e) => {
      "worklet";
      takenOver.set(false);
      scheduleOnRN(moveTo, e.x);
    },
    onUpdate: (e) => {
      "worklet";
      scheduleOnRN(moveTo, e.x);
    },
    onTouchesCancel: () => {
      "worklet";
      takenOver.set(true);
    },
    onFinalize: (e) => {
      "worklet";
      scheduleOnRN(finish, e.x, !takenOver.get());
    },
  });

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max, now: shown }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => {
          const up = e.nativeEvent.actionName === "increment";
          const next = adjustedValue(value, up, { min, max, step });
          if (next === value) return;
          haptic.select();
          onChange?.(next);
          onCommit(next);
        }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{ height: MIN_TAP, justifyContent: "center" }}
      >
        <View
          style={{ height: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised }}
        />
        <View
          style={{
            position: "absolute",
            height: 6,
            borderRadius: radius.pill,
            width: THUMB_SIZE / 2 + ratio * span,
            backgroundColor: color ?? colors.accent,
          }}
        />
        <View
          style={{
            position: "absolute",
            left: ratio * span,
            width: THUMB_SIZE,
            height: THUMB_SIZE,
            borderRadius: radius.pill,
            backgroundColor: colors.text,
          }}
        />
      </View>
    </GestureDetector>
  );
}
