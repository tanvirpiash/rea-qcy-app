import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";

import { haptic } from "@/lib/haptics";
import { useLatestCallback } from "@/lib/useLatestCallback";
import type { PanelEqLayout } from "@/protocols/buds/panel";
import { type as typeScale, useTheme } from "@/theme";

import {
  bandX,
  curvePath,
  frequencyLabel,
  gainFromY,
  gainY,
  nearestBand,
  snapGain,
  type EqGraphSize,
} from "../eqMath";

export interface EqGraphProps {
  eq: PanelEqLayout;
  gains: readonly number[];
  height: number;
  /** Read-only when absent, as on the hub's preview. */
  onGains?(gains: number[]): void;
  /** The finger lifted: the curve to confirm with the buds. */
  onCommit?(gains: number[]): void;
  activeBand?: number | null;
  onActiveBand?(band: number | null): void;
}

const PAD_X = 18;
const PAD_Y = 14;
const AXIS = 20;

/**
 * The curve redraws only when a band crosses a whole dB, so state updates are few and the wire is
 * throttled by the control engine, not here.
 */
export function EqGraph({
  eq,
  gains,
  height,
  onGains,
  onCommit,
  activeBand = null,
  onActiveBand,
}: EqGraphProps) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const editable = onGains !== undefined;
  const count = eq.frequencies.length;
  const size: EqGraphSize = { width, height: height - AXIS, padX: PAD_X, padY: PAD_Y };
  const points = gains.map((gain, i) => ({
    x: bandX(i, count, size),
    y: gainY(gain, eq.maxDb, size),
  }));

  // Refs: the gesture outlives renders, and one drag stays on the band it started on.
  const latest = useRef(gains);
  const held = useRef(0);
  const changed = useRef(false);
  useEffect(() => {
    latest.current = gains;
  }, [gains]);

  const touch = (phase: "start" | "move", x: number, y: number) => {
    if (phase === "start") {
      held.current = nearestBand(x, count, size);
      onActiveBand?.(held.current);
      haptic.select();
    }
    const band = held.current;
    const gain = snapGain(gainFromY(y, eq.maxDb, size), eq);
    if (gain === latest.current[band]) return;
    if (phase === "move" && gain === 0) haptic.select();
    const next = latest.current.map((value, i) => (i === band ? gain : value));
    latest.current = next;
    changed.current = true;
    onGains?.(next);
  };

  // A touch that moved nothing must not turn a preset into a custom curve.
  const release = () => {
    if (changed.current) onCommit?.([...latest.current]);
    changed.current = false;
  };

  const moveBand = useLatestCallback(touch);
  const finish = useLatestCallback(release);
  const pan = usePanGesture({
    minDistance: 0,
    onBegin: (e) => {
      "worklet";
      scheduleOnRN(moveBand, "start", e.x, e.y);
    },
    onUpdate: (e) => {
      "worklet";
      scheduleOnRN(moveBand, "move", e.x, e.y);
    },
    onFinalize: () => {
      "worklet";
      scheduleOnRN(finish);
    },
  });

  const graph = (
    <View
      accessible
      accessibilityLabel="Equaliser curve"
      accessibilityHint={
        editable ? "Choose a band with actions, then raise or lower it" : undefined
      }
      accessibilityActions={
        editable
          ? [
              { name: "nextBand", label: "Next band" },
              { name: "previousBand", label: "Previous band" },
            ]
          : undefined
      }
      onAccessibilityAction={(e) => {
        const by = e.nativeEvent.actionName === "nextBand" ? 1 : -1;
        const next = activeBand === null ? 0 : activeBand + by;
        onActiveBand?.(Math.min(count - 1, Math.max(0, next)));
      }}
      accessibilityValue={{
        text: gains.map((g, i) => `${frequencyLabel(eq.frequencies[i]!)}: ${g} dB`).join(", "),
      }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{ height }}
    >
      {width > 0 && (
        <Svg width={width} height={height}>
          {[eq.maxDb, 0, eq.minDb].map((gain) => {
            const y = gainY(gain, eq.maxDb, size);
            return (
              <Line
                key={gain}
                x1={0}
                x2={width}
                y1={y}
                y2={y}
                stroke={colors.border}
                strokeWidth={1}
              />
            );
          })}
          {editable &&
            points.map((point, i) => (
              <Line
                key={eq.frequencies[i]}
                x1={point.x}
                x2={point.x}
                y1={PAD_Y}
                y2={height - AXIS - PAD_Y}
                stroke={colors.border}
                strokeOpacity={i === activeBand ? 1 : 0.4}
                strokeWidth={1}
              />
            ))}
          <Path
            d={curvePath(points)}
            stroke={colors.accent}
            strokeWidth={2.5}
            strokeLinecap="round"
            fill="none"
          />
          {editable &&
            points.map((point, i) => (
              <Circle
                key={eq.frequencies[i]}
                cx={point.x}
                cy={point.y}
                r={i === activeBand ? 10 : 7}
                fill={i === activeBand ? colors.accent : colors.surface}
                stroke={colors.accent}
                strokeWidth={2}
              />
            ))}
          {eq.frequencies.map((hz, i) => (
            <SvgText
              key={hz}
              x={bandX(i, count, size)}
              y={height - 4}
              fill={colors.textMuted}
              fontSize={typeScale.caption.fontSize}
              fontFamily={typeScale.caption.fontFamily}
              textAnchor="middle"
            >
              {frequencyLabel(hz)}
            </SvgText>
          ))}
        </Svg>
      )}
    </View>
  );
  return editable ? <GestureDetector gesture={pan}>{graph}</GestureDetector> : graph;
}
