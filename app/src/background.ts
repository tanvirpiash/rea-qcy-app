import { startDevices } from "./devices";
import { retryUntilDone } from "./devices/supervisor";

let restoring: Promise<void> | null = null;

/**
 * Runs on every foreground service start, including after boot, in the app's only JS runtime. It
 * must be safe to call while devices are already connected: `start` is idempotent. Retries by
 * itself, since a boot start has no screen to offer one. Open screens retry through `startApp`.
 */
export function restoreDeviceConnections(): Promise<void> {
  restoring ??= retryUntilDone(startDevices, {
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onFailure: (error) => console.warn("Background device start failed", error),
  }).finally(() => {
    restoring = null;
  });
  return restoring;
}
