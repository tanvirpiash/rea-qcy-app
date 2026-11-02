import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { ICON_STROKE, iconSize, space } from "../theme";
import { AnimatedNumber, formatCount } from "./AnimatedNumber";
import { Card } from "./Card";
import { HeroAnchor, type HeroSource } from "./Hero";
import { Text } from "./Text";

export interface MetricTileProps {
  title: string;
  icon: LucideIcon;
  /** The metric's own colour, for the icon. The value stays in a text token. */
  color: string;
  value: number | null;
  unit?: string;
  format?(value: number): string;
  /** Such as the time of the reading. */
  caption?: string;
  onPress?(): void;
  onLongPress?(): void;
  /** The number flies into the detail screen's hero. Needs a value to fly. */
  hero?: HeroSource;
  /** Sparkline or similar. */
  children?: ReactNode;
}

export function MetricTile({
  title,
  icon: Icon,
  color,
  value,
  unit,
  format,
  caption,
  onPress,
  onLongPress,
  hero,
  children,
}: MetricTileProps) {
  const open =
    hero && onPress && value !== null
      ? () =>
          hero.fly(
            // Wider than the destination, so a longer reading stays on one line in flight.
            <Text variant="display" numeric numberOfLines={1} style={{ width: 640 }}>
              {(format ?? formatCount)(value)}
            </Text>,
            onPress,
          )
      : onPress;
  const number =
    value === null ? null : <AnimatedNumber variant="title" value={value} format={format} />;
  return (
    <Card onPress={open} onLongPress={onLongPress} style={{ flex: 1, gap: space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Icon size={iconSize.sm} color={color} strokeWidth={ICON_STROKE} />
        <Text variant="label" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
          {title}
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: space.xs }}>
        {value === null ? (
          <Text variant="title" tone="muted">
            --
          </Text>
        ) : hero ? (
          <HeroAnchor source={hero}>{number}</HeroAnchor>
        ) : (
          number
        )}
        {unit && value !== null && (
          <Text variant="label" tone="muted">
            {unit}
          </Text>
        )}
      </View>
      {children}
      {caption && (
        <Text variant="caption" tone="muted" numberOfLines={1}>
          {caption}
        </Text>
      )}
    </Card>
  );
}
