import { useRouter } from "expo-router";
import { Link2, ShieldAlert, UserRound } from "lucide-react-native";
import { useEffect, useState } from "react";
import { RefreshControl, View } from "react-native";
import Animated, { FadeInDown, LinearTransition } from "react-native-reanimated";

import {
  EmptyState,
  ErrorScreen,
  ListRow,
  Screen,
  toast,
  Section,
  useRefreshColors,
} from "@/components";
import { DeviceGate, OfflineNote } from "@/features/devices/DeviceLink";
import { flushCycle } from "@/features/health/cycleSync";
import { useToday } from "@/features/health/hooks";
import { TodayBudsCard } from "@/features/buds";
import { bentoRows, visibleCards } from "@/features/health/model/cards";
import { activeMinutes, summaryForToday, todayActivity } from "@/features/health/model/today";
import { CustomizeSheet } from "@/features/health/today/CustomizeSheet";
import { GoalReached } from "@/features/health/today/GoalReached";
import { RingsCard } from "@/features/health/today/RingsCard";
import { StatusStrip } from "@/features/health/today/StatusStrip";
import {
  CycleCard,
  HeartTile,
  SleepTile,
  Spo2Tile,
  StressTile,
  useActivityToday,
  WeatherTile,
} from "@/features/health/today/Tiles";
import { useOpen } from "@/features/health/ui";
import { pullSync } from "@/features/watch/session";
import { missingEssential, permissionItems } from "@/features/me/model/permissions";
import { usePermissionHealth } from "@/features/me/permissionActions";
import { haptic } from "@/lib/haptics";
import {
  type TodayCard,
  useDeviceStore,
  useProfileStore,
  useSettingsStore,
  useWatchStore,
} from "@/store";
import { motion, space, useTheme } from "@/theme";

export const ErrorBoundary = ErrorScreen;

export default function Today() {
  const router = useRouter();
  const { colors } = useTheme();
  const today = useToday();
  const loaded = useDeviceStore((s) => s.loaded);
  const startFailed = useDeviceStore((s) => s.startFailed);
  const watchBound = useDeviceStore((s) => s.watch.bound !== null);
  const budsBound = useDeviceStore((s) => s.buds.bound !== null);
  const watchConnected = useDeviceStore((s) => s.watch.phase === "connected");
  const cards = useSettingsStore((s) => s.todayCards);
  const profileDone = useProfileStore((s) => s.completed);
  const gender = useProfileStore((s) => s.gender);
  const summary = useWatchStore((s) => s.summary);
  const lastSyncAt = useDeviceStore((s) => s.lastSyncAt);
  const { rows, stored } = useActivityToday(today);
  const customise = useOpen();
  const { health } = usePermissionHealth();
  const missing = health ? missingEssential(permissionItems(health)) : 0;
  const [pulling, setPulling] = useState(false);
  const refreshColors = useRefreshColors();

  useEffect(() => {
    // Retried on the next connect: the pending flag stays set.
    if (watchConnected) flushCycle().catch(() => undefined);
  }, [watchConnected, gender]);

  const activity = todayActivity(summaryForToday(summary, lastSyncAt, today), stored, rows ?? []);
  const active = activeMinutes(rows ?? []);

  const sync = async () => {
    if (!watchConnected) {
      toast("Connect your watch to sync");
      return;
    }
    setPulling(true);
    try {
      await pullSync();
      haptic.success();
    } catch {
      toast("Sync failed");
    } finally {
      setPulling(false);
    }
  };

  const openCustomise = () => {
    haptic.select();
    customise.show();
  };

  if (!loaded && startFailed) {
    return (
      <Screen title="Today" inTabs>
        <DeviceGate kind="watch" />
      </Screen>
    );
  }

  if (loaded && !watchBound && !budsBound) {
    return (
      <Screen title="Today" inTabs>
        <EmptyState
          icon={Link2}
          title="Nothing connected yet"
          message="Add your watch or earbuds to see your day here."
          actionLabel="Add a device"
          onAction={() => router.push("/add-device")}
        />
      </Screen>
    );
  }

  const tile = (card: TodayCard) => {
    const props = { today, onLongPress: openCustomise };
    switch (card) {
      case "rings":
        return (
          <RingsCard
            today={activity}
            active={active}
            loading={rows === undefined}
            onPress={() => router.push("/metric/goals")}
            onHistory={(metric) => router.push(`/metric/${metric}`)}
            onLongPress={openCustomise}
          />
        );
      case "budsControl":
        return <TodayBudsCard onLongPress={openCustomise} />;
      case "heart":
        return <HeartTile {...props} />;
      case "sleep":
        return <SleepTile {...props} />;
      case "spo2":
        return <Spo2Tile {...props} />;
      case "stress":
        return <StressTile {...props} />;
      case "cycle":
        return <CycleCard {...props} />;
      case "weather":
        return <WeatherTile {...props} />;
    }
  };

  const shown = visibleCards(cards, { watchBound, budsBound, gender });

  return (
    <Screen
      title="Today"
      inTabs
      refreshControl={
        <RefreshControl {...refreshColors} refreshing={pulling} onRefresh={() => void sync()} />
      }
    >
      {watchBound && <StatusStrip />}
      {watchBound && <OfflineNote />}
      {watchBound && !profileDone && (
        <Section>
          <ListRow
            title="Finish your profile"
            subtitle="Your watch needs it for calories and heart zones."
            icon={UserRound}
            onPress={() => router.push("/me/profile")}
          />
        </Section>
      )}
      {missing > 0 && (
        <Section>
          <ListRow
            title="Keep your devices connected"
            subtitle={`${missing} ${missing === 1 ? "setting needs" : "settings need"} attention`}
            icon={ShieldAlert}
            iconColor={colors.danger}
            onPress={() => router.push("/permissions")}
          />
        </Section>
      )}
      {shown.length === 0 ? (
        <EmptyState
          icon={Link2}
          title="All cards are hidden"
          actionLabel="Customise"
          onAction={customise.show}
        />
      ) : (
        bentoRows(shown).map((row, index) => (
          <Animated.View
            key={row.join("-")}
            entering={FadeInDown.duration(motion.normal).delay(Math.min(index, 6) * 30)}
            layout={LinearTransition.duration(motion.normal)}
            style={{ flexDirection: "row", gap: space.md }}
          >
            {row.map((card) => (
              <View key={card} style={{ flex: 1 }}>
                {tile(card)}
              </View>
            ))}
          </Animated.View>
        ))
      )}
      <GoalReached today={activity} day={today} />
      <CustomizeSheet visible={customise.open} onClose={customise.hide} />
    </Screen>
  );
}
