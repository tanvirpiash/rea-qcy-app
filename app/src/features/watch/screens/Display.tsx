import { useState } from "react";
import { View } from "react-native";

import {
  ListRow,
  Screen,
  SegmentedControl,
  SwitchRow,
  toast,
  Section,
  Labeled,
} from "../../../components";
import { S7_CAPABILITIES } from "../../../protocols/watch";
import { useSettingsStore } from "../../../store";
import { space } from "../../../theme";
import { minuteText } from "../format";
import { CHANGES_WAIT } from "../session";
import { ConnectionBanner, TimeSheet } from "../ui";

const SCREEN_OPTIONS = S7_CAPABILITIES.screenOnSeconds.map((seconds) => ({
  value: String(seconds),
  label: `${seconds} s`,
}));
const UNIT_OPTIONS = [
  { value: "metric", label: "Metric" },
  { value: "imperial", label: "Imperial" },
] as const;
const TEMPERATURE_OPTIONS = [
  { value: "c", label: "Celsius" },
  { value: "f", label: "Fahrenheit" },
] as const;
const HOUR_OPTIONS = [
  { value: "24", label: "24 hour" },
  { value: "12", label: "12 hour" },
] as const;

type TimeField =
  | "disturbStartMinute"
  | "disturbEndMinute"
  | "sedentaryStartMinute"
  | "sedentaryEndMinute";

const TIME_TITLES: Record<TimeField, string> = {
  disturbStartMinute: "Do not disturb from",
  disturbEndMinute: "Do not disturb until",
  sedentaryStartMinute: "Remind from",
  sedentaryEndMinute: "Remind until",
};

export function Display() {
  const handBrightScreen = useSettingsStore((state) => state.handBrightScreen);
  const offScreenTime = useSettingsStore((state) => state.offScreenTime);
  const disturbOpen = useSettingsStore((state) => state.disturbOpen);
  const disturbStartMinute = useSettingsStore((state) => state.disturbStartMinute);
  const clock24h = useSettingsStore((state) => state.clock24h);
  const disturbEndMinute = useSettingsStore((state) => state.disturbEndMinute);
  const sedentaryDuration = useSettingsStore((state) => state.sedentaryDuration);
  const sedentaryOpen = useSettingsStore((state) => state.sedentaryOpen);
  const sedentaryStartMinute = useSettingsStore((state) => state.sedentaryStartMinute);
  const sedentaryEndMinute = useSettingsStore((state) => state.sedentaryEndMinute);
  const units = useSettingsStore((state) => state.units);
  const fahrenheit = useSettingsStore((state) => state.fahrenheit);
  const update = useSettingsStore((state) => state.update);
  const [field, setField] = useState<TimeField>("disturbStartMinute");
  const editedMinute = useSettingsStore((state) => state[field]);
  const [editing, setEditing] = useState(false);
  const edit = (next: TimeField) => {
    setField(next);
    setEditing(true);
  };
  return (
    <Screen title="Display and controls" back>
      <ConnectionBanner offlineNote={CHANGES_WAIT} />
      <Section title="Screen">
        <SwitchRow
          title="Raise to wake"
          subtitle="Lift your wrist to turn the screen on"
          value={handBrightScreen}
          onChange={(handBrightScreen) => update({ handBrightScreen })}
        />
        <View style={{ paddingVertical: space.sm }}>
          <Labeled label="Screen on time">
            <SegmentedControl
              options={SCREEN_OPTIONS}
              value={String(offScreenTime)}
              onChange={(value) => update({ offScreenTime: Number(value) })}
            />
          </Labeled>
        </View>
      </Section>
      <Section title="Do not disturb">
        <SwitchRow
          title="Scheduled"
          subtitle="No vibration or alerts during these hours"
          value={disturbOpen}
          onChange={(disturbOpen) => update({ disturbOpen })}
        />
        {disturbOpen && (
          <>
            <ListRow
              title="From"
              value={minuteText(disturbStartMinute, clock24h)}
              onPress={() => edit("disturbStartMinute")}
            />
            <ListRow
              title="Until"
              value={minuteText(disturbEndMinute, clock24h)}
              onPress={() => edit("disturbEndMinute")}
            />
          </>
        )}
      </Section>
      <Section title="Sedentary reminder">
        <SwitchRow
          title="Remind me to move"
          subtitle={`After ${sedentaryDuration} minutes of sitting`}
          value={sedentaryOpen}
          onChange={(sedentaryOpen) => update({ sedentaryOpen })}
        />
        {sedentaryOpen && (
          <>
            <ListRow
              title="From"
              value={minuteText(sedentaryStartMinute, clock24h)}
              onPress={() => edit("sedentaryStartMinute")}
            />
            <ListRow
              title="Until"
              value={minuteText(sedentaryEndMinute, clock24h)}
              onPress={() => edit("sedentaryEndMinute")}
            />
          </>
        )}
      </Section>
      <Section title="Regional">
        <View style={{ paddingVertical: space.sm, gap: space.md }}>
          <Labeled label="Units">
            <SegmentedControl
              options={UNIT_OPTIONS}
              value={units}
              onChange={(units) => update({ units })}
            />
          </Labeled>
          <Labeled label="Temperature">
            <SegmentedControl
              options={TEMPERATURE_OPTIONS}
              value={fahrenheit ? "f" : "c"}
              onChange={(value) => update({ fahrenheit: value === "f" })}
            />
          </Labeled>
          <Labeled label="Time format">
            <SegmentedControl
              options={HOUR_OPTIONS}
              value={clock24h ? "24" : "12"}
              onChange={(value) => update({ clock24h: value === "24" })}
            />
          </Labeled>
        </View>
      </Section>
      <TimeSheet
        visible={editing}
        title={TIME_TITLES[field]}
        minute={editedMinute}
        onClose={() => setEditing(false)}
        onSave={(minute) => {
          const pair =
            field === "sedentaryStartMinute"
              ? sedentaryEndMinute
              : field === "sedentaryEndMinute"
                ? sedentaryStartMinute
                : null;
          // 00:00 to 00:00 is what an unset schedule looks like to the watch.
          if (minute === 0 && pair === 0) toast("Choose a start and end time");
          else update({ [field]: minute });
        }}
      />
    </Screen>
  );
}
