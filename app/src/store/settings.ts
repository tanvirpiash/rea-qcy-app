import { create } from "zustand";
import { persist } from "zustand/middleware";

import { resetsWithDatabase, settingsTableStorage } from "./persist";
import { type AppSettings, DEFAULT_SETTINGS, sanitizeSettings } from "./settingsModel";

export * from "./settingsModel";

interface SettingsActions {
  update(changes: Partial<AppSettings>): void;
}

export const useSettingsStore = create<AppSettings & SettingsActions>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      update: (changes) => set(changes),
    }),
    {
      name: "settings",
      storage: settingsTableStorage,
      merge: (stored, current) => ({ ...current, ...sanitizeSettings(stored) }),
    },
  ),
);

// A watch that stays bound must keep seeing this phone as the same user.
resetsWithDatabase(useSettingsStore, (state, kept) =>
  kept.includes("watch")
    ? { watchUserId: state.watchUserId, watchClassicMac: state.watchClassicMac }
    : {},
);
