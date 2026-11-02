/** Small helpers every watch screen shares. Commands go to the client, settings to the store. */

import { toast } from "../../components/overlays";
import { getDeviceManager } from "../../devices";
import { DeadlineError, withTimeout } from "../../lib/withTimeout";
import type { WatchClient } from "../../protocols/watch";
import { useDeviceStore } from "../../store/device";
import { DISCONNECTED_TEXT, runOnWatch } from "./watchCommand";

export { DISCONNECTED_TEXT };

export const useWatchOnline = () => useDeviceStore((s) => s.watch.phase === "connected");

/** Verified: reconcile sends whatever differs at the next session, also after a restart. */
export const CHANGES_WAIT = "Changes are saved here and reach the watch when it reconnects.";

/** Runs a command, and says why when the watch cannot take it. Resolves null on failure. */
export const withWatch = <T>(
  failure: string,
  work: (client: WatchClient) => Promise<T>,
): Promise<T | null> =>
  runOnWatch(async () => (await getDeviceManager()).watch, failure, work, toast);

const PULL_DEADLINE_MS = 120_000;

/**
 * For pull to refresh. A first sync can outlast the spinner: past the deadline the spinner stops
 * and the sync carries on, with its progress on the status strip. Rejects if it fails.
 */
export async function pullSync(): Promise<void> {
  const sync = getDeviceManager().then((manager) => manager.syncNow());
  await withTimeout(sync, PULL_DEADLINE_MS).catch((error: unknown) => {
    if (!(error instanceof DeadlineError)) throw error;
  });
}
