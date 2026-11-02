import { useState } from "react";
import { View } from "react-native";

import {
  Button,
  confirm,
  Labeled,
  OptionSheet,
  Sheet,
  Slider,
  Text,
  TextField,
  toast,
  useOpenCount,
} from "@/components";
import { haptic } from "@/lib/haptics";
import { POWER_OFF_MAX_CUSTOM_MINUTES, POWER_OFF_PRESET_MINUTES } from "@/protocols/buds/constants";
import type { PanelRenameLayout, PanelTimingPowerOffLayout } from "@/protocols/buds/panel";
import { t } from "@/strings";
import { space } from "@/theme";

import { powerOffNow, readPowerTimer, renameBuds, setPowerTimer } from "../controls";
import { POWER_TIMER_OFF } from "../panelView";
import { utf8Length } from "../text";

/** The soft-failure rule again: a timer change that times out is left to the read-back. */
const quietly = (work: Promise<void>) =>
  work.catch(() => void readPowerTimer().catch(() => undefined));

export function PowerTimerSheet({
  layout,
  visible,
  powerMinutes,
  onClose,
}: {
  layout: PanelTimingPowerOffLayout;
  visible: boolean;
  powerMinutes: number | null;
  onClose(): void;
}) {
  const [custom, setCustom] = useState(45);
  const options = [
    { value: "off", label: "Off" },
    ...POWER_OFF_PRESET_MINUTES.map((minutes) => ({
      value: String(minutes),
      label: `${minutes} minutes`,
    })),
  ];
  const selected =
    powerMinutes === null
      ? null
      : powerMinutes === POWER_TIMER_OFF || powerMinutes === 0
        ? "off"
        : String(powerMinutes);
  return (
    <OptionSheet
      visible={visible}
      title={layout.name}
      options={options}
      value={selected}
      onClose={onClose}
      onSelect={(id) => void quietly(setPowerTimer(id === "off" ? null : Number(id)))}
      footer={
        <View style={{ gap: space.md, marginTop: space.md }}>
          <Labeled label={t("power_customtime")} value={`${custom} minutes`}>
            <Slider
              value={custom}
              min={1}
              max={POWER_OFF_MAX_CUSTOM_MINUTES}
              label={t("power_customtime")}
              onChange={setCustom}
              onCommit={setCustom}
            />
          </Labeled>
          <Button
            label={`Set ${custom} minutes`}
            variant="secondary"
            onPress={() => {
              void quietly(setPowerTimer(custom));
              onClose();
            }}
          />
          <Button
            label="Power off now"
            variant="danger"
            onPress={() => {
              onClose();
              void confirm({
                title: "Power off the buds?",
                message: "They stay off until you take them out of the case or turn them on.",
                confirmLabel: "Power off",
                destructive: true,
              }).then((accepted) => {
                if (!accepted) return;
                haptic.success();
                void powerOffNow().catch(() => toast("The buds did not answer"));
              });
            }}
          />
        </View>
      }
    />
  );
}

function RenameForm({
  layout,
  current,
  onClose,
}: {
  layout: PanelRenameLayout;
  current: string;
  onClose(): void;
}) {
  const [name, setName] = useState(current);
  const trimmed = name.trim();
  const bytes = utf8Length(trimmed);
  const tooLong = bytes > layout.maxLength;
  return (
    <View style={{ gap: space.md }}>
      <TextField
        value={name}
        onChangeText={setName}
        autoFocus
        selectTextOnFocus
        accessibilityLabel={layout.name}
      />
      <Text variant="label" tone={tooLong ? "danger" : "muted"}>
        {tooLong
          ? `Too long by ${bytes - layout.maxLength} bytes`
          : t("pairname_tip").replace("\n", " ")}
      </Text>
      <Button
        label="Save"
        disabled={trimmed === "" || tooLong || trimmed === current}
        onPress={() => {
          renameBuds(trimmed);
          haptic.success();
          onClose();
        }}
      />
    </View>
  );
}

export function RenameSheet({
  layout,
  visible,
  current,
  onClose,
}: {
  layout: PanelRenameLayout;
  visible: boolean;
  current: string;
  onClose(): void;
}) {
  const opened = useOpenCount(visible);
  return (
    <Sheet visible={visible} onClose={onClose} title={layout.name}>
      <RenameForm key={opened} layout={layout} current={current} onClose={onClose} />
    </Sheet>
  );
}
