import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  type LucideIcon,
  Sun,
  Thermometer,
  Wind,
} from "lucide-react-native";

import { ICON_STROKE, iconSize, useTheme } from "@/theme";

import type { WeatherKind } from "../model/weatherView";

const ICONS: Record<WeatherKind, LucideIcon> = {
  clear: Sun,
  partly: CloudSun,
  cloudy: Cloud,
  rain: CloudRain,
  storm: CloudLightning,
  snow: CloudSnow,
  fog: CloudFog,
  wind: Wind,
  unknown: Thermometer,
};

export const weatherIcon = (kind: WeatherKind): LucideIcon => ICONS[kind];

export function WeatherIcon({ kind, size = iconSize.lg }: { kind: WeatherKind; size?: number }) {
  const { colors } = useTheme();
  const Icon = ICONS[kind];
  return <Icon size={size} color={colors.textMuted} strokeWidth={ICON_STROKE} />;
}
