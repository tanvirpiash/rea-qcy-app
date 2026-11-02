/**
 * Turns stored rows into what the metric template draws. One function per metric, all pure.
 * Week and month figures are DERIVED (local-data.md 7): the vendor computes them on its server.
 * A view with no data sets `empty`; nothing here ever substitutes a number.
 */

import type { BarDatum, LinePoint, RangeDatum } from "@/components/charts";
import type { Domain } from "@/components/charts/scale";
import type { HeartRateSample, SleepSessionRow, ValueSample } from "@/db/repositories/health";
import {
  type ActivityTotals,
  type Calendar,
  calendarRange,
  dailyActivitySeries,
  dailyRangeSeries,
  type DateRange,
  type DayActivity,
  type DayRange,
  heartRateDay,
  heartRateState,
  hourBuckets,
  rangeActivity,
  rangeSummary,
  lightRange,
  SLEEP_RANGES,
  sleepAverages,
  type SleepAverages,
  sleepProportions,
  sleepStatuses,
  type SleepStatus,
  type StepRow,
  stressDay,
  stressLevel,
  type VitalSummary,
} from "@/health";

import {
  clockLabel,
  dayLabel,
  dayOfMonth,
  distance,
  formatMinutes,
  hourLabel,
  minuteOfDay,
  NO_VALUE,
  timeOf,
  type Units,
  weekdayShort,
} from "./format";
import type { PeriodKind } from "./period";

export const METRIC_KEYS = ["steps", "calories", "heart", "sleep", "spo2", "stress"] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export const isMetricKey = (value: string | undefined): value is MetricKey =>
  (METRIC_KEYS as readonly string[]).includes(value ?? "");

export interface Reading {
  value: string;
  unit: string;
  caption: string;
  /** Set when the hero can count up to it. */
  number?: number;
}

export interface Stat {
  label: string;
  value: string;
  unit?: string;
}

export interface Share {
  label: string;
  percent: number;
  /** Such as a duration. */
  detail?: string;
  /** Stage colour key, heading to a tint of the metric colour. */
  emphasis: number;
}

export interface StatusRow {
  label: string;
  value: string;
  reference: string;
  status: SleepStatus;
}

export interface StageBlock {
  type: number;
  start: number;
  end: number;
  label: string;
}

export interface NapRow {
  key: number;
  title: string;
  value: string;
}

export type ChartSpec =
  | { type: "bar"; data: BarDatum[]; domain?: Domain; format(value: number): string }
  | {
      type: "line";
      data: LinePoint[];
      domain?: Domain;
      xDomain: Domain;
      axisLabels: string[];
      format(value: number): string;
    }
  | { type: "range"; data: RangeDatum[]; domain?: Domain; format(value: number): string }
  | { type: "stages"; blocks: StageBlock[]; start: number; end: number };

export interface MetricView {
  empty: boolean;
  hero: Reading;
  chart: ChartSpec;
  /** Hero text while scrubbing, one per chart index. */
  readings: (Reading | null)[];
  stats: Stat[];
  shares: Share[];
  sharesTitle: string;
  /** Sleep week and month: value, reference range, low/normal/high. */
  statusRows: StatusRow[];
  naps: NapRow[];
}

export interface ViewContext {
  kind: PeriodKind;
  period: DateRange;
  today: Calendar;
  units: Units;
  clock24h: boolean;
  /** The person's maximum, which sets the heart bands. A default stands in for no profile. */
  maxHeartRate?: number;
}

const base = (hero: Reading, chart: ChartSpec): MetricView => ({
  empty: false,
  hero,
  chart,
  readings: [],
  stats: [],
  shares: [],
  sharesTitle: "",
  statusRows: [],
  naps: [],
});

const none = (unit: string, caption: string): Reading => ({ value: NO_VALUE, unit, caption });

const seriesLabel = (calendar: Calendar, kind: PeriodKind): string =>
  kind === "week" ? weekdayShort(calendar) : dayOfMonth(calendar);

