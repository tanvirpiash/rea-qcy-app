import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  type LucideIcon,
  RefreshCw,
} from "lucide-react-native";
import { View } from "react-native";

import { WATCH_IMAGE } from "@/cloud";
import { Button, Card, ConnectionDot, HeroAnchor, Text, useHeroSource } from "@/components";
import { PRODUCTS } from "@/data/products";
import { LastKnownTag, useDeviceLink } from "@/features/devices/DeviceLink";
import { useNow } from "@/lib/useNow";
import { useDeviceStore, useWatchStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

import { syncAgeText } from "./format";

const SYNC_AGE_TICK_MS = 30_000;

function StatTile({
  icon: Icon,
  value,
  label,
  tone = "text",
  iconColor,
}: {
  icon: LucideIcon;
  value: string;
  label: string;
  tone?: "text" | "danger";
  iconColor: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label} ${value}`}
      style={{
        flex: 1,
        alignItems: "center",
        paddingVertical: space.sm,
        borderRadius: radius.inner,
        backgroundColor: colors.surfaceRaised,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
        <Icon size={iconSize.sm} color={iconColor} strokeWidth={ICON_STROKE} />
        <Text variant="heading" numeric tone={tone} numberOfLines={1}>
          {value}
        </Text>
      </View>
      <Text variant="caption" tone="muted" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/**
 * The watch on Today, after the rings it feeds and before the buds card it mirrors. Status only:
 * every watch control lives in its control centre (one home rule).
 */
export function TodayWatchCard({ onLongPress }: { onLongPress(): void }) {
  const router = useRouter();
  const { colors } = useTheme();
  const slot = useDeviceStore((s) => s.watch);
  const syncing = useDeviceStore((s) => s.syncing);
  const lastSyncAt = useDeviceStore((s) => s.lastSyncAt);
  const charging = useWatchStore((s) => s.batteryInfo?.status === 1);
  const link = useDeviceLink("watch");
  const now = useNow(SYNC_AGE_TICK_MS);
  const hero = useHeroSource("device:watch");
  const connected = link.ready;
  const open = () =>
    hero.fly(
      <Image source={WATCH_IMAGE} style={{ width: "100%", height: "100%" }} contentFit="contain" />,
      () => router.push("/watch"),
    );

  const percent = slot.battery;
  const low = percent !== null && percent <= 20;
  const isCharging = connected && charging;
  const BatteryIcon = isCharging
    ? BatteryCharging
    : percent === null || percent > 60
      ? BatteryFull
      : low
        ? BatteryLow
        : BatteryMedium;

  return (
    <Card onPress={open} onLongPress={onLongPress} style={{ gap: space.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <HeroAnchor source={hero}>
          <Image
            source={WATCH_IMAGE}
            accessibilityLabel={PRODUCTS.watch.title}
            style={{ width: 64, height: 64, opacity: connected ? 1 : 0.6 }}
            contentFit="contain"
          />
        </HeroAnchor>
        <View style={{ flex: 1, gap: space.xs, alignItems: "flex-start" }}>
          <Text variant="heading" numberOfLines={1}>
            {slot.bound?.name || PRODUCTS.watch.title}
          </Text>
          <ConnectionDot phase={slot.phase} label={connected ? undefined : link.short} />
        </View>
      </View>
      <View style={{ gap: space.sm }}>
        {!connected && percent !== null && <LastKnownTag />}
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <StatTile
            icon={BatteryIcon}
            value={percent === null ? "--" : `${percent}%`}
            label={isCharging ? "Battery, charging" : "Battery"}
            tone={low ? "danger" : "text"}
            iconColor={isCharging ? colors.accent : low ? colors.danger : colors.textMuted}
          />
          <StatTile
            icon={RefreshCw}
            value={syncing ? "Now" : syncAgeText(lastSyncAt, Math.max(now, lastSyncAt ?? 0))}
            label={syncing ? "Syncing" : "Last sync"}
            iconColor={syncing ? colors.accent : colors.textMuted}
          />
        </View>
      </View>
      {!connected && link.action && (
        <Button label={link.actionLabel} variant="secondary" onPress={link.act} />
      )}
    </Card>
  );
}
