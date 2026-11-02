import { ChevronRight, type LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { ICON_STROKE, iconSize, ROW_HEIGHT, space, useTheme } from "../theme";
import { Switch } from "./controls";
import { ScalePressable } from "./Pressable";
import { Text } from "./Text";

export interface ListRowProps {
  title: string;
  subtitle?: string;
  value?: string;
  icon?: LucideIcon;
  /** Tints the icon, for a metric's own colour. */
  iconColor?: string;
  onPress?(): void;
  right?: ReactNode;
  destructive?: boolean;
}

/** Sits inside a Card. Rows are grouped, not stacked into long lists. */
export function ListRow({
  title,
  subtitle,
  value,
  icon: Icon,
  iconColor,
  onPress,
  right,
  destructive,
}: ListRowProps) {
  const { colors } = useTheme();
  const body = (
    <View
      style={{ minHeight: ROW_HEIGHT, flexDirection: "row", alignItems: "center", gap: space.md }}
    >
      {Icon && (
        <Icon
          size={iconSize.lg}
          color={iconColor ?? (destructive ? colors.danger : colors.textMuted)}
          strokeWidth={ICON_STROKE}
        />
      )}
      <View style={{ flex: 1, paddingVertical: space.sm }}>
        <Text tone={destructive ? "danger" : "text"}>{title}</Text>
        {subtitle && (
          <Text variant="label" tone="muted">
            {subtitle}
          </Text>
        )}
      </View>
      {value && (
        <Text variant="label" tone="muted" numeric>
          {value}
        </Text>
      )}
      {right}
      {onPress && !right && (
        <ChevronRight size={iconSize.md} color={colors.textFaint} strokeWidth={ICON_STROKE} />
      )}
    </View>
  );
  return onPress ? <ScalePressable onPress={onPress}>{body}</ScalePressable> : body;
}

export interface SwitchRowProps extends Omit<ListRowProps, "onPress" | "right" | "value"> {
  value: boolean;
  onChange(value: boolean): void;
  disabled?: boolean;
}

export function SwitchRow({ value, onChange, disabled, ...row }: SwitchRowProps) {
  return (
    <ListRow
      {...row}
      right={<Switch value={value} onChange={onChange} disabled={disabled} label={row.title} />}
    />
  );
}

export interface LabeledProps {
  label: string;
  /** The current reading, on the right of the label. */
  value?: string;
  children: ReactNode;
}

/** A control with its label above it, closer to it than to whatever comes next. */
export function Labeled({ label, value, children }: LabeledProps) {
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md }}>
        <Text variant="label" tone="muted">
          {label}
        </Text>
        {value !== undefined && (
          <Text variant="label" numeric>
            {value}
          </Text>
        )}
      </View>
      {children}
    </View>
  );
}
