/** Plain words for a failed bind. Pure, so the mapping is tested. */

import { WatchBindError } from "../../protocols/watch/errors";

export function bindErrorText(error: unknown): string {
  if (!(error instanceof WatchBindError)) {
    return "Could not connect. Keep the device close and try again.";
  }
  switch (error.reason) {
    case "cancelled-on-watch":
      return "Pairing was declined on the watch.";
    case "confirm-timeout":
      return "The watch was not confirmed in time. Try again and tap the tick on the watch.";
    case "pairing-no-response":
      return "The watch did not answer. Close the QCY app, then try again.";
    case "no-restart-after-account-change":
      return "The watch did not restart as expected. Restart it, then try again.";
    case "gatt-setup-failed":
      return "The watch connected but could not be set up. Try again.";
  }
}
