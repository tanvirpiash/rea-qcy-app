/** The single detail template: hero, Day/Week/Month, scrubbable chart, stats, explanation, link. */

import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import {
  AnimatedNumber,
  BarChart,
  Card,
  ChartLegend,
  EmptyState,
  HeroTarget,
  LineChart,
  ListRow,
  RangeChart,
  Screen,
  SegmentedControl,
  Skeleton,
  Text,
  Section,
  Badge,
  SectionTitle,
} from "@/components";
import { useLiveQuery } from "@/db/hooks";
import { OfflineNote } from "@/features/devices/DeviceLink";
import type { Repositories } from "@/db";
import {
  activityFromDays,
  hrBandEdges,
  maxHeartRate,
  STRESS_BAND_EDGES,
  vitalSummary,
} from "@/health";
import { ageOf, useDeviceStore, useProfileStore, useSettingsStore, useWatchStore } from "@/store";
import { motion, space, useTheme } from "@/theme";

import { useToday } from "./hooks";
import { METRIC_ICONS } from "./metricIcons";
import { type MetricMeta, MEDICAL_NOTE, METRIC_META } from "./model/metricMeta";
import {
  buildMetricView,
  type ChartSpec,
  type MetricData,
  type MetricKey,
  type StageColors,
  stageColors,
  type StatusRow,
  type ViewContext,
} from "./model/metricView";
import {
  canGoForward,
  type PeriodKind,
  PERIOD_OPTIONS,
  periodLabel,
  periodOf,
  shiftAnchor,
} from "./model/period";
import { summaryForToday, todayActivity } from "./model/today";
import { SleepStages } from "./SleepStages";
import { DateSheet, Pager, ShareBars, StatGrid, useOpen } from "./ui";

const TABLES: Record<MetricKey, readonly string[]> = {
  steps: ["step_samples", "daily_totals"],
  calories: ["step_samples", "daily_totals"],
  heart: ["heart_rate_samples"],
  spo2: ["oxygen_samples"],
  stress: ["stress_samples"],
  sleep: ["sleep_sessions", "sleep_stages"],
};

/** Raw rows for a day only. Weeks and months are reduced in SQL, one row per day. */
async function readMetric(
  metric: MetricKey,
  kind: PeriodKind,
  r: Repositories,
  from: string,
  to: string,
  today: string,
  maxRate: number,
): Promise<MetricData> {
  const raw = kind === "day";
  switch (metric) {
    case "steps":
    case "calories": {
      const [input, stored] = await Promise.all([
        raw
          ? r.health.steps(from, to).then((rows) => ({ rows }))
          : r.health
              .activityDays(from, to)
              .then((rows) => ({ days: activityFromDays(rows, from, to) })),
        today >= from && today <= to ? r.health.dailyTotal(today) : null,
      ]);
      return { metric, input: { ...input, todayTotal: todayActivity(null, stored, []) } };
    }
    case "heart":
      return {
        metric,
        source: raw
          ? await r.health.heartRates(from, to)
          : vitalSummary(await r.health.heartRateDays(from, to, hrBandEdges(maxRate)), from, to),
      };
    case "spo2":
      return {
        metric,
        source: raw
          ? await r.health.oxygen(from, to)
          : vitalSummary(await r.health.oxygenDays(from, to), from, to),
      };
    case "stress":
      return {
        metric,
        source: raw
          ? await r.health.stress(from, to)
          : vitalSummary(await r.health.stressDays(from, to, STRESS_BAND_EDGES), from, to),
      };
    case "sleep":
      return { metric, sessions: await r.health.sleep(from, to, { includeNaps: true }) };
  }
}

