import type { ReactNode } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";

import { CARD_PADDING, radius, useTheme } from "../theme";
import { ScalePressable } from "./Pressable";

export interface CardProps {
  children: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  raised?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Depth comes from surface tone: no shadows. */
export function Card({ children, onPress, onLongPress, raised, style }: CardProps) {
  const { colors } = useTheme();
  const base = {
    backgroundColor: raised ? colors.surfaceRaised : colors.surface,
    borderRadius: radius.card,
    padding: CARD_PADDING,
  };
  if (!onPress && !onLongPress) return <View style={[base, style]}>{children}</View>;
  return (
    <ScalePressable onPress={onPress} onLongPress={onLongPress} style={[base, style]}>
      {children}
    </ScalePressable>
  );
}
