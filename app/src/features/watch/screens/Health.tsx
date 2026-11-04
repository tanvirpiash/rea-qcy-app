import { useState } from "react";
import { View } from "react-native";

import {
  Labeled,
  ListRow,
  OptionSheet,
  Screen,
  SegmentedControl,
  Slider,
  SwitchRow,
  Section,
} from "../../../components";
import { S7_CAPABILITIES } from "../../../protocols/watch";
import { useSettingsStore } from "../../../store";
import { space, useTheme } from "../../../theme";
import { METRIC_ICONS } from "../../health/metricIcons";
import { intervalOptions, intervalText } from "../format";
import { CHANGES_WAIT } from "../session";
import { ConnectionBanner, NOT_ACCEPTED, useConfigFailed } from "../ui";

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

type IntervalField = "heartRateInterval" | "oxygenInterval" | "moodPressureInterval";

const INTERVAL_TITLES: Record<IntervalField, string> = {
  heartRateInterval: "Heart rate every",
  oxygenInterval: "SpO2 every",
  moodPressureInterval: "Stress every",
};

/** The watch's config item for each interval, to show a refusal on the right row. */
const INTERVAL_ITEMS: Record<IntervalField, string> = {
  heartRateInterval: "heartRateInterval",
  oxygenInterval: "oxygen",
  moodPressureInterval: "stress",
};

const OXYGEN_LIMITS = S7_CAPABILITIES.oxygenAlertPercents.map((percent) => ({
  value: String(percent),
  label: `${percent} %`,
}));

function IntervalRow({ field, onPress }: { field: IntervalField; onPress(): void }) {
  const minutes = useSettingsStore((state) => state[field]);
  const failed = useConfigFailed(INTERVAL_ITEMS[field]);
  return (
    <ListRow
      title="Measure every"
      subtitle={failed ? NOT_ACCEPTED : "Shorter is more detail, longer saves battery"}
      value={intervalText(minutes)}
      onPress={onPress}
    />
  );
}

/** Only what S7 has: no schedules, no app-started tests, no blood pressure, no breathing. */
export function Health() {
  const { metric } = useTheme();
  const autoRateCheck = useSettingsStore((state) => state.autoRateCheck);
  const alertHighHeartRate = useSettingsStore((state) => state.alertHighHeartRate);
  const alertLowHeartRate = useSettingsStore((state) => state.alertLowHeartRate);
  const maxHeart = useSettingsStore((state) => state.maxHeart);
  const minHeart = useSettingsStore((state) => state.minHeart);
  const oxygenOpen = useSettingsStore((state) => state.oxygenOpen);
  const oxygenLowAlert = useSettingsStore((state) => state.oxygenLowAlert);
  const oxygenLowLimit = useSettingsStore((state) => state.oxygenLowLimit);
  const moodPressureOpen = useSettingsStore((state) => state.moodPressureOpen);
  const sleepTracking = useSettingsStore((state) => state.sleepTracking);
  const sleepFailed = useConfigFailed("sleepTracking");
  const update = useSettingsStore((state) => state.update);
  const oxygenAlertFailed = useConfigFailed("oxygenLowAlert");
  const [field, setField] = useState<IntervalField>("heartRateInterval");
  const editedInterval = useSettingsStore((state) => state[field]);
  const [choosing, setChoosing] = useState(false);
  const choose = (next: IntervalField) => {
    setField(next);
    setChoosing(true);
  };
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
        {autoRateCheck && (
          <IntervalRow field="heartRateInterval" onPress={() => choose("heartRateInterval")} />
        )}
        <SwitchRow
          title="High heart rate alert"
          subtitle="The watch alerts you above this limit"
          value={alertHighHeartRate}
          onChange={(alertHighHeartRate) => update({ alertHighHeartRate })}
        />
        {alertHighHeartRate && (
          <Limit
            title="High limit"
            value={maxHeart}
            min={100}
            max={170}
            step={10}
            color={metric.heart}
            onCommit={(maxHeart) => update({ maxHeart })}
          />
        )}
        <SwitchRow
          title="Low heart rate alert"
          subtitle="The watch alerts you below this limit"
          value={alertLowHeartRate}
          onChange={(alertLowHeartRate) => update({ alertLowHeartRate })}
        />
        {alertLowHeartRate && (
          <Limit
            title="Low limit"
            value={minHeart}
            min={40}
            max={60}
            step={5}
            color={metric.heart}
            onCommit={(minHeart) => update({ minHeart })}
          />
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
        {oxygenOpen && (
          <>
            <IntervalRow field="oxygenInterval" onPress={() => choose("oxygenInterval")} />
            <SwitchRow
              title="Low SpO2 alert"
              subtitle={oxygenAlertFailed ? NOT_ACCEPTED : "The watch alerts you below this level"}
              value={oxygenLowAlert}
              onChange={(oxygenLowAlert) => update({ oxygenLowAlert })}
            />
            {oxygenLowAlert && (
              <View style={{ paddingVertical: space.sm }}>
                <Labeled label="Alert below">
                  <SegmentedControl
                    options={OXYGEN_LIMITS}
                    value={String(oxygenLowLimit)}
                    onChange={(value) => update({ oxygenLowLimit: Number(value) })}
                  />
                </Labeled>
              </View>
            )}
          </>
        )}
        <SwitchRow
          icon={METRIC_ICONS.stress}
          iconColor={metric.stress}
          title="Stress"
          subtitle="Automatic stress"
          value={moodPressureOpen}
          onChange={(moodPressureOpen) => update({ moodPressureOpen })}
        />
        {moodPressureOpen && (
          <IntervalRow
            field="moodPressureInterval"
            onPress={() => choose("moodPressureInterval")}
          />
        )}
      </Section>
      <Section title="Sleep">
        <SwitchRow
          icon={METRIC_ICONS.sleep}
          iconColor={metric.sleep}
          title="Sleep tracking"
          subtitle={sleepFailed ? NOT_ACCEPTED : "Records your sleep. Wear the watch to bed."}
          value={sleepTracking}
          onChange={(sleepTracking) => update({ sleepTracking })}
        />
      </Section>
      <OptionSheet
        visible={choosing}
        title={INTERVAL_TITLES[field]}
        options={intervalOptions(S7_CAPABILITIES.measureIntervalMinutes, editedInterval).map(
          (minutes) => ({ value: minutes, label: intervalText(minutes) }),
        )}
        value={editedInterval}
        onSelect={(minutes) => update({ [field]: minutes })}
        onClose={() => setChoosing(false)}
      />
    </Screen>
  );
}