function Chart({
  spec,
  color,
  stage,
  clock24h,
  onSelect,
  dataKey,
}: {
  spec: ChartSpec;
  color: string;
  stage: StageColors;
  clock24h: boolean;
  onSelect(index: number | null): void;
  dataKey: string;
}) {
  switch (spec.type) {
    case "bar":
      return (
        <BarChart
          data={spec.data}
          color={color}
          domain={spec.domain}
          formatValue={spec.format}
          onSelect={onSelect}
          dataKey={dataKey}
        />
      );
    case "line":
      return (
        <LineChart
          data={spec.data}
          color={color}
          domain={spec.domain}
          xDomain={spec.xDomain}
          axisLabels={spec.axisLabels}
          formatValue={spec.format}
          onSelect={onSelect}
          dataKey={dataKey}
        />
      );
    case "range":
      return (
        <RangeChart
          data={spec.data}
          color={color}
          domain={spec.domain}
          formatValue={spec.format}
          onSelect={onSelect}
          dataKey={dataKey}
        />
      );
    case "stages":
      return (
        <SleepStages
          blocks={spec.blocks}
          start={spec.start}
          end={spec.end}
          colors={stage}
          clock24h={clock24h}
          onSelect={onSelect}
          dataKey={dataKey}
        />
      );
  }
}

const STATUS_TEXT = { low: "Low", normal: "Normal", high: "High" } as const;

function StatusRows({ rows }: { rows: StatusRow[] }) {
  return (
    <Card style={{ gap: space.lg }}>
      {rows.map((row) => (
        <View key={row.label} style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View style={{ flex: 1 }}>
            <Text>{row.label}</Text>
            <Text variant="label" tone="muted">
              {row.reference}
            </Text>
          </View>
          <Text numeric>{row.value}</Text>
          <Badge
            label={STATUS_TEXT[row.status]}
            tone={row.status === "normal" ? "muted" : "danger"}
          />
        </View>
      ))}
    </Card>
  );
}

/** The switches themselves live on the watch's Health monitoring screen, their one home. */
function MonitorLink({ link }: { link: NonNullable<MetricMeta["link"]> }) {
  const router = useRouter();
  return (
    <Section>
      <ListRow title={link.title} subtitle={link.subtitle} onPress={() => router.push(link.href)} />
    </Section>
  );
}

