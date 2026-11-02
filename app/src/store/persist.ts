/** Zustand persistence on the SQLite settings table, so all local state lives in one database. */

import { getRepos, onDatabaseReplaced } from "../db";
import type { DeviceKind } from "../db/repositories/devices";
import { type Resettable, resetStore } from "./hydration";
import { createTableStorage } from "./tableStorage";

// `any`: one storage serves every store, and `persist` is invariant in the state type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const settingsTableStorage = createTableStorage<any>(
  async () => (await getRepos()).settings,
);

const resets = new Set<(kept: readonly DeviceKind[]) => void>();

onDatabaseReplaced((kept) => {
  for (const reset of resets) reset(kept);
});

/**
 * A store on this table mirrors it in memory, so without this a reset would be undone by the next
 * change, which saves the whole old state. Called once for each store, beside its definition.
 */
export function resetsWithDatabase<S>(
  store: Resettable<S>,
  keep?: (state: S, kept: readonly DeviceKind[]) => Partial<S>,
): void {
  resets.add((kept) => resetStore(store, keep && ((state) => keep(state, kept))));
}
