/** Saves the cycle locally, then reaches the watch now or on its next connection. */

import { getRepos } from "@/db";
import type { MenstrualCycleRow } from "@/db/repositories/personal";
import { getDeviceManager } from "@/devices";
import { withTimeout } from "@/lib/withTimeout";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { ensureHydrated } from "@/store/hydration";
import { resetsWithDatabase, settingsTableStorage } from "@/store/persist";
import { useProfileStore } from "@/store/profile";

import { cycleAvailable, localMidnightSeconds } from "./model/cycle";

const PUSH_DEADLINE_MS = 30_000;

const usePending = create<{ pending: boolean }>()(
  persist((): { pending: boolean } => ({ pending: false }), {
    name: "cycle-sync",
    storage: settingsTableStorage,
  }),
);

resetsWithDatabase(usePending);

/** True when the watch took it. Nothing reaches the watch unless the profile has cycle tracking. */
export async function pushCycle(cycle: MenstrualCycleRow): Promise<boolean> {
  if (!cycleAvailable(useProfileStore.getState().gender)) return false;
  // The save already happened: a screen waiting here must get its answer whatever the watch does.
  const send = async () => {
    const client = (await getDeviceManager()).watch;
    if (!client) return false;
    await client.setMenstrual(
      localMidnightSeconds(cycle.startCalendar),
      cycle.periodDays,
      cycle.cycleDays,
      cycle.reminder,
    );
    usePending.setState({ pending: false });
    return true;
  };
  return withTimeout(send(), PUSH_DEADLINE_MS).catch(() => false);
}

export async function saveCycle(cycle: MenstrualCycleRow): Promise<boolean> {
  await (await getRepos()).menstrual.save(cycle);
  usePending.setState({ pending: true });
  return pushCycle(cycle);
}

/** Call when the watch connects or the profile changes. Anything held back stays pending. */
export async function flushCycle(): Promise<void> {
  // On a reconnect with no screen open, nothing else has read these yet.
  await Promise.all([ensureHydrated(usePending), ensureHydrated(useProfileStore)]);
  if (!cycleAvailable(useProfileStore.getState().gender)) return;
  if (!usePending.getState().pending) return;
  const cycle = await (await getRepos()).menstrual.get();
  if (cycle) await pushCycle(cycle);
}
