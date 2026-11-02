import { Path } from "react-native-svg";

import { ChartFrame } from "./ChartFrame";
import { type Domain, nearestPoint, niceDomain, scale, segments, smoothPath } from "./scale";

export interface LinePoint {
  /** Any scale, for example minutes of the day. */
  x: number;
  y: number | null;
  /** Tooltip title. */
  label: string;
}

export interface LineChartProps {
  data: LinePoint[];
  color: string;
  height?: number;
  domain?: Domain;
  /** The full x range, so a part-filled day stays in place. */
  xDomain?: Domain;
  /** Axis labels, evenly spaced. Defaults to the point labels. */
  axisLabels?: string[];
  formatValue?(value: number): string;
  onSelect?(index: number | null): void;
  dataKey?: string;
}

export function LineChart(props: LineChartProps) {
  const {
    data,
    color,
    height = 200,
    domain,
    axisLabels,
    formatValue = String,
    onSelect,
    dataKey,
  } = props;
  const values = data.flatMap((p) => (p.y === null ? [] : [p.y]));
  const range = domain ?? niceDomain(values);
  const xs = data.map((p) => p.x);
  const xRange = props.xDomain ?? { min: Math.min(...xs, 0), max: Math.max(...xs, 1) };
  const labels = axisLabels ?? data.map((p) => p.label);
  const toX = (x: number, width: number) => scale(x, xRange, 0, width);
  return (
    <ChartFrame
      height={height}
      domain={range}
      reveal="wipe"
      dataKey={dataKey}
      labels={labels}
      labelX={(i, plot) => (labels.length < 2 ? 0 : (i / (labels.length - 1)) * plot.width)}
      formatTick={formatValue}
      onSelect={onSelect}
      pick={(x, plot) =>
        nearestPoint(
          x,
          data.map((p) => ({ x: toX(p.x, plot.width), y: p.y })),
        )
      }
      selection={(i, plot) => {
        const point = data[i];
        if (!point || point.y === null) return null;
        return { x: toX(point.x, plot.width), title: point.label, value: formatValue(point.y) };
      }}
      marks={(plot) =>
        segments(
          data.map((p) => ({
            x: toX(p.x, plot.width),
            y: p.y === null ? null : scale(p.y, range, plot.height - 2, 2),
          })),
        ).map((run, i) => (
          <Path
            key={i}
            d={smoothPath(run)}
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            fill="none"
          />
        ))
      }
    />
  );
}
