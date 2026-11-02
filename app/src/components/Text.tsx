import { Text as RNText, type TextProps as RNTextProps } from "react-native";

import { font, type TypeVariant, type as typeScale, useTheme } from "../theme";

/** `faint` passes 4.5:1 but only just: for hints beside a label, not text to rely on. */
export type TextTone = "text" | "muted" | "faint" | "accent" | "danger" | "onAccent";

export interface TextProps extends RNTextProps {
  variant?: TypeVariant;
  tone?: TextTone;
  /** Tabular numerals, for all data. */
  numeric?: boolean;
  /** Raw logs and bytes. */
  mono?: boolean;
}

const TOKEN = {
  text: "text",
  muted: "textMuted",
  faint: "textFaint",
  accent: "accent",
  danger: "danger",
  onAccent: "onAccent",
} as const;

export function Text({
  variant = "body",
  tone = "text",
  numeric,
  mono,
  style,
  ...rest
}: TextProps) {
  const { colors } = useTheme();
  return (
    <RNText
      {...rest}
      style={[
        typeScale[variant],
        { color: colors[TOKEN[tone]] },
        numeric && { fontVariant: ["tabular-nums"] },
        mono && { fontFamily: font.mono },
        style,
      ]}
    />
  );
}
