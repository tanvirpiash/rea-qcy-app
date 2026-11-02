import { BatteryCharging, BatteryFull, BatteryLow, BatteryMedium } from "lucide-react-native";
import { View } from "react-native";

import { BatteryPill, Text } from "@/components";
import { LastKnownTag } from "@/features/devices/DeviceLink";
import { LAST_KNOWN } from "@/features/devices/linkState";
import type { BudBattery } from "@/protocols/buds/advert";
import { t } from "@/strings";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

import type { useBuds } from "../useBuds";

function BatteryTile({ label, battery }: { label: string; battery: BudBattery | null }) {
  const { colors } = useTheme();
  const known = battery?.available === true;
  const percent = known ? battery.percent : null;
  const low = percent !== null && percent <= 20;
  const Icon = battery?.charging
    ? BatteryCharging
    : percent === null || percent > 60
      ? BatteryFull
      : low
        ? BatteryLow
        : BatteryMedium;
  return (
    <View
      accessible
      accessibilityLabel={`${label} ${percent === null ? "not available" : `${percent}%`}${battery?.charging ? ", charging" : ""}`}
      style={{
        flex: 1,
        alignItems: "center",
        paddingVertical: space.sm,
        borderRadius: radius.inner,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
        <Icon
          size={iconSize.sm}
          color={battery?.charging ? colors.accent : low ? colors.danger : colors.textMuted}
          strokeWidth={ICON_STROKE}
        />
        <Text variant="heading" numeric tone={low ? "danger" : "text"}>
          {percent === null ? "--" : `${percent}%`}
        </Text>
      </View>
      <Text variant="caption" tone="muted" numberOfLines={1}>
        {battery?.charging ? `${label}, charging` : label}
      </Text>
    </View>
  );
}

/** Left, right and case, last known while offline. Used by the hub and the Today card. */
export function BudBatteries({ buds }: { buds: ReturnType<typeof useBuds> }) {
  const { connected, snapshot } = buds;
  const battery = snapshot?.battery ?? null;
  if (connected || battery) {
    return (
      <View style={{ gap: space.sm }}>
        {!connected && <LastKnownTag />}
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <BatteryTile label={t("v2_common_leftear")} battery={battery?.left ?? null} />
          <BatteryTile label={t("v2_common_rightear")} battery={battery?.right ?? null} />
          {battery?.box.available && <BatteryTile label="Case" battery={battery.box} />}
        </View>
      </View>
    );
  }
  if (buds.battery === null) return null;
  return (
    <View style={{ alignItems: "flex-start" }}>
      <BatteryPill percent={buds.battery} label={LAST_KNOWN} />
    </View>
  );
}
