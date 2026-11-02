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
  useOpenCount,
} from "../../../components";
import { getRepos } from "../../../db";
import { useAlarms } from "../../../db/hooks";
import { DeviceNotice } from "../../devices/DeviceLink";
import { haptic } from "../../../lib/haptics";
import { type Alarm, S7_CAPABILITIES, WEEK_CYCLE } from "../../../protocols/watch";
import { useSettingsStore } from "../../../store";
import { radius, space, useTheme } from "../../../theme";
import { addAlarm, alarmAccess, type AlarmRead, setAlarmEnabled } from "../alarmAccess";
import {
  clockText,
  freeSlot,
  realAlarms,
  removeAlarm,
  repeatText,
  upsertAlarm,
  weekDays,
} from "../format";
import { createListQueue } from "../listQueue";
import { useWatchOnline, withWatch } from "../session";
import { ConnectionBanner, TimeWheels } from "../ui";

const { alarmSlots: SLOTS, alarmNameLength: NAME_LENGTH } = S7_CAPABILITIES.limits;
/** The day buttons are 42: this reaches the 48 tap target without touching their neighbours. */
const DAY_HIT_SLOP = { top: 3, bottom: 3, left: 2, right: 2 };

/** Outlives the screen, so a write still running when it is reopened keeps its turn. */
async function readWatchAlarms() {
  const list = await withWatch("Could not read alarms", (c) => c.getAlarmList());
  return list && realAlarms(list);
}

const alarmQueue = createListQueue<Alarm>({
  load: async () => (await getRepos()).alarms.list(),
  save: async (alarms) => (await getRepos()).alarms.replaceAll(alarms),
});

function AlarmSheet({
  visible,
  draft,
  isNew,
  onChange,
  onSave,
  onDelete,
  onClose,
  editable,
}: {
  /** Saving and deleting send the whole list, which needs a good read first. */
  editable: boolean;
  visible: boolean;
  /** Stays set while closed, so the sheet keeps its content through the exit. */
  draft: Alarm | null;
  isNew: boolean;
  onChange(alarm: Alarm): void;
  onSave(): void;
  onDelete(): void;
  onClose(): void;
}) {
  const { colors } = useTheme();
  const weekStart = useSettingsStore((s) => s.weekStart);
  const opened = useOpenCount(visible);
  return (
    <Sheet visible={visible} onClose={onClose} title={isNew ? "New alarm" : "Edit alarm"}>
      {draft && (
        <View key={opened} style={{ gap: space.md }}>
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
              Repeat: {repeatText(draft.cycle, weekStart)}
            </Text>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              {weekDays(weekStart).map((day) => {
                const on = (draft.cycle & day.bit) !== 0;
                return (
                  <Pressable
                    key={day.name}
                    accessibilityRole="checkbox"
                    accessibilityLabel={day.name}
                    accessibilityState={{ checked: on }}
                    hitSlop={DAY_HIT_SLOP}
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
          <Button label="Save" disabled={!editable} onPress={onSave} />
          {!isNew && (
            <Button
              label="Delete alarm"
              variant="danger"
              icon={Trash2}
              disabled={!editable}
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
  const weekStart = useSettingsStore((s) => s.weekStart);
  const [readState, setReadState] = useState<AlarmRead>("idle");
  const { editable, reading, failed } = alarmAccess(online, readState);
  const [draft, setDraft] = useState<Alarm | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [isNew, setIsNew] = useState(false);
  const alarms: Alarm[] = stored ?? [];

  /** The alarms live on the watch, and can change there. This table only mirrors them. */
  const read = async () => {
    setReadState("reading");
    const done = await alarmQueue.read(readWatchAlarms).catch(() => false);
    setReadState(done ? "done" : "failed");
  };
  useEffect(() => {
    if (online) void read();
    else setReadState("idle");
  }, [online]);

  /** Optimistic: the list changes at once and goes back if the watch refuses. */
  const commit = async (change: (current: Alarm[]) => Alarm[]) => {
    try {
      const done = await alarmQueue.commit(
        change,
        async (next) =>
          (await withWatch("Alarms were not saved", async (c) => {
            await c.setAlarmList(next);
            return true;
          })) === true,
      );
      if (done) haptic.success();
    } catch {
      toast("Alarms were not saved");
    }
  };

  const edit = (alarm: Alarm, fresh: boolean) => {
    setIsNew(fresh);
    setDraft(alarm);
    setSheetOpen(true);
  };

  const add = () => {
    const index = freeSlot(alarms, SLOTS);
    if (index === null) return;
    edit({ index, hour: 7, minute: 0, cycle: WEEK_CYCLE.once, enable: true }, true);
  };

  const save = () => {
    setSheetOpen(false);
    if (!draft) return;
    const alarm = { ...draft, name: draft.name?.trim() || undefined };
    void commit((current) =>
      isNew ? addAlarm(current, alarm, SLOTS) : upsertAlarm(current, alarm),
    );
  };

  const remove = async () => {
    if (!draft) return;
    const target = draft;
    setSheetOpen(false);
    const yes = await confirm({
      title: "Delete this alarm?",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (yes) await commit((current) => removeAlarm(current, target.index));
  };

  const full = freeSlot(alarms, SLOTS) === null;
  return (
    <Screen
      title="Alarms"
      back
      right={
        editable && !full ? (
          <IconButton icon={Plus} label="Add an alarm" onPress={add} />
        ) : undefined
      }
    >
      <ConnectionBanner offlineNote="Showing the alarms last read from the watch. Alarms live on the watch, so changing them needs it connected." />
      {failed && (
        <Notice
          messages={[
            "The watch did not send its alarms. They can't be added or changed until it does, because a change replaces the whole list on the watch.",
          ]}
          actionLabel="Try again"
          onAction={() => void read()}
        />
      )}
      {stored === undefined && <Skeleton height={80} rounded={radius.card} />}
      {reading && alarms.length === 0 && <Skeleton height={80} rounded={radius.card} />}
      {stored !== undefined && alarms.length === 0 && !reading && !failed && (
        <EmptyState
          icon={AlarmClock}
          title="No alarms"
          message={`Your watch holds up to ${SLOTS}.`}
          actionLabel={editable ? "Add an alarm" : undefined}
          onAction={add}
        />
      )}
      {alarms.map((alarm) => (
        <Card
          key={alarm.index}
          onPress={editable ? () => edit(alarm, false) : undefined}
          style={{ flexDirection: "row", alignItems: "center", gap: space.md }}
        >
          <View style={{ flex: 1 }}>
            <Text variant="title" numeric tone={alarm.enable ? "text" : "muted"}>
              {clockText(alarm.hour, alarm.minute, is24h)}
            </Text>
            <Text variant="label" tone="muted">
              {[alarm.name, repeatText(alarm.cycle, weekStart)].filter(Boolean).join(" · ")}
            </Text>
          </View>
          <Switch
            label={`Alarm at ${clockText(alarm.hour, alarm.minute, is24h)}`}
            value={alarm.enable}
            disabled={!editable}
            onChange={(enable) =>
              void commit((current) => setAlarmEnabled(current, alarm.index, enable))
            }
          />
        </Card>
      ))}
      {full && (
        <Text variant="label" tone="muted" style={{ textAlign: "center" }}>
          All {SLOTS} alarms are in use.
        </Text>
      )}
      <AlarmSheet
        editable={editable}
        visible={sheetOpen}
        draft={draft}
        isNew={isNew}
        onChange={setDraft}
        onSave={save}
        onDelete={() => void remove()}
        onClose={() => setSheetOpen(false)}
      />
    </Screen>
  );
}
