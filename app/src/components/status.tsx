/** Small state indicators: BatteryPill, ConnectionDot, Skeleton, EmptyState. */

import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  type LucideIcon,
} from "lucide-react-native";
import { type ReactNode, useEffect } from "react";
import { ActivityIndicator, type DimensionValue, View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import type { DevicePhase } from "../store/device";
import { t } from "../strings";
import { GUTTER, ICON_STROKE, iconSize, type Radius, radius, space, useTheme } from "../theme";
import { Button } from "./Button";
import { Card } from "./Card";
import { Text } from "./Text";

export interface BatteryPillProps {
  /** Null when unknown. */
  percent: number | null;
  charging?: boolean;
  label?: string;
}

export function BatteryPill({ percent, charging, label }: BatteryPillProps) {
  const { colors } = useTheme();
  const low = percent !== null && percent <= 20;
  const Icon = charging
    ? BatteryCharging
    : percent === null || percent > 60
      ? BatteryFull
      : low
        ? BatteryLow
        : BatteryMedium;
  return (
    <View
      accessibilityLabel={`${label ?? ""} ${percent ?? "--"}%`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.xs,
        paddingHorizontal: space.md,
        paddingVertical: space.xs,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <Icon
        size={iconSize.sm}
        color={low ? colors.danger : colors.textMuted}
        strokeWidth={ICON_STROKE}
      />
      {label && (
        <Text variant="caption" tone="muted">
          {label}
        </Text>
      )}
      <Text variant="label" numeric tone={low ? "danger" : "text"}>
        {percent === null ? "--" : `${percent}%`}
      </Text>
    </View>
  );
}

const PHASE_TEXT: Record<DevicePhase, string> = {
  unbound: t("disconnected"),
  disconnected: t("disconnected"),
  connecting: t("status_connecting"),
  awaitingConfirm: "Confirm on the watch",
  restarting: "Restarting",
  connected: t("status_connected"),
};

/** The state always has its text beside the dot: never colour alone. */
export function ConnectionDot({
  phase,
  showLabel = true,
  label,
}: {
  phase: DevicePhase;
  showLabel?: boolean;
  /** Replaces the phase's own words, for a more exact state such as a countdown. */
  label?: string;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const busy = phase === "connecting" || phase === "restarting" || phase === "awaitingConfirm";
  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.set(
      busy && !reduced
        ? withRepeat(
            withTiming(0.3, { duration: 700, reduceMotion: ReduceMotion.System }),
            -1,
            true,
          )
        : withTiming(1, { duration: 120 }),
    );
  }, [busy, reduced, pulse]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  const color = phase === "connected" ? colors.accent : busy ? colors.textMuted : colors.danger;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
      <Animated.View
        style={[{ width: 8, height: 8, borderRadius: radius.pill, backgroundColor: color }, style]}
      />
      {showLabel && (
        <Text variant="label" tone="muted">
          {label ?? PHASE_TEXT[phase]}
        </Text>
      )}
    </View>
  );
}

export interface SkeletonProps {
  width?: DimensionValue;
  height?: number;
  /** The radius of what it stands in for. Inner suits a line of text or a row. */
  rounded?: Radius;
}

export function Skeleton({ width = "100%", height = 16, rounded = radius.inner }: SkeletonProps) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (!reduced) pulse.set(withRepeat(withTiming(0.5, { duration: 700 }), -1, true));
  }, [reduced, pulse]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  return (
    <Animated.View
      style={[
        { width, height, borderRadius: rounded, backgroundColor: colors.surfaceRaised },
        style,
      ]}
    />
  );
}

/** A small label in a pill, such as a status or "Last known". */
export function Badge({ label, tone = "muted" }: { label: string; tone?: "muted" | "danger" }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <Text variant="caption" tone={tone}>
        {label}
      </Text>
    </View>
  );
}

export interface NoticeProps {
  title?: string;
  /** Shows progress beside the title: it is working by itself. */
  busy?: boolean;
  /** One line each. */
  messages?: readonly (string | undefined)[];
  actionLabel?: string;
  onAction?(): void;
  /** Buttons, when one secondary action is not the right shape. */
  children?: ReactNode;
}

/** Something to know or do, above a screen's content: disconnected, failed, missing access. */
export function Notice({
  title,
  busy,
  messages = [],
  actionLabel,
  onAction,
  children,
}: NoticeProps) {
  const { colors } = useTheme();
  return (
    <Card raised style={{ gap: space.sm }}>
      {title && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          {busy && <ActivityIndicator size="small" color={colors.accent} />}
          <Text accessibilityLiveRegion="polite">{title}</Text>
        </View>
      )}
      {messages.filter(Boolean).map((message) => (
        <Text key={message} variant="label" tone="muted">
          {message}
        </Text>
      ))}
      {(children || (actionLabel && onAction)) && (
        <View style={{ gap: space.md, marginTop: space.xs }}>
          {children}
          {actionLabel && onAction && (
            <Button label={actionLabel} variant="secondary" onPress={onAction} />
          )}
        </View>
      )}
    </Card>
  );
}

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  message?: string;
  /** A second, quieter line: what the user can do. */
  detail?: string;
  /** Working by itself: shows progress in place of the icon. */
  busy?: boolean;
  /** Tighter, for use inside a sheet or a card. */
  compact?: boolean;
  actionLabel?: string;
  onAction?(): void;
}

export function EmptyState({
  icon: Icon,
  title,
  message,
  detail,
  busy,
  compact,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        alignItems: "center",
        gap: compact ? space.sm : space.md,
        paddingVertical: compact ? space.md : space.huge,
        paddingHorizontal: compact ? 0 : GUTTER,
        borderRadius: radius.card,
        backgroundColor: compact ? undefined : colors.surface,
      }}
    >
      {busy ? (
        <ActivityIndicator size="large" color={colors.accent} />
      ) : (
        <Icon
          size={compact ? iconSize.xl : iconSize.xxl}
          color={colors.textMuted}
          strokeWidth={ICON_STROKE}
        />
      )}
      <Text variant="heading" style={{ textAlign: "center" }}>
        {title}
      </Text>
      {message && (
        <Text tone="muted" style={{ textAlign: "center" }}>
          {message}
        </Text>
      )}
      {detail && (
        <Text variant="label" tone="muted" style={{ textAlign: "center" }}>
          {detail}
        </Text>
      )}
      {actionLabel && onAction && (
        <View style={{ marginTop: space.sm, alignSelf: "stretch" }}>
          <Button label={actionLabel} onPress={onAction} />
        </View>
      )}
    </View>
  );
}
