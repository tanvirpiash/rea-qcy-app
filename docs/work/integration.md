# Integration (task G)

Status: done, static only. The APK has not run on a phone.

## Log
- OTA stubs, firmware file parser, OTA paths, DFU advert parser removed. `protocols/watch/ota.ts` is now `firmware.ts` (version check only).
- Owner changes received mid-task: Lucide only for every icon (launcher too); no location permission at all, weather uses a stored city from Open-Meteo search, no manual lat/lon.
- Owner change: workout feature removed entirely (Activity tab, all workout routes, tables, sync, expo-audio). Decoders stay in protocols/watch, unused.
- Done so far in code: location removed, city search weather, one buds panel, EQ preview, periodic wake alarm (QcyPeriodicWake.kt), useLiveQuery throws to boundary, add-device rewritten. Still to do: workout removal, icons, build, HARDWARE-TEST.
- Workout, location, one-home and Lucide icon changes done in code. Suite passed before prebuild: typecheck, lint, 826 tests, expo-doctor 20/20.
- Removed packages: expo-location, expo-notifications, expo-device, buffer, expo-audio. expo-asset comes with expo, so not a direct dependency. Dev only: @resvg/resvg-js for the icon script.
- Next: prebuild, manifest check, release build, HARDWARE-TEST.md.
- English only: client always sends `lang: en`, Android declares only `en` through the expo-localization plugin (`supportedLocales`, `supportsRTL: false`), numbers format as en-US.
- Verified in RxAndroidBle 1.17.2 source: on API 31+ it reads the neverForLocation flag from package info, then needs only BLUETOOTH_SCAN and skips the location-services check. ble-plx adds no check of its own.
- `uses-permission-sdk-23` location entries from RxAndroidBle are removed by withQcyNative, blockedPermissions does not reach them.
- Gallery save no longer asks for media permission; READ_MEDIA_* blocked. Asset.create needs none on API 29+ (untested on a phone).

## Audit findings fixed

- `onForeground` or a service event before boot finished ran `updateService` with empty slots, which stopped the service and cleared the device the boot receiver needs. Now a no-op until `loaded`, and slots fill before `loaded` is set.
- Cloud session load raced: the startup burst of queries saw no session and asked for a new guest, replacing the stored id. Single flight now, and a corrupt stored session is rejected by shape.
- `getRepos` cached a rejected promise for ever after one open failure. It resets now.
- Supervisor: a link drop during a connect attempt was never retried.
- Headless task: a late `serviceState` stop could end the task of a restarted service, which stops JS timers. Ignored if the service is running again; the old task is ended when a new one starts.
- A refused service start re-triggered `updateService` from its own stop event. Errors are ignored there.
- Unhandled rejections: session setup, reconcile, native event handlers in PhoneBridge, repo writes from events, AppState and add-device `getDeviceManager` chains, pull to refresh, unbind, flushCycle.
- Permissions were asked on every launch with no context. Now on first use, in Add a device.
- Add a device: no state for Bluetooth off, permission refused, scan failure or nothing found, scanned forever at low-latency, offered kinds already bound, `router.back()` could pop the wrong screen after leaving mid-bind, raw `WatchBindError` text shown. Rebuilt.
- Bluetooth off during a scan left `scanning` true. Stops now.
- Navigation with no bound device: watch sub-screens offered a Reconnect that could do nothing, touch screen had no guard. Both handled.
- EQ graph: a tap that moved nothing would have turned a preset into a custom curve once commit was added. Guarded.
- `ErrorBoundary` was missing on 15 routes. All routes have one.

Checked and fine: every `router.push` target exists (typed routes, tsc), screen listeners and timers are removed on unmount, foreground service start is from a visible app or BOOT_COMPLETED, boot receiver checks BLUETOOTH_CONNECT, sticky restart catches a refused start, migrations are transactional with user_version.

Signing: one local release keystore, never the template debug key. An APK signed differently cannot update the install, and the uninstall that forces would wipe the health database.

- Keystore: `~/.config/qcy-app/release.keystore` (PKCS12, RSA 4096, alias `qcy-release`, 100 years).
- Passwords: `~/.config/qcy-app/signing.properties`, mode 600. Outside the project and git.
- Wired by `app/plugins/withReleaseSigning.js`, so `expo prebuild --clean` keeps it. Without the file the release build fails rather than fall back to the debug key.
- Back up both files. If they are lost, the next APK cannot update the installed app.

Appearance: `settings.appearance` (system, light, dark) in Me > App settings. `UiModeManager.setApplicationNightMode` is kept by Android per app, so the system splash and first render already match. `Appearance.setColorScheme` applies it live (`unspecified` for System), so `useColorScheme` and `useTheme` are unchanged. Navigation bar icons and window background follow the scheme.

R8 is off (`enableMinifyInReleaseBuilds: false`). The template turns it on, but the app has never run: a stripped reflective class in ble-plx or RxAndroidBle would only show as a crash on the phone. Turn it on after a good hardware run if size matters.

Build A (before the case-open feature) passed: 90.2 MB, cert SHA-256 `573f595b0b2ca1c2ca549de2c2d17ecfe8326a0e4d706419ea8a38b9bdc899ad`. Keep this digest to compare later builds.

Buds ready notification (renamed after the owner found that opening the lid does not wake the buds): `QcyBudsReady.kt`. A PendingIntent filtered low-power scan delivers to `QcyBudsReadyReceiver` with the app closed. A wake means adverts after 60 s of none, 30 s cooldown, bound buds only (BLE or classic address), held back while the GATT link is up. Stays while adverts arrive, 2 minutes at most, 30 s timeout after the last post. Case level: live when valid, else last value marked "(last seen)", else left out. Scan synced on bind, unbind, setting change, boot, app start, Bluetooth toggle. Raw adverts in `filesDir/buds_adverts.log`, shown in Debug and added to the wire log export. Toggle `budsReadyNotify` in the buds control centre, mirrored to QcyPrefs. Test unknowns in HARDWARE-TEST.md. Ongoing notification line: `devices/statusText.ts`, updates on change only.

Final build: `dist/qcy-app-release.apk`, 90.25 MB, same certificate digest as the build before a clean prebuild (`573f595b...c899ad`), so the signing config survives `prebuild --clean`. Package `com.local.qcyapp`, minSdk 34, targetSdk 36, arm64-v8a only, 21 permissions, none for location, microphone, overlay, media, ads or push. BLUETOOTH_SCAN has neverForLocation. Suite: typecheck, lint, 833 tests, expo-doctor 20/20, format:check all pass.

Known gaps: a few in `screens-health.md` and `screens-watch.md` stay open. Disconnected states and shared transitions are closed in `polish.md`. `expo-dev-client` stays for development builds.
