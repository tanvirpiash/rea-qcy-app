/** The app's DeviceManager, built from the real native module, BLE and database. */

import {
  addQcyListener,
  budsReady,
  calls,
  classicBluetooth,
  findPhone,
  foregroundService,
  media,
  notifications,
  sms,
} from "../../modules/qcy-native";
import { onlineManager } from "@tanstack/react-query";
import notificationApps from "../data/notification_apps.json";
import { attachWireLogStore, getBleCentral, wireLog } from "../ble";
import { fetchControlPanel, fetchWeather, toWatchWeather, wireQueryRuntime } from "../cloud";
import { getRepos, replaceDatabase } from "../db";
import type { ResetResult } from "../db/reset";
import { deviceLocalTime } from "../db/repositories/health";
import { tArray } from "../strings";
import {
  settingsImpact,
  storesHydrated,
  useDeviceStore,
  useProfileStore,
  useSettingsStore,
} from "../store";
import { DeviceManager } from "./DeviceManager";
import type { NativeBridge } from "./nativeBridge";

export { AlreadyBoundError, DeviceManager } from "./DeviceManager";

const native: NativeBridge = {
  foregroundService,
  budsReady,
  notifications,
  calls,
  sms,
  media,
  classicBluetooth,
  findPhone,
  addListener: (event, listener) => addQcyListener(event, listener),
};

/** Null with no place chosen: the watch then simply gets no weather. */
async function watchWeather(fahrenheit: boolean, force: boolean) {
  const place = useSettingsStore.getState().weatherPlace;
  if (!place) return null;
  const bean = await fetchWeather(place.latitude, place.longitude, force);
  if (!bean) return null;
  const weather = toWatchWeather(bean, { fahrenheit, now: Math.floor(Date.now() / 1000) });
  return weather && { ...weather, today: { ...weather.today, city: place.name } };
}

/** Loaded on use: the cycle code reaches the watch through this module. */
const flushCycle = async () => {
  const cycleSync = await import("../features/health/cycleSync");
  await cycleSync.flushCycle();
};

/** First-run data. Keeps the user's changes on later runs. */
async function seed() {
  const repos = await getRepos();
  const apps = notificationApps.apps
    .filter((app) => !app.appPackage.startsWith("default."))
    .map((app) => ({
      package: app.appPackage,
      name: app.appName,
      appType: (app as { appType?: number }).appType ?? 4,
      enabled: app.isNotify,
    }));
  await repos.notificationApps.seed(apps);
  await repos.quickReplies.seedIfEmpty(tArray("quick_reply"));
  return repos;
}

let manager: Promise<DeviceManager> | null = null;

async function create(): Promise<DeviceManager> {
  wireQueryRuntime();
  const [repos] = await Promise.all([seed(), storesHydrated()]);
  const created = new DeviceManager({
    central: getBleCentral(),
    wireLog,
    repos,
    native,
    settings: () => useSettingsStore.getState(),
    updateSettings: (changes) => useSettingsStore.getState().update(changes),
    profile: () => useProfileStore.getState(),
    weather: watchWeather,
    budsPanel: fetchControlPanel,
    // Loaded on first use: those controls import this module, and a boot start may never need them.
    setAnc: (composite) => {
      import("../features/buds/controls")
        .then(({ setAnc }) => setAnc(composite))
        .catch(() => undefined);
    },
    flushCycle,
    calendarOf: (epochSeconds) => deviceLocalTime(epochSeconds).calendar,
  });
  // Screens only touch the stores: this is what reaches the watch.
  useSettingsStore.subscribe((settings, previous) => {
    const impact = settingsImpact(settings, previous);
    if (impact.watch) created.requestReconcile();
    if (impact.notificationFilter) created.applyNotificationFilter().catch(() => undefined);
    if (impact.weatherPlace) void created.pushWeather(true);
    if (impact.budsReady) created.requestReadyMonitorUpdate();
    if (settings.stepTask !== previous.stepTask) created.refreshStatus();
  });
  onlineManager.subscribe((online) => {
    if (online) created.retryWeather();
  });
  useProfileStore.subscribe((profile, previous) => {
    created.requestReconcile();
    // The gender decides whether a cycle reaches the watch at all.
    if (profile.gender !== previous.gender) flushCycle().catch(() => undefined);
  });
  return created;
}

/** The singleton. Built on first use, after the database and settings are ready. */
export function getDeviceManager(): Promise<DeviceManager> {
  manager ??= create().catch((error: unknown) => {
    manager = null;
    throw error;
  });
  return manager;
}

/** Idempotent start, see DeviceManager.start. */
export async function startDevices(): Promise<void> {
  await (await getDeviceManager()).start();
}

export type AppReset =
  | Exclude<ResetResult, { status: "done" }>
  /** `restart`: nothing was running, so the normal start can simply run again. */
  | (Extract<ResetResult, { status: "done" }> & { restart: boolean });

/**
 * Deletes and recreates the database. Only ever called from the Reset app data confirmation. A
 * sync is refused, as for Delete all health history: its rows would land in the new database.
 */
export async function resetAppData(): Promise<AppReset> {
  const { syncing, loaded, watch, buds } = useDeviceStore.getState();
  if (syncing) return { status: "busy" };
  const result = await replaceDatabase(
    [watch.bound, buds.bound].filter((device) => device !== null),
  );
  if (result.status !== "done") return result;
  await attachWireLogStore();
  // A manager that is up does not seed again, and its notification list would stay empty.
  await seed().catch((error: unknown) => console.warn("Could not seed after a reset", error));
  return { ...result, restart: !loaded };
}
