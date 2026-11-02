import { Image } from "expo-image";
import { View } from "react-native";

import { budsImages } from "@/cloud/products";
import { Card, ConnectionDot, HeroTarget, Text } from "@/components";
import { useDeviceLink } from "@/features/devices/DeviceLink";
import { t } from "@/strings";
import { space } from "@/theme";

import type { useBuds } from "../useBuds";
import { BudBatteries } from "./BudBatteries";
import { InfoButton } from "./common";

/** Product image in its real colour, batteries and what the connection is doing. */
export function BudsHero({ buds }: { buds: ReturnType<typeof useBuds> }) {
  const { bound, phase, connected, snapshot } = buds;
  const link = useDeviceLink("buds");
  const name = snapshot?.name || bound?.name || "Buds";
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}>
        <HeroTarget id="device:buds">
          <Image
            source={budsImages(bound?.colorIndex ?? null).icon}
            accessibilityLabel={bound?.productName}
            style={{ width: 112, height: 112, opacity: connected ? 1 : 0.6 }}
            contentFit="contain"
          />
        </HeroTarget>
        <View style={{ flex: 1, gap: space.xs, alignItems: "flex-start" }}>
          <Text variant="heading" numberOfLines={2}>
            {name}
          </Text>
          <ConnectionDot phase={phase} label={link.ready ? undefined : link.short} />
        </View>
        {(connected || snapshot?.battery) && (
          <InfoButton title="Battery" info={t("battery_info_tip")} />
        )}
      </View>
      <BudBatteries buds={buds} />
    </Card>
  );
}
