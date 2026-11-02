import type { LucideIcon } from "lucide-react-native";
import { ActivityIndicator, View } from "react-native";

import { haptic } from "../lib/haptics";
import {
  DISABLED_OPACITY,
  ICON_STROKE,
  iconSize,
  MIN_TAP,
  radius,
  space,
  useTheme,
} from "../theme";
import { ScalePressable } from "./Pressable";
import { Text } from "./Text";

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger";
  icon?: LucideIcon;
  busy?: boolean;
  disabled?: boolean;
}

export function Button({
  label,
  onPress,
  variant = "primary",
  icon: Icon,
  busy,
  disabled,
}: ButtonProps) {
  const { colors } = useTheme();
  const primary = variant === "primary";
  const foreground = primary ? colors.onAccent : variant === "danger" ? colors.danger : colors.text;
  return (
    <ScalePressable
      disabled={disabled || busy}
      accessibilityState={{ disabled: disabled || busy, busy }}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      style={{
        minHeight: MIN_TAP + 4,
        borderRadius: radius.pill,
        paddingHorizontal: space.xl,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: primary ? colors.accent : colors.surfaceRaised,
        opacity: disabled ? DISABLED_OPACITY : 1,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        {busy ? (
          <ActivityIndicator size="small" color={foreground} />
        ) : (
          Icon && <Icon size={iconSize.md} color={foreground} strokeWidth={ICON_STROKE} />
        )}
        <Text variant="body" tone={primary ? "onAccent" : variant === "danger" ? "danger" : "text"}>
          {label}
        </Text>
      </View>
    </ScalePressable>
  );
}
