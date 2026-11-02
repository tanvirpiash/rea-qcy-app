/** What each row of the health check does. Native calls live here, the model stays pure. */

import { useEffect, useState } from "react";
import { AppState } from "react-native";

import {
  battery,
  classicBluetooth,
  notifications,
  requestPermissions,
} from "../../../modules/qcy-native";
import { type PermissionHealth, readPermissionHealth, requestCorePermissions } from "@/permissions";

import type { PermissionAction } from "./model/permissions";

export const openAppInfo = () => notifications.openAppDetailsSettings();
export const openBluetooth = () => classicBluetooth.openSettings();
export const openNotificationAccess = () => notifications.openListenerSettings();

export async function runPermissionAction(action: PermissionAction): Promise<void> {
  switch (action) {
    case "core":
      await requestCorePermissions();
      return;
    case "notificationAccess":
      await openNotificationAccess();
      return;
    case "battery":
      await battery.requestIgnoreOptimizations();
      return;
    case "calls":
      await requestPermissions("calls");
      return;
    case "sms":
      await requestPermissions("sms");
  }
}

/** Live health, re-read when the user comes back from a system screen. */
export function usePermissionHealth() {
  const [health, setHealth] = useState<PermissionHealth | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = () =>
    readPermissionHealth().then(
      (next) => {
        setHealth(next);
        setFailed(false);
      },
      () => setFailed(true),
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, refresh only touches setState
  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => subscription.remove();
  }, []);
  return { health, failed, refresh };
}
