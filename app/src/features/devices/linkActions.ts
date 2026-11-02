/** What the connection states offer the user to press. */

import { classicBluetooth } from "../../../modules/qcy-native";
import { toast } from "../../components/overlays";
import { getDeviceManager, startDevices } from "../../devices";
import type { DeviceKind } from "../../db/repositories/devices";
import { useDeviceStore } from "../../store";

export function openBluetoothSettings(): void {
  void Promise.resolve()
    .then(() => classicBluetooth.openSettings())
    .catch(() => toast("Open Bluetooth from your phone's settings"));
}

export function reconnectDevice(kind: DeviceKind): void {
  getDeviceManager()
    .then((manager) => manager.reconnect(kind))
    .catch(() => toast("Could not start reconnecting. Try again."));
}

/** First start and every retry. `loaded` alone cannot tell slow from failed. */
export function startApp(): void {
  useDeviceStore.setState({ startFailed: false });
  startDevices().catch((error: unknown) => {
    console.warn("Device start failed", error);
    useDeviceStore.setState({ startFailed: true });
  });
}
