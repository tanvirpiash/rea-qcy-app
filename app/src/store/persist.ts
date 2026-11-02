/** Zustand persistence on the SQLite settings table, so all local state lives in one database. */

import { getRepos } from "../db";
import { createTableStorage } from "./tableStorage";

// `any`: one storage serves every store, and `persist` is invariant in the state type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const settingsTableStorage = createTableStorage<any>(
  async () => (await getRepos()).settings,
);
