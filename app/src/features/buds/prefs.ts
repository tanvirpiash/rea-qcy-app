/** Saved EQ curves, on this phone only. Same SQLite-backed persistence as the settings store. */

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { resetsWithDatabase, settingsTableStorage } from "@/store/persist";

import type { SavedEqPreset } from "./eqMath";

interface BudsPrefs {
  savedEq: SavedEqPreset[];
  /** The last custom curve, so Custom reopens where it was left. */
  lastCustomGains: number[] | null;
  saveEq(preset: SavedEqPreset): void;
  deleteEq(id: string): void;
  setLastCustom(gains: number[]): void;
}

export const useBudsPrefs = create<BudsPrefs>()(
  persist(
    (set) => ({
      savedEq: [],
      lastCustomGains: null,
      saveEq: (preset) => set((state) => ({ savedEq: [...state.savedEq, preset] })),
      deleteEq: (id) =>
        set((state) => ({ savedEq: state.savedEq.filter((preset) => preset.id !== id) })),
      setLastCustom: (gains) => set({ lastCustomGains: gains }),
    }),
    { name: "buds-prefs", storage: settingsTableStorage },
  ),
);

resetsWithDatabase(useBudsPrefs);
