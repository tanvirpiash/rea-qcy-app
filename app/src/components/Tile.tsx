import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { type AccessibilityRole, View } from "react-native";

import { DISABLED_OPACITY, ICON_STROKE, iconSize, radius, space, useTheme } from "../theme";
import { ScalePressable } from "./Pressable";
import { Text } from "./Text";

export interface TileProps {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  color?: string;
  onPress(): void;
  badge?: boolean;
  /** Dims the tile: `subtitle` should say why. */
  disabled?: boolean;
  /** Top right, such as a switch. */
  accessory?: ReactNode;
  /** Stands out from the tiles around it, such as a mode that is on. */
  raised?: boolean;
  role?: AccessibilityRole;
  checked?: boolean;
}

/** The same on both hubs. The buds hub has to fit one screen, which sets this height. */
const TILE_HEIGHT = 104;

/** A large entry on a control centre. Two per row. */
export function Tile({
  icon: Icon,
  title,
  subtitle,
  color,
  onPress,
  badge,
  disabled,
  accessory,
  raised,
  role,
  checked,
}: TileProps) {
  const { colors } = useTheme();
  return (
    <ScalePressable
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      accessibilityRole={role ?? "button"}
      accessibilityState={{ disabled, checked }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flexBasis: "47%",
        flexGrow: 1,
        minHeight: TILE_HEIGHT,
        padding: space.lg,
        justifyContent: "space-between",
        gap: space.xs,
        borderRadius: radius.card,
        backgroundColor: raised ? colors.surfaceRaised : colors.surface,
        opacity: disabled ? DISABLED_OPACITY : 1,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Icon size={iconSize.lg} color={color ?? colors.accent} strokeWidth={ICON_STROKE} />
        {badge && (
          <View
            accessibilityLabel="Update available"
            style={{
              width: 10,
              height: 10,
              borderRadius: radius.pill,
              backgroundColor: colors.danger,
            }}
          />
        )}
        {accessory}
      </View>
      <View>
        <Text variant="body">{title}</Text>
        {subtitle && (
          <Text variant="label" tone="muted" numberOfLines={1}>
            {subtitle}
          </Text>
        )}
      </View>
    </ScalePressable>
  );
}
