/** Fixed text per metric. The vendor's explanations were server HTML, so this copy is our own. */

import type { Metric } from "@/theme";

import type { MetricKey } from "./metricView";

export interface MetricMeta {
  title: string;
  color: Metric;
  explanation: string;
  emptyMessage: string;
  /** The watch setting that produces this data. Null for always-on metrics. */
  /** Where the monitor settings live. Null for steps and calories, whose goals are on the rings. */
  link: { title: string; subtitle: string; href: "/watch/health" } | null;
}

const WATCH_LINK = {
  title: "Health monitoring",
  subtitle: "All monitor settings on your watch",
  href: "/watch/health",
} as const;

export const METRIC_META: Record<MetricKey, MetricMeta> = {
  steps: {
    title: "Steps",
    color: "steps",
    explanation: "Counted by your watch all day. Hourly bars show when you moved most.",
    emptyMessage: "Wear your watch and sync to see your steps.",
    link: null,
  },
  calories: {
    title: "Calories",
    color: "calories",
    explanation:
      "The energy your watch estimates you burned through movement, based on your profile and activity.",
    emptyMessage: "Wear your watch and sync to see calories.",
    link: null,
  },
  heart: {
    title: "Heart rate",
    color: "heart",
    explanation:
      "Measured by the optical sensor on the back of your watch. Readings change with effort, stress, caffeine and sleep, so trends say more than a single number.",
    emptyMessage: "Turn on continuous heart rate, or sync your watch.",
    link: WATCH_LINK,
  },
  sleep: {
    title: "Sleep",
    color: "sleep",
    explanation:
      "Your watch detects sleep from movement and heart rate. A night counts towards the day you woke up, and sessions under 3 hours are shown as naps. Status labels compare your nights with typical adult ranges: a general wellness guide, not medical advice.",
    emptyMessage: "Wear your watch to bed, then sync in the morning.",
    link: WATCH_LINK,
  },
  spo2: {
    title: "Blood oxygen",
    color: "spo2",
    explanation:
      "SpO2 is the share of oxygen your red blood cells carry. Most healthy people read 95% or higher. Your watch measures automatically while you are still.",
    emptyMessage: "Turn on automatic SpO2, or sync your watch.",
    link: WATCH_LINK,
  },
  stress: {
    title: "Stress",
    color: "stress",
    explanation:
      "A 1 to 100 score from your heart rate patterns. Under 30 is relaxed, 30 to 59 mild, 60 to 79 medium and 80 or more high.",
    emptyMessage: "Turn on automatic stress, or sync your watch.",
    link: WATCH_LINK,
  },
};

export const MEDICAL_NOTE =
  "All data is for reference only. It is not a medical diagnosis or a basis for treatment.";
