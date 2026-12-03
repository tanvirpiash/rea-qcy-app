# App lock and notification forwarding

Status: done, static only. Kotlin NOT compiled (no-build rule), checked by hand against the android-37.0 stubs and `node_modules/expo-modules-core`. Nothing has run on a phone. Needs a native rebuild. Verified: typecheck, lint, 1107 tests, expo-doctor 20/20, format:check. Nothing committed.

## Where things are

| What | File |
|---|---|
| Timing and result rules, pure | `app/src/features/lock/lockTiming.ts` |
| State machine, platform injected, tested | `app/src/features/lock/controller.ts` |
| Wiring to AppState, expo-local-authentication, qcy-native | `app/src/features/lock/instance.ts` |
| Lock screen and gate around all routes | `app/src/features/lock/LockGate.tsx` |
| Settings, the one home | `app/src/features/lock/AppLockSettings.tsx`, in Me > App settings |
| State | `useLockStore`, `app/src/store/lock.ts` |
| Native | `QcyAppLock.kt`, `QcyNativePackage.kt`, `QcyPrefs.kt`, `QcyNativeModule.kt`, `appLock` in qcy-native |

## Decisions

- **The flag lives in native SharedPreferences, not the settings store.** The settings store hydrates asynchronously from SQLite, so it can neither answer before the first render nor answer at all when hydration fails. The native read is synchronous, so lock state is known before anything renders and there is no hydration to fail. An unreadable flag counts as off: fail closed only when the stored flag is on. This is the one setting outside `useSettingsStore`.
- **Clock: `SystemClock.elapsedRealtime()` through qcy-native.** `performance.now()` is `steady_clock`, which is CLOCK_MONOTONIC on Android and stops in deep sleep, so a phone asleep for an hour would measure seconds. Wall clock can be changed. Elapsed-realtime does neither. It resets on reboot, but the mark is in memory and a reboot is a cold launch. Backward or unreadable locks.
- **`covered` phase.** With the lock on, leaving draws an opaque cover straight away, and the timeout is judged on return. Fabric holds the mount while paused and flushes on the first frame after resume, so the cover is there before content can show. Judging only on return would show content for a frame.
- **First unlock of a launch does not mount routes at all.** Later locks cover them instead, so a screen in the middle of something (a face install, a picker result) keeps its state.
- **A second root in one JS runtime is a launch.** The service keeps JS alive after the app is swiped from recents. `rootMounted` relocks then, whatever `Lock after` says, and also abandons a prompt that died with the old activity.
- **Prompt events.** Events during a prompt are noted, not acted on. Only a new lock arms the automatic prompt and starting it disarms it, so no AppState event can start another. A result can land before the app is back: it gets a 2 s settle window (`PROMPT_SETTLE_MS`), or "Immediately" would relock straight after success.
- **Stuck states.** expo's `authenticateAsync` answers `app_cancel` forever while its `isAuthenticating` is set, which is what a prompt lost with its activity leaves behind. That result, a 120 s deadline and a press on Unlock during an attempt all call `cancelAuthenticate`, which clears it. The Unlock button is never disabled: a real prompt takes all touches, so a press means the last attempt is dead.
- **No credential.** `authenticateAsync` with the default options allows biometrics or device credential, and expo falls back by itself when biometrics are gone. A security level of NONE, or `not_enrolled`, turns the lock off, unlocks and shows a one-button sheet. If that save fails the same path runs next launch.
- **Recents.** `setRecentsScreenshotEnabled` is set in an Expo `ReactActivityLifecycleListener.onCreate` from the saved flag, so it applies before JS loads. Early launch: nothing to note, the flag is on from activity creation. Turning the lock on from settings applies to the running activity on the main thread. Not FLAG_SECURE.
- **Sheets.** A Modal is its own window, above any view in the app, so an overlay cannot cover it. `Sheet` hides its Modal while the phase is not `unlocked` and it comes back afterward. Its children remount, so text typed in a sheet is lost across a trip to the background with the lock on.
- **Camera.** A request waits behind the lock; the newest one decides on unlock, so a close cancels it. The handled number moved to module scope, which also stops a new activity reopening an old request. `CameraView` unmounts when locked: its `active` prop is iOS only.
- **Find phone.** Rings and stops as before. The lock screen adds Stop ringing, since whoever finds the phone should not need to unlock to silence it.
- **Back** is swallowed on the lock screen, or it would pop the route underneath. The keyboard is dismissed and the routes are hidden from TalkBack.
- **Deep links.** Buds ready opens `qcyapp://buds`. A launching link waits in the navigation state. One arriving while routes are unmounted would be dropped by expo-router (no navigator), so `LockGate` holds it and navigates after the unlock. Later locks: it lands underneath the cover.
- `expo-local-authentication`'s config plugin only sets an iOS key, so it is not in `app.json`. Android permissions come from its manifest: `USE_BIOMETRIC`, and deprecated `USE_FINGERPRINT`, which is harmless at minSdk 34.

## Known limits

- With "Immediately", anything that pauses the activity locks on return: the photo picker, the camera permission dialog, opening system settings. AppState cannot tell these from leaving. The result still arrives, because routes stay mounted. If it annoys, use 1 minute, or add an exemption for flows the app starts itself.
- Hiding a Modal is also a mount queued during pause. Whether a Sheet can show for one frame on return needs checking on the phone.
- A root `ErrorBoundary` replaces the layout, gate included. It shows only the error text, and retry remounts behind the gate.

## Forwarding (task 2)

- `QcyNotificationListener.kt` drops a notification only when title and text are both empty, and sends `appLabel` when the title is empty. `watchNotificationText` in `phoneBridge.ts` decides the text: title, else label, else the text. The body falls back to the title, because no frame with an empty body has ever been sent and what the watch does with one is unknown.
- Ongoing notifications are dropped unless `CATEGORY_CALL`. The system dialer does post an ongoing CATEGORY_CALL notification while ringing, so that exception alone would ring the watch twice and bypass the call switch and delay. `isPhoneCall` rejects the default and system dialer packages, plus anything during `isInManagedCall` for in-call packages under another name (Samsung). So a VoIP call ringing during a phone call does not reach the watch.
- An app's connected-call notification is also ongoing CATEGORY_CALL, so it buzzes once when a VoIP call connects. The minimal filter cannot tell that from ringing.

## Lock-screen notifications (owner decision)

The ongoing notification and Buds ready are `VISIBILITY_PRIVATE` with a public version: small icon, title QCY, text Connected or Buds ready, no values, no buttons, same channel (`QcyNotificationViews.publicVersion`). Android only uses the public version when the phone hides sensitive content on the lock screen; with "show all content" on, it shows the full one. The public text says Connected even while the devices are reconnecting, as specified.
