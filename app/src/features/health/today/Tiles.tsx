/** Bento tiles. Each reads its own live data, so a sync updates only what changed. */

import { useRouter } from "expo-router";
import { Plus } from "lucide-react-native";
import { View } from "react-native";

import { useWeather } from "@/cloud";
import { Card, MetricTile, Skeleton, Sparkline, Text, useHeroSource } from "@/components";
import {
  useDailyTotal,
  useLatestVitals,
  useMenstrualCycle,
  useRecentHeartRates,
  useRecentOxygen,
  useRecentStress,
  useSleep,
  useSteps,
} from "@/db/hooks";
import type { SleepSessionRow } from "@/db/repositories/health";
import {
  type Calendar,
  type CycleConfig,
  fiveDayForecast,
  lastHours,
  type TodayPhase,
  todayPhase,
} from "@/health";
import { useNow } from "@/lib/useNow";
import { useSettingsStore, useWatchStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

import { METRIC_ICONS } from "../metricIcons";
import { ageLabel, formatMinutes, timeOf, weekdayLetter } from "../model/format";
import { stageColors } from "../model/metricView";
import { heartNow, recentNight, sleepWindow } from "../model/today";
import { weatherView } from "../model/weatherView";
import { WeatherIcon, weatherIcon } from "./WeatherIcon";

export interface TileProps {
  today: Calendar;
  onLongPress(): void;
}

const CycleIcon = METRIC_ICONS.cycle;

const LoadingTile = () => (
  <Card style={{ flex: 1, gap: space.sm, minHeight: 124 }}>
    <Skeleton height={18} width="60%" />
    <Skeleton height={34} width="50%" />
  </Card>
);

/** Tiles show ages and a rolling window, which change with the clock and not with their data. */
const CLOCK_TICK_MS = 60_000;
const TREND_HOURS = 5;

const readingCaption = (time: number | null, clock24h: boolean, today: Calendar, nowMs: number) => {
  if (time === null) return "No data yet";
  const when = new Date(time * 1000);
  const sameDay =
    `${when.getFullYear()}${String(when.getMonth() + 1).padStart(2, "0")}${String(when.getDate()).padStart(2, "0")}` ===
    today;
  return sameDay ? timeOf(time, clock24h) : ageLabel(time * 1000, nowMs);
};

export function HeartTile({ today, onLongPress }: TileProps) {
  const router = useRouter();
  const { metric } = useTheme();
  const clock24h = useSettingsStore((s) => s.clock24h);
  const vitals = useLatestVitals();
  const live = useWatchStore((s) => s.liveHeartRate);
  const hero = useHeroSource("metric:heart");
  const samples = useRecentHeartRates(TREND_HOURS);
  const clock = useNow(CLOCK_TICK_MS);
  if (!vitals) return <LoadingTile />;
  const now = heartNow(live, vitals.heartRate);
  const trend = lastHours(samples ?? [], TREND_HOURS, Math.floor(clock / 1000));
  return (
    <MetricTile
      title="Heart rate"
      icon={METRIC_ICONS.heart}
      color={metric.heart}
      value={now?.rate ?? null}
      unit="bpm"
      caption={readingCaption(now?.time ?? null, clock24h, today, clock)}
      hero={hero}
      onPress={() => router.push("/metric/heart")}
      onLongPress={onLongPress}
    >
      {trend.length > 1 && <Sparkline values={trend.map((s) => s.rate)} color={metric.heart} />}
    </MetricTile>
  );
}

export function Spo2Tile({ today, onLongPress }: TileProps) {
  const router = useRouter();
  const { metric } = useTheme();
  const clock24h = useSettingsStore((s) => s.clock24h);
  const vitals = useLatestVitals();
  const samples = useRecentOxygen(TREND_HOURS);
  const hero = useHeroSource("metric:spo2");
  const clock = useNow(CLOCK_TICK_MS);
  if (!vitals) return <LoadingTile />;
  const trend = lastHours(samples ?? [], TREND_HOURS, Math.floor(clock / 1000));
  return (
    <MetricTile
      title="Blood oxygen"
      icon={METRIC_ICONS.spo2}
      color={metric.spo2}
      value={vitals.oxygen?.value ?? null}
      unit="%"
      caption={readingCaption(vitals.oxygen?.time ?? null, clock24h, today, clock)}
      hero={hero}
      onPress={() => router.push("/metric/spo2")}
      onLongPress={onLongPress}
    >
      {trend.length > 1 && <Sparkline values={trend.map((s) => s.value)} color={metric.spo2} />}
    </MetricTile>
  );
}

export function StressTile({ today, onLongPress }: TileProps) {
  const router = useRouter();
  const { metric } = useTheme();
  const clock24h = useSettingsStore((s) => s.clock24h);
  const vitals = useLatestVitals();
  const samples = useRecentStress(TREND_HOURS);
  const hero = useHeroSource("metric:stress");
  const clock = useNow(CLOCK_TICK_MS);
  if (!vitals) return <LoadingTile />;
  const trend = lastHours(samples ?? [], TREND_HOURS, Math.floor(clock / 1000));
  return (
    <MetricTile
      title="Stress"
      icon={METRIC_ICONS.stress}
      color={metric.stress}
      value={vitals.stress?.value ?? null}
      caption={readingCaption(vitals.stress?.time ?? null, clock24h, today, clock)}
      hero={hero}
      onPress={() => router.push("/metric/stress")}
      onLongPress={onLongPress}
    >
      {trend.length > 1 && <Sparkline values={trend.map((s) => s.value)} color={metric.stress} />}
    </MetricTile>
  );
}

function StageBar({ night, color }: { night: SleepSessionRow; color: string }) {
  const { colors } = useTheme();
  const stage = stageColors(color, colors.textMuted);
  const parts = [
    { value: night.deepMinutes, tint: stage.deep },
    { value: night.lightMinutes, tint: stage.light },
    { value: night.remMinutes, tint: stage.rem },
    { value: night.awakeMinutes, tint: stage.awake },
  ].filter((p) => p.value > 0);
  return (
    <View
      style={{
        flexDirection: "row",
        height: 8,
        gap: 2,
        borderRadius: radius.pill,
        overflow: "hidden",
      }}
    >
      {parts.map((p) => (
        <View key={p.tint} style={{ flex: p.value, backgroundColor: p.tint }} />
      ))}
    </View>
  );
}

export function SleepTile({ today, onLongPress }: TileProps) {
  const router = useRouter();
  const { metric } = useTheme();
  const clock24h = useSettingsStore((s) => s.clock24h);
  const window = sleepWindow(today);
  const sessions = useSleep(window.from, window.to);
  const hero = useHeroSource("metric:sleep");
  if (!sessions) return <LoadingTile />;
  const night = recentNight(sessions, today);
  return (
    <MetricTile
      title="Sleep"
      icon={METRIC_ICONS.sleep}
      color={metric.sleep}
      value={night?.totalMinutes ?? null}
      format={(m) => formatMinutes(Math.round(m))}
      caption={
        night ? `${timeOf(night.start, clock24h)} – ${timeOf(night.end, clock24h)}` : "No data yet"
      }
      hero={hero}
      onPress={() => router.push("/metric/sleep")}
      onLongPress={onLongPress}
    >
      {night && <StageBar night={night} color={metric.sleep} />}
    </MetricTile>
  );
}

const PHASE_TEXT: Record<TodayPhase, string> = {
  period: "Period",
  forecast: "Period expected",
  ovulation: "Fertile window",
  security: "Low chance of pregnancy",
};

export function CycleCard({ today, onLongPress }: TileProps) {
  const router = useRouter();
  const { colors, metric } = useTheme();
  const cycle = useMenstrualCycle();
  if (cycle === undefined) return <LoadingTile />;
  if (!cycle) {
    return (
      <Card
        onPress={() => router.push("/metric/cycle-edit")}
        onLongPress={onLongPress}
        style={{ gap: space.sm }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <CycleIcon size={iconSize.sm} color={metric.cycle} strokeWidth={ICON_STROKE} />
          <Text variant="label" tone="muted" style={{ flex: 1 }}>
            Cycle
          </Text>
          <Plus size={iconSize.sm} color={colors.textMuted} strokeWidth={ICON_STROKE} />
        </View>
        <Text>Record your period to see predictions.</Text>
      </Card>
    );
  }
  const config: CycleConfig = {
    start: cycle.startCalendar,
    periodDays: cycle.periodDays,
    cycleDays: cycle.cycleDays,
  };
  const phase = todayPhase(config, today);
  const days = fiveDayForecast(config, today);
  return (
    <Card
      onPress={() => router.push("/metric/cycle")}
      onLongPress={onLongPress}
      style={{ gap: space.md }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <CycleIcon size={iconSize.sm} color={metric.cycle} strokeWidth={ICON_STROKE} />
        <Text variant="label" tone="muted" style={{ flex: 1 }}>
          Cycle
        </Text>
      </View>
      <Text variant="heading">{phase ? PHASE_TEXT[phase] : "Starts after your recorded date"}</Text>
      {days.length > 0 && (
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {days.map((d) => (
            <View key={d.calendar} style={{ alignItems: "center", gap: space.xs }}>
              <Text variant="caption" tone="muted">
                {weekdayLetter(d.calendar)}
              </Text>
              <View
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: radius.pill,
                  borderWidth: 1.5,
                  borderColor: d.type === "safe" ? colors.border : metric.cycle,
                  backgroundColor: d.type === "menstrual" ? metric.cycle : "transparent",
                  opacity: d.type === "fertile" ? 0.7 : 1,
                }}
              />
            </View>
          ))}
        </View>
      )}
    </Card>
  );
}

export function WeatherTile({ onLongPress }: TileProps) {
  const router = useRouter();
  const { colors } = useTheme();
  const fahrenheit = useSettingsStore((s) => s.fahrenheit);
  const place = useSettingsStore((s) => s.weatherPlace);
  const { data, isPending } = useWeather(place);
  const nowMs = useNow(CLOCK_TICK_MS);
  const view = weatherView(data, { fahrenheit, nowMs });
  if (place && isPending) return <LoadingTile />;
  const open = () => router.push(place ? "/metric/weather" : "/metric/weather-location");
  if (!view) {
    return (
      <MetricTile
        title="Weather"
        icon={weatherIcon("unknown")}
        color={colors.textMuted}
        value={null}
        caption={place ? "Not available" : "Set location"}
        onPress={open}
        onLongPress={onLongPress}
      />
    );
  }
  return (
    <Card onPress={open} onLongPress={onLongPress} style={{ flex: 1, gap: space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <WeatherIcon kind={view.kind} size={iconSize.sm} />
        <Text variant="label" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
          {place?.name ?? "Weather"}
        </Text>
      </View>
      <Text variant="title" numeric>
        {view.temp}
      </Text>
      <Text variant="caption" tone="muted" numberOfLines={1}>
        {view.text}
      </Text>
    </Card>
  );
}

export function useActivityToday(today: Calendar) {
  const rows = useSteps(today, today);
  const stored = useDailyTotal(today);
  return { rows, stored };
}
