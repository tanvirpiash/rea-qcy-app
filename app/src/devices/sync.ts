/** Pulls history from the watch into SQLite. Each kind commits on its own, so a drop keeps the rest. */

import type { DailyTotal, Repositories, SleepSessionRow } from "../db/repositories";
import type { MotionSummary, WatchClient } from "../protocols/watch";

export interface SyncDeps {
  repos: Pick<Repositories, "devices" | "health">;
  now(): number;
  calendarOf(epochSeconds: number): string;
}

const toTotal = (summary: MotionSummary, calendar: string): DailyTotal => ({
  calendar,
  steps: summary.steps,
  calories: summary.calories,
  distanceM: summary.distance,
});

export async function syncWatchHistory(
  client: WatchClient,
  deps: SyncDeps,
): Promise<MotionSummary> {
  const { repos, now, calendarOf } = deps;
  const summary = await client.getMotionSummaryData();
  await repos.health.saveDailyTotal(toTotal(summary, calendarOf(now())), now());

  const cursors = await repos.devices.cursors();

  const fitness = await client.syncFitness(cursors.fitness, { force: true });
  if (fitness) {
    await repos.health.saveSteps(fitness.steps);
    await repos.health.saveHeartRates(fitness.heartRates);
    await repos.health.saveOxygen(fitness.oxygen);
    if (fitness.nextCursor !== null) await repos.devices.setCursor("fitness", fitness.nextCursor);
  }

  const sleep = await client.syncSleep(cursors.sleep);
  await repos.health.saveSleep(sleep.sessions as SleepSessionRow[]);
  await repos.devices.setCursor("sleep", sleep.nextCursor);

  const stress = await client.syncStress(cursors.stress);
  await repos.health.saveStress(
    stress.samples.map((s) => ({ time: s.timestamp, value: s.stress })),
  );
  await repos.devices.setCursor("stress", stress.nextCursor);
  return summary;
}
