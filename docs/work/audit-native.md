# Native layer audit

Scope: `app/modules/qcy-native/**`, `app/plugins`. No file was compiled and nothing ran on a phone: every fix below is proved by reading only.

Evidence: android-37 stubs, `node_modules/react-native/ReactAndroid` (0.88.1), `node_modules/expo-modules-core` (58.0.29), AOSP Bluetooth android14-release (`BluetoothManagerService`, `RemoteDevices`), the Android implicit broadcast exceptions page. Items marked "AOSP from memory" could not be confirmed here.

`app/android/` predates this work. **Run `expo prebuild` on the next build**, or the new receiver and intent filter below are missing.

## Fixed

Paths are under `app/modules/qcy-native/android/src/main/java/com/local/qcynative/`.

### Crashes

| # | Severity | Where | Scenario | Fix |
|---|---|---|---|---|
| 1 | Critical, crash loop | `QcyNotificationViews.kt` `bindSteps` | `stepGoal < 0` in the stored JSON: `coerceIn(0, goal)` throws inside `buildNotification`, before `startForeground`, on every start. The value is stored before the throw, so it survives into boot and sticky restarts | No bar unless goal > 0 |
| 2 | High | `FindPhone.kt` `stop` | `MediaPlayer.stop()` after a media error is an illegal state. It threw in a receiver or the main handler, killing the process and skipping the volume restore and notification cancel | Every stop step guarded |
| 3 | High | `QcyBudsReady.kt` `sync` | `stopScan` and `startScan` throw if the adapter leaves ON after the state check. `sync` runs in receivers and module `OnCreate` | Both guarded |
| 4 | High | `PlatformMonitors.kt` `smsReceiver` | `createFromPdu` may return null, so an unparsable SMS was an NPE in a receiver: one message could crash the process | `filterNotNull`, guarded |
| 5 | Medium | `PlatformMonitors.kt` `ACTION_FOUND` | Broadcast needs BLUETOOTH_SCAN, `device.name` needs BLUETOOTH_CONNECT. The `classicDiscovery` group requests SCAN alone, so another app's discovery could crash us | SecurityException caught |
| 6 | Medium | `QcyEvents.kt` | `sendEvent` reaches `requireNotNull` on the app context. During JS teardown that throws on the caller, which is a receiver or the lookups executor | One guarded `deliver` |

### Stuck states

