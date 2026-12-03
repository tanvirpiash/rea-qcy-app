# Minimal notification (2026-11-04)

Owner decision: he always swiped the rich ongoing notification away and never used it. It is replaced by the plainest notification Android allows for the foreground service, and the Buds ready notification is removed. Static checks only (typecheck, lint, format, 1346 tests, expo-doctor 20/20). NOT COMPILED, not in `dist/`, not committed.

## What it is now

- One fixed line, "Keeping your devices connected", with the waveform small icon. Tapping it opens the app.
- Channel `qcy_service`, "Background connection", `IMPORTANCE_MIN`, no badge. No status bar icon, and it sits folded at the bottom of the shade with no sound. Android may treat a foreground service's MIN channel as LOW; check on the phone (HARDWARE-TEST R1).
- `VISIBILITY_PUBLIC` and no public version: nothing private in it.
- Never updated after it's posted. A swipe works as before: `ACTION_HIDE` keeps it gone while the service runs, until the service restarts.
- No `FOREGROUND_SERVICE_IMMEDIATE`, so Android may hold it back up to 10 s after the service starts. That's fine for a line nobody reads.

## Removed

- Kotlin: `QcyDeviceStatus.kt`, `QcyNotificationViews.kt`, `QcyNotificationActions.kt` (and its manifest receiver), every `res/` layout, colour, image and glyph except `qcy_ic_status`. Module functions `setForegroundStatus`, `getForegroundStatus`; `startForegroundService` takes no argument. Event `notificationAction`. Prefs `deviceStatus`, `budsReadyEnabled`, `budsLastCaseLevel`, `budsLastSeenAt`, `budsReadyAt`.
- JS: `devices/deviceStatus.ts` (`buildDeviceStatus`, `withLastKnown`, `StatusThrottle`, `ancCommand`) and its test. `DeviceManager` no longer tracks status or stored steps and heart rate for the notification, drops `refreshStatus`, the ANC and Sync pill handler, and the `setAnc` and `statusMinGapMs` deps. Setting `budsReadyNotify` and its impact flag, and the "Battery notification when buds wake" switch on the buds Device page. `scripts/generate-notification-assets.ts`.
- Side benefit: live steps no longer redraw a notification every 5 s while walking.

## Kept: the buds wake scan

The owner chose this after hearing that the scan reconnected the buds twice in the 11-04 log (14:38, 17:19). `QcyBudsReady.kt` became `QcyBudsNearby.kt`: the same low-power PendingIntent scan filtered on the buds' advert, the `budsNearby` nudge (at most once a minute while no GATT link is up), the advert log for Me > Debug, and `QcyBluetoothLinkReceiver`. It runs whenever buds are bound; there is no setting for it. JS: `budsNearby.configure({ address, classicMac })`, `setLinkUp`, `advertLog`.

## Needs a build

Native and manifest changes (receiver renamed `QcyBudsNearbyReceiver`, `QcyNotificationActionReceiver` gone), so the next `bun run build:apk` must run prebuild, which it does. The `qcy_connection` channel from earlier installs would linger only on an update install; the owner reinstalls.
