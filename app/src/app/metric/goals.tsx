import { Card, ErrorScreen, Screen, SwitchRow, Text, Section, Labeled } from "@/components";
import { kmToMiles, milesToKm } from "@/health";
import { Stepper } from "@/features/health/ui";
import { OfflineNote } from "@/features/devices/DeviceLink";
import { formatMinutes } from "@/features/health/model/format";
import { ACTIVE_GOAL, CALORIE_GOAL, DISTANCE_GOAL, STEP_GOAL } from "@/features/health/model/goals";
import { useHealthPrefs } from "@/features/health/store";
import { useSettingsStore } from "@/store";
import { space } from "@/theme";

export const ErrorBoundary = ErrorScreen;

export default function Goals() {
  const stepTask = useSettingsStore((s) => s.stepTask);
  const calTask = useSettingsStore((s) => s.calTask);
  const distanceTarget = useSettingsStore((s) => s.distanceTarget);
  const units = useSettingsStore((s) => s.units);
  const celebrate = useSettingsStore((s) => s.stepTaskSwitch);
  const update = useSettingsStore((s) => s.update);
  const activeGoal = useHealthPrefs((s) => s.activeMinutesGoal);
  const updatePrefs = useHealthPrefs((s) => s.update);
  const imperial = units === "imperial";

  return (
    <Screen title="Daily goals" back>
      <OfflineNote />
      <Text variant="label" tone="muted">
        Steps, calories and distance sync to your watch.
      </Text>
      <Card style={{ gap: space.lg }}>
        <Labeled label="Steps">
          <Stepper
            label="Daily steps"
            value={stepTask}
            min={STEP_GOAL.min}
            max={STEP_GOAL.max}
            step={STEP_GOAL.step}
            format={(v) => v.toLocaleString("en-US")}
            onChange={(value) => update({ stepTask: value })}
          />
        </Labeled>
        <Labeled label="Calories">
          <Stepper
            label="Daily calories"
            value={calTask}
            min={CALORIE_GOAL.min}
            max={CALORIE_GOAL.max}
            step={CALORIE_GOAL.step}
            format={(v) => `${v} kcal`}
            onChange={(value) => update({ calTask: value })}
          />
        </Labeled>
        <Labeled label="Distance">
          <Stepper
            label="Daily distance"
            value={imperial ? Math.round(kmToMiles(distanceTarget)) : Math.round(distanceTarget)}
            min={DISTANCE_GOAL.min}
            max={DISTANCE_GOAL.max}
            format={(v) => `${v} ${imperial ? "mi" : "km"}`}
            onChange={(value) => update({ distanceTarget: imperial ? milesToKm(value) : value })}
          />
        </Labeled>
        <Labeled label="Active time (this phone only)">
          <Stepper
            label="Daily active time"
            value={activeGoal}
            min={ACTIVE_GOAL.min}
            max={ACTIVE_GOAL.max}
            step={ACTIVE_GOAL.step}
            format={formatMinutes}
            onChange={(activeMinutesGoal) => updatePrefs({ activeMinutesGoal })}
          />
        </Labeled>
      </Card>
      <Section>
        <SwitchRow
          title="Celebrate reached goals"
          value={celebrate}
          onChange={(on) =>
            update({ stepTaskSwitch: on, calTaskSwitch: on, distanceTargetSwitch: on })
          }
        />
      </Section>
    </Screen>
  );
}