| # | Severity | Where | Scenario | Fix |
|---|---|---|---|---|
| 7 | High, hearing | `FindBuds.kt` | Buds disconnect mid-tone. Android keeps volume per output, so the "restore" changed the speaker, the buds stayed at maximum for next use, and the tone moved to the speaker | `AudioDeviceCallback` stops the tone. The volume is restored only on its own route, on return of that route |
| 8 | High | `FindBuds.kt`, `FindPhone.kt`, `QcyPrefs.kt` | Saved volume lived in memory: process death left it at maximum for good | Stored with `commit()` before raising. If the save fails the volume is not raised. Restored at next process start or route return |
| 9 | High | `FindPhone.kt` | Process died mid-ring: `ringing` false, so Stop returned at once. Notification and max volume stayed, with nothing behind the button | `recover()` from Stop, every process start, boot. `setTimeoutAfter` fires the delete intent, which starts a process and recovers with no app open |
| 10 | High | `FindPhone.kt` `start` | `ringing = true` then a throw: all later starts silently did nothing, and JS `findPhoneRinging` stuck true (rejection path) | Steps isolated, start no longer rejects for these |
| 11 | High, battery | `QcyPeriodicWake.kt` | Alarm outlives the process. New process, service running, JS has not asked: `intervalMs` 0 re-armed at no delay, ticking every few seconds with a 30 s wake lock each, indefinitely if the watch stays away. A cancel racing a delivered alarm did the same | Ignores the alarm when interval is 0 |
| 12 | Medium | `QcyPeriodicWake.kt`, `QcyForegroundService.kt` | Alarm fires while the service is down: chain ends, and JS only arms on connect, so a later service start with the watch still connected never syncs periodically | `resume` on service start |
| 13 | High | `QcyBudsReady.kt`, `QcyBootReceiver.kt`, plugin | App update cancels the scan PendingIntent, and nothing restored it. Same for Bluetooth off and on when the process has no monitors, for example after a boot with auto-start off | `MY_PACKAGE_REPLACED`, new `QcyBluetoothLinkReceiver`, monitors from the listener and the boot receiver |
| 14 | High | `QcyNativeModule.kt` | First run: `sync` runs before BLUETOOTH_SCAN is granted, and JS only calls it again on a settings change, so Buds ready stayed dead until the next process | `sync` on `OnActivityEntersForeground`, a no-op while the scan is up |
| 15 | Medium | `QcyBudsReady.kt` | A scan failure arrives as `EXTRA_ERROR_CODE`. It was ignored, so `scanning` stayed true and `sync` never retried | `onScanFailed` |
| 16 | Medium | `QcyBudsReady.kt`, `QcyNativeModule.kt` | `linkUp` true across a JS reload or adapter off: every card suppressed. `resetSession` disposes the client, so JS may never report the end | Cleared in `OnCreate` and on adapter change |
| 17 | Medium | `QcyForegroundService.kt` `attachToReact` | `bridgelessReactContextRef` is set before `reactInstance`. Service attaching in that window: `startTask` soft-fails, the task id is recorded, and the initialized listener hits the guard. Handler never ran | Requires `hasActiveReactInstance`, else `start()` (idempotent) and the listener |
| 18 | Medium | `QcyForegroundService.kt` | Android removes the notification before `onDestroy`, and `isRunning` is still true. A status update in that gap posted an ongoing notification with no service | Refresh and stop serialised, stop cancels last |
| 19 | Medium | `PlatformMonitors.kt` `phoneReceiver` | Each state arrives twice, numberless first. A missed call reached JS with no number, shown as "Incoming call", and each state was re-emitted | Numberless keeps the current call's number; repeated idle dropped. Pending ring still cancelled first |
| 20 | Medium | `TextFilters.kt` | Vendor port (see below) | Rewritten by code point |

Found in self-review before finishing: the first version of #19 returned before cancelling `pendingRinging`, so a call ending inside the 500 ms wait would have rung after it ended. Fixed.

### Vendor behaviour, per the owner's rule