export function MetricDetail({ metric }: { metric: MetricKey }) {
  const meta = METRIC_META[metric];
  const router = useRouter();
  const { colors, metric: palette } = useTheme();
  const color = palette[meta.color];
  const today = useToday();
  const birthDate = useProfileStore((s) => s.birthDate);
  const units = useSettingsStore((s) => s.units);
  const clock24h = useSettingsStore((s) => s.clock24h);
  const weekStart = useSettingsStore((s) => s.weekStart);
  const bound = useDeviceStore((s) => s.watch.bound !== null);
  const summary = summaryForToday(
    useWatchStore((s) => s.summary),
    useWatchStore((s) => s.summaryDay),
    today,
  );
  const [kind, setKind] = useState<PeriodKind>("day");
  const [anchor, setAnchor] = useState(today);
  const [selected, setSelected] = useState<number | null>(null);
  const picker = useOpen();

  const period = periodOf(kind, anchor, weekStart);
  const maxRate = maxHeartRate(ageOf(birthDate, Number(today.slice(0, 4))));
  const data = useLiveQuery(
    TABLES[metric],
    `${metric}-${kind}-${period.from}-${period.to}-${today}-${maxRate}`,
    (r) => readMetric(metric, kind, r, period.from, period.to, today, maxRate),
  );

  const ctx: ViewContext = { kind, period, today, units, clock24h, maxHeartRate: maxRate };
  const stage = stageColors(palette.sleep, colors.textMuted);
  const withLive =
    data && summary && (data.metric === "steps" || data.metric === "calories")
      ? {
          ...data,
          input: {
            ...data.input,
            todayTotal: todayActivity(summary, null, []) ?? data.input.todayTotal,
          },
        }
      : data;
  const view = withLive ? buildMetricView(withLive, ctx, stage) : null;
  const scrubbed = selected === null ? null : (view?.readings[selected] ?? null);
  const hero = scrubbed ?? view?.hero;
  const dataKey = `${kind}-${period.from}`;

  const changePeriod = (next: PeriodKind) => {
    setKind(next);
    setSelected(null);
  };
  const go = (direction: -1 | 1) => {
    setAnchor(shiftAnchor(kind, anchor, direction));
    setSelected(null);
  };

  return (
    <Screen title={meta.title} back>
      <OfflineNote />
      <SegmentedControl options={PERIOD_OPTIONS} value={kind} onChange={changePeriod} />
      <Pager
        label={periodLabel(kind, anchor, today, weekStart)}
        onPrevious={() => go(-1)}
        onNext={() => go(1)}
        canGoNext={canGoForward(kind, anchor, today, weekStart)}
        onLabelPress={picker.show}
      />
      {!view || !hero ? (
        <View style={{ gap: space.md }}>
          <Skeleton height={60} width="60%" />
          <Skeleton height={200} />
        </View>
      ) : (
        <>
          <View accessibilityLiveRegion="polite" style={{ minHeight: 84 }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: space.sm }}>
              <HeroTarget id={`metric:${metric}`}>
                {hero.number !== undefined ? (
                  <AnimatedNumber variant="display" value={hero.number} />
                ) : (
                  <Text variant="display" numeric numberOfLines={1} adjustsFontSizeToFit>
                    {hero.value}
                  </Text>
                )}
              </HeroTarget>
              {hero.unit !== "" && <Text tone="muted">{hero.unit}</Text>}
            </View>
            <Text variant="label" tone="muted">
              {hero.caption || " "}
            </Text>
          </View>
          {view.empty ? (
            <EmptyState
              icon={METRIC_ICONS[metric]}
              title="No data"
              message={bound ? meta.emptyMessage : "Add your watch to start collecting data."}
              actionLabel={bound ? undefined : "Add a device"}
              onAction={bound ? undefined : () => router.push("/add-device")}
            />
          ) : (
            <Animated.View
              key={dataKey}
              entering={FadeIn.duration(motion.fast)}
              style={{ gap: space.md }}
            >
              <Chart
                spec={view.chart}
                color={color}
                stage={stage}
                clock24h={clock24h}
                onSelect={setSelected}
                dataKey={dataKey}
              />
              {metric === "sleep" && kind !== "day" && (
                <ChartLegend
                  items={[
                    { label: "Deep", color: stage.deep },
                    { label: "Light", color: stage.light },
                    { label: "Awake", color: stage.awake },
                  ]}
                />
              )}
              <StatGrid stats={view.stats} />
              {view.shares.length > 0 && (
                <>
                  <SectionTitle>{view.sharesTitle}</SectionTitle>
                  <Card>
                    <ShareBars rows={view.shares} color={color} />
                  </Card>
                </>
              )}
              {view.statusRows.length > 0 && (
                <>
                  <SectionTitle>Compared with typical sleep</SectionTitle>
                  <StatusRows rows={view.statusRows} />
                </>
              )}
            </Animated.View>
          )}
          {view.naps.length > 0 && (
            <>
              <SectionTitle>Naps</SectionTitle>
              <Card style={{ gap: space.sm }}>
                {view.naps.map((nap) => (
                  <View key={nap.key} style={{ flexDirection: "row" }}>
                    <Text numeric style={{ flex: 1 }}>
                      {nap.title}
                    </Text>
                    <Text numeric tone="muted">
                      {nap.value}
                    </Text>
                  </View>
                ))}
              </Card>
            </>
          )}
        </>
      )}
      <SectionTitle>About</SectionTitle>
      <Card>
        <Text tone="muted">{meta.explanation}</Text>
      </Card>
      {meta.link && <MonitorLink link={meta.link} />}
      <Text variant="caption" tone="muted">
        {MEDICAL_NOTE}
      </Text>
      <DateSheet
        visible={picker.open}
        title="Go to date"
        value={anchor}
        max={today}
        onPick={(calendar) => {
          setAnchor(calendar);
          setSelected(null);
        }}
        onClose={picker.hide}
      />
    </Screen>
  );
}
