/**
 * Live data for screens. `undefined` means the read for the current key has not finished: on first
 * load and whenever the key changes. It is never the previous key's data, so a screen shows its
 * loading state then, not "No data". A failed read with nothing to show throws during render, so
 * the route's ErrorBoundary shows the error and its retry re-reads, instead of a skeleton that
 * never ends. A failed refresh keeps the data already on screen.
 */

import { useEffect, useEffectEvent, useState } from "react";

import { changes, getRepos, type Repositories } from "./index";
import { type LoadedResult, resultFor, startLiveQuery } from "./live";

export class LocalReadError extends Error {
  constructor(cause: unknown) {
    super("Could not read your data from this phone.", { cause });
    this.name = "LocalReadError";
  }
}

/** `key` identifies the arguments of `read`. A change re-reads. */
export function useLiveQuery<T>(
  tables: readonly string[],
  key: string,
  read: (repos: Repositories) => Promise<T>,
): T | undefined {
  const [loaded, setLoaded] = useState<LoadedResult<T> | null>(null);
  const [failure, setFailure] = useState<{ key: string; error: unknown } | null>(null);
  const tableKey = tables.join();
  // `read` is rebuilt every render, `key` is what identifies it: it must never restart the query.
  const readLatest = useEffectEvent(read);
  useEffect(() => {
    return startLiveQuery({
      tables: tableKey.split(","),
      subscribe: changes.subscribe,
      read: async () => readLatest(await getRepos()),
      onData: (value) => {
        setLoaded({ key, value });
        setFailure(null);
      },
      onError: (error) => {
        console.warn(`Live query ${tableKey} failed`, error);
        setFailure({ key, error });
      },
    });
  }, [tableKey, key]);
  if (failure?.key === key && loaded?.key !== key) throw new LocalReadError(failure.error);
  return resultFor(loaded, key);
}

export const useSteps = (from: string, to: string) =>
  useLiveQuery(["step_samples"], `${from}-${to}`, (r) => r.health.steps(from, to));

const hoursAgo = (hours: number) => Math.floor(Date.now() / 1000) - hours * 3600;

/** Trend tiles. Read on the primary key, so a small window stays cheap as history grows. */
export const useRecentHeartRates = (hours: number) =>
  useLiveQuery(["heart_rate_samples"], `recent-${hours}`, (r) =>
    r.health.heartRatesSince(hoursAgo(hours)),
  );

export const useRecentOxygen = (hours: number) =>
  useLiveQuery(["oxygen_samples"], `recent-${hours}`, (r) => r.health.oxygenSince(hoursAgo(hours)));

export const useRecentStress = (hours: number) =>
  useLiveQuery(["stress_samples"], `recent-${hours}`, (r) => r.health.stressSince(hoursAgo(hours)));

export const useDailyTotal = (calendar: string) =>
  useLiveQuery(["daily_totals"], calendar, (r) => r.health.dailyTotal(calendar));

export const useSleep = (from: string, to: string, includeNaps = false) =>
  useLiveQuery(["sleep_sessions", "sleep_stages"], `${from}-${to}-${includeNaps}`, (r) =>
    r.health.sleep(from, to, { includeNaps }),
  );

export const useLatestVitals = () =>
  useLiveQuery(["heart_rate_samples", "oxygen_samples", "stress_samples"], "", async (r) => ({
    heartRate: await r.health.latestHeartRate(),
    oxygen: await r.health.latestOxygen(),
    stress: await r.health.latestStress(),
  }));

export const useAlarms = () => useLiveQuery(["alarms"], "", (r) => r.alarms.list());

export const useContacts = (list: "favorite" | "emergency") =>
  useLiveQuery(["contacts"], list, (r) => r.contacts.list(list));

export const useNotificationApps = () =>
  useLiveQuery(["notification_apps"], "", (r) => r.notificationApps.list());

export const useQuickReplies = () =>
  useLiveQuery(["quick_replies"], "", (r) => r.quickReplies.list());

export const useMenstrualCycle = () =>
  useLiveQuery(["menstrual_cycle"], "", (r) => r.menstrual.get());

export const useWeightRecords = (from: string, to: string) =>
  useLiveQuery(["weight_records"], `${from}-${to}`, (r) => r.weight.list(from, to));

export const useCustomDials = () => useLiveQuery(["custom_dials"], "", (r) => r.customDials.list());
