import { ToggleRight } from "lucide-react-native";

import { EmptyState, Screen, Skeleton } from "@/components";
import { DeviceNotice, LastKnownTag } from "@/features/devices/DeviceLink";
import { radius } from "@/theme";

import { Interactive, OFFLINE_CONTROLS_NOTE } from "../components/common";
import { SwitchTiles } from "../components/SwitchTiles";
import { modeSwitches } from "../panelView";
import { useBuds } from "../useBuds";

export function BudsModesScreen() {
  const { view, connected, loaded, bound, snapshot } = useBuds();
  const switches = modeSwitches(view, snapshot?.inEar ?? null);
  if (!loaded) {
    return (
      <Screen title="Modes" back>
        <Skeleton height={240} rounded={radius.card} />
      </Screen>
    );
  }
  if (!bound) return null;
  if (switches.length === 0) {
    return (
      <Screen title="Modes" back>
        <EmptyState icon={ToggleRight} title="These buds have no modes" />
      </Screen>
    );
  }
  return (
    <Screen title="Modes" back>
      <DeviceNotice kind="buds" note={OFFLINE_CONTROLS_NOTE} />
      {!connected && <LastKnownTag />}
      <Interactive enabled={connected}>
        <SwitchTiles items={switches} />
      </Interactive>
    </Screen>
  );
}
