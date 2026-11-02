/** The permissions health check as rows. Pure: `src/permissions` reads the state. */

import type { PermissionHealth } from "@/permissions";

export type PermissionAction = "core" | "notificationAccess" | "battery" | "calls" | "sms";

export interface PermissionItem {
  key: keyof PermissionHealth;
  title: string;
  why: string;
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
      why: "Tap Allow, then accept the system dialog, so Android doesn't pause the connection. The Allow background usage switch alone isn't enough.",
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
