/** The permissions health check as rows. Pure: `src/permissions` reads the state. */

import type { PermissionHealth } from "@/permissions";

export type PermissionAction = "core" | "notificationAccess" | "battery" | "calls" | "sms";

/**
 * How far the battery exemption got. Android's request grants it on most phones. Funtouch 15 (the
 * owner's iQOO Z7s) answers it with App battery usage instead, where the switch alone means
 * Optimized: Unrestricted sits behind the row's label (checked over adb, 2026-11-03). After one
 * try that left it off, the card says exactly that.
 */
export type BatteryStage = "request" | "retry";

export interface PermissionItem {
  key: keyof PermissionHealth;
  title: string;
  /** What it is for, in the health check list whether granted or not. */
  why: string;
  /** How to grant it, on the Next card, when that takes more than the system prompt. */
  steps?: string;
  granted: boolean;
  action: PermissionAction;
  /** The Next card's button. "Allow" when absent. */
  actionLabel?: string;
  /** Without it the app cannot do its main job. */
  essential: boolean;
}

const BATTERY_STEPS: Record<BatteryStage, Pick<PermissionItem, "steps" | "actionLabel">> = {
  request: {
    steps:
      "Tap Allow. If Android asks, choose Allow. If it opens App battery usage instead, tap the words Allow background usage, not the switch, and choose Unrestricted.",
  },
  retry: {
    actionLabel: "Open battery settings",
    steps:
      "Still off: the switch alone only gives Optimized. On App battery usage, tap the words Allow background usage, not the switch, then choose Unrestricted.",
  },
};

export function permissionItems(
  h: PermissionHealth,
  batteryStage: BatteryStage = "request",
): PermissionItem[] {
  return [
    {
      key: "nearbyDevices",
      title: "Nearby devices",
      why: "Find and connect to your watch and buds.",
      granted: h.nearbyDevices,
      action: "core",
      essential: true,
    },
    {
      key: "postNotifications",
      title: "Notifications",
      why: "Keeps the connection service visible and running.",
      granted: h.postNotifications,
      action: "core",
      essential: true,
    },
    {
      key: "batteryExempt",
      title: "Unrestricted battery",
      why: "Stops Android pausing the connection to your watch and buds.",
      ...BATTERY_STEPS[batteryStage],
      granted: h.batteryExempt,
      action: "battery",
      essential: true,
    },
    {
      key: "notificationAccess",
      title: "Notification access",
      why: "Sends app notifications to your watch and controls media.",
      granted: h.notificationAccess,
      action: "notificationAccess",
      essential: false,
    },
    {
      key: "calls",
      title: "Calls and contacts",
      why: "Shows callers on your watch and lets you answer or reject.",
      granted: h.calls,
      action: "calls",
      essential: false,
    },
    {
      key: "sms",
      title: "SMS",
      why: "Shows messages on your watch and sends quick replies.",
      granted: h.sms,
      action: "sms",
      essential: false,
    },
  ];
}

export const missingEssential = (items: PermissionItem[]): number =>
  items.filter((i) => i.essential && !i.granted).length;

/** Next item the guided flow should show. */
export const nextMissing = (items: PermissionItem[], skipped: readonly string[]) =>
  items.find((i) => !i.granted && !skipped.includes(i.key)) ?? null;
