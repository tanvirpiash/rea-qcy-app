/**
 * Reset app data, from the press to what the owner is told. It starts only from the button on a
 * failure screen, and does nothing without a yes on the confirm sheet.
 */

import type { AppReset } from "../../devices";

/** Names everything the database holds. The app lock and cached weather live elsewhere and stay. */
export const RESET_CONFIRM = {
  title: "Reset app data?",
  message:
    "This deletes everything stored in the app on this phone, for good: health history, profile, goals and settings, alarms, contacts, notification choices, quick replies, weight records, the cycle record, photo faces, saved EQ presets and the debug log. Your watch and buds stay added if their records can still be read. If not, you add them again.",
  confirmLabel: "Reset app data",
  destructive: true,
} as const;

export interface ResetFlow {
  confirm(request: typeof RESET_CONFIRM): Promise<boolean>;
  reset(): Promise<AppReset>;
  restart(): void;
  toast(text: string): void;
  /** Something to read, with one button. */
  tell(title: string, message: string): Promise<unknown>;
}

const devicesNote = (kept: readonly string[]): string =>
  kept.length === 0 ? "Add your devices again." : "";

/** True once the data is gone. */
export async function runAppReset(flow: ResetFlow): Promise<boolean> {
  if (!(await flow.confirm(RESET_CONFIRM))) return false;
  const result = await flow.reset();
  if (result.status === "busy") {
    flow.toast("Could not reset app data while it is saving. Try again.");
    return false;
  }
  if (result.status === "failed") {
    console.warn("App data reset failed", result.error);
    flow.toast("Could not reset app data");
    return false;
  }
  const note = devicesNote(result.kept);
  if (result.restart) {
    flow.restart();
    flow.toast(`App data reset. ${note}`.trim());
  } else {
    await flow.tell("App data reset", `Close QCY and open it again to finish. ${note}`.trim());
  }
  return true;
}
