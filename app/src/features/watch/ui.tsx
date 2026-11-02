/** Building blocks shared by the watch screens. */

import { useState } from "react";
import { View } from "react-native";

import { Button, Notice, Sheet, Text, useOpenCount, Wheel } from "../../components";
import { DeviceNotice } from "../devices/DeviceLink";
import { useWatchStore } from "../../store";
import { space } from "../../theme";
import { pad2 } from "./format";
import { useWatchOnline } from "./session";

/** Shown instead of nothing at the top of every screen that needs the watch. */
export function ConnectionBanner({ offlineNote }: { offlineNote?: string }) {
  const online = useWatchOnline();
  const failed = useWatchStore((s) => s.configFailed);
  if (!online) return <DeviceNotice kind="watch" note={offlineNote} />;
  if (failed.length === 0) return null;
  return (
    <Notice messages={["The watch has not accepted your last change. It will be tried again."]} />
  );
}

/** Hour and minute wheels. Always 24 h: it is an input, not a display. */
export function TimeWheels({
  minute,
  onChange,
}: {
  minute: number;
  onChange(minute: number): void;
}) {
  const hour = Math.floor(minute / 60);
  const rest = minute % 60;
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "center",
        alignItems: "center",
        gap: space.md,
      }}
    >
      <Wheel
        count={24}
        value={hour}
        label="Hour"
        format={pad2}
        onChange={(h) => onChange(h * 60 + rest)}
      />
      <Text variant="heading">:</Text>
      <Wheel
        count={60}
        value={rest}
        label="Minute"
        format={pad2}
        onChange={(m) => onChange(hour * 60 + m)}
      />
    </View>
  );
}

function TimeForm({
  minute,
  onSave,
  onClose,
}: {
  minute: number;
  onSave(minute: number): void;
  onClose(): void;
}) {
  const [draft, setDraft] = useState(minute);
  return (
    <View style={{ gap: space.md }}>
      <TimeWheels minute={draft} onChange={setDraft} />
      <Button
        label="Save"
        onPress={() => {
          onSave(draft);
          onClose();
        }}
      />
    </View>
  );
}

export function TimeSheet({
  visible,
  title,
  minute,
  onSave,
  onClose,
}: {
  visible: boolean;
  title: string;
  minute: number;
  onSave(minute: number): void;
  onClose(): void;
}) {
  const opened = useOpenCount(visible);
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <TimeForm key={opened} minute={minute} onSave={onSave} onClose={onClose} />
    </Sheet>
  );
}
