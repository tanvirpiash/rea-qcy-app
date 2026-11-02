import { useEffect, useState } from "react";
import { View } from "react-native";

import {
  ListRow,
  Screen,
  SegmentedControl,
  Skeleton,
  SwitchRow,
  toast,
  Section,
  OptionSheet,
  Labeled,
} from "../../../components";
import { getDeviceManager } from "../../../devices";
import { S7_CAPABILITIES } from "../../../protocols/watch";
import { useSettingsStore } from "../../../store";
import { space } from "../../../theme";
import { minuteText } from "../format";
import { languageName } from "../languages";
import { CHANGES_WAIT, useWatchOnline } from "../session";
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

function Language() {
  const online = useWatchOnline();
  const current = useSettingsStore((s) => s.watchLanguage);
  const update = useSettingsStore((s) => s.update);
  const [ids, setIds] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const read = () => {
    setFailed(false);
    getDeviceManager()
      .then((manager) => manager.watch?.queryDeviceSupportLanguage())
      .then((list) => {
        if (list) setIds(list.filter((id) => id >= 0));
      })
      .catch(() => setFailed(true));
  };
  useEffect(() => {
    if (online) read();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` only touches setState
  }, [online]);
  return (
    <>
      <ListRow
        title="Watch language"
        value={languageName(current)}
        subtitle={
          failed
            ? "The watch did not list its languages. Tap to try again."
            : !ids && !online
              ? "Needs the watch: it lists its own languages"
              : undefined
        }
        onPress={ids ? () => setOpen(true) : failed && online ? read : undefined}
      />
      {online && !ids && !failed && <Skeleton height={8} width={120} />}
      <OptionSheet
        visible={open}
        title="Watch language"
        options={(ids ?? []).map((id) => ({ value: id as number | null, label: languageName(id) }))}
        value={current}
        onSelect={(watchLanguage) => update({ watchLanguage })}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

export function Display() {
  const s = useSettingsStore();
  const [editing, setEditing] = useState<TimeField | null>(null);
  return (
    <Screen title="Display and controls" back>
      <ConnectionBanner offlineNote={CHANGES_WAIT} />
      <Section title="Screen">
        <SwitchRow
          title="Raise to wake"
          subtitle="Lift your wrist to turn the screen on"
          value={s.handBrightScreen}
          onChange={(handBrightScreen) => s.update({ handBrightScreen })}
        />
        <View style={{ paddingVertical: space.sm }}>
          <Labeled label="Screen on time">
            <SegmentedControl
              options={SCREEN_OPTIONS}
              value={String(s.offScreenTime)}
              onChange={(value) => s.update({ offScreenTime: Number(value) })}
            />
          </Labeled>
        </View>
      </Section>
      <Section title="Do not disturb">
        <SwitchRow
          title="Scheduled"
          subtitle="No vibration or alerts during these hours"
          value={s.disturbOpen}
          onChange={(disturbOpen) => s.update({ disturbOpen })}
        />
        {s.disturbOpen && (
          <>
            <ListRow
              title="From"
              value={minuteText(s.disturbStartMinute, s.clock24h)}
              onPress={() => setEditing("disturbStartMinute")}
            />
            <ListRow
              title="Until"
              value={minuteText(s.disturbEndMinute, s.clock24h)}
              onPress={() => setEditing("disturbEndMinute")}
            />
          </>
        )}
      </Section>
      <Section title="Sedentary reminder">
        <SwitchRow
          title="Remind me to move"
          subtitle={`After ${s.sedentaryDuration} minutes of sitting`}
          value={s.sedentaryOpen}
          onChange={(sedentaryOpen) => s.update({ sedentaryOpen })}
        />
        {s.sedentaryOpen && (
          <>
            <ListRow
              title="From"
              value={minuteText(s.sedentaryStartMinute, s.clock24h)}
              onPress={() => setEditing("sedentaryStartMinute")}
            />
            <ListRow
              title="Until"
              value={minuteText(s.sedentaryEndMinute, s.clock24h)}
              onPress={() => setEditing("sedentaryEndMinute")}
            />
          </>
        )}
      </Section>
      <Section title="Regional">
        <Language />
        <View style={{ paddingVertical: space.sm, gap: space.md }}>
          <Labeled label="Units">
            <SegmentedControl
              options={UNIT_OPTIONS}
              value={s.units}
              onChange={(units) => s.update({ units })}
            />
          </Labeled>
          <Labeled label="Temperature">
            <SegmentedControl
              options={TEMPERATURE_OPTIONS}
              value={s.fahrenheit ? "f" : "c"}
              onChange={(value) => s.update({ fahrenheit: value === "f" })}
            />
          </Labeled>
          <Labeled label="Time format">
            <SegmentedControl
              options={HOUR_OPTIONS}
              value={s.clock24h ? "24" : "12"}
              onChange={(value) => s.update({ clock24h: value === "24" })}
            />
          </Labeled>
        </View>
      </Section>
      <TimeSheet
        visible={editing !== null}
        title={editing ? TIME_TITLES[editing] : ""}
        minute={editing ? s[editing] : 0}
        onClose={() => setEditing(null)}
        onSave={(minute) => {
          if (!editing) return;
          const pair =
            editing === "sedentaryStartMinute"
              ? s.sedentaryEndMinute
              : editing === "sedentaryEndMinute"
                ? s.sedentaryStartMinute
                : null;
          // 00:00 to 00:00 is what an unset schedule looks like to the watch.
          if (minute === 0 && pair === 0) toast("Choose a start and end time");
          else s.update({ [editing]: minute });
        }}
      />
    </Screen>
  );
}
