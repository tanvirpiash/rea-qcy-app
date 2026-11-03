/** The permissions health check as rows. Pure: `src/permissions` reads the state. */

import type { PermissionHealth } from "@/permissions";

export type PermissionAction = "core" | "notificationAccess" | "battery" | "calls" | "sms";

export interface PermissionItem {
  key: keyof PermissionHealth;
  title: string;
  /** What it is for, in the health check list whether granted or not. */
  why: string;
  /** How to grant it, on the Next card, when that takes more than the system prompt. */
  steps?: string;
  granted: boolean;
  action: PermissionAction;
  /** Without it the app cannot do its main job. */
  essential: boolean;
}

export function permissionItems(h: PermissionHealth): PermissionItem[] {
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
      // Some phones open the App battery usage page instead of the dialog. Its switch alone only
      // gives Optimized, which still counts as off: the choice sits behind the label.
      steps:
        "Tap Allow. If Android asks, choose Allow. If it opens App battery usage instead, tap the words Allow background usage, not the switch, and choose Unrestricted.",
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
