# Native layer (app/modules/qcy-native, app/plugins)

Local Expo module `qcy-native` (Kotlin, package `com.local.qcynative`) and config plugin `app/plugins/withQcyNative.js`. Target: Android only, minSdk 34, app package `com.local.qcyapp`. There are no branches for older Android versions.

## Status

Done: all 8 feature areas in Kotlin, the typed API (`index.ts`, `types.ts`), the config plugin, and compile verification.

Remaining: app.json and entry file changes below, then the phone tests at the end. Nothing has run on a device.

## Verification

- `bun run typecheck`: no errors in `modules/` or `plugins/`. It still exits 1 on errors outside this work: `src/app/_layout.tsx` and `src/app/index.tsx` (missing template components), and `src/protocols/buds/e1.ts:58` and `rcsp.ts:93` (`Uint8Array` buffer type).
- `expo prebuild --platform android --no-install`: passes in a scratch copy with the plugin enabled.
- `./gradlew :qcy-native:compileDebugKotlin`: BUILD SUCCESSFUL, no compiler warnings from this module.
- `./gradlew :app:processDebugMainManifest`: merges cleanly. Checked: minSdk 34, `connectedDevice` service, no `BLUETOOTH`, `BLUETOOTH_ADMIN` or `*_EXTERNAL_STORAGE`.
- Not built: the full APK, native CMake, or the JS bundle. Requires JDK 17: the default `java` on this machine is 27. Build with `JAVA_HOME=/home/linuxbrew/.linuxbrew/opt/openjdk@17` (libexec if present) and `ANDROID_HOME=~/Android/Sdk`. No system packages were installed. Gradle downloaded dependencies to `~/.gradle`.

Other merged permissions come from other dependencies and are not from this module, for example `SYSTEM_ALERT_WINDOW`, `CAMERA`, `RECORD_AUDIO`, `WRITE_CONTACTS` and launcher badge permissions.

## App changes needed (not made here)

### 1. app.json

Add the plugin to `expo.plugins`:

```json
"./plugins/withQcyNative"
```

That is the only app.json change. Do not list these permissions under `android.permissions`, the plugin declares them. Do not add the `react-native-ble-plx` plugin without `"neverForLocation": true`, because it would conflict on `BLUETOOTH_SCAN`.

### 2. Custom entry file, needed for restart after boot

No route is loaded when the boot receiver starts JS, because expo-router only evaluates routes when the root component renders. Without this change the service still starts after boot, but no app code runs.

Set `"main": "index.ts"` in `app/package.json` and create `app/index.ts`:

```ts
import { setBackgroundHandler } from './modules/qcy-native';
import { restoreDeviceConnections } from './src/background'; // app code, to be written

setBackgroundHandler(restoreDeviceConnections);

import 'expo-router/entry';
```

The handler must be safe to run when the app is already connected, since it also runs on each normal service start.

## Background design decision

Chosen: a headless JS task hosted by the foreground service, in the app's only JS runtime.

Keeping the process alive is not enough on its own. Source read in `node_modules/react-native/ReactAndroid`:

- `JavaTimerManager` sets `isPaused` on `onHostPause` and `TimerFrameCallback.doFrame` returns early when `isPaused && !isRunningTasks`. So with the activity in the background, `setTimeout` and `setInterval` stop firing, even in a live process. BLE and native events still reach JS, but every timeout in the protocol clients (the watch 3 s write gate, request timeouts, 30 s battery poll) would hang. `isPaused` also starts true, so after a boot start with no activity, timers never run at all.
- `onHeadlessJsTaskStart` sets `isRunningTasks`, which keeps timers firing while a task is active.
- `HeadlessJsTaskContext` runs tasks through `AppRegistry` in the existing runtime. It does not create a second one. That matters because `react-native-ble-plx` keeps its `BleManager`, connections and monitors in one JS runtime with one native `BleAdapter` per module instance, and has no Android background or headless support of its own (no references in its source). A second runtime would not work, and this design does not need one.

How it fits together:

