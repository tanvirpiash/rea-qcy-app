import { useRouter } from "expo-router";
import { Flower2, Settings2 } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import {
  Button,
  Card,
  ChartLegend,
  EmptyState,
  ErrorScreen,
  Screen,
  Sheet,
  Skeleton,
  Text,
  toast,
  IconButton,
  SectionTitle,
} from "@/components";
import { useMenstrualCycle } from "@/db/hooks";
import { OfflineNote } from "@/features/devices/DeviceLink";
import { requireCycle } from "@/features/health/CycleGate";
import { saveCycle } from "@/features/health/cycleSync";
import { useToday } from "@/features/health/hooks";
import { CYCLE_DAY_LABEL, cycleOutlook } from "@/features/health/model/cycle";
import { dayLabel, shortDay } from "@/features/health/model/format";
import { MonthCalendar } from "@/features/health/MonthCalendar";
import { StatGrid } from "@/features/health/ui";
import { type Calendar, type CycleConfig, cycleDayAt, cycleCalendar } from "@/health";
import { haptic } from "@/lib/haptics";
import { radius, space, useTheme } from "@/theme";

export const ErrorBoundary = ErrorScreen;

function CycleScreen() {
  const router = useRouter();
  const { colors, metric } = useTheme();
  const today = useToday();
  const cycle = useMenstrualCycle();
  const [picked, setPicked] = useState<Calendar | null>(null);

  const settings = (
    <IconButton
      icon={Settings2}
      label="Cycle settings"
      onPress={() => router.push("/metric/cycle-edit")}
    />
  );

  if (cycle === undefined) {
    return (
      <Screen title="Cycle" back>
        <Skeleton height={320} rounded={radius.card} />
      </Screen>
    );
  }
  if (cycle === null) {
    return (
      <Screen title="Cycle" back>
        <EmptyState
          icon={Flower2}
          title="No period recorded"
          message="Add your last period to see predictions and sync them to your watch."
          actionLabel="Set up"
          onAction={() => router.push("/metric/cycle-edit")}
        />
      </Screen>
    );
  }

  const config: CycleConfig = {
    start: cycle.startCalendar,
    periodDays: cycle.periodDays,
    cycleDays: cycle.cycleDays,
  };
  const outlook = cycleOutlook(config, today);
  const pickedDay = picked ? cycleDayAt(config, picked) : null;

  const mark = (calendar: Calendar) => {
    const day = cycleCalendar(config, calendar, calendar)[0];
    if (!day || day.type === "safe") return null;
    if (day.type === "fertile") return { background: `${metric.cycle}33` };
    return day.forecast
      ? { outline: metric.cycle }
      : { background: metric.cycle, onBackground: colors.onAccent };
  };

  const startHere = async (calendar: Calendar) => {
    setPicked(null);
    try {
      const synced = await saveCycle({ ...cycle, startCalendar: calendar });
      haptic.success();
      toast(synced ? "Saved and synced to your watch" : "Saved. It syncs when your watch connects");
    } catch {
      toast("Could not save");
    }
  };

  return (
    <Screen title="Cycle" back right={settings}>
      <OfflineNote />
      {outlook && (
        <StatGrid
          stats={[
            { label: "Cycle day", value: String(outlook.cycleDay) },
            {
              label: "Next period",
              value: String(outlook.daysToNextPeriod),
              unit: outlook.daysToNextPeriod === 1 ? "day" : "days",
            },
            { label: "Fertile from", value: shortDay(outlook.nextFertile) },
          ]}
        />
      )}
      <Card>
        <MonthCalendar selected={undefined} mark={mark} onPress={setPicked} />
      </Card>
      <ChartLegend
        items={[
          { label: "Period", color: metric.cycle },
          { label: "Expected period (ringed)", color: `${metric.cycle}80` },
          { label: "Fertile window", color: `${metric.cycle}33` },
        ]}
      />
      <SectionTitle>About predictions</SectionTitle>
      <Card>
        <Text tone="muted">
          Dates repeat from your last period and the lengths you set. Mark a new start when your
          period begins to keep them accurate. Predictions are not a form of contraception.
        </Text>
      </Card>
      <Sheet
        visible={picked !== null}
        onClose={() => setPicked(null)}
        title={picked ? dayLabel(picked) : undefined}
      >
        <View style={{ gap: space.md }}>
          <Text tone="muted">
            {pickedDay
              ? `${CYCLE_DAY_LABEL[pickedDay.type]}${pickedDay.forecast ? " (predicted)" : ""}`
              : "Before your recorded period"}
          </Text>
          {picked !== null && picked <= today && (
            <Button label="Period started this day" onPress={() => void startHere(picked)} />
          )}
        </View>
      </Sheet>
    </Screen>
  );
}

export default requireCycle(CycleScreen);
