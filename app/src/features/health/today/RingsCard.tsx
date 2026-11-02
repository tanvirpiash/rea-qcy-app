/** Steps, calories and active time against today's goals. The card opens the goals, a row its history. */

import { Footprints } from "lucide-react-native";
import { View } from "react-native";

import { AnimatedNumber, Card, Ring, ScalePressable, Skeleton, Text } from "@/components";
import { type ActivityTotals, goalProgress } from "@/health";
import { useSettingsStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

import { distanceText, formatMinutes, NO_VALUE } from "../model/format";
import { useHealthPrefs } from "../store";

function Row({
  color,
  label,
  value,
  goal,
  empty,
  format,
  onPress,
}: {
  color: string;
  label: string;
  value: number;
  goal: string;
  empty: boolean;
  format?(value: number): string;
  onPress?(): void;
}) {
  const row = (
    <View style={{ flexDirection: "row", gap: space.sm }}>
      <View
        style={{
          width: 10,
          height: 10,
          marginTop: 5,
          borderRadius: radius.pill,
          backgroundColor: color,
        }}
      />
      <View style={{ flexShrink: 1 }}>
        <Text variant="label" tone="muted">
          {label}
        </Text>
        <View
          style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: space.xs }}
        >
          {empty ? (
            <Text variant="heading" tone="muted">
              {NO_VALUE}
            </Text>
          ) : (
            <AnimatedNumber variant="heading" value={value} format={format} />
          )}
          <Text variant="caption" tone="muted" numeric>
            / {goal}
          </Text>
        </View>
      </View>
    </View>
  );
  if (!onPress) return row;
  return (
    <ScalePressable accessibilityLabel={`${label} history`} onPress={onPress}>
      {row}
    </ScalePressable>
  );
}

export function RingsCard({
  today,
  active,
  loading,
  onPress,
  onHistory,
  onLongPress,
}: {
  today: ActivityTotals | null;
  active: number;
  loading: boolean;
  onPress(): void;
  onHistory(metric: "steps" | "calories"): void;
  onLongPress(): void;
}) {
  const { colors, metric } = useTheme();
  const stepTask = useSettingsStore((s) => s.stepTask);
  const calTask = useSettingsStore((s) => s.calTask);
  const units = useSettingsStore((s) => s.units);
  const activeGoal = useHealthPrefs((s) => s.activeMinutesGoal);
  const empty = today === null;
  if (loading) {
    return (
      <Card style={{ flexDirection: "row", gap: space.lg, alignItems: "center" }}>
        <Skeleton width={148} height={148} rounded={radius.pill} />
        <View style={{ flex: 1, gap: space.md }}>
          <Skeleton height={32} />
          <Skeleton height={32} />
          <Skeleton height={32} />
        </View>
      </Card>
    );
  }
  return (
    <Card
      onPress={onPress}
      onLongPress={onLongPress}
      style={{ flexDirection: "row", gap: space.xl, alignItems: "center" }}
    >
      <Ring
        size={148}
        stroke={11}
        rings={[
          { progress: goalProgress(today?.steps ?? 0, stepTask), color: metric.steps },
          { progress: goalProgress(today?.calories ?? 0, calTask), color: metric.calories },
          { progress: goalProgress(active, activeGoal), color: colors.accent },
        ]}
      >
        <Footprints size={iconSize.md} color={colors.textMuted} strokeWidth={ICON_STROKE} />
      </Ring>
      <View style={{ flex: 1, gap: space.sm }}>
        <Row
          color={metric.steps}
          label="Steps"
          value={today?.steps ?? 0}
          goal={stepTask.toLocaleString("en-US")}
          empty={empty}
          onPress={() => onHistory("steps")}
        />
        <Row
          color={metric.calories}
          label="Calories"
          value={Math.round(today?.calories ?? 0)}
          goal={`${calTask} kcal`}
          empty={empty}
          onPress={() => onHistory("calories")}
        />
        <Row
          color={colors.accent}
          label="Active"
          value={active}
          goal={formatMinutes(activeGoal)}
          empty={empty}
          format={(v) => formatMinutes(Math.round(v))}
        />
        {today && (
          <Text variant="caption" tone="muted" numeric>
            {distanceText(today.distance, units)} today
          </Text>
        )}
      </View>
    </Card>
  );
}
