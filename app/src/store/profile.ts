/** The user's profile. Local only, there is no account. */

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { ensureHydrated } from "./hydration";
import { resetsWithDatabase, settingsTableStorage } from "./persist";
import { useSettingsStore } from "./settings";
import { DEFAULT_PROFILE, sanitizeProfile, type UserProfileState } from "./profileModel";

export * from "./profileModel";

interface ProfileActions {
  update(changes: Partial<UserProfileState>): void;
}

export const useProfileStore = create<UserProfileState & ProfileActions>()(
  persist(
    (set) => ({
      ...DEFAULT_PROFILE,
      update: (changes) => set(changes),
    }),
    {
      name: "profile",
      storage: settingsTableStorage,
      merge: (stored, current) => ({ ...current, ...sanitizeProfile(stored) }),
    },
  ),
);

resetsWithDatabase(useProfileStore);

/** Work that reads the settings or the profile must not start on the defaults. */
export const storesHydrated = async (): Promise<void> => {
  await Promise.all([ensureHydrated(useSettingsStore), ensureHydrated(useProfileStore)]);
};