const DAY_X: Domain = { min: 0, max: 1440 };
const dayAxis = (clock24h: boolean) => [0, 6, 12, 18, 24].map((h) => hourLabel(h % 24, clock24h));

const num = (n: number): string => Math.round(n).toLocaleString("en-US");

// ---- Steps and calories ----

/** Minute rows for a day, one row per day for a week or month. */
export type ActivityInput = ({ rows: StepRow[] } | { days: DayActivity[] }) & {
  /** Today's totals from the watch, which beat a sum of partly synced minutes. */
  todayTotal: ActivityTotals | null;
};

/** The watch summary replaces today's sum only when ahead of it. */
function withTodayTotal(
  days: DayActivity[],
  today: Calendar,
  total: ActivityTotals | null,
): DayActivity[] {
  if (!total) return days;
  return days.map((d) => (d.calendar === today && total.steps >= d.steps ? { ...d, ...total } : d));
}

function activityView(which: "steps" | "calories", input: ActivityInput, ctx: ViewContext) {
  const { kind, period, today, units, clock24h } = ctx;
  const pick = (t: ActivityTotals) => (which === "steps" ? t.steps : t.calories);
  const unit = which === "steps" ? "steps" : "kcal";
  const rows = "rows" in input ? input.rows : [];
  const days = withTodayTotal(
    "rows" in input ? dailyActivitySeries(input.rows, period.from, period.to) : input.days,
    today,
    input.todayTotal,
  );
  const range = rangeActivity(days);
  const activeDays = days.filter((d) => d.steps > 0 || d.calories > 0);
  const totalValue = pick(range);
  const walked = distance(range.distance, units);
  const stats: Stat[] = [
    which === "steps"
      ? { label: "Calories", value: num(range.calories), unit: "kcal" }
      : { label: "Steps", value: num(range.steps) },
    { label: "Distance", value: walked.value, unit: walked.unit },
  ];
  if (kind !== "day") {
    const mean = activeDays.length === 0 ? 0 : totalValue / activeDays.length;
    stats.unshift({ label: "Daily average", value: num(mean), unit });
    stats.push({ label: "Active days", value: String(activeDays.length) });
  }

  let data: BarDatum[];
  let readings: (Reading | null)[];
  if (kind === "day") {
    const hours = hourBuckets(rows.filter((r) => r.calendar === period.from));
    data = hours.map((h) => ({
      label: hourLabel(h.hour, clock24h),
      title: `${hourLabel(h.hour, clock24h)}:00`,
      value: pick(h),
    }));
    readings = hours.map((h) => ({
      value: num(pick(h)),
      unit,
      caption: `${clockLabel(h.hour * 60, clock24h)} – ${clockLabel(h.hour * 60 + 59, clock24h)}`,
    }));
  } else {
    data = days.map((d) => ({
      label: seriesLabel(d.calendar, kind),
      title: dayLabel(d.calendar),
      value: pick(d),
    }));
    readings = days.map((d) => ({
      value: num(pick(d)),
      unit,
      caption: dayLabel(d.calendar),
    }));
  }

  const empty = activeDays.length === 0;
  const hero: Reading = empty
    ? none(unit, kind === "day" ? "" : "Total")
    : { value: num(totalValue), number: Math.round(totalValue), unit, caption: "Total" };
  return {
    ...base(hero, { type: "bar", data, format: num }),
    empty,
    readings,
    stats,
  };
}

export const stepsView = (input: ActivityInput, ctx: ViewContext) =>
  activityView("steps", input, ctx);
export const caloriesView = (input: ActivityInput, ctx: ViewContext) =>
  activityView("calories", input, ctx);

// ---- Sampled vitals: heart rate, SpO2, stress ----

interface VitalSpec {
  unit: string;
  domain?: Domain;
  /** Weeks and months: floating min to max, or bars of the daily mean. */
  series: "range" | "mean";
  hint(value: number): string;
}

