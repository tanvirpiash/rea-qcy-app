import {
  BedDouble,
  Ear,
  Gamepad2,
  type LucideIcon,
  MonitorSmartphone,
  SlidersHorizontal,
} from "lucide-react-native";
import { View } from "react-native";

import { confirm, Switch, Tile } from "@/components";
import type { PanelSwitchItem } from "@/protocols/buds/panel";
import { space, useTheme } from "@/theme";

import { CONTROL, setSwitch, switchValue, useBudsValue } from "../controls";
import { IN_EAR_CMD_ID } from "../panelView";

const ICONS: Record<number, LucideIcon> = {
  9: Gamepad2,
  16: BedDouble,
  36: MonitorSmartphone,
  [IN_EAR_CMD_ID]: Ear,
};

/** Rows with a `msg` change how the buds behave, so turning one on asks first. */
async function toggle(item: PanelSwitchItem, on: boolean) {
  if (on && item.msg) {
    const accepted = await confirm({
      title: item.title,
      message: item.msg,
      confirmLabel: "Turn on",
    });
    if (!accepted) return;
  }
  setSwitch(item, on);
}

function SwitchTile({ item }: { item: PanelSwitchItem }) {
  const { colors } = useTheme();
  const value = useBudsValue(CONTROL.switch(item.cmdId), (s) => switchValue(s, item.cmdId));
  const on = value === true;
  return (
    <Tile
      icon={ICONS[item.cmdId] ?? SlidersHorizontal}
      color={on ? colors.accent : colors.textMuted}
      title={item.title}
      role="switch"
      checked={on}
      raised={on}
      accessory={
        <Switch value={on} onChange={(next) => void toggle(item, next)} label={item.title} />
      }
      onPress={() => void toggle(item, !on)}
    />
  );
}

export function SwitchTiles({ items }: { items: readonly PanelSwitchItem[] }) {
  if (items.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
      {items.map((item) => (
        <SwitchTile key={item.cmdId} item={item} />
      ))}
    </View>
  );
}
