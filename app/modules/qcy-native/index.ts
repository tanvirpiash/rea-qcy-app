import { NativeModule, requireNativeModule } from "expo";
import { AppRegistry, Linking, PermissionsAndroid } from "react-native";
import type { Permission } from "react-native";

import type {
  AdapterState,
  BackgroundHandler,
  BondState,
  ClassicDevice,
  CreateBondResult,
  DeviceStatus,
  HiddenCallResult,
  InstalledApp,
  MediaCommand,
  MediaSession,
  NotificationFilter,
  ProfileCallResult,
  ProfileStates,
  QcyEvents,
  StoredAppLock,
  VolumeState,
} from "./types";

export type * from "./types";

declare class QcyNativeModule extends NativeModule<QcyEvents> {
  startForegroundService(statusJson: string): Promise<void>;
  stopForegroundService(): Promise<void>;
  isForegroundServiceRunning(): boolean;
  setForegroundStatus(statusJson: string): Promise<void>;
  getForegroundStatus(): string | null;
  setBoundDevice(address: string | null): Promise<void>;
  setAutoStartEnabled(enabled: boolean): Promise<void>;
  getAutoStartConfig(): { enabled: boolean; boundDevice: string | null };
  holdWakeLock(durationMs: number): Promise<void>;
  configureBudsReady(
    enabled: boolean,
    address: string | null,
    classicMac: string | null,
  ): Promise<void>;
  setBudsLinkUp(up: boolean): void;
  getBudsAdvertLog(): Promise<string[]>;
  setAppNightMode(mode: AppearanceChoice): Promise<void>;
  releaseWakeLock(): Promise<void>;
  setPeriodicWake(intervalMs: number | null): Promise<void>;

  getAppLock(): StoredAppLock;
  setAppLock(enabled: boolean, lockAfter: string): Promise<void>;
  elapsedRealtime(): number;

  isNotificationListenerEnabled(): boolean;
  openAppDetailsSettings(): Promise<void>;
  rebindNotificationListener(): Promise<void>;
  setNotificationFilter(enabled: boolean, packages: string[], allowOthers: boolean): Promise<void>;
  getInstalledApps(): Promise<InstalledApp[]>;
  getAppIcon(packageName: string, sizePx: number): Promise<string | null>;

  endCall(): Promise<boolean>;
  answerCall(): Promise<void>;

  sendSms(number: string, text: string): Promise<void>;

  getMediaSession(): MediaSession | null;
  mediaCommand(command: MediaCommand): Promise<void>;
  getVolume(): VolumeState;
  setVolume(volume: number): Promise<void>;

  getAdapterState(): AdapterState;
  getBondedDevices(): Promise<ClassicDevice[]>;
  getBondState(address: string): Promise<BondState>;
  createBond(address: string): Promise<CreateBondResult>;
  removeBond(address: string): Promise<HiddenCallResult>;
  connectProfiles(address: string): Promise<ProfileCallResult>;
  disconnectProfiles(address: string): Promise<ProfileCallResult>;
  getProfileStates(address: string): Promise<ProfileStates>;
  startClassicDiscovery(): Promise<boolean>;
  cancelClassicDiscovery(): Promise<boolean>;

  isIgnoringBatteryOptimizations(): boolean;
  requestIgnoreBatteryOptimizations(): Promise<void>;
  /** False when the phone has no Battery optimization list. */
  openBatteryOptimizationList(): Promise<boolean>;

  isMediaPlaying(): boolean;
  startFindPhone(timeoutMs: number): Promise<void>;
  stopFindPhone(): Promise<void>;
  isFindPhoneRinging(): boolean;
  hasBudsAudioRoute(): boolean;
  startFindBudsTone(way: string, addresses: string[], timeoutMs: number): Promise<boolean>;
  stopFindBudsTone(): Promise<void>;
}

const native = requireNativeModule<QcyNativeModule>("QcyNative");

/** Must match QcyForegroundService.HEADLESS_TASK_KEY. */
const BACKGROUND_TASK = "QcyBackground";

let backgroundHandler: BackgroundHandler | null = null;
let endBackgroundTask: (() => void) | null = null;

async function runBackgroundHandler() {
  try {
    await backgroundHandler?.();
  } catch (error) {
    console.error("QCY background handler failed", error);
  }
}

// The task must stay pending while the service runs: RN only fires JS timers with the activity
// paused while a headless task is active.
AppRegistry.registerHeadlessTask(
  BACKGROUND_TASK,
  () => () =>
    new Promise<void>((resolve) => {
      // A service restart: the task it replaced is already over on the native side.
      endBackgroundTask?.();
      endBackgroundTask = resolve;
      void runBackgroundHandler();
    }),
);