- `QcyForegroundService` starts one task with timeout 0 and `allowedInForeground = true`. The JS side (`index.ts`) keeps the promise pending until the service stops. Finishing the promise early would stop the timers, so it must stay pending.
- If no runtime exists (boot, sticky restart), the service calls `reactHost.start()`, then starts the task on `onReactContextInitialized`. The listener stays registered so the task restarts after a JS reload.
- A separate `HeadlessJsTaskService` is not used because it stops itself when tasks end and takes a permanent wake lock.

Limits:

- JS timers run from Choreographer frames, so they can pause while the CPU sleeps in Doze. BLE notifications still wake the app. For a sync that must finish with the screen off, wrap it in `foregroundService.holdWakeLock(ms)`. No wake lock is held all the time, to protect battery.
- This differs from `android-platform.md`, which says a Kotlin service should own BLE. The brief asked for ble-plx from JS, so JS owns BLE and the service owns the process.

## Android 14 rules applied

- `startForeground` passes `FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE`, and the manifest declares it with `FOREGROUND_SERVICE_CONNECTED_DEVICE`.
- That type needs `BLUETOOTH_CONNECT` granted at start. `start` rejects with `ERR_PERMISSION` and the boot receiver skips the start if it is missing.
- Starting from the background throws `ForegroundServiceStartNotAllowedException`, surfaced as `ERR_FGS_START_NOT_ALLOWED`. Start it while the app is visible. The battery optimisation exemption also lifts this limit.
- `BOOT_COMPLETED` may start `connectedDevice`. Android 15 restricts only dataSync, camera, mediaPlayback, phoneCall, mediaProjection and microphone from that broadcast.
- Users can swipe away foreground service notifications on Android 14. The delete intent marks it hidden, and it stays gone until the service restarts.
- All runtime receivers pass an export flag. `RECEIVER_EXPORTED` is required because phone and Bluetooth broadcasts come from non-system UIDs. They are all protected broadcasts, so other apps cannot spoof them.
- All PendingIntents are `FLAG_IMMUTABLE`, except the Buds ready scan: Android adds the results to that intent, so it must be `FLAG_MUTABLE`.
- `USE_FULL_SCREEN_INTENT` is only granted by default to call and alarm apps, so find-phone checks `canUseFullScreenIntent()` and otherwise shows a heads-up notification.

## Differences from the brief or the spec

- **Notification dedupe:** the vendor app has none. `lastSMS` and `lastSMSTime` in `NotificationCollectorService` are never used, and neither `QCYWatchManager` nor `UTEWatchManager` dedupes. All vendor filters are ported (own package, WeChat `message_channel`, empty title or text, Outlook text lines; emoji is rewritten, see below), with `EXTRA_PROGRESS` replacing the `RemoteViews` reflection. Dedupe is an addition: the same key and content within 60 s, or the same package and content within 2 s, plus skipping group summaries.
- **Emoji filter:** not the vendor one, which let real emoji through and deleted full-width text and the joiner Bengali needs. It works by code point and keeps text that is only emoji. See `audit-native.md`. Check what the watch shows.
- **Call state:** uses the `PHONE_STATE` broadcast rather than `TelephonyCallback` as `android-platform.md` suggests, because `TelephonyCallback` never provides the number. On a dual-SIM phone the broadcast fires per SIM, so check behaviour during a call on each SIM.
- **Call delay:** the vendor's `SPKEY_CALL_TIMEOUT` delay before notifying the watch is left to JS.
- **Vendor `setPriority`:** not ported from `disconnectHeadsetAndA2dp`. Without it Android may auto-reconnect a disconnected profile.
- **Added beyond the brief:** classic discovery (buds spec step 1), `removeBond` (watch unbind), `disconnectProfiles`, `holdWakeLock`, a Stop action on the find-phone notification, and a 60 s default ring timeout.
- **Permissions kept from others:** `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` merge in from ble-plx. They are not used for scanning, but GPS tracking needs them, so they stay. `BLUETOOTH`, `BLUETOOTH_ADMIN` and the two `*_EXTERNAL_STORAGE` permissions are removed from the merged manifest, since all are capped below API 34.
- **`sendSms`** resolves when the message is handed off, with no sent or delivered report, as in the vendor app.

