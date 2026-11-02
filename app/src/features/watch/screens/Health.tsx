import { useState } from "react";

import { Labeled, ListRow, Screen, Slider, SwitchRow, Section } from "../../../components";
import { useSettingsStore } from "../../../store";
import { useTheme } from "../../../theme";
import { METRIC_ICONS } from "../../health/metricIcons";
import { CHANGES_WAIT } from "../session";
import { ConnectionBanner } from "../ui";

function Limit({
  title,
  value,
  min,
  max,
  step,
  color,
  onCommit,
}: {
  title: string;
  value: number;
  min: number;
  max: number;
  step: number;
  color: string;
  onCommit(value: number): void;
}) {
  const [dragging, setDragging] = useState<number | null>(null);
  return (
    <Labeled label={title} value={`${dragging ?? value} bpm`}>
      <Slider
        label={title}
        min={min}
        max={max}
        step={step}
        value={value}
        color={color}
        onChange={setDragging}
        onCancel={() => setDragging(null)}
        onCommit={(next) => {
          setDragging(null);
          onCommit(next);
        }}
      />
    </Labeled>
  );
}

/** Only what S7 has: no schedules, no app-started tests, no blood pressure, no breathing. */
export function Health() {
  const { metric } = useTheme();
  const autoRateCheck = useSettingsStore((state) => state.autoRateCheck);
  const alertHeartRateOn = useSettingsStore((state) => state.alertHeartRateOn);
  const maxHeart = useSettingsStore((state) => state.maxHeart);
  const minHeart = useSettingsStore((state) => state.minHeart);
  const oxygenOpen = useSettingsStore((state) => state.oxygenOpen);
  const moodPressureOpen = useSettingsStore((state) => state.moodPressureOpen);
  const update = useSettingsStore((state) => state.update);
  return (
    <Screen title="Health monitoring" back>
      <ConnectionBanner offlineNote={CHANGES_WAIT} />
      <Section title="Heart rate">
        <SwitchRow
          icon={METRIC_ICONS.heart}
          iconColor={metric.heart}
          title="Auto heart rate"
          subtitle="Measures through the day and night"
          value={autoRateCheck}
          onChange={(autoRateCheck) => update({ autoRateCheck })}
        />
        <SwitchRow
          title="Heart rate alerts"
          subtitle="The watch alerts you outside these limits"
          value={alertHeartRateOn}
          onChange={(alertHeartRateOn) => update({ alertHeartRateOn })}
        />
        {alertHeartRateOn && (
          <>
            <Limit
              title="High limit"
              value={maxHeart}
              min={100}
              max={170}
              step={10}
              color={metric.heart}
              onCommit={(maxHeart) => update({ maxHeart })}
            />
            <Limit
              title="Low limit"
              value={minHeart}
              min={40}
              max={60}
              step={5}
              color={metric.heart}
              onCommit={(minHeart) => update({ minHeart })}
            />
          </>
        )}
      </Section>
      <Section title="Automatic checks">
        <SwitchRow
          icon={METRIC_ICONS.spo2}
          iconColor={metric.spo2}
          title="SpO2"
          subtitle="Automatic blood oxygen"
          value={oxygenOpen}
          onChange={(oxygenOpen) => update({ oxygenOpen })}
        />
        <SwitchRow
          icon={METRIC_ICONS.stress}
          iconColor={metric.stress}
          title="Stress"
          subtitle="Automatic stress"
          value={moodPressureOpen}
          onChange={(moodPressureOpen) => update({ moodPressureOpen })}
        />
      </Section>
      <Section title="Sleep">
        <ListRow
          icon={METRIC_ICONS.sleep}
          iconColor={metric.sleep}
          title="Sleep tracking"
          subtitle="Always on. Wear the watch to bed."
        />
      </Section>
    </Screen>
  );
}
