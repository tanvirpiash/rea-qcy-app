/** One sheet per goal, once a day: `checkTodayGoal` keeps it from repeating. */

import { useIsFocused } from "expo-router";
import { Trophy } from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button, Sheet, Text } from "@/components";
import { type ActivityTotals, type Calendar, checkTodayGoal, type GoalMetric } from "@/health";
import { haptic } from "@/lib/haptics";
import { useSettingsStore } from "@/store";
import { ICON_STROKE, iconSize, space, useTheme } from "@/theme";

import { useHealthPrefs } from "../store";

const TEXT: Record<GoalMetric, string> = {
  steps: "You hit your step goal today.",
  calories: "You hit your calorie goal today.",
  distance: "You hit your distance goal today.",
};

export function GoalReached({ today, day }: { today: ActivityTotals | null; day: Calendar }) {
  const { colors } = useTheme();
  const stepOn = useSettingsStore((s) => s.stepTaskSwitch);
  const calOn = useSettingsStore((s) => s.calTaskSwitch);
  const distanceOn = useSettingsStore((s) => s.distanceTargetSwitch);
  const stepTask = useSettingsStore((s) => s.stepTask);
  const calTask = useSettingsStore((s) => s.calTask);
  const distanceTarget = useSettingsStore((s) => s.distanceTarget);
  const [reached, setReached] = useState<GoalMetric | null>(null);
  const [waiting, setWaiting] = useState(false);
  // Today stays mounted under every pushed screen, and a sheet would open over whatever is there.
  const focused = useIsFocused();
  const steps = today?.steps;
  const calories = today?.calories;
  const distance = today?.distance;

  useEffect(() => {
    if (steps === undefined || calories === undefined || distance === undefined) return;
    if (!useHealthPrefs.persist.hasHydrated()) return;
    const prefs = useHealthPrefs.getState();
    const check = checkTodayGoal(
      { steps, calories, distance },
      {
        steps: stepOn ? stepTask : 0,
        calories: calOn ? calTask : 0,
        distance: distanceOn ? distanceTarget : 0,
      },
      prefs.goalFlags,
      day,
    );
    if (JSON.stringify(check.flags) !== JSON.stringify(prefs.goalFlags)) {
      prefs.update({ goalFlags: check.flags });
    }
    if (check.reached) {
      haptic.success();
      setReached(check.reached);
      setWaiting(true);
    }
  }, [
    steps,
    calories,
    distance,
    day,
    stepOn,
    calOn,
    distanceOn,
    stepTask,
    calTask,
    distanceTarget,
  ]);

  return (
    <Sheet visible={waiting && focused} onClose={() => setWaiting(false)}>
      <View style={{ alignItems: "center", gap: space.md }}>
        <Trophy size={iconSize.xxl} color={colors.accent} strokeWidth={ICON_STROKE} />
        <Text variant="heading">Goal reached</Text>
        <Text tone="muted">{reached ? TEXT[reached] : ""}</Text>
        <View style={{ alignSelf: "stretch" }}>
          <Button label="Nice" onPress={() => setWaiting(false)} />
        </View>
      </View>
    </Sheet>
  );
}
