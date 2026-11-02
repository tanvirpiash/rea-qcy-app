/** Design tokens, verbatim from docs/design-system.md. No React Native imports. */

export const palettes = {
  dark: {
    bg: "#0B0D10",
    surface: "#15181D",
    surfaceRaised: "#1E2228",
    border: "#2A2F37",
    text: "#F2F3F5",
    textMuted: "#9BA3AE",
    /** Below 4.5:1 on every surface: hints and disabled marks only, never readable text. */
    textFaint: "#808995",
    accent: "#C6F135",
    onAccent: "#10140A",
    danger: "#FF6B5E",
  },
  light: {
    bg: "#F5F5F2",
    surface: "#FFFFFF",
    surfaceRaised: "#ECECE7",
    border: "#E0E0DA",
    text: "#111316",
    textMuted: "#5C636D",
    textFaint: "#636A75",
    accent: "#4F6B00",
    onAccent: "#FFFFFF",
    danger: "#C8321F",
  },
} as const;

export type ColorScheme = keyof typeof palettes;
export type ColorToken = keyof (typeof palettes)["dark"];
export type Colors = Record<ColorToken, string>;

/**
 * One colour per metric, for marks and icons. Light steps, calories, SpO2 and stress are under
 * 4.5:1, so values and labels stay in text tokens with the colour on the mark beside them.
 */
export const metricColors = {
  dark: {
    heart: "#FF5C6C",
    sleep: "#8C7CFF",
    steps: "#3DDC97",
    calories: "#FF9F45",
    spo2: "#4CC9F0",
    stress: "#FFC94D",
    cycle: "#FF7FB6",
  },
  light: {
    heart: "#D42A3C",
    sleep: "#5A47E0",
    steps: "#0E8F5C",
    calories: "#C96A0A",
    spo2: "#0B86AD",
    stress: "#A87800",
    cycle: "#C23A7E",
  },
} as const;

export type Metric = keyof (typeof metricColors)["dark"];
export type MetricColors = Record<Metric, string>;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32, huge: 40 } as const;
export const GUTTER = 20;
export const CARD_PADDING = 16;
export const MIN_TAP = 48;
/** Height of a list row, an option in a sheet and anything else that sits among them. */
export const ROW_HEIGHT = 56;
/** Every disabled control dims by the same amount. */
export const DISABLED_OPACITY = 0.5;
/** By what the element is, see the corner rule in docs/design-system.md. Only these three exist. */
export const radius = { pill: 999, card: 24, inner: 16 } as const;
export type Radius = (typeof radius)[keyof typeof radius];
export const ICON_STROKE = 1.75;
/** xs beside a caption, sm beside a label, md in a control, lg in a row, tile or bar. */
export const iconSize = { xs: 14, sm: 18, md: 20, lg: 24, xl: 32, xxl: 40, hero: 64 } as const;
/** Behind a sheet, in both themes. */
export const scrim = "rgba(0,0,0,0.6)";

export const font = {
  medium: "Manrope_500Medium",
  semibold: "Manrope_600SemiBold",
  bold: "Manrope_700Bold",
  /** Raw logs only. */
  mono: "monospace",
} as const;

export const type = {
  display: { fontFamily: font.bold, fontSize: 56, lineHeight: 60 },
  title: { fontFamily: font.bold, fontSize: 28, lineHeight: 34 },
  heading: { fontFamily: font.semibold, fontSize: 20, lineHeight: 26 },
  body: { fontFamily: font.medium, fontSize: 15, lineHeight: 22 },
  label: { fontFamily: font.medium, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: font.semibold, fontSize: 11, lineHeight: 14 },
} as const;

export type TypeVariant = keyof typeof type;

export const motion = { fast: 180, normal: 240 } as const;

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b2] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b2!;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
