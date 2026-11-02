/** Watch connection, battery and sync state. The buds have their own card on Today. */

import { useRouter } from "expo-router";
import { RefreshCw } from "lucide-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { BatteryPill, Card, ConnectionDot, ScalePressable, Text } from "@/components";
import { useDeviceLink } from "@/features/devices/DeviceLink";
import { type DeviceSlot, useDeviceStore, useWatchStore } from "@/store";
import { ICON_STROKE, iconSize, MIN_TAP, space, useTheme } from "@/theme";

import { ageLabel } from "../model/format";

function WatchChip({ slot, charging }: { slot: DeviceSlot; charging: boolean }) {
  const router = useRouter();
  const link = useDeviceLink("watch");
  // Tapping does what the state offers: there is no point opening a device to find it offline.
  const actionable = link.action === "reconnect" || link.action === "bluetooth";
  const lastKnown = !link.ready && slot.battery !== null ? ` · ${slot.battery}% last known` : "";
  return (
    <ScalePressable
      accessibilityLabel={`Watch, ${link.short}${slot.battery === null ? "" : `, ${slot.battery}%`}`}
      accessibilityHint={actionable ? link.actionLabel : "Opens the device"}
      onPress={() => {
        if (actionable) link.act();
        else router.push("/watch");
      }}
      style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: MIN_TAP }}
    >
      <ConnectionDot phase={slot.phase} showLabel={false} />
      {link.ready ? (
        <BatteryPill percent={slot.battery} label="Watch" charging={charging} />
      ) : (
        <Text variant="label" tone="muted">
          Watch {link.short.toLowerCase()}
          {lastKnown}
        </Text>
      )}
    </ScalePressable>
  );
}

export function StatusStrip() {
  const { colors } = useTheme();
  const watch = useDeviceStore((s) => s.watch);
  const syncing = useDeviceStore((s) => s.syncing);
  const lastSyncAt = useDeviceStore((s) => s.lastSyncAt);
  const bluetooth = useDeviceStore((s) => s.bluetooth);
  const charging = useWatchStore((s) => s.batteryInfo?.status === 1);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const sync = syncing
    ? "Syncing"
    : lastSyncAt !== null
      ? `Synced ${ageLabel(lastSyncAt, Math.max(now, lastSyncAt)).toLowerCase()}`
      : null;
  return (
    <Card style={{ paddingVertical: space.xs, gap: 0 }}>
      <WatchChip slot={watch} charging={charging} />
      {(sync || bluetooth !== "on") && (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space.xs,
            paddingBottom: space.sm,
          }}
        >
          {syncing && (
            <RefreshCw size={iconSize.xs} color={colors.textMuted} strokeWidth={ICON_STROKE} />
          )}
          <Text variant="caption" tone={bluetooth === "on" ? "muted" : "danger"}>
            {bluetooth === "on" ? sync : "Bluetooth is off"}
          </Text>
        </View>
      )}
    </Card>
  );
}
