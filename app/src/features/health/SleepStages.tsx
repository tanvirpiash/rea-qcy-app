/** One night as stage blocks on four levels, scrubbable like every other chart. */

import { Rect } from "react-native-svg";

import { ChartFrame } from "@/components/charts/ChartFrame";
import { useTheme } from "@/theme";

import type { StageBlock, StageColors } from "./model/metricView";
import { STAGE } from "./model/metricView";
import { timeOf } from "./model/format";

const LEVEL: Record<number, number> = {
  [STAGE.deep]: 0,
  [STAGE.light]: 1,
  [STAGE.rem]: 2,
  [STAGE.awake]: 3,
};
const LEVEL_NAME = ["Deep", "Light", "REM", "Awake"];
const DOMAIN = { min: 0, max: 3 };
const BAR = 14;

export function SleepStages({
  blocks,
  start,
  end,
  colors: stage,
  clock24h,
  onSelect,
  dataKey,
}: {
  blocks: StageBlock[];
  start: number;
  end: number;
  colors: StageColors;
  clock24h: boolean;
  onSelect(index: number | null): void;
  dataKey: string;
}) {
  const { colors } = useTheme();
  const span = Math.max(1, end - start);
  const xOf = (t: number, width: number) => ((t - start) / span) * width;
  const colorOf = (type: number) =>
    type === STAGE.deep
      ? stage.deep
      : type === STAGE.light
        ? stage.light
        : type === STAGE.rem
          ? stage.rem
          : stage.awake;
  return (
    <ChartFrame
      height={200}
      domain={DOMAIN}
      reveal="wipe"
      dataKey={dataKey}
      labels={[timeOf(start, clock24h), timeOf(end, clock24h)]}
      labelX={(i, plot) => (i === 0 ? 0 : plot.width)}
      formatTick={(tick) => LEVEL_NAME[tick] ?? ""}
      onSelect={onSelect}
      pick={(x, plot) => {
        const t = start + (x / Math.max(1, plot.width)) * span;
        return blocks.findIndex((b) => t >= b.start && t < b.end);
      }}
      selection={(i, plot) => {
        const b = blocks[i];
        if (!b) return null;
        return {
          x: xOf((b.start + b.end) / 2, plot.width),
          title: b.label,
          value: `${timeOf(b.start, clock24h)} – ${timeOf(b.end, clock24h)}`,
        };
      }}
      marks={(plot, selected) =>
        blocks.map((b, i) => {
          const level = LEVEL[b.type] ?? 1;
          const center = plot.height - 1 - (level / 3) * (plot.height - 2);
          return (
            <Rect
              key={b.start}
              x={xOf(b.start, plot.width)}
              y={Math.min(plot.height - BAR, Math.max(0, center - BAR / 2))}
              width={Math.max(1.5, xOf(b.end, plot.width) - xOf(b.start, plot.width))}
              height={BAR}
              rx={3}
              fill={b.type === STAGE.awake ? colors.textMuted : colorOf(b.type)}
              opacity={selected !== null && selected !== i ? 0.35 : 1}
            />
          );
        })
      }
    />
  );
}
