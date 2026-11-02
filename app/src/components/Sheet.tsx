import { type ReactNode, useEffect, useRef, useState } from "react";
import { Keyboard, Modal, Pressable, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useLockStore } from "../store/lock";
import { GUTTER, motion, radius, scrim, space, useTheme } from "../theme";
import { HeroLayer, HeroRootContext, type ViewNode } from "./Hero";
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
const timing = {
  duration: motion.normal,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};

/** A sheet sits in an edge-to-edge Modal, which the keyboard does not resize. */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

/** Bottom sheet. Drag down or tap outside to close. Stays mounted through the exit. */
export function Sheet({ visible, onClose, title, hero, children }: SheetProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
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
        if (done) runOnJS(setMounted)(false);
      }),
    );
    // A touch on the handle cancels this animation, and then `done` is false. Staying mounted then
    // leaves a full-screen Modal whose close does nothing, because the parent is already closed.
    const leave = setTimeout(() => setMounted(false), motion.normal + EXIT_GRACE_MS);
    return () => clearTimeout(leave);
  }, [visible, mounted, y]);

  const drag = Gesture.Pan()
    .enabled(visible)
    .onUpdate((e) => y.set(Math.max(0, e.translationY)))
    .onEnd((e) => {
      if (e.translationY > DISMISS_DISTANCE) runOnJS(onClose)();
      else y.set(withTiming(0, timing));
    });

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
        <View ref={root} collapsable={false} style={{ flex: 1, justifyContent: "flex-end" }}>
          <Animated.View
            style={[{ position: "absolute", inset: 0, backgroundColor: scrim }, backdrop]}
          >
            <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
          </Animated.View>
          <Animated.View
            accessibilityViewIsModal
            style={[
              {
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
              <View style={{ alignItems: "center", paddingVertical: space.md }}>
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
            <HeroRootContext value={root}>{children}</HeroRootContext>
          </Animated.View>
          {hero && <HeroLayer layer="sheet" />}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
