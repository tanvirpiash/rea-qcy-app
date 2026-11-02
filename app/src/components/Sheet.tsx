import { type ReactNode, useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { useLatestCallback } from "../lib/useLatestCallback";
import { useLockStore } from "../store/lock";
import { GUTTER, motion, radius, scrim, space, useTheme } from "../theme";
import { HeroLayer, HeroRootContext, type ViewNode } from "./Hero";
import { trackOpenSheet, useKeyboardHeight, useKeyboardReveal } from "./keyboard";
import { Text } from "./Text";

export interface SheetProps {
  visible: boolean;
  onClose(): void;
  title?: string;
  /** Takes shared transitions: a `HeroTarget` inside can receive a flight. */
  hero?: boolean;
  children: ReactNode;
}

const OFFSCREEN = 800;
const DISMISS_DISTANCE = 96;
const EXIT_GRACE_MS = 120;
/** Keeps the drag area at the minimum tap target without moving what sits under the handle. */
const HANDLE_REACH = 20;
const timing = {
  duration: motion.normal,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};

/**
 * Counts openings. A form inside a sheet takes this as its `key`, so it starts from its props each
 * time and keeps what it shows through the exit.
 */
export function useOpenCount(visible: boolean): number {
  const [count, setCount] = useState(0);
  const [was, setWas] = useState(false);
  if (visible !== was) {
    setWas(visible);
    if (visible) setCount(count + 1);
  }
  return count;
}

/**
 * Bottom sheet. Drag down or tap outside to close. Stays mounted through the exit. Never taller
 * than the space under the status bar: past that the content scrolls, with the title still in view.
 */
export function Sheet({ visible, onClose, title, hero, children }: SheetProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const reveal = useKeyboardReveal(visible ? keyboard : 0, true);
  const [mounted, setMounted] = useState(visible);
  const root = useRef<ViewNode>(null);
  const y = useSharedValue(OFFSCREEN);
  // A Modal is its own window, above anything in the app's. The sheet comes back on unlock.
  const hidden = useLockStore((s) => s.phase !== "unlocked");

  useEffect(() => {
    if (visible) {
      setMounted(true);
      y.set(withTiming(0, timing));
      return;
    }
    if (!mounted) return;
    y.set(
      withTiming(OFFSCREEN, timing, (done) => {
        if (done) scheduleOnRN(setMounted, false);
      }),
    );
    // A touch on the handle cancels this animation, and then `done` is false. Staying mounted then
    // leaves a full-screen Modal whose close does nothing, because the parent is already closed.
    const leave = setTimeout(() => setMounted(false), motion.normal + EXIT_GRACE_MS);
    return () => clearTimeout(leave);
  }, [visible, mounted, y]);

  const close = useLatestCallback(onClose);
  const drag = usePanGesture({
    enabled: visible,
    onUpdate: (e) => {
      "worklet";
      y.set(Math.max(0, e.translationY));
    },
    onDeactivate: (e) => {
      "worklet";
      if (e.translationY > DISMISS_DISTANCE) scheduleOnRN(close);
      else y.set(withTiming(0, timing));
    },
  });

  useEffect(() => (visible ? trackOpenSheet() : undefined), [visible]);

  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const backdrop = useAnimatedStyle(() => ({ opacity: 1 - y.get() / OFFSCREEN }));

  return (
    <Modal
      visible={mounted && !hidden}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View
          ref={root}
          collapsable={false}
          style={{ flex: 1, justifyContent: "flex-end", paddingTop: insets.top }}
        >
          <Animated.View
            style={[{ position: "absolute", inset: 0, backgroundColor: scrim }, backdrop]}
          >
            <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
          </Animated.View>
          <Animated.View
            accessibilityViewIsModal
            style={[
              {
                flexShrink: 1,
                backgroundColor: colors.surface,
                borderTopLeftRadius: radius.card,
                borderTopRightRadius: radius.card,
                paddingHorizontal: GUTTER,
                paddingBottom: insets.bottom + space.xl + keyboard,
              },
              panel,
            ]}
          >
            <GestureDetector gesture={drag}>
              <View
                style={{
                  alignItems: "center",
                  paddingTop: space.md,
                  paddingBottom: space.md + HANDLE_REACH,
                  marginBottom: -HANDLE_REACH,
                }}
              >
                <View
                  style={{
                    width: 40,
                    height: 4,
                    borderRadius: radius.pill,
                    backgroundColor: colors.border,
                  }}
                />
              </View>
            </GestureDetector>
            {title && (
              <Text variant="heading" style={{ marginBottom: space.md }}>
                {title}
              </Text>
            )}
            <HeroRootContext value={root}>
              <ScrollView
                {...reveal}
                style={{ flexGrow: 0 }}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
              >
                {children}
              </ScrollView>
            </HeroRootContext>
          </Animated.View>
          {hero && <HeroLayer layer="sheet" />}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