native.addListener("serviceState", ({ running }) => {
  // A stop event can arrive after a quick restart. Ending the new task would stop JS timers.
  if (!running && !native.isForegroundServiceRunning()) {
    endBackgroundTask?.();
    endBackgroundTask = null;
  }
});

/**
 * Sets what runs when the service brings JS up, for example restoring the BLE connection after a
 * reboot. Register it in the app entry file, since no route is loaded on a boot start. If the task
 * is already running the handler starts immediately.
 */
export function setBackgroundHandler(handler: BackgroundHandler | null) {
  backgroundHandler = handler;
  if (endBackgroundTask) {
    void runBackgroundHandler();
  }
}

/** Subscribes to a native event. Events fired before the first listener are held for up to 60 s. */
export function addQcyListener<K extends keyof QcyEvents>(event: K, listener: QcyEvents[K]) {
  return native.addListener(event, listener);
}

export const foregroundService = {
  /**
   * Rejects with ERR_PERMISSION without BLUETOOTH_CONNECT, or ERR_FGS_START_NOT_ALLOWED when called
   * from the background without a battery optimisation exemption.
   */
  start: (status: DeviceStatus) => native.startForegroundService(JSON.stringify(status)),
  stop: () => native.stopForegroundService(),
  isRunning: () => native.isForegroundServiceRunning(),
  /** Stored natively, so a boot start can draw it before JS loads. Throttle at the caller. */
  setStatus: (status: DeviceStatus) => native.setForegroundStatus(JSON.stringify(status)),
  /** The last status sent, from an earlier run if need be. Null when there is none. */
  getStatus: (): DeviceStatus | null => {
    const stored = native.getForegroundStatus();
    if (!stored) return null;
    try {
      return JSON.parse(stored) as DeviceStatus;
    } catch {
      return null;
    }
  },
  /** Bluetooth address of the bound device. The boot receiver needs one. */
  setBoundDevice: (address: string | null) => native.setBoundDevice(address),
  setAutoStartEnabled: (enabled: boolean) => native.setAutoStartEnabled(enabled),
  getAutoStartConfig: () => native.getAutoStartConfig(),
  /** Timed partial wake lock for work that must finish with the screen off, such as a sync. */
  holdWakeLock: (durationMs: number) => native.holdWakeLock(durationMs),
  releaseWakeLock: () => native.releaseWakeLock(),
  /**
   * Wakes the phone about this often and sends `periodicTick`, also in Doze, where JS timers stop.
   * Inexact, so Android batches it with other work. Null cancels. Ends with the service.
   */
  setPeriodicWake: (intervalMs: number | null) => native.setPeriodicWake(intervalMs),
};

export const budsReady = {
  /** Stored natively: the scan and its receiver run with the app closed and survive a reboot. */
  configure: (config: { enabled: boolean; address: string | null; classicMac: string | null }) =>
    native.configureBudsReady(config.enabled, config.address, config.classicMac),
  setLinkUp: (up: boolean) => native.setBudsLinkUp(up),
  /** Newest last, `<epoch ms> <rssi> <hex>`. Bytes 2, 4, 8-10 and 17 are unknown. */
  advertLog: () => native.getBudsAdvertLog(),
};

export type AppearanceChoice = "system" | "light" | "dark";

export const appearance = {
  /** Android keeps this per app, so the next launch's splash already matches. */
  setNightMode: (choice: AppearanceChoice) => native.setAppNightMode(choice),
};

export const appLock = {
  /** Synchronous, so the first render already knows. */
  getStored: () => native.getAppLock(),
  /** Rejects when it did not reach disk. Also hides or restores the recent-apps thumbnail. */
  save: (enabled: boolean, lockAfter: string) => native.setAppLock(enabled, lockAfter),
  /** Milliseconds since boot, through deep sleep. Unaffected by changing the clock. */
  elapsedRealtime: () => native.elapsedRealtime(),
  openSecuritySettings: () => Linking.sendIntent("android.settings.SECURITY_SETTINGS"),
};

export const notifications = {
  isListenerEnabled: () => native.isNotificationListenerEnabled(),
  /**
   * If the toggle is greyed out on a sideloaded install, see `RESTRICTED_SETTING_GUIDANCE`.
   */
  openListenerSettings: () =>
    Linking.sendIntent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"),
  /**
   * App info screen. Its overflow menu holds "Allow restricted settings". Native, because
   * `Linking.openSettings` adds NO_HISTORY, which can end the screen while that confirmation runs.
   */
  openAppDetailsSettings: () => native.openAppDetailsSettings(),
  /** Forces a rebind, as the vendor app does when the master switch turns on. */
  rebindListener: () => native.rebindNotificationListener(),
  /** Persisted natively, so it applies before JS loads. */
  setFilter: ({ enabled, packages, allowOthers = false }: NotificationFilter) =>
    native.setNotificationFilter(enabled, packages, allowOthers),
  /** Launchable apps sorted by label. */
  getInstalledApps: () => native.getInstalledApps(),
  /** PNG data URI, or null if the package is gone. */
  getAppIcon: (packageName: string, sizePx = 96) => native.getAppIcon(packageName, sizePx),
};

