/** Health preferences kept locally: the active time goal and the once-only goal flags. */

import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { GoalFlags } from "@/health";
import { resetsWithDatabase, settingsTableStorage } from "@/store/persist";

export interface HealthPrefs {
  /** Goals already celebrated. */
  goalFlags: GoalFlags;
  /** Active time ring. Not sent to the watch, which has no such goal. */
  activeMinutesGoal: number;
}

const DEFAULTS: HealthPrefs = {
  goalFlags: { steps: false, calories: false, distance: false },
  activeMinutesGoal: 30,
};

export const useHealthPrefs = create<
  HealthPrefs & { update(changes: Partial<HealthPrefs>): void }
>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      update: (changes) => set(changes),
    }),
    { name: "health-prefs", storage: settingsTableStorage },
  ),
);

resetsWithDatabase(useHealthPrefs);
