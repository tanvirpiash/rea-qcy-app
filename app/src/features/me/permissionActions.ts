/** What each row of the health check does. Native calls live here, the model stays pure. */

import { useEffect, useEffectEvent, useState } from "react";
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

/** False only for a list the phone does not have. */
export async function runPermissionAction(action: PermissionAction): Promise<boolean> {
  switch (action) {
    case "core":
      await requestCorePermissions();
      return true;
    case "notificationAccess":
      await openNotificationAccess();
      return true;
    case "battery":
      await battery.requestIgnoreOptimizations();
      return true;
    case "batteryList":
      return battery.openOptimizationList();
    case "calls":
      await requestPermissions("calls");
      return true;
    case "sms":
      await requestPermissions("sms");
      return true;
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
  const onActive = useEffectEvent(refresh);
  useEffect(() => {
    void onActive();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void onActive();
    });
    return () => subscription.remove();
  }, []);
  return { health, failed, refresh };
}