export const RESTRICTED_SETTING_GUIDANCE =
  "Android blocks notification access and SMS permissions for apps installed from a file. " +
  'Open App info for this app, tap the three-dot menu, choose "Allow restricted settings", ' +
  "confirm, then come back and turn the permission on. The menu item only appears after " +
  "Android has blocked the permission once.";

export const calls = {
  /** Ends the active call or rejects a ringing one. Needs ANSWER_PHONE_CALLS. */
  end: () => native.endCall(),
  /** Needs ANSWER_PHONE_CALLS. */
  answer: () => native.answerCall(),
};

export const sms = {
  /** Resolves once handed to the radio, not when delivered. Needs SEND_SMS. */
  send: (number: string, text: string) => native.sendSms(number, text),
};

export const media = {
  /** Null without listener access or with no active session. */
  getSession: () => native.getMediaSession(),
  /** Works without listener access, unlike `getSession`. */
  isPlaying: () => native.isMediaPlaying(),
  command: (command: MediaCommand) => native.mediaCommand(command),
  getVolume: () => native.getVolume(),
  /** Absolute STREAM_MUSIC index, clamped to `getVolume().max`. */
  setVolume: (volume: number) => native.setVolume(volume),
};

export const classicBluetooth = {
  getAdapterState: () => native.getAdapterState(),
  getBondedDevices: () => native.getBondedDevices(),
  getBondState: (address: string) => native.getBondState(address),
  /** Android shows the pairing dialog. Follow `bondStateChanged` for the outcome. */
  createBond: (address: string) => native.createBond(address),
  removeBond: (address: string) => native.removeBond(address),
  /** Rejects with ERR_NOT_BONDED if the device is not bonded. */
  connectProfiles: (address: string) => native.connectProfiles(address),
  disconnectProfiles: (address: string) => native.disconnectProfiles(address),
  getProfileStates: (address: string) => native.getProfileStates(address),
  /** Results arrive as `classicDeviceFound`. */
  startDiscovery: () => native.startClassicDiscovery(),
  cancelDiscovery: () => native.cancelClassicDiscovery(),
  openSettings: () => Linking.sendIntent("android.settings.BLUETOOTH_SETTINGS"),
};

export const battery = {
  isIgnoringOptimizations: () => native.isIgnoringBatteryOptimizations(),
  requestIgnoreOptimizations: () => native.requestIgnoreBatteryOptimizations(),
  openOptimizationList: () => native.openBatteryOptimizationList(),
};

export const findPhone = {
  /** A timeout of 0 rings until stopped. Stop reasons arrive as `findPhoneStopped`. */
  start: (timeoutMs = 60_000) => native.startFindPhone(timeoutMs),
  stop: () => native.stopFindPhone(),
  isRinging: () => native.isFindPhoneRinging(),
};

export const findBuds = {
  hasAudioRoute: () => native.hasBudsAudioRoute(),
  /** Beeps through the Bluetooth audio link at full volume. False when no such link exists. */
  startTone: (way: "both" | "left" | "right", addresses: string[], timeoutMs: number) =>
    native.startFindBudsTone(way, addresses, timeoutMs),
  /** Also restores the media volume. */
  stopTone: () => native.stopFindBudsTone(),
};

/** Runtime permissions by feature. Pass one to `requestPermissions`. */
export const PERMISSION_GROUPS = {
  service: ["android.permission.BLUETOOTH_CONNECT", "android.permission.POST_NOTIFICATIONS"],
  classicDiscovery: ["android.permission.BLUETOOTH_SCAN"],
  calls: [
    "android.permission.READ_PHONE_STATE",
    "android.permission.READ_CALL_LOG",
    "android.permission.ANSWER_PHONE_CALLS",
    "android.permission.READ_CONTACTS",
  ],
  sms: [
    "android.permission.RECEIVE_SMS",
    "android.permission.SEND_SMS",
    "android.permission.READ_CONTACTS",
  ],
} as const satisfies Record<string, readonly string[]>;

export async function requestPermissions(group: keyof typeof PERMISSION_GROUPS) {
  const permissions = PERMISSION_GROUPS[group] as readonly string[] as Permission[];
  const results = await PermissionsAndroid.requestMultiple(permissions);
  return Object.values(results).every((result) => result === PermissionsAndroid.RESULTS.GRANTED);
}
