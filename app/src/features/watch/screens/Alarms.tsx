import { AlarmClock, Plus, Trash2 } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import {
  Button,
  Card,
  Chip,
  confirm,
  EmptyState,
  IconButton,
  Notice,
  Screen,
  Sheet,
  Skeleton,
  Switch,
  Text,
  TextField,
  toast,
} from "../../../components";
import { getRepos } from "../../../db";
import { useAlarms } from "../../../db/hooks";
import { DeviceNotice } from "../../devices/DeviceLink";
import { haptic } from "../../../lib/haptics";
import { type Alarm, S7_CAPABILITIES, WEEK_CYCLE } from "../../../protocols/watch";
import { useSettingsStore } from "../../../store";
import { radius, space, useTheme } from "../../../theme";
import {
  clockText,
  freeSlot,
  realAlarms,
  removeAlarm,
  repeatText,
  upsertAlarm,
  WEEK_DAYS,
} from "../format";
import { useWatchOnline, withWatch } from "../session";
import { ConnectionBanner, TimeWheels } from "../ui";

const { alarmSlots: SLOTS, alarmNameLength: NAME_LENGTH } = S7_CAPABILITIES.limits;

const replaceLocal = async (alarms: Alarm[]) => (await getRepos()).alarms.replaceAll(alarms);

