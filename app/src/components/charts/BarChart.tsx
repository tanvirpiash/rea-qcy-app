import { Path } from "react-native-svg";

import { ChartFrame } from "./ChartFrame";
import { type Domain, niceDomain, roundedTopBar, scale, slotAt, slotCenter } from "./scale";

export interface BarSegment {
  value: number;
  color: string;
}

export interface BarDatum {
  label: string;
  /** Tooltip title, defaults to `label`. */
  title?: string;
  value: number;
  /** For stacks such as sleep stages. Replaces `value` for drawing. */
  segments?: BarSegment[];
}

export interface BarChartProps {
  data: BarDatum[];
  color: string;
  height?: number;
  domain?: Domain;
  formatValue?(value: number): string;
  onSelect?(index: number | null): void;
  dataKey?: string;
}

const GAP = 2;
const MAX_BAR = 18;

export function BarChart({
  data,
  color,
  height = 200,
  domain,
  formatValue = String,
  onSelect,
  dataKey,
}: BarChartProps) {
  const totals = data.map((d) => d.segments?.reduce((sum, s) => sum + s.value, 0) ?? d.value);
  const range = domain ?? niceDomain(totals, { zero: true });
  const count = data.length;
  return (
    <ChartFrame
      height={height}
      domain={range}
      reveal="grow"
      dataKey={dataKey}
      labels={data.map((d) => d.label)}
      labelX={(i, plot) => slotCenter(i, count, plot.width)}
      formatTick={formatValue}
      onSelect={onSelect}
      pick={(x, plot) => (count === 0 ? -1 : slotAt(x, count, plot.width))}
      selection={(i, plot) => ({
        x: slotCenter(i, count, plot.width),
        title: data[i]?.title ?? data[i]?.label ?? "",
        value: formatValue(totals[i] ?? 0),
      })}
      marks={(plot, selected) => {
        const slot = plot.width / Math.max(1, count);
        const barWidth = Math.min(MAX_BAR, Math.max(2, slot * 0.6 - GAP));
        return data.flatMap((datum, i) => {
          const x = slotCenter(i, count, plot.width) - barWidth / 2;
          const dim = selected !== null && selected !== i;
          const parts = datum.segments ?? [{ value: datum.value, color }];
          let top = plot.height;
          return parts.flatMap((part, j) => {
            if (part.value <= 0) return [];
            const barHeight = plot.height - scale(part.value, range, plot.height, 0);
            top -= barHeight;
            const isLast = parts.slice(j + 1).every((p) => p.value <= 0);
            // A 2 px surface gap between stacked fills; only the top segment gets the round end.
            const drawn = Math.max(1, barHeight - (j === 0 ? 0 : GAP));
            const d = isLast
              ? roundedTopBar(x, top, barWidth, drawn)
              : `M${x} ${top}h${barWidth}v${drawn}h${-barWidth}Z`;
            return [<Path key={`${i}-${j}`} d={d} fill={part.color} opacity={dim ? 0.35 : 1} />];
          });
        });
      }}
    />
  );
}
