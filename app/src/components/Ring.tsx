import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";

import { motion, useTheme } from "../theme";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export interface RingSeries {
  /** 0..1. */
  progress: number;
  color: string;
}

function Arc({
  series,
  r,
  center,
  stroke,
  track,
}: {
  series: RingSeries;
  r: number;
  center: number;
  stroke: number;
  track: string;
}) {
  const circumference = 2 * Math.PI * r;
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(
      withTiming(Math.min(1, Math.max(0, series.progress)), {
        duration: motion.normal,
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [progress, series.progress]);
  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - progress.get()),
  }));
  return (
    <>
      <Circle cx={center} cy={center} r={r} stroke={track} strokeWidth={stroke} fill="none" />
      <AnimatedCircle
        cx={center}
        cy={center}
        r={r}
        stroke={series.color}
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${circumference} ${circumference}`}
        animatedProps={animatedProps}
        transform={`rotate(-90 ${center} ${center})`}
      />
    </>
  );
}

export interface RingProps {
  /** Outermost first. */
  rings: RingSeries[];
  size?: number;
  stroke?: number;
  gap?: number;
  children?: ReactNode;
}

/** Concentric progress rings: steps, calories, active time on Today. */
export function Ring({ rings, size = 160, stroke = 12, gap = 4, children }: RingProps) {
  const { colors } = useTheme();
  const center = size / 2;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        {rings.map((series, index) => (
          <Arc
            key={index}
            series={series}
            r={center - stroke / 2 - index * (stroke + gap)}
            center={center}
            stroke={stroke}
            track={colors.surfaceRaised}
          />
        ))}
      </Svg>
      {children}
    </View>
  );
}
