import { useState } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { niceDomain, scale, segments, smoothPath } from "./scale";

export interface SparklineProps {
  values: (number | null)[];
  color: string;
  height?: number;
}

/** A trend with no axes, for tiles. */
export function Sparkline({ values, color, height = 36 }: SparklineProps) {
  const [width, setWidth] = useState(0);
  const domain = niceDomain(values.filter((v): v is number => v !== null));
  const pad = 2;
  const points = values.map((y, i) => ({
    x: values.length < 2 ? 0 : (i / (values.length - 1)) * width,
    y: y === null ? null : scale(y, domain, height - pad, pad),
  }));
  return (
    <View style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && (
        <Svg width={width} height={height}>
          {segments(points).map((run, i) => (
            <Path
              key={i}
              d={smoothPath(run)}
              stroke={color}
              strokeWidth={2}
              fill="none"
              strokeLinecap="round"
            />
          ))}
        </Svg>
      )}
    </View>
  );
}