function AlarmSheet({
  draft,
  isNew,
  onChange,
  onSave,
  onDelete,
  onClose,
  online,
}: {
  online: boolean;
  draft: Alarm | null;
  isNew: boolean;
  onChange(alarm: Alarm): void;
  onSave(): void;
  onDelete(): void;
  onClose(): void;
}) {
  const { colors } = useTheme();
  return (
    <Sheet visible={draft !== null} onClose={onClose} title={isNew ? "New alarm" : "Edit alarm"}>
      {draft && (
        <View style={{ gap: space.md }}>
          <TimeWheels
            minute={draft.hour * 60 + draft.minute}
            onChange={(m) => onChange({ ...draft, hour: Math.floor(m / 60), minute: m % 60 })}
          />
          <TextField
            accessibilityLabel="Label"
            placeholder="Label"
            maxLength={NAME_LENGTH}
            value={draft.name ?? ""}
            onChangeText={(name) => onChange({ ...draft, name })}
          />
          <View style={{ gap: space.sm }}>
            <Text variant="label" tone="muted">
              Repeat: {repeatText(draft.cycle)}
            </Text>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              {WEEK_DAYS.map((day) => {
                const on = (draft.cycle & day.bit) !== 0;
                return (
                  <Pressable
                    key={day.name}
                    accessibilityRole="checkbox"
                    accessibilityLabel={day.name}
                    accessibilityState={{ checked: on }}
                    onPress={() => {
                      haptic.select();
                      onChange({ ...draft, cycle: draft.cycle ^ day.bit });
                    }}
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: radius.pill,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: on ? colors.accent : colors.surfaceRaised,
                    }}
                  >
                    <Text variant="label" tone={on ? "onAccent" : "text"}>
                      {day.short}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <Chip
                label="Once"
                selected={draft.cycle === WEEK_CYCLE.once}
                onPress={() => onChange({ ...draft, cycle: WEEK_CYCLE.once })}
              />
              <Chip
                label="Weekdays"
                selected={draft.cycle === WEEK_CYCLE.workdays}
                onPress={() => onChange({ ...draft, cycle: WEEK_CYCLE.workdays })}
              />
              <Chip
                label="Every day"
                selected={draft.cycle === WEEK_CYCLE.everyday}
                onPress={() => onChange({ ...draft, cycle: WEEK_CYCLE.everyday })}
              />
            </View>
          </View>
          <DeviceNotice kind="watch" note="Your changes stay here until it reconnects." />
          <Button label="Save" disabled={!online} onPress={onSave} />
          {!isNew && (
            <Button
              label="Delete alarm"
              variant="danger"
              icon={Trash2}
              disabled={!online}
              onPress={onDelete}
            />
          )}
        </View>
      )}
    </Sheet>
  );
}

export function Alarms() {
  const stored = useAlarms();
  const online = useWatchOnline();
  const is24h = useSettingsStore((s) => s.clock24h);
  const [reading, setReading] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [draft, setDraft] = useState<Alarm | null>(null);
  const [isNew, setIsNew] = useState(false);
  const alarms: Alarm[] = stored ?? [];

  /** The alarms live on the watch, and can change there. This table only mirrors them. */
  const read = async () => {
    setReading(true);
    setReadFailed(false);
    const list = await withWatch("Could not read alarms", (c) => c.getAlarmList());
    setReading(false);
    if (!list) {
      setReadFailed(true);
      return;
    }
    await replaceLocal(realAlarms(list)).catch(() => setReadFailed(true));
  };
  useEffect(() => {
    if (online) void read();
  }, [online]);

  /** Optimistic: the list changes at once and goes back if the watch refuses. */
  const commit = async (next: Alarm[]) => {
    const previous = alarms;
    try {
      await replaceLocal(next);
      const done = await withWatch("Alarms were not saved", async (c) => {
        await c.setAlarmList(next);
        return true;
      });
      if (done) haptic.success();
      else await replaceLocal(previous);
    } catch {
      toast("Alarms were not saved");
    }
  };

  const add = () => {
    const index = freeSlot(alarms, SLOTS);
    if (index === null) return;
    setIsNew(true);
    setDraft({ index, hour: 7, minute: 0, cycle: WEEK_CYCLE.once, enable: true });
  };

  const save = () => {
    if (draft)
      void commit(upsertAlarm(alarms, { ...draft, name: draft.name?.trim() || undefined }));
    setDraft(null);
  };

  const remove = async () => {
    if (!draft) return;
    const target = draft;
    setDraft(null);
    const yes = await confirm({
      title: "Delete this alarm?",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (yes) await commit(removeAlarm(alarms, target.index));
  };

  const full = freeSlot(alarms, SLOTS) === null;
  return (
    <Screen
      title="Alarms"
      back
      right={
        online && !full ? <IconButton icon={Plus} label="Add an alarm" onPress={add} /> : undefined
      }
    >
      <ConnectionBanner offlineNote="Showing the alarms last read from the watch. Alarms live on the watch, so changing them needs it connected." />
      {readFailed && online && (
        <Notice
          messages={["The watch did not send its alarms."]}
          actionLabel="Try again"
          onAction={() => void read()}
        />
      )}
      {stored === undefined && <Skeleton height={80} rounded={radius.card} />}
      {reading && alarms.length === 0 && <Skeleton height={80} rounded={radius.card} />}
      {stored !== undefined && alarms.length === 0 && !reading && (
        <EmptyState
          icon={AlarmClock}
          title="No alarms"
          message={`Your watch holds up to ${SLOTS}.`}
          actionLabel={online ? "Add an alarm" : undefined}
          onAction={add}
        />
      )}
      {alarms.map((alarm) => (
        <Card
          key={alarm.index}
          onPress={
            online
              ? () => {
                  setIsNew(false);
                  setDraft(alarm);
                }
              : undefined
          }
          style={{ flexDirection: "row", alignItems: "center", gap: space.md }}
        >
          <View style={{ flex: 1 }}>
            <Text variant="title" numeric tone={alarm.enable ? "text" : "muted"}>
              {clockText(alarm.hour, alarm.minute, is24h)}
            </Text>
            <Text variant="label" tone="muted">
              {[alarm.name, repeatText(alarm.cycle)].filter(Boolean).join(" · ")}
            </Text>
          </View>
          <Switch
            label={`Alarm at ${clockText(alarm.hour, alarm.minute, is24h)}`}
            value={alarm.enable}
            disabled={!online}
            onChange={(enable) => void commit(upsertAlarm(alarms, { ...alarm, enable }))}
          />
        </Card>
      ))}
      {full && (
        <Text variant="label" tone="muted" style={{ textAlign: "center" }}>
          All {SLOTS} alarms are in use.
        </Text>
      )}
      <AlarmSheet
        online={online}
        draft={draft}
        isNew={isNew}
        onChange={setDraft}
        onSave={save}
        onDelete={() => void remove()}
        onClose={() => setDraft(null)}
      />
    </Screen>
  );
}
