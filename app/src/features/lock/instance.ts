/** The one lock controller, wired to the platform. Importing this fills the store. */

import * as LocalAuthentication from "expo-local-authentication";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { appLock } from "../../../modules/qcy-native";
import { confirm } from "../../components/overlays";
import { haptic } from "../../lib/haptics";
import { useLockStore } from "../../store/lock";
import { createLockController } from "./controller";
import { initialLock, type StoredLock } from "./lockTiming";

function readStored(): StoredLock | null {
  try {
    return appLock.getStored();
  } catch {
    return null;
  }
}

function readClock(): number | null {
  try {
    return appLock.elapsedRealtime();
  } catch {
    return null;
  }
}

useLockStore.setState(initialLock(readStored()));

export const lockController = createLockController({
  clock: readClock,
  isActive: () => AppState.currentState === "active",
  enrolledLevel: () => LocalAuthentication.getEnrolledLevelAsync(),
  // Biometrics first, and the phone's screen lock when they fail or are gone. Setting
  // `disableDeviceFallback` would remove that, and the `cancelLabel` has no effect without it.
  authenticate: (promptMessage) =>
    LocalAuthentication.authenticateAsync({ promptMessage, requireConfirmation: false }),
  cancelAuth: () => LocalAuthentication.cancelAuthenticate(),
  save: (enabled, lockAfter) => appLock.save(enabled, lockAfter),
  noticeTurnedOff: () =>
    void confirm({
      title: "App lock turned off",
      message: "This phone no longer has a screen lock, so QCY could not ask for one.",
      confirmLabel: "OK",
      acknowledge: true,
    }),
  unlocked: () => haptic.success(),
});

AppState.addEventListener("change", lockController.onAppState);

/** Null until known. Follows the phone: the user may be back from setting a screen lock. */
export function useHasScreenLock(): boolean | null {
  const [known, setKnown] = useState<boolean | null>(null);
  useEffect(() => {
    const read = () => {
      LocalAuthentication.getEnrolledLevelAsync()
        .then((level) => setKnown(level !== LocalAuthentication.SecurityLevel.NONE))
        .catch(() => setKnown(null));
    };
    read();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
    });
    return () => subscription.remove();
  }, []);
  return known;
}