function vitalDayLine(
  samples: { minute: number; value: number }[],
  spec: VitalSpec,
  clock24h: boolean,
): { chart: ChartSpec; readings: (Reading | null)[] } {
  // Samples come in time order. The hour repeated when clocks go back must not run the line
  // backwards, and `minute` stays right after a time zone change, where `time` would not.
  let x = 0;
  const data: LinePoint[] = samples.map((s) => {
    x = Math.max(x, s.minute);
    return { x, y: s.value, label: clockLabel(s.minute, clock24h) };
  });
  return {
    chart: {
      type: "line",
      data,
      domain: spec.domain,
      xDomain: DAY_X,
      axisLabels: dayAxis(clock24h),
      format: (v) => String(Math.round(v)),
    },
    readings: samples.map((s) => ({
      value: String(s.value),
      unit: spec.unit,
      caption: [clockLabel(s.minute, clock24h), spec.hint(s.value)].filter(Boolean).join(" · "),
    })),
  };
}

function vitalSeries(
  days: DayRange[],
  spec: VitalSpec,
  kind: PeriodKind,
): { chart: ChartSpec; readings: (Reading | null)[] } {
  const format = (v: number) => String(Math.round(v));
  const chart: ChartSpec =
    spec.series === "range"
      ? {
          type: "range",
          domain: spec.domain,
          format,
          data: days.map((d) => ({
            label: seriesLabel(d.calendar, kind),
            title: dayLabel(d.calendar),
            min: d.count > 0 ? d.min : null,
            max: d.count > 0 ? d.max : null,
          })),
        }
      : {
          type: "bar",
          domain: spec.domain,
          format,
          data: days.map((d) => ({
            label: seriesLabel(d.calendar, kind),
            title: dayLabel(d.calendar),
            value: d.count > 0 ? d.avg : 0,
          })),
        };
  return {
    chart,
    readings: days.map((d) =>
      d.count === 0
        ? null
        : {
            value: spec.series === "range" ? `${d.min}–${d.max}` : String(d.avg),
            unit: spec.unit,
            caption: dayLabel(d.calendar),
          },
    ),
  };
}

/** Raw samples for a day, a summary from SQL for a week or month. */
export type VitalSource<S> = S[] | VitalSummary;

const samplesInPeriod = <S extends { calendar: Calendar }>(samples: S[], period: DateRange): S[] =>
  samples.filter((s) => s.calendar >= period.from && s.calendar <= period.to);

function vitalView(
  source: VitalSource<{ calendar: Calendar; minute: number; value: number }>,
  spec: VitalSpec,
  ctx: ViewContext,
): MetricView {
  const { kind, period, clock24h } = ctx;
  const inPeriod = Array.isArray(source) ? samplesInPeriod(source, period) : [];
  const days = Array.isArray(source)
    ? dailyRangeSeries(inPeriod, period.from, period.to)
    : source.days;
  const summary = rangeSummary(days);
  const { chart, readings } =
    kind === "day" ? vitalDayLine(inPeriod, spec, clock24h) : vitalSeries(days, spec, kind);
  const empty = days.every((d) => d.count === 0);
  const stats: Stat[] = empty
    ? []
    : [
        { label: "Average", value: String(summary.avg), unit: spec.unit },
        { label: "Lowest", value: String(summary.min), unit: spec.unit },
        { label: "Highest", value: String(summary.max), unit: spec.unit },
      ];
  const last = inPeriod.at(-1);
  const hero: Reading = empty
    ? none(spec.unit, "")
    : kind === "day"
      ? {
          value: String(last!.value),
          number: last!.value,
          unit: spec.unit,
          caption: [clockLabel(last!.minute, clock24h), spec.hint(last!.value)]
            .filter(Boolean)
            .join(" · "),
        }
      : { value: String(summary.avg), number: summary.avg, unit: spec.unit, caption: "Average" };
  return { ...base(hero, chart), empty, readings, stats };
}

