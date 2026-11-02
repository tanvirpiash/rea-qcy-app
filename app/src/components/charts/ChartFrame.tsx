/**
 * Shared chart shell: right-hand value axis, recessive grid, x labels, draw-in, scrubbing and the
 * tooltip. Charts give it marks as a render function and say which point a touch selects.
 */

import { type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Line } from "react-native-svg";

import { haptic } from "../../lib/haptics";
import { useLatestCallback } from "../../lib/useLatestCallback";
import { motion, radius, space, useTheme } from "../../theme";
import { Text } from "../Text";
import { type Domain, labelIndices, scale, ticks } from "./scale";

export const AXIS_WIDTH = 40;
export const LABEL_HEIGHT = 20;
/** Axes sit in fixed space, and the numbers are also in the scrub label. */
const AXIS_FONT_SCALE = 1.2;

export interface PlotSize {
  width: number;
  height: number;
}

export interface Selection {
  /** X of the crosshair, within the plot. */
  x: number;
  title: string;
  value: string;
}

export interface ChartFrameProps {
  height: number;
  domain: Domain;
  /** One label per x slot. */
  labels: string[];
  labelX(index: number, plot: PlotSize): number;
  /** Bars grow up, lines reveal left to right. */
  reveal: "grow" | "wipe";
  formatTick?(value: number): string;
  pick(x: number, plot: PlotSize): number;
  selection(index: number, plot: PlotSize): Selection | null;
  /** Called with the index while scrubbing, null on release. */
  onSelect?(index: number | null): void;
  /** Redraws the reveal when this changes, such as the selected range. */
  dataKey?: string;
  marks(plot: PlotSize, selected: number | null): ReactNode;
}

export function ChartFrame(props: ChartFrameProps) {
  const {
    height,
    domain,
    labels,
    labelX,
    reveal,
    formatTick = String,
    pick,
    selection,
    onSelect,
    dataKey,
    marks,
  } = props;
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const plot: PlotSize = { width: Math.max(0, width - AXIS_WIDTH), height: height - LABEL_HEIGHT };

  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(0);
    progress.set(withTiming(1, { duration: motion.normal, reduceMotion: ReduceMotion.System }));
  }, [dataKey, progress, width]);

  const revealStyle = useAnimatedStyle(() =>
    reveal === "wipe"
      ? { width: plot.width * progress.get(), overflow: "hidden" as const }
      : { transform: [{ scaleY: progress.get() }], transformOrigin: "bottom" },
  );

  const update = (x: number) => {
    const index = pick(x, plot);
    const next = index < 0 ? null : index;
    if (next !== selected) {
      if (next !== null) haptic.select();
      setSelected(next);
      onSelect?.(next);
    }
  };
  const release = () => {
    setSelected(null);
    onSelect?.(null);
  };

  // Horizontal only: vertical drags must still scroll the screen.
  const select = useLatestCallback(update);
  const clear = useLatestCallback(release);
  const pan = usePanGesture({
    runOnJS: true,
    activeOffsetX: [-6, 6],
    failOffsetY: [-14, 14],
    onUpdate: (e) => select(e.x),
    onFinalize: () => clear(),
  });
  const tap = useTapGesture({
    runOnJS: true,
    onDeactivate: (e) => select(e.x),
  });
  const scrub = useCompetingGestures(pan, tap);

  const active = selected === null ? null : selection(selected, plot);
  const tooltipLeft = active
    ? Math.min(Math.max(0, active.x - 60), Math.max(0, plot.width - 120))
    : 0;

  return (
    <View style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && (
        <>
          <Svg width={plot.width} height={plot.height} style={{ position: "absolute" }}>
            {ticks(domain).map((tick) => {
              const y = scale(tick, domain, plot.height - 1, 1);
              return (
                <Line
                  key={tick}
                  x1={0}
                  x2={plot.width}
                  y1={y}
                  y2={y}
                  stroke={colors.border}
                  strokeWidth={1}
                />
              );
            })}
          </Svg>
          {ticks(domain).map((tick) => (
            <Text
              key={tick}
              variant="caption"
              maxFontSizeMultiplier={AXIS_FONT_SCALE}
              tone="muted"
              numeric
              style={{
                position: "absolute",
                right: 0,
                width: AXIS_WIDTH - 4,
                textAlign: "right",
                top: scale(tick, domain, plot.height - 14, 0),
              }}
            >
              {formatTick(tick)}
            </Text>
          ))}
          <GestureDetector gesture={scrub}>
            <View style={{ width: plot.width, height: plot.height }}>
              <Animated.View
                style={[
                  { height: plot.height },
                  reveal === "grow" && { width: plot.width },
                  revealStyle,
                ]}
              >
                <Svg width={plot.width} height={plot.height}>
                  {marks(plot, selected)}
                </Svg>
              </Animated.View>
              {active && (
                <>
                  <View
                    style={{
                      position: "absolute",
                      left: active.x,
                      top: 0,
                      bottom: 0,
                      width: 1,
                      backgroundColor: colors.textMuted,
                    }}
                  />
                  <View
                    style={{
                      position: "absolute",
                      top: 0,
                      left: tooltipLeft,
                      width: 120,
                      paddingHorizontal: space.sm,
                      paddingVertical: space.xs,
                      borderRadius: radius.inner,
                      backgroundColor: colors.surfaceRaised,
                    }}
                  >
                    <Text variant="caption" tone="muted" numberOfLines={1}>
                      {active.title}
                    </Text>
                    <Text variant="label" numeric numberOfLines={1}>
                      {active.value}
                    </Text>
                  </View>
                </>
              )}
            </View>
          </GestureDetector>
          {labelIndices(labels.length, plot.width).map((index) => (
            <Text
              key={index}
              variant="caption"
              maxFontSizeMultiplier={AXIS_FONT_SCALE}
              tone="muted"
              numeric
              numberOfLines={1}
              style={{
                position: "absolute",
                bottom: 0,
                width: 44,
                textAlign: "center",
                left: Math.min(plot.width - 44, Math.max(0, labelX(index, plot) - 22)),
              }}
            >
              {labels[index]}
            </Text>
          ))}
        </>
      )}
    </View>
  );
}
