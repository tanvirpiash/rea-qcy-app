/** How a screen runs one command on the watch. Pure of the app, so its rules are tested. */

import type { WatchClient } from "../../protocols/watch";
import { WatchDisconnectedError, WatchTimeoutError } from "../../protocols/watch/errors";
import { withTimeout } from "../../lib/withTimeout";

export const DISCONNECTED_TEXT = "Connect your watch first";

/** Past any client timeout, even a full contact list. Catches what never settles. */
export const COMMAND_DEADLINE_MS = 60_000;

/**
 * Never rejects and never hangs, so a screen can tie a busy flag to it. Resolves null on failure,
 * having said why.
 */
export async function runOnWatch<T>(
  getClient: () => Promise<WatchClient | null>,
  failure: string,
  work: (client: WatchClient) => Promise<T>,
  say: (text: string) => void,
  deadlineMs = COMMAND_DEADLINE_MS,
): Promise<T | null> {
  const late = () => new WatchTimeoutError(failure);
  try {
    const client = await withTimeout(getClient(), deadlineMs, late);
    if (!client) {
      say(DISCONNECTED_TEXT);
      return null;
    }
    return await withTimeout(work(client), deadlineMs, late);
  } catch (error) {
    if (error instanceof WatchDisconnectedError) say(DISCONNECTED_TEXT);
    else if (error instanceof WatchTimeoutError) say(`${failure}: the watch did not answer`);
    else say(failure);
    return null;
  }
}