export const HEART_BANDS = [
  "Resting",
  "Warm-up",
  "Fat burn",
  "Cardio",
  "Anaerobic",
  "Limit",
] as const;

/** Above and below these the reading is flagged, as the vendor's warning icons do. */
const HEART_HIGH = 120;
const HEART_LOW = 60;

const HEART_STATE_LABEL = {
  rest: "Resting",
  warmup: "Warm-up",
  fatBurn: "Fat burn",
  cardio: "Cardio",
  anaerobic: "Anaerobic",
  limit: "Limit",
} as const;

export function heartView(source: VitalSource<HeartRateSample>, ctx: ViewContext): MetricView {
  const view = vitalView(
    Array.isArray(source)
      ? source.map((s) => ({ calendar: s.calendar, minute: s.minute, value: s.rate }))
      : source,
    {
      unit: "bpm",
      series: "range",
      hint: (rate) => {
        const state = HEART_STATE_LABEL[heartRateState(rate, ctx.maxHeartRate)];
        if (rate > HEART_HIGH) return `${state}, high`;
        return rate < HEART_LOW ? `${state}, low` : state;
      },
    },
    ctx,
  );
  if (view.empty) return view;
  const bands = Array.isArray(source)
    ? heartRateDay(
        samplesInPeriod(source, ctx.period).map((s) => s.rate),
        ctx.maxHeartRate,
      ).bands
    : source.bands;
  return {
    ...view,
    sharesTitle: "Time in each band",
    shares: bands.map((percent, i) => ({
      label: HEART_BANDS[i]!,
      percent,
      emphasis: i / 5,
    })),
  };
}

/** Fixed axis: the watch reports 70s and up, and a stable scale keeps days comparable. */
const SPO2_DOMAIN: Domain = { min: 70, max: 100 };

export const spo2View = (source: VitalSource<ValueSample>, ctx: ViewContext): MetricView =>
  vitalView(source, { unit: "%", series: "mean", domain: SPO2_DOMAIN, hint: () => "" }, ctx);

export const STRESS_BANDS = ["Relaxed", "Mild", "Medium", "High"] as const;

const STRESS_LABEL = { easy: "Relaxed", normal: "Mild", medium: "Medium", high: "High" } as const;

const STRESS_DOMAIN: Domain = { min: 0, max: 100 };

export function stressView(source: VitalSource<ValueSample>, ctx: ViewContext): MetricView {
  const view = vitalView(
    source,
    {
      unit: "",
      series: "range",
      domain: STRESS_DOMAIN,
      hint: (value) => STRESS_LABEL[stressLevel(value)],
    },
    ctx,
  );
  if (view.empty) return view;
  const bands = Array.isArray(source)
    ? stressDay(samplesInPeriod(source, ctx.period).map((s) => s.value)).bands
    : source.bands;
  return {
    ...view,
    sharesTitle: "Time at each level",
    shares: bands.map((percent, i) => ({
      label: STRESS_BANDS[i]!,
      percent,
      emphasis: i / 3,
    })),
  };
}

// ---- Sleep ----

export const STAGE = { deep: 1, light: 2, awake: 3, rem: 4 } as const;

export const STAGE_LABEL: Record<number, string> = {
  [STAGE.deep]: "Deep",
  [STAGE.light]: "Light",
  [STAGE.rem]: "REM",
  [STAGE.awake]: "Awake",
};

export interface StageColors {
  deep: string;
  light: string;
  rem: string;
  awake: string;
}

/** The longest main sleep ending on that day. */
export function mainSleep(sessions: SleepSessionRow[], calendar: Calendar): SleepSessionRow | null {
  let best: SleepSessionRow | null = null;
  for (const s of sessions) {
    if (s.calendar !== calendar || s.isNap) continue;
    if (!best || s.totalMinutes > best.totalMinutes) best = s;
  }
  return best;
}

