import { useRouter } from "expo-router";
import {
  Hand,
  Info,
  Power,
  Radar,
  SlidersHorizontal,
  ToggleRight,
  Unplug,
} from "lucide-react-native";
import { useState } from "react";
import { RefreshControl, View } from "react-native";

import { useBudsFirmware } from "@/cloud";
import { Screen, Skeleton, Tile, useRefreshColors } from "@/components";
import { DeviceGate, DeviceNotice, useDeviceLink } from "@/features/devices/DeviceLink";
import { radius, space } from "@/theme";

import { AncCard } from "../components/AncControl";
import { BudsHero } from "../components/BudsHero";
import { Interactive, OFFLINE_CONTROLS_NOTE } from "../components/common";
import { CONTROL, readEqSelection, refreshBuds, useBudsValue, useSwitchStates } from "../controls";
import { modeSwitches, powerTimerLabel } from "../panelView";
import { useBudsPrefs } from "../prefs";
import {
  eqStatus,
  firmwareStatus,
  keyFunctionName,
  modesStatus,
  optionLabel,
  powerStatus,
  touchStatus,
  visibleTiles,
} from "../tileStatus";
import { useBuds } from "../useBuds";

type Buds = ReturnType<typeof useBuds>;

function SoundTile({ buds, onPress }: { buds: Buds; onPress(): void }) {
  const eq = buds.view.eq;
  const saved = useBudsPrefs((state) => state.savedEq);
  const selection = useBudsValue(CONTROL.eq, (s) => (eq ? readEqSelection(s, eq) : null));
  return (
    <Tile
      icon={SlidersHorizontal}
      title="Sound"
      subtitle={eqStatus(eq, selection, saved) || "Equaliser and balance"}
      onPress={onPress}
    />
  );
}

function TouchTile({ buds, onPress }: { buds: Buds; onPress(): void }) {
  const keys = buds.view.keys;
  const left = keys?.left.rows.find((row) => row.gesture === "double");
  const right = keys?.right.rows.find((row) => row.gesture === "double");
  const reportedLeft = useBudsValue(CONTROL.key(left?.event ?? -1), (s) =>
    left ? (s?.keyFunctions.get(left.event) ?? null) : null,
  );
  const reportedRight = useBudsValue(CONTROL.key(right?.event ?? -1), (s) =>
    right ? (s?.keyFunctions.get(right.event) ?? null) : null,
  );
  const names = [
    left ? keyFunctionName(left, reportedLeft) : "",
    right ? keyFunctionName(right, reportedRight) : "",
  ];
  return (
    <Tile
      icon={Hand}
      title="Touch controls"
      subtitle={touchStatus(names, buds.missingBud) || "Actions on each bud"}
      onPress={onPress}
    />
  );
}

function ModesTile({ buds, onPress }: { buds: Buds; onPress(): void }) {
  const { switches } = buds.view;
  const states = useSwitchStates(switches);
  return (
    <Tile
      icon={ToggleRight}
      title="Modes"
      subtitle={modesStatus(switches, states) || "Gaming, sleep, dual device"}
      onPress={onPress}
    />
  );
}

function PowerTile({ buds, onPress }: { buds: Buds; onPress(): void }) {
  const standby = useBudsValue(CONTROL.standby, (s) => s?.standby?.key ?? null);
  const timer = buds.view.timingPowerOff
    ? powerTimerLabel(buds.snapshot?.powerManager ?? null)
    : "";
  return (
    <Tile
      icon={Power}
      title="Power"
      subtitle={
        powerStatus(timer, optionLabel(buds.view.disconnectPowerOff?.options, standby)) ||
        "Timer and auto power off"
      }
      onPress={onPress}
    />
  );
}

function DeviceTile({ buds, onPress }: { buds: Buds; onPress(): void }) {
  const { firmware, view } = buds;
  // An empty version turns the query off: a panel with no firmware row asks for nothing.
  const { data } = useBudsFirmware(view.firmware ? firmware : "");
  return (
    <Tile
      icon={Info}
      title="Device"
      subtitle={firmwareStatus(firmware) || "Firmware unknown"}
      badge={data?.verdict === "updateAvailable"}
      onPress={onPress}
    />
  );
}

function Loading() {
  return (
    <View style={{ gap: space.md }}>
      <Skeleton height={320} rounded={radius.card} />
      <Skeleton height={180} rounded={radius.card} />
    </View>
  );
}

export function BudsHomeScreen() {
  const router = useRouter();
  const buds = useBuds();
  const link = useDeviceLink("buds");
  const refreshColors = useRefreshColors();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await refreshBuds().catch(() => undefined);
    setRefreshing(false);
  };

  if (!buds.loaded) {
    return (
      <Screen title="Buds ANC" back>
        <Loading />
      </Screen>
    );
  }
  if (!buds.bound) {
    return (
      <Screen title="Buds ANC" back>
        <DeviceGate kind="buds" icon={Unplug} />
      </Screen>
    );
  }

  const { view, connected, snapshot } = buds;
  const ready = connected && snapshot?.anc != null;
  const tiles = visibleTiles(view, modeSwitches(view, snapshot?.inEar ?? null));
  return (
    <Screen
      title={buds.bound.productName}
      back
      refreshControl={
        <RefreshControl
          {...refreshColors}
          refreshing={refreshing}
          enabled={connected}
          onRefresh={() => void refresh()}
        />
      }
    >
      <BudsHero buds={buds} />
      <DeviceNotice kind="buds" note={`Showing last known settings. ${OFFLINE_CONTROLS_NOTE}`} />
      {view.anc && (
        <Interactive enabled={connected}>
          <AncCard anc={view.anc} ready={ready || !connected} />
        </Interactive>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
        {tiles.sound && <SoundTile buds={buds} onPress={() => router.push("/buds/sound")} />}
        {tiles.touch && <TouchTile buds={buds} onPress={() => router.push("/buds/touch")} />}
        {tiles.modes && <ModesTile buds={buds} onPress={() => router.push("/buds/modes")} />}
        {tiles.find && (
          <Tile
            icon={Radar}
            title="Find device"
            subtitle={connected ? "Ring the buds" : link.short}
            onPress={() => router.push("/buds/find")}
          />
        )}
        {tiles.power && <PowerTile buds={buds} onPress={() => router.push("/buds/power")} />}
        {tiles.device && <DeviceTile buds={buds} onPress={() => router.push("/buds/device")} />}
      </View>
    </Screen>
  );
}
