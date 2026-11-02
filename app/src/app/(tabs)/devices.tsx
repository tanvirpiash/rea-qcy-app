import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Plus, Radar } from "lucide-react-native";
import { View } from "react-native";

import { budsImages, WATCH_IMAGE } from "@/cloud/products";
import {
  BatteryPill,
  Button,
  Card,
  ConnectionDot,
  EmptyState,
  ErrorScreen,
  HeroAnchor,
  Screen,
  Text,
  useHeroSource,
  Notice,
} from "@/components";
import type { DeviceKind } from "@/db/repositories/devices";
import { DeviceGate, useDeviceLink } from "@/features/devices/DeviceLink";
import { openAppInfo } from "@/features/me/permissionActions";
import { LAST_KNOWN } from "@/features/devices/linkState";
import { useBlePermission } from "@/permissions";
import { type DeviceSlot, useDeviceStore } from "@/store";
import { space } from "@/theme";

export const ErrorBoundary = ErrorScreen;

function ProductCard({
  kind,
  slot,
  image,
  dimmed,
  onPress,
}: {
  kind: DeviceKind;
  slot: DeviceSlot;
  image: number;
  /** The destination shows the buds dimmed while offline, so the flight must match. */
  dimmed?: boolean;
  onPress(): void;
}) {
  const hero = useHeroSource(`device:${kind}`);
  const link = useDeviceLink(kind);
  const fly = () =>
    hero.fly(
      <Image
        source={image}
        style={{ width: "100%", height: "100%", opacity: dimmed ? 0.6 : 1 }}
        contentFit="contain"
      />,
      onPress,
    );
  return (
    <Card onPress={fly} style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}>
      <HeroAnchor source={hero}>
        <Image source={image} style={{ width: 96, height: 96 }} contentFit="contain" />
      </HeroAnchor>
      <View style={{ flex: 1, gap: space.sm, alignItems: "flex-start" }}>
        <Text variant="heading">{slot.bound?.productName}</Text>
        <ConnectionDot phase={slot.phase} label={link.ready ? undefined : link.short} />
        <BatteryPill percent={slot.battery} label={link.ready ? undefined : LAST_KNOWN} />
      </View>
    </Card>
  );
}

export default function Devices() {
  const router = useRouter();
  const watch = useDeviceStore((s) => s.watch);
  const buds = useDeviceStore((s) => s.buds);
  const { granted, refused, request } = useBlePermission();
  const bothBound = watch.bound !== null && buds.bound !== null;
  const startFailed = useDeviceStore((s) => s.startFailed && !s.loaded);
  if (startFailed) {
    return (
      <Screen title="Devices" inTabs>
        <DeviceGate kind="watch" />
      </Screen>
    );
  }
  return (
    <Screen title="Devices" inTabs>
      {granted === false && (
        <Notice
          messages={[
            refused
              ? "Turn on Nearby devices in app info, then come back."
              : "Allow Nearby devices so the app can find and connect to your watch and earbuds.",
          ]}
          actionLabel={refused ? "Open app info" : "Allow"}
          onAction={() => void (refused ? openAppInfo() : request())}
        />
      )}
      {watch.bound && (
        <ProductCard
          kind="watch"
          slot={watch}
          image={WATCH_IMAGE}
          onPress={() => router.push("/watch")}
        />
      )}
      {buds.bound && (
        <ProductCard
          kind="buds"
          slot={buds}
          image={budsImages(buds.bound.colorIndex).icon}
          dimmed={buds.phase !== "connected"}
          onPress={() => router.push("/buds")}
        />
      )}
      {!watch.bound && !buds.bound ? (
        <EmptyState
          icon={Radar}
          title="No devices"
          message="Turn on your QCY Active GT or QCY Buds ANC and keep it close."
          actionLabel="Add a device"
          onAction={() => router.push("/add-device")}
        />
      ) : (
        !bothBound && (
          <Button
            label="Add a device"
            icon={Plus}
            variant="secondary"
            onPress={() => router.push("/add-device")}
          />
        )
      )}
    </Screen>
  );
}
