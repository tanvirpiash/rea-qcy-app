import { startDevices } from "./devices";

/**
 * Runs on every foreground service start, including after boot, in the app's only JS runtime. It
 * must be safe to call while devices are already connected: `start` is idempotent.
 */
export async function restoreDeviceConnections(): Promise<void> {
  await startDevices();
}
