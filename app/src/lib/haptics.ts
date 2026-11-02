/** Haptics on switches, mode changes and completed actions. Never throws. */

import * as Haptics from "expo-haptics";

const quiet = (work: Promise<void>) => void work.catch(() => {});

export const haptic = {
  /** Switch, chip, segment, scrub step. */
  select: () => quiet(Haptics.selectionAsync()),
  /** A completed action. */
  success: () => quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () => quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
};