const napRows = (sessions: SleepSessionRow[], clock24h: boolean): NapRow[] =>
  sessions
    .filter((s) => s.isNap)
    .map((s) => ({
      key: s.start,
      title: `${timeOf(s.start, clock24h)} – ${timeOf(s.end, clock24h)}`,
      value: formatMinutes(s.totalMinutes),
    }));

function sleepDay(sessions: SleepSessionRow[], ctx: ViewContext): MetricView {
  const { period, clock24h } = ctx;
  const day = sessions.filter((s) => s.calendar === period.from);
  const main = mainSleep(day, period.from);
  const naps = napRows(day, clock24h);
  if (!main) {
    const napTotal = day.reduce((sum, s) => sum + s.totalMinutes, 0);
    return {
      ...base(
        napTotal > 0
          ? { value: formatMinutes(napTotal), unit: "", caption: "Naps only" }
          : none("", ""),
        { type: "stages", blocks: [], start: 0, end: 1 },
      ),
      empty: napTotal === 0,
      naps,
    };
  }
  const blocks: StageBlock[] = main.stages.map((s) => ({
    ...s,
    label: STAGE_LABEL[s.type] ?? "Asleep",
  }));
  const p = sleepProportions(main);
  const row = (type: number, minutes: number, percent: number, emphasis: number): Share[] =>
    minutes > 0
      ? [{ label: STAGE_LABEL[type]!, percent, detail: formatMinutes(minutes), emphasis }]
      : [];
  return {
    ...base(
      {
        value: formatMinutes(main.totalMinutes),
        unit: "",
        caption: `${timeOf(main.start, clock24h)} – ${timeOf(main.end, clock24h)}`,
      },
      { type: "stages", blocks, start: main.start, end: main.end },
    ),
    readings: blocks.map((b) => ({
      value: formatMinutes(Math.round((b.end - b.start) / 60)),
      unit: "",
      caption: `${b.label} · ${timeOf(b.start, clock24h)} – ${timeOf(b.end, clock24h)}`,
    })),
    stats: [
      { label: "Bedtime", value: timeOf(main.start, clock24h) },
      { label: "Woke up", value: timeOf(main.end, clock24h) },
      { label: "Times awake", value: String(main.awakeCount) },
    ],
    sharesTitle: "Sleep stages",
    shares: [
      ...row(STAGE.deep, main.deepMinutes, p.deep, 1),
      ...row(STAGE.light, main.lightMinutes, p.light, 0.66),
      ...row(STAGE.rem, main.remMinutes, p.rem, 0.4),
      ...row(STAGE.awake, main.awakeMinutes, p.awake, 0),
    ],
    naps,
  };
}

const rangeText = (range: { low: number; high: number }, unit: string): string =>
  `${range.low}–${range.high}${unit}`;

function sleepStatusRows(avg: SleepAverages): StatusRow[] {
  const st = sleepStatuses(avg.totalMinutes, avg.proportions);
  const light = rangeText(lightRange(avg.proportions), "%");
  const rows: StatusRow[] = [
    {
      label: "Duration",
      value: formatMinutes(avg.totalMinutes),
      reference: rangeText(SLEEP_RANGES.durationHours, " h"),
      status: st.duration,
    },
    {
      label: "Deep",
      value: `${Math.round(avg.proportions.deep)}%`,
      reference: rangeText(SLEEP_RANGES.deep, "%"),
      status: st.deep,
    },
    {
      label: "Light",
      value: `${Math.round(avg.proportions.light)}%`,
      reference: avg.remMinutes > 0 ? light : `${light}, with REM`,
      status: st.light,
    },
  ];
  if (avg.remMinutes > 0) {
    rows.push({
      label: "REM",
      value: `${Math.round(avg.proportions.rem)}%`,
      reference: rangeText(SLEEP_RANGES.rem, "%"),
      status: st.rem,
    });
  }
  rows.push({
    label: "Awake",
    value: `${Math.round(avg.proportions.awake)}%`,
    reference: `under ${SLEEP_RANGES.awakeBelow}%`,
    status: st.awake,
  });
  return rows;
}

