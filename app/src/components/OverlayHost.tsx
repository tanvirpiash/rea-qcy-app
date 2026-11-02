import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { t } from "../strings";
import { GUTTER, radius, space, useTheme } from "../theme";
import { Button } from "./Button";
import { useOverlayStore } from "./overlays";
import { Sheet } from "./Sheet";
import { Text } from "./Text";

const TOAST_MS = 2_500;
const TAB_BAR_CLEARANCE = 88;

function Toast() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const text = useOverlayStore((s) => s.toastText);
  const id = useOverlayStore((s) => s.toastId);
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => useOverlayStore.setState({ toastText: null }), TOAST_MS);
    return () => clearTimeout(timer);
  }, [id, text]);
  if (!text) return null;
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: GUTTER,
        right: GUTTER,
        bottom: insets.bottom + TAB_BAR_CLEARANCE,
        alignItems: "center",
      }}
    >
      <Animated.View
        key={id}
        accessibilityLiveRegion="polite"
        entering={FadeInDown.duration(180).reduceMotion(ReduceMotion.System)}
        exiting={FadeOutDown.duration(180).reduceMotion(ReduceMotion.System)}
        style={{
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          borderRadius: radius.inner,
          backgroundColor: colors.surfaceRaised,
        }}
      >
        <Text variant="label">{text}</Text>
      </Animated.View>
    </View>
  );
}

function ConfirmSheet() {
  const request = useOverlayStore((s) => s.confirm);
  // Kept through the exit animation, the store clears at once.
  const [shown, setShown] = useState(request);
  useEffect(() => {
    if (request) setShown(request);
  }, [request]);
  const finish = (result: boolean) => {
    request?.resolve(result);
    useOverlayStore.setState({ confirm: null });
  };
  return (
    <Sheet visible={request !== null} onClose={() => finish(false)} title={shown?.title}>
      <View style={{ gap: space.md }}>
        {shown?.message && <Text tone="muted">{shown.message}</Text>}
        <Button
          label={shown?.confirmLabel ?? t("dialog_ok")}
          variant={shown?.destructive ? "danger" : "primary"}
          onPress={() => finish(true)}
        />
        {!shown?.acknowledge && (
          <Button
            label={shown?.cancelLabel ?? t("dialog_cancel")}
            variant="secondary"
            onPress={() => finish(false)}
          />
        )}
      </View>
    </Sheet>
  );
}

export function OverlayHost() {
  return (
    <>
      <ConfirmSheet />
      <Toast />
    </>
  );
}
