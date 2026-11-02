/**
 * Zustand persistence on the settings table. Pure of the database, so its rules are tested.
 *
 * - A row that is not valid JSON reads as nothing stored. It can never heal, and a store that
 *   cannot hydrate holds back the device manager.
 * - Nothing is written before the first good read: `persist` saves the whole state, so a write then
 *   would replace the saved values with defaults.
 * - A failed write is logged. The value stays in memory and the next change saves it.
 */

import type { PersistStorage, StorageValue } from "zustand/middleware";

export interface TableRepo {
  getString(key: string): Promise<string | null>;
  setString(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const keyOf = (name: string) => `store.${name}`;

export function createTableStorage<S>(
  repo: () => Promise<TableRepo>,
  warn: (message: string, detail?: unknown) => void = console.warn,
): PersistStorage<S> {
  const read = new Set<string>();
  return {
    getItem: async (name) => {
      const text = await (await repo()).getString(keyOf(name));
      read.add(name);
      if (text === null) return null;
      try {
        return JSON.parse(text) as StorageValue<S>;
      } catch (error) {
        warn(`Saved ${name} is damaged, using defaults`, error);
        return null;
      }
    },
    setItem: async (name, value) => {
      if (!read.has(name)) {
        warn(`Skipped saving ${name}: it has not been read yet`);
        return;
      }
      try {
        await (await repo()).setString(keyOf(name), JSON.stringify(value));
      } catch (error) {
        warn(`Could not save ${name}`, error);
      }
    },
    removeItem: async (name) => {
      await (await repo()).remove(keyOf(name));
    },
  };
}
