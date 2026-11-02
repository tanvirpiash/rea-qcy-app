import { create } from "zustand";
import { persist } from "zustand/middleware";

import { settingsTableStorage } from "./persist";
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
