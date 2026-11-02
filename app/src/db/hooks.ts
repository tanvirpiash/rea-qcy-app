/**
 * Live data for screens. `undefined` means the first read has not finished, which is a brief
 * moment on a local database, not a loading state to design around. A failed read with nothing to
 * show throws during render, so the route's ErrorBoundary shows the error and its retry re-reads,
 * instead of a skeleton that never ends. A failed refresh keeps the data already on screen.
 */

import { addDatabaseChangeListener } from "expo-sqlite";
import { useEffect, useState } from "react";

import { getRepos, type Repositories } from "./index";
import { startLiveQuery, type SubscribeTables } from "./live";

const subscribe: SubscribeTables = (listener) =>
  addDatabaseChangeListener((event) => listener(event.tableName));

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
  const [data, setData] = useState<T>();
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; error: unknown } | null>(null);
  const tableKey = tables.join();
  // `read` is rebuilt every render, `key` is what identifies it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    return startLiveQuery({
      tables,
      subscribe,
      read: async () => read(await getRepos()),
      onData: (value) => {
        setData(() => value);
        setLoadedKey(key);
        setFailure(null);
      },
      onError: (error) => {
        console.warn(`Live query ${tableKey} failed`, error);
        setFailure({ key, error });
      },
    });
  }, [tableKey, key]);
  if (failure?.key === key && loadedKey !== key) throw new LocalReadError(failure.error);
  return data;
}

export const useHeartRates = (from: string, to: string) =>
  useLiveQuery(["heart_rate_samples"], `${from}-${to}`, (r) => r.health.heartRates(from, to));

export const useOxygen = (from: string, to: string) =>
  useLiveQuery(["oxygen_samples"], `${from}-${to}`, (r) => r.health.oxygen(from, to));

export const useStress = (from: string, to: string) =>
  useLiveQuery(["stress_samples"], `${from}-${to}`, (r) => r.health.stress(from, to));

export const useSteps = (from: string, to: string) =>
  useLiveQuery(["step_samples"], `${from}-${to}`, (r) => r.health.steps(from, to));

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
