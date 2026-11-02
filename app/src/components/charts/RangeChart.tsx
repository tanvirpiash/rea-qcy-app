import { Rect } from "react-native-svg";

import { ChartFrame } from "./ChartFrame";
import { type Domain, niceDomain, scale, slotAt, slotCenter } from "./scale";

export interface RangeDatum {
  label: string;
  title?: string;
  /** Null for a day with no samples. */
  min: number | null;
  max: number | null;
}

export interface RangeChartProps {
  data: RangeDatum[];
  color: string;
  height?: number;
  domain?: Domain;
  formatValue?(value: number): string;
  onSelect?(index: number | null): void;
  dataKey?: string;
}

const MAX_BAR = 10;

/** Daily min to max as floating bars, for heart rate and stress weeks and months. */
export function RangeChart({
  data,
  color,
  height = 200,
  domain,
  formatValue = String,
  onSelect,
  dataKey,
}: RangeChartProps) {
  const values = data.flatMap((d) => (d.min === null || d.max === null ? [] : [d.min, d.max]));
  const range = domain ?? niceDomain(values);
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
      selection={(i, plot) => {
        const d = data[i];
        if (!d || d.min === null || d.max === null) return null;
        return {
          x: slotCenter(i, count, plot.width),
          title: d.title ?? d.label,
          value: `${formatValue(d.min)} – ${formatValue(d.max)}`,
        };
      }}
      marks={(plot, selected) => {
        const width = Math.min(MAX_BAR, Math.max(2, (plot.width / Math.max(1, count)) * 0.5));
        return data.map((d, i) => {
          if (d.min === null || d.max === null) return null;
          const top = scale(d.max, range, plot.height, 0);
          const bottom = scale(d.min, range, plot.height, 0);
          return (
            <Rect
              key={i}
              x={slotCenter(i, count, plot.width) - width / 2}
              y={top}
              width={width}
              height={Math.max(width, bottom - top)}
              rx={Math.min(4, width / 2)}
              fill={color}
              opacity={selected !== null && selected !== i ? 0.35 : 1}
            />
          );
        });
      }}
    />
  );
}