- **`filterEmoji` was wrong, now fixed (#20).** It worked on `Char`, so emoji outside the BMP passed. It removed U+F000 to U+FFFF, which is all full-width text, and U+200D, which Bengali needs inside words. An all-symbol title became empty and the notification was dropped. Now by code point. A joiner goes only after an emoji, ©®™ stay, and all-emoji text is kept. Same Dingbats range as before, so ✓ and ★ are still removed.
- **Not changed, needs an owner decision.** Both are real but change what reaches the wrist:
  - `onNotificationPosted` drops a notification with no title or no text, and `phoneBridge.onNotification` repeats it. Text-only notifications never reach the watch.
  - Ongoing notifications are forwarded (navigation, playback). Each text change is a new event with `vibrate: true`. Filtering `sbn.isOngoing` is a one-liner, but it also stops ringing WhatsApp calls.
- Reviewed and kept on their merits: `Settings.System` volume observer (no public volume callback exists for other apps' changes), media key fallback, `PHONE_STATE` broadcast (only source of the number).

## Not fixed

| Severity | Where | Issue | Why |
|---|---|---|---|
| Low | `ClassicBluetooth.kt` `awaitProxies` | A proxy that takes over 3 s to connect is requested again, and the earlier one is never closed | Bounded by user taps. A "requested" flag would recreate the no-deadline bug class |
| Low | `QcyBudsReady.kt` | Tapping the card cancels with no delete intent, so `shownSince` stays and an advert within 2 min can repost until the link is up | Cosmetic, ends at `linkUp` |
| Low | `QcyBudsReady.kt` | Stored elapsed time from before a reboot that is below the current uptime reads as recent: one card lost | Needs a boot id for one missed card |
| Low | `FindBuds.kt` | A pending restore for route A is overwritten by a tone on route B | Needs two headsets and a lost link |
| Low | `DeviceManager.updateService` (src) | Unbinding in the gap before `isRunning` turns true skips `stop()`, leaving the service up until the next foreground | Self-heals, other reviewer's file |
| Info | Boot receiver | After an update with auto-start off, the service stays down until the app opens | Respects the setting |

## Checked and fine

- `startForeground` within 5 s: every start path reaches it. With `hidden && foregroundStarted` it is skipped safely, because Android clears `fgRequired` on a service already foreground (AOSP from memory).
- `stopService` before `startForeground` would crash, but JS only stops when `isRunning()`, which is true only after `startForeground`.
- `startForegroundService` from the background while running: JS guards it with `isRunning()`.
- Refused sticky restart: caught, `START_NOT_STICKY`, `serviceState` carries the error so JS does not retry, and the next foreground starts it.
- Service type and permissions match the manifest. Android 14 FGS has no timeout for connectedDevice.
- Boot: `canStart` guard, exception caught. `exported=false` is right for BOOT_COMPLETED and MY_PACKAGE_REPLACED.
- Wake locks are all timed and non-reference-counted (30 s, 30 s, 3 min), and `release` checks `isHeld`.
- No exact alarm is used: `setAndAllowWhileIdle` needs no permission.
- JS reload: `onReactContextInitialized` restarts the task, the guard is per context, `detach` is identity-checked, and `attach` clears observers. No double listeners: `index.ts` state is per runtime.
- `startObserving` runs after `listeners.add` and through an async function, so queued events never beat the first listener. JS listener exceptions run on the JS thread, not the emitter's.
- Scan PendingIntent is `FLAG_MUTABLE` and explicit. All others are immutable. Request codes do not collide: same-code pairs differ by component or action.
- JSON at boot: `parse` catches `JSONException`, and all reads are `opt*`.
- Every class has a manifest entry: 2 services, 6 receivers. `QcyNotificationActionReceiver` is in the plugin but not in the stale `app/android` manifest.
- Media: callback per controller unregistered on replace, `SecurityException` handled, session death reaches the listener. `requestRebind` on disconnect is the documented pattern.
- Dedupe is capped at 128. The event queue is capped at 100 entries and 60 s.
- JS reads state again on start: adapter state, session, `getStatus`. Find phone store starts false, matching a fresh process.
- `FindBuds` tone outliving JS: bounded by the native timeout (60 s).
- `setStreamVolume` on the alarm stream does not change the ringer mode, so the DND SecurityException should not trigger (AOSP from memory). Guarded anyway.

## Compile review

No compiler. Method: each call checked against `android-stubs-src.jar` (android-37), RN and Expo sources. `build/tmp/kotlin-classes/release` holds output from the 14:23 build, so its classes show what has compiled before.

**Compile errors found: none.** Two patterns were looked at closely and are legal.

| File | Compiled before | Result |
|---|---|---|
| `FindBuds.kt` | No | OK. `AudioDeviceCallback` overrides, `postDelayed(Runnable, long)`, `registerAudioDeviceCallback`, `setLoopPoints`, `removeCallbacks` bound reference (same as FindPhone). `track?.run { stop() }` resolves to `AudioTrack.stop()`. `return false` inside `return try` is legal |
| `QcyNotificationViews.kt` | No | OK. All `RemoteViews` signatures, `String.format(Locale, ...)`, `ifEmpty`, smart casts on `val`s in the same module. All ids and drawables exist, and each setter targets a view of the right type, which matters because a mismatch crashes an FGS |
| `QcyNotificationActions.kt` | No | OK. `when` is a statement, so no exhaustiveness rule. Private companion consts visible |
| `QcyDeviceStatus.kt` | No | OK. `isNullOrEmpty` contract smart cast, inferred getter types, `DeviceStatus.CONNECTED` used in sibling classes |
| `QcyMedia.kt` | Older version | OK. `OnActiveSessionsChangedListener` SAM, `orEmpty`, `Map.minus`, `KeyEvent` 5-arg, `isMusicActive` property, `Any? != Int` |
| `QcyForegroundService.kt` | Older version | OK. `HeadlessJsTaskConfig(String, WritableMap, Long, Boolean)`, `ReactHost.currentReactContext` property, `hasActiveReactInstance` public on `ReactContext`, private companion setter from the class |
| `QcyBudsReady.kt` | Older version | OK. `const val` with `.toByte()`, `raw and 0x80 != 0` parses as `(raw and 0x80) != 0`, `val scanner = scanner(app)` and local `record` beside `record()` already compiled. `BatteryLevel(last, lastSeen = true)` |
| `QcyNativeModule.kt` | Older version | OK. `Events(Array<String>)`, `OnStartObserving(String, () -> Unit)`, `OnActivityEntersForeground` in `ModuleDefinitionBuilder`, `sendEvent(String, Map)`, `Exceptions.ReactContextLost`. `WindowCompat` is in the compiled class |
| `QcyEvents.kt`, `QcyPrefs.kt`, `QcyPeriodicWake.kt`, `QcyBootReceiver.kt`, `PlatformMonitors.kt`, `QcyNotificationListener.kt`, `TextFilters.kt`, `FindPhone.kt` | Older version | OK after edits. `String.codePointAt`, `StringBuilder.appendCodePoint`, `Array<T>?.filterNotNull().orEmpty()`, `SharedPreferences.Editor.commit`, `Intent.ACTION_MY_PACKAGE_REPLACED`, `BluetoothDevice.ACTION_ACL_CONNECTED`, `EXTRA_ERROR_CODE` all confirmed |

Still only a real build can prove: Kotlin compilation itself, `aapt2` linking, and SAM overload choices.

## Unverified, check on the phone

- `QcyBluetoothLinkReceiver` delivery with the app killed. Shape confirmed from AOSP and the exceptions page, never run.
- `ACL_CONNECTED` restores the scan only when a device reconnects. Bluetooth toggled with no device coming back, and no process, leaves the scan down until the app opens.
- The volume restores after a 1 s settle: if routing takes longer it changes the wrong output.
- A process dying with `timeoutMs = 0` has no notification backstop. JS always passes 30 s.
- Vibration ending at process death relies on the binder death link (AOSP from memory).
- Dual SIM: one `lastCallState` across SIMs. An idle on one SIM during a call on the other reads as idle. Per-subscription tracking needs a real two-SIM trace first.
- Hidden APIs (`A2dp.connect`, `removeBond`) may return `unavailable`. The UI already routes that to Settings.
- `onNotificationPosted` has no guard. A bad parcel in another app's extras would crash us, but no concrete case was shown, so it stays unguarded.
- Empty "Buds adverts" export: nothing here explains it. A 30-minute log with the link up would be empty anyway, since the buds stop advertising then, and #13 and #14 are possible causes.

## Verification

No TS file changed in this audit: only Kotlin, `plugins/withQcyNative.js` and docs. The plugin loads under Node, but its manifest output was not generated.

Last full run, while other reviewers were editing `src/protocols/watch`: `bun test` 1044 pass, 5 fail, all in the watch `transport` and `upload` tests. `bun run typecheck` has one error, in `src/protocols/watch/__tests__/stuck.test.ts`, and an earlier run in this audit had none. `bun run lint` reports one warning, in the same file. Neither touches this audit's files. One earlier `bun test` ran over 8 minutes at high CPU and was killed, cause not found. The next full run took 5.67 s.