function sleepRange(
  sessions: SleepSessionRow[],
  ctx: ViewContext,
  colors: StageColors,
): MetricView {
  const { kind, period, clock24h } = ctx;
  const inRange = sessions.filter((s) => s.calendar >= period.from && s.calendar <= period.to);
  const nights = inRange.filter((s) => !s.isNap);
  const days = calendarRange(period.from, period.to);
  const byDay = days.map((calendar) => mainSleep(nights, calendar));
  // One per day, as the chart shows: a night the watch split in two is one night, not two short ones.
  const avg = sleepAverages(
    byDay.filter((s) => s !== null),
    minuteOfDay,
  );
  const data: BarDatum[] = days.map((calendar, i) => {
    const s = byDay[i];
    return {
      label: seriesLabel(calendar, kind),
      title: dayLabel(calendar),
      value: s?.totalMinutes ?? 0,
      segments: s
        ? [
            { value: s.deepMinutes, color: colors.deep },
            { value: s.lightMinutes, color: colors.light },
            { value: s.remMinutes, color: colors.rem },
            { value: s.awakeMinutes, color: colors.awake },
          ]
        : [],
    };
  });
  const empty = nights.length === 0;
  return {
    ...base(
      empty
        ? none("", "")
        : { value: formatMinutes(avg.totalMinutes), unit: "", caption: "Average per night" },
      { type: "bar", data, format: (m) => `${Math.round(m / 60)}h` },
    ),
    empty,
    readings: days.map((calendar, i) => {
      const s = byDay[i];
      return s
        ? { value: formatMinutes(s.totalMinutes), unit: "", caption: dayLabel(calendar) }
        : null;
    }),
    stats: empty
      ? []
      : [
          { label: "Nights", value: String(avg.nights) },
          {
            label: "Usual bedtime",
            value: avg.beginMinute === null ? NO_VALUE : clockLabel(avg.beginMinute, clock24h),
          },
          {
            label: "Usual wake",
            value: avg.endMinute === null ? NO_VALUE : clockLabel(avg.endMinute, clock24h),
          },
        ],
    statusRows: empty ? [] : sleepStatusRows(avg),
    naps: napRows(inRange, clock24h),
  };
}

export const sleepView = (
  sessions: SleepSessionRow[],
  ctx: ViewContext,
  colors: StageColors,
): MetricView => (ctx.kind === "day" ? sleepDay(sessions, ctx) : sleepRange(sessions, ctx, colors));

// ---- One entry point for the template ----

export type MetricData =
  | { metric: "steps" | "calories"; input: ActivityInput }
  | { metric: "heart"; source: VitalSource<HeartRateSample> }
  | { metric: "spo2" | "stress"; source: VitalSource<ValueSample> }
  | { metric: "sleep"; sessions: SleepSessionRow[] };

export function buildMetricView(
  data: MetricData,
  ctx: ViewContext,
  colors: StageColors,
): MetricView {
  switch (data.metric) {
    case "steps":
      return stepsView(data.input, ctx);
    case "calories":
      return caloriesView(data.input, ctx);
    case "heart":
      return heartView(data.source, ctx);
    case "spo2":
      return spo2View(data.source, ctx);
    case "stress":
      return stressView(data.source, ctx);
    case "sleep":
      return sleepView(data.sessions, ctx, colors);
  }
}

/** Stages are tints of the sleep colour; awake is neutral. Direct labels carry identity. */
export const stageColors = (sleep: string, awake: string): StageColors => ({
  deep: sleep,
  light: `${sleep}B3`,
  rem: `${sleep}73`,
  awake,
});
