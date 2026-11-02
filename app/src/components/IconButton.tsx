import type { LucideIcon } from "lucide-react-native";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";

import { DISABLED_OPACITY, ICON_STROKE, iconSize, MIN_TAP, radius, useTheme } from "../theme";

export interface IconButtonProps {
  icon: LucideIcon;
  /** Read by TalkBack: there is no visible text. */
  label: string;
  onPress(): void;
  onLongPress?(): void;
  /** Ends a hold started by `onLongPress`. */
  onPressOut?(): void;
  disabled?: boolean;
  /** A pill behind the icon, for steppers. Plain otherwise, for bars and rows. */
  filled?: boolean;
  color?: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

/** Every icon-only press: a full tap target, one shape, one disabled look. */
export function IconButton({
  icon: Icon,
  label,
  onPress,
  onLongPress,
  onPressOut,
  disabled,
  filled,
  color,
  size = iconSize.lg,
  style,
}: IconButtonProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      delayLongPress={onLongPress ? 250 : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressOut={onPressOut}
      style={[
        {
          width: MIN_TAP,
          height: MIN_TAP,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radius.pill,
          backgroundColor: filled ? colors.surfaceRaised : undefined,
          opacity: disabled ? DISABLED_OPACITY : 1,
        },
        style,
      ]}
    >
      <Icon size={size} color={color ?? colors.text} strokeWidth={ICON_STROKE} />
    </Pressable>
  );
}