## JS API summary

`import { ... } from './modules/qcy-native'`. Types are in `types.ts`, which is safe to import in tests.

| Export | Members |
| --- | --- |
| `foregroundService` | `start(status)`, `stop`, `isRunning`, `setStatus(status)`, `getStatus`, `setBoundDevice`, `setAutoStartEnabled`, `getAutoStartConfig`, `holdWakeLock(ms)`, `releaseWakeLock` |
| `setBackgroundHandler(fn)` | Work to run when the service brings JS up |
| `notifications` | `isListenerEnabled`, `openListenerSettings`, `openAppDetailsSettings`, `rebindListener`, `setFilter({enabled,packages,allowOthers})`, `getInstalledApps`, `getAppIcon` |
| `calls` | `end`, `answer` |
| `sms` | `send(number,text)` |
| `media` | `getSession`, `command('play'\|'pause'\|'playPause'\|'next'\|'previous')`, `getVolume`, `setVolume` |
| `classicBluetooth` | `getAdapterState`, `getBondedDevices`, `getBondState`, `createBond`, `removeBond`, `connectProfiles`, `disconnectProfiles`, `getProfileStates`, `startDiscovery`, `cancelDiscovery`, `openSettings` |
| `battery` | `isIgnoringOptimizations`, `requestIgnoreOptimizations` |
| `findPhone` | `start(timeoutMs)`, `stop`, `isRinging` |
| `requestPermissions(group)` | Groups in `PERMISSION_GROUPS`: `service`, `classicDiscovery`, `calls`, `sms` |
| `RESTRICTED_SETTING_GUIDANCE` | User-facing text for the step below |
| `addQcyListener(event, fn)` | See events |

Events: `serviceState`, `notificationPosted`, `callState`, `smsReceived`, `mediaChanged`, `volumeChanged`, `bluetoothAdapterState`, `bondStateChanged`, `profileConnectionState`, `classicDeviceFound`, `classicDiscoveryState`, `findPhoneStopped`, `notificationAction`. `status` is a `DeviceStatus`, see `docs/work/notifications.md`.

Events sent before JS has a listener are queued (100 at most, 60 s at most).

## Permissions the user grants by hand

Runtime prompts, through `requestPermissions`:

- `service`: Nearby devices, Notifications
- `calls`: Phone, Call log, Contacts
- `sms`: SMS
- `classicDiscovery`: Nearby devices

Settings screens:

- Notification access: `notifications.openListenerSettings()`. Needed for forwarding and for all media session data.
- Battery optimisation exemption: `battery.requestIgnoreOptimizations()`.

### UI guidance: restricted settings on Android 13+

An APK installed from a file manager or browser cannot get notification access or SMS permissions at first: the toggle is greyed out or the prompt says "Restricted setting". The screen should show `RESTRICTED_SETTING_GUIDANCE` and a button for `notifications.openAppDetailsSettings()`. The owner then opens the three-dot menu in App info and picks "Allow restricted settings". That menu item only appears after Android has blocked the permission once, so the user must try first. It needs doing once per install. Installs through `adb` are usually not affected.

## Test on the phone

- The connection survives with the screen off for an hour. JS timers keep firing with the screen off.
- Reboot with auto-start on: the service starts and the handler runs. Check that `expo-router/entry` loads without an activity.
- Swiping the app from recents leaves the service and JS running.
- Reflection on Android 14+ with targetSdk 36. These are the riskiest calls: `BluetoothA2dp.connect` and `BluetoothHeadset.connect` are hidden APIs, and may return `unavailable` or `denied`. `createBond(int)` falls back to the public `createBond()`. If profile connect is blocked, use `classicBluetooth.openSettings()`, as `buds-protocol.md` 2.4 suggests.
- `TelecomManager.endCall` is deprecated, so confirm it still ends calls.
