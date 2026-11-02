import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "react-native-reanimated";

import { motion } from "../theme";
import { Text, type TextProps } from "./Text";

export interface AnimatedNumberProps extends Omit<TextProps, "children"> {
  value: number;
  format?: (value: number) => string;
  durationMs?: number;
}

/** How a count reads everywhere: whole, with thousands separators. */
export const formatCount = (value: number) => Math.round(value).toLocaleString("en-US");

const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Counts from the previous value. Text updates are JS-driven: the content must stay selectable. */
export function AnimatedNumber({
  value,
  format = formatCount,
  durationMs = motion.normal,
  ...text
}: AnimatedNumberProps) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(value);
  const from = useRef(value);

  useEffect(() => {
    const start = from.current;
    if (reduced || start === value) {
      from.current = value;
      setShown(value);
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function tick(at) {
      const t = Math.min(1, (at - began) / durationMs);
      const current = start + (value - start) * easeOut(t);
      from.current = current;
      setShown(current);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, reduced, durationMs]);

  return (
    <Text numeric {...text}>
      {format(shown)}
    </Text>
  );
}
