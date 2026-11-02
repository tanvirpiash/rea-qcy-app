import { Power, Timer } from "lucide-react-native";

import { EmptyState, ListRow, Screen, Skeleton, Section, OptionSheet } from "@/components";
import { DeviceNotice, LastKnownTag } from "@/features/devices/DeviceLink";
import { radius } from "@/theme";

import { Interactive, OFFLINE_CONTROLS_NOTE, useLiveSheet } from "../components/common";
import { PowerTimerSheet } from "../components/PowerSheets";
import { CONTROL, setStandby, useBudsValue } from "../controls";
import { powerTimerLabel } from "../panelView";
import { cleanOptionLabel } from "../text";
import { optionLabel } from "../tileStatus";
import { useBuds } from "../useBuds";

export function BudsPowerScreen() {
  const { view, snapshot, connected, loaded, bound } = useBuds();
  const { timingPowerOff, disconnectPowerOff } = view;
  const [sheet, setSheet] = useLiveSheet<"timer" | "standby">(connected);
  const standby = useBudsValue(CONTROL.standby, (s) => s?.standby?.key ?? null);
  if (!loaded) {
    return (
      <Screen title="Power" back>
        <Skeleton height={160} rounded={radius.card} />
      </Screen>
    );
  }
  if (!bound) return null;
  if (!timingPowerOff && !disconnectPowerOff) {
    return (
      <Screen title="Power" back>
        <EmptyState icon={Power} title="These buds have no power settings" />
      </Screen>
    );
  }
  const close = () => setSheet(null);
  return (
    <Screen title="Power" back>
      <DeviceNotice kind="buds" note={OFFLINE_CONTROLS_NOTE} />
      {!connected && <LastKnownTag />}
      <Interactive enabled={connected}>
        <Section>
          {timingPowerOff && (
            <ListRow
              icon={Timer}
              title={timingPowerOff.name}
              value={powerTimerLabel(snapshot?.powerManager ?? null) || undefined}
              onPress={() => setSheet("timer")}
            />
          )}
          {disconnectPowerOff && (
            <ListRow
              icon={Power}
              title={disconnectPowerOff.name}
              value={optionLabel(disconnectPowerOff.options, standby) || undefined}
              onPress={() => setSheet("standby")}
            />
          )}
        </Section>
      </Interactive>
      {timingPowerOff && (
        <PowerTimerSheet
          layout={timingPowerOff}
          visible={sheet === "timer"}
          powerMinutes={snapshot?.powerManager?.powerMinutes ?? null}
          onClose={close}
        />
      )}
      {disconnectPowerOff && (
        <OptionSheet
          visible={sheet === "standby"}
          title={disconnectPowerOff.name}
          options={disconnectPowerOff.options.map((o) => ({
            value: o.key.toUpperCase(),
            label: cleanOptionLabel(o.name),
          }))}
          value={standby}
          onSelect={setStandby}
          onClose={close}
        />
      )}
    </Screen>
  );
}
