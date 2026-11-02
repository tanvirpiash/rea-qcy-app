/** Runtime permission checks. Nothing here blocks the app: missing ones degrade one feature. */

import { useEffect, useState } from "react";
import { AppState, PermissionsAndroid, type Permission } from "react-native";

import {
  battery,
  foregroundService,
  notifications,
  PERMISSION_GROUPS,
  requestPermissions,
} from "../../modules/qcy-native";

const SCAN: Permission = "android.permission.BLUETOOTH_SCAN";
const CONNECT: Permission = "android.permission.BLUETOOTH_CONNECT";

const allGranted = async (permissions: readonly string[]) =>
  (await Promise.all(permissions.map((p) => PermissionsAndroid.check(p as Permission)))).every(
    Boolean,
  );

export const hasBlePermission = async () => allGranted([SCAN, CONNECT]);

/** Asked where a device is first needed, not on launch: see the add-device screen. */
export async function requestCorePermissions(): Promise<boolean> {
  const service = await requestPermissions("service");
  const scan = await requestPermissions("classicDiscovery");
  return service && scan;
}

/** For the scan banner on Devices. */
export function useBlePermission() {
  const [granted, setGranted] = useState<boolean | null>(null);
  /** Asked, still refused. Android may no longer show the prompt, so offer app info instead. */
  const [refused, setRefused] = useState(false);
  const refresh = () => {
    hasBlePermission().then(setGranted, () => setGranted(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, refresh only reads setState
  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, []);
  const request = async () => {
    const allowed = await requestCorePermissions().catch(() => false);
    setRefused(!allowed && !(await hasBlePermission().catch(() => false)));
    refresh();
  };
  return { granted, refused, request };
}

export interface PermissionHealth {
  nearbyDevices: boolean;
  postNotifications: boolean;
  notificationAccess: boolean;
  batteryExempt: boolean;
  calls: boolean;
  sms: boolean;
  serviceRunning: boolean;
}

/** Me > permissions health check. */
export async function readPermissionHealth(): Promise<PermissionHealth> {
  const [nearbyDevices, postNotifications, calls, sms] = await Promise.all([
    hasBlePermission(),
    allGranted(["android.permission.POST_NOTIFICATIONS"]),
    allGranted(PERMISSION_GROUPS.calls),
    allGranted(PERMISSION_GROUPS.sms),
  ]);
  return {
    nearbyDevices,
    postNotifications,
    calls,
    sms,
    notificationAccess: notifications.isListenerEnabled(),
    batteryExempt: battery.isIgnoringOptimizations(),
    serviceRunning: foregroundService.isRunning(),
  };
}
