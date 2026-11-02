import {
  Droplet,
  Flame,
  Flower2,
  Footprints,
  Heart,
  type LucideIcon,
  Moon,
  Zap,
} from "lucide-react-native";

import type { Metric } from "@/theme";

/** One icon per metric, wherever it appears, as each metric owns one colour. */
export const METRIC_ICONS: Record<Metric, LucideIcon> = {
  steps: Footprints,
  calories: Flame,
  heart: Heart,
  sleep: Moon,
  spo2: Droplet,
  stress: Zap,
  cycle: Flower2,
};
