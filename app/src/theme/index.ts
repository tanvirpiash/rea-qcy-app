import { useColorScheme } from "react-native";

import { type ColorScheme, type Colors, metricColors, type MetricColors, palettes } from "./tokens";

export * from "./tokens";

export interface Theme {
  scheme: ColorScheme;
  colors: Colors;
  metric: MetricColors;
}

const themes: Record<ColorScheme, Theme> = {
  dark: { scheme: "dark", colors: palettes.dark, metric: metricColors.dark },
  light: { scheme: "light", colors: palettes.light, metric: metricColors.light },
};

/** Follows the system. Dark is the design target, so an unknown scheme is dark. */
export function useTheme(): Theme {
  return themes[useColorScheme() === "light" ? "light" : "dark"];
}
