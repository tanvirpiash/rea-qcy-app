import { useState } from "react";
import { View } from "react-native";

import {
  Button,
  ListRow,
  OptionSheet,
  Screen,
  SegmentedControl,
  Sheet,
  SwitchRow,
  toast,
  Section,
  Labeled,
  useOpenCount,
} from "../../../components";
import { S7_CAPABILITIES, WEEK_CYCLE } from "../../../protocols/watch";
import { useSettingsStore } from "../../../store";
import { DATE_FORMATS, type DateFormat, isWeekDays } from "../../../store/settingsModel";
import { space } from "../../../theme";
import { dateFormatExample, dateFormatLabel, minuteText, repeatText } from "../format";
import { CHANGES_WAIT } from "../session";
import { ConnectionBanner, DayPicker, NOT_ACCEPTED, TimeSheet, useConfigFailed } from "../ui";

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

const DAY_PRESETS = [
  { label: "Weekdays", days: WEEK_CYCLE.workdays },
  { label: "Every day", days: WEEK_CYCLE.everyday },
];

function DaysForm({
  days,
  onSave,
  onClose,
}: {
  days: number;
  onSave(days: number): void;
  onClose(): void;
}) {
  const weekStart = useSettingsStore((state) => state.weekStart);
  const [draft, setDraft] = useState(days);
  const valid = isWeekDays(draft);
  return (
    <View style={{ gap: space.md }}>
      <DayPicker
        title={valid ? repeatText(draft, weekStart) : "Choose at least one day"}
        days={draft}
        presets={DAY_PRESETS}
        onChange={setDraft}
      />
      <Button
        label="Save"
        disabled={!valid}
        onPress={() => {
          onSave(draft);
          onClose();
        }}
      />
    </View>
  );
}

function DaysSheet({
  visible,
  days,
  onSave,
  onClose,
}: {
  visible: boolean;
  days: number;
  onSave(days: number): void;
  onClose(): void;
}) {
  const opened = useOpenCount(visible);
  return (
    <Sheet visible={visible} onClose={onClose} title="Remind on">
      <DaysForm key={opened} days={days} onSave={onSave} onClose={onClose} />
    </Sheet>
  );
}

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
  const disturbAllDay = useSettingsStore((state) => state.disturbAllDay);
  const disturbOpen = useSettingsStore((state) => state.disturbOpen);
  const disturbStartMinute = useSettingsStore((state) => state.disturbStartMinute);
  const clock24h = useSettingsStore((state) => state.clock24h);
  const disturbEndMinute = useSettingsStore((state) => state.disturbEndMinute);
  const sedentaryDuration = useSettingsStore((state) => state.sedentaryDuration);
  const sedentaryOpen = useSettingsStore((state) => state.sedentaryOpen);
  const sedentaryStartMinute = useSettingsStore((state) => state.sedentaryStartMinute);
  const sedentaryEndMinute = useSettingsStore((state) => state.sedentaryEndMinute);
  const sedentaryDays = useSettingsStore((state) => state.sedentaryDays);
  const weekStart = useSettingsStore((state) => state.weekStart);
  const dateFormat = useSettingsStore((state) => state.dateFormat);
  const disconnectRemind = useSettingsStore((state) => state.disconnectRemind);
  const disturbFailed = useConfigFailed("doNotDisturb");
  const sedentaryFailed = useConfigFailed("sedentary");
  const dateFailed = useConfigFailed("timeFormat");
  const disconnectFailed = useConfigFailed("disconnectRemind");
  const [sheet, setSheet] = useState<"days" | "dateFormat" | null>(null);
  const today = new Date();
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
          title="Do not disturb now"
          subtitle={
            disturbFailed
              ? NOT_ACCEPTED
              : disturbAllDay
                ? "On until you turn it off, here or on the watch"
                : "Silence the watch until you turn it off"
          }
          value={disturbAllDay}
          onChange={(disturbAllDay) => update({ disturbAllDay })}
        />
        <SwitchRow
          title="Scheduled"
          subtitle={
            disturbAllDay && disturbOpen
              ? "Takes over again when Do not disturb now is off"
              : "No vibration or alerts during these hours"
          }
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
          subtitle={
            sedentaryFailed ? NOT_ACCEPTED : `After ${sedentaryDuration} minutes of sitting`
          }
          value={sedentaryOpen}
          onChange={(sedentaryOpen) => update({ sedentaryOpen })}
        />
        {sedentaryOpen && (
          <>
            <ListRow
              title="Days"
              value={repeatText(sedentaryDays, weekStart)}
              onPress={() => setSheet("days")}
            />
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
        <ListRow
          title="Date format"
          subtitle={dateFailed ? NOT_ACCEPTED : undefined}
          value={dateFormatExample(dateFormat, today)}
          onPress={() => setSheet("dateFormat")}
        />
      </Section>
      <Section title="Phone">
        <SwitchRow
          title="Phone left behind"
          subtitle={
            disconnectFailed ? NOT_ACCEPTED : "The watch alerts you when it loses the phone"
          }
          value={disconnectRemind ?? false}
          onChange={(disconnectRemind) => update({ disconnectRemind })}
        />
      </Section>
      <DaysSheet
        visible={sheet === "days"}
        days={sedentaryDays}
        onSave={(sedentaryDays) => update({ sedentaryDays })}
        onClose={() => setSheet(null)}
      />
      <OptionSheet<DateFormat>
        visible={sheet === "dateFormat"}
        title="Date format"
        options={DATE_FORMATS.map((format) => ({
          value: format,
          label: dateFormatLabel(format, today),
        }))}
        value={dateFormat}
        onSelect={(dateFormat) => update({ dateFormat })}
        onClose={() => setSheet(null)}
      />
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
