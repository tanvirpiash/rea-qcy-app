# Audit: data and UI layers (stuck states)

Scope: `src/db`, `store`, `cloud`, `health`, `features`, `components`, `app`, `permissions`, reviewed for anything that can stay stuck. Nothing here has run on a phone: every finding is traced through the code, and through library source where noted. "Test" names the file that fails without the fix. Where no unit test is possible (a component with no pure logic) the column says "traced".

Owner rule applied: nothing was kept because the vendor does it.

## Critical

| # | Where | Scenario | Status | Test |
|---|---|---|---|---|
| 1 | `store/settings.ts` `settingsHydrated`, `devices/index.ts` | zustand's `persist` sets `hasHydrated` only after a good read; a failed read just stops (`middleware.mjs`, `hydrate`). One locked read or one corrupt JSON row at launch left `settingsHydrated()` pending for ever, so `getDeviceManager()` never resolved: every device action in the app hung, with no error. | fixed: `ensureHydrated` re-reads and rejects so the caller can retry; a corrupt row reads as nothing stored. | `store/__tests__/persistence.test.ts` |
| 2 | `cloud/instance.ts`, `DeviceManager.onWatchSession` | TanStack's default `networkMode: online` pauses a request while offline with no deadline (`retryer.ts`, `pause(canStart)`). `fetchWeather` is a `fetchQuery`, awaited before `syncNow`, so with a weather place set and no network, **history sync never ran**. The same pause held `fetchControlPanel`, and left the dial download mutation pending, so a face install sat on "Preparing" for ever. | fixed: `networkMode: always` for queries and mutations, `refetchOnReconnect: true` restored, no retries while offline. | `cloud/__tests__/queryDefaults.test.ts` |
| 3 | `db/index.ts`, all `withTransactionAsync` | expo-sqlite's transaction is a plain BEGIN/COMMIT on one shared connection. Sync, a pushed heart rate and the wire log overlap. Reproduced: `cannot start a transaction within a transaction`. The loser's ROLLBACK also undoes the winner's rows, and the wire log flushes all the time. | fixed: `serialTransactions` queues them. | `db/__tests__/repositories.test.ts` |

## High

| # | Where | Scenario | Status | Test |
|---|---|---|---|---|
| 4 | `cloud/client.ts` `send` | The global fetch is `expo/fetch` (`expo/src/winter/runtime.native.ts`), which resolves at the headers. The timer was cleared there, so a stalled body hung with no deadline. | fixed: `timedFetch` covers the body. | `cloud/__tests__/client.test.ts` |
| 5 | `cloud/queries.ts` `useDialDownload` | `downloadFileWithStore` writes straight to the destination (`FileOutputStream(destination)`) and leaves what arrived on a drop. `if (!target.exists)` then treated a partial file as valid for ever, and every retry sent a broken face. | fixed: download to `.part`, check, then rename. New `dial-v2-` name, so old partial files are never trusted. Two minute deadline. | `cloud/__tests__/dialFile.test.ts` |
| 6 | `features/buds/controlEngine.ts` | A send that never settles left `slot.running` true for ever. `clear()` did not reset it, so after a reconnect that control kept its overlay and never sent again. The existing test even used a never-settling send, but only checked the overlay. | fixed: deadline on send and reconcile. | `features/buds/__tests__/controlEngine.test.ts` |
| 7 | `store/persist.ts` | `persist` writes the whole state. After a failed read, any `update()` replaced the saved row with defaults: all settings or the profile lost. | fixed: nothing is written before the first good read. | `persistence.test.ts` |
| 8 | `components/Sheet.tsx` | A touch on the handle during the exit cancels the `withTiming`, so `done` is false and the sheet stays mounted with `visible` false. `onClose` then changes nothing: a full-screen Modal the user cannot close, Android back included. Same for `confirm()`. | fixed: JS exit timer, handle disabled while closing. | traced |
| 9 | `components/controls.tsx` Slider | RNGH Pan fails on a tap with no movement (`PanGestureHandler.kt`, ACTION_UP in BEGAN) and `onEnd` only runs for an activated pan. A tap left `dragging` set for ever: the thumb showed a value that was never sent and hid the real one. | fixed: `onFinalize`, commit unless a scroll cancelled it. | traced |
| 10 | `features/watch/session.ts` `withWatch` | `getDeviceManager()` sat outside the try, and no command had a deadline. Busy flags on Alarms, Contacts and Device info could stick, and any rejection skipped their reset. | fixed: `runOnWatch` never rejects and never hangs. | `features/watch/__tests__/watchCommand.test.ts` |
| 11 | `features/watch/faces.ts` | Nothing bounded a transfer: a drop nothing reported stayed "Sending 40%" and `isFaceBusy` blocked every later install. | fixed: stall guard on progress, deadlines on prepare and on the face list. | `lib/__tests__/withTimeout.test.ts` (guard). Wiring traced. |
| 12 | `app/_layout.tsx`, `linkState.ts` | If the manager failed to start, `loaded` stayed false: Loading for ever on every device screen, only a `console.warn`, nothing retried. | fixed: `startFailed`, a "Try again" gate, retry on foreground. | `features/devices/__tests__/linkState.test.ts` |
| 13 | `app/add-device.tsx`, `(tabs)/devices.tsx`, `watch/camera`, contacts | After "don't ask again", Allow did nothing: no route forward to pair a device, use the camera or pick contacts. The camera also never re-read its permission on return from Settings. | fixed: Open app info, and a re-read on foreground. | traced |
| 14 | `screens/BudsFindScreen.tsx` | Leaving during a start stopped nothing that began afterwards, so the "Leaving must not leave loud buds behind" comment was false: the tone rang on for up to 60 s. A rejected `stopFindTone` also left the countdown running. | fixed: `startRing` stops whatever landed late; Stop always clears the screen. | `features/buds/__tests__/findDevice.test.ts` |

## Medium

| # | Where | Scenario | Status | Test |
|---|---|---|---|---|
| 15 | `controlEngine.ts` | After an unconfirmed timeout the overlay stayed for ever. Once the buds recovered and reported the old value, that read as "no change", so the screen hid the truth until a disconnect. | fixed: one more read after 15 s, then the device's value shows. | `controlEngine.test.ts` |
| 16 | `screens/BudsEqScreen.tsx` | `dragging` cleared only on an exact match, so a refused or rounded curve froze the graph, even over Reset to flat. | fixed: cleared on commit, the overlay takes over. | traced |
| 17 | `components/AncControl.tsx` | Connected with a failed ANC read showed a skeleton for ever. Nothing retries that read, and the tabs work without it. | fixed: tabs appear after 6 s. | traced |
| 18 | `screens/BudsDeviceScreen.tsx` | "Checking for updates" for ever: `isPending` stays true on a disabled query, for example firmware `0.0.0`. | fixed: shared `firmwareCheck`. | `features/buds/__tests__/firmwareStatus.test.ts` |
| 19 | `db/repositories/health.ts` `clearAll` | SQLite's update hook does not fire for a DELETE with no WHERE (truncate optimisation), so live queries kept showing deleted history. It was not atomic either. Same for emptied alarms and quick replies. | fixed: `WHERE 1`, in a transaction. | `repositories.test.ts` |
| 20 | `app/me/settings.tsx` | Delete history during a sync: rows written after the delete bring part of it back. | fixed: refused while syncing, with a message. | traced |
| 21 | `db/repositories/devices.ts` `update` | Read then save: a late battery report re-created a device just removed, and two updates at once lost one. | fixed: one UPDATE. | `repositories.test.ts` |
| 22 | `health.ts` upserts | `INSERT OR REPLACE` moved a re-read sample to a new day after a time zone change, against the schema's own comment. | fixed: `ON CONFLICT` keeps `calendar` and `minute`. | `repositories.test.ts` |
| 23 | `settingsModel`, `profileModel` | Saved values were merged unchecked, so an old shape or a bad type reached screens and the watch. Height 0 or NaN went to the watch. | fixed: `sanitizeSettings`, `sanitizeProfile`, `toWatchProfile` clamps. | `persistence.test.ts` |
| 24 | `devices/index.ts` | The manager waited for settings but not the profile, so the first session could push the default profile. | fixed: `storesHydrated`. | `persistence.test.ts` |
| 25 | `client.ts` `requestSession` | A guest id the server forgot was asked for again for ever. | fixed: falls back to a new guest. | `client.test.ts` |
| 26 | `app/_layout.tsx` persist | No `buster`: old response shapes came back for up to 7 days. | fixed: `PERSIST_BUSTER`. | traced |
| 27 | `weatherView.ts` | A day with no `fxDate` threw in render. From the persisted cache that crash survives retry and restart. | fixed: skipped. | `model/__tests__/models.test.ts` |
| 28 | `useCitySearch` | A bare fetch with no timeout. | fixed: `timedFetch`. | shared with #4 |
| 29 | `screens/PhotoFace.tsx` | `router.back()` after a transfer of minutes popped whatever screen the user had moved to. A failed size read left a skeleton and a disabled Send with no retry. | fixed: `isFocused` check, retry Notice. | traced |
| 30 | `PickContacts`, `Contacts`, `Calls` | Busy flags with no `finally`. `requestPermissionsAsync` sat outside the try, so a rejection left "loading" for ever. `Calls` could stick on `pending`. | fixed. | traced |
| 31 | `overlays.ts` `confirm` | A second confirm orphaned the first promise. | fixed: the first answers no. | `components/__tests__/overlays.test.ts` |
| 32 | `TopBar`, camera, others | `router.back()` does nothing on a deep-linked screen, a dead end. | fixed: `goBack`. | `lib/__tests__/goBack.test.ts` |
| 33 | `features/watch/faces.ts` | A job refused as busy replaced the running one as the retry target. | fixed. | traced |

## Health calculations (vendor-derived, owner rule)

| # | Where | Problem | Status | Test |
|---|---|---|---|---|
| 34 | `health/vitals.ts` | The bands 97, 117, 136, 156, 175 are 50 to 90% of 194: the vendor's zones hardcode age 26. Wrong for everyone else. 110 bpm read as warm-up at 70, where it is cardio range. | fixed: from `220 - age` of the profile. | `model/__tests__/models.test.ts` |
| 35 | `health/bmi.ts` | Underweight only under 17, and 30 counted as overweight. BMI 17.5 read "Normal". | fixed: WHO bands. | `health/__tests__/menstrual.test.ts`, `models.test.ts` |
| 36 | `health/activity.ts` | Goal flags reset only when the value was seen to drop, so a first sync past the goal never celebrated. | fixed: flags carry their day. | `models.test.ts` |
| 37 | `metricView.ts` | A night split in two counted as two short nights in averages, against the chart. | fixed: one per day. | `model/__tests__/metricView.test.ts` |
| 38 | `health.ts` | SpO2 or stress of 255 was stored as a reading, unlike heart rate. | fixed: above 100 is dropped. | `repositories.test.ts` |

## Low, fixed in passing

- Rename saved locally before the buds accepted it. Now saved only after they do.
- `Language` row had no retry after a failure.
- Duplicate phone numbers gave duplicate list keys in PickContacts.
- A cancelled request waited for the full deadline if already aborted.
- A malformed city row failed the whole search.
- `useAppearance` wrote the default to Android before the saved mode arrived.
- `requireCycle` redirected a female profile home on a cold start, before hydration.
- Double tap guards on bind, profile save and call mode.
- Failed migration left its connection open behind the retry.

## Call sites changed outside scope

- `devices/DeviceManager.ts` `onWatchSession`: `syncNow` before `pushWeather`, so the network can never hold up history. Reviewers of that file should keep this order.
- `devices/index.ts`: `storesHydrated` replaces `settingsHydrated`.

## Checked and fine

- `migrate`: `PRAGMA user_version` commits inside the same transaction, so a crash cannot half-apply a version.
- `getDb` and `getRepos`: a rejection clears the single flight, so a retry works.
- Tourist session: single flight clears on failure, a 401 retries once, retries are bounded, corrupt stored session falls back.
- Non-JSON and HTTP 500: a null body gives a CloudError.
- Hero flights: watchdog and token cover every exit, including a lost callback and back mid flight.
- `CustomizeSheet` and `EqGraph` drags already use `onFinalize`.
- Calendar helpers are DST safe, sleep is keyed by wake-up day, empty aggregates give 0 without dividing, chart domains cover empty and flat series.
- Today with all cards hidden has a Customise action. An empty stored list stays empty.
- `useToday` rolls over at midnight and on foreground. Primary keys make re-sync idempotent.
- `requireBound` covers buds and watch routes with no device. `+not-found` links home. `metric/[metric]` handles an unknown key.
- Permissions screen refreshes on foreground and explains restricted settings. Revoking a permission kills the process on Android, so that path restarts clean.
- Face `DeviceGate` closes off install when the watch drops. Buds sheets close via `useLiveSheet`.

## Unverified risks

- Nothing here has run on a device. The Sheet, Slider and permission fixes in particular need a hardware pass.
- `Date.parse` of `2026-11-02T18:00+06:00` on Hermes is assumed to work: no seconds in the string. If it does not, hours are dropped silently.
- A corrupted database shows the error screen with a retry that keeps failing. There is no automatic recovery, on purpose: wiping health history without asking is worse. Settled by the owner: Reset app data, manual only, see `docs/work/decisions.md`.
- `DeviceManager.boot` is retried on foreground after a failed start. If it failed after `subscribeConnectivity`, listeners would subscribe twice. For the device reviewer.
- `updateBudsDetails` is still read then save: same narrow race as #21, in the device layer.
- `withStallGuard` stops the screen waiting, but the transfer keeps its place in the client's queue if it truly hung. For the protocol reviewer.
- The sleep reference ranges (deep 20 to 60%, light under 55%) come from vendor strings and do not match common references (deep about 13 to 23%, REM 20 to 25%). Not changed: no demonstrable failure, and the right numbers for a wrist estimate are the owner's call.
- The fertile window is 10 days and weeks start on Sunday, both vendor values. A locale week start is a feature decision.
- `router.push` from a tile can fire twice on a very fast double tap. Harmless, one extra back.
- `ageOf` uses the year only, so it can be off by one before a birthday.
- Large font scale was read through, not rendered. Tiles use `minHeight`, but a one-line subtitle will truncate.

## Verification

Baseline: 928 tests, typecheck and lint clean. No build was run and `dist/` was not touched.

After: 1042 tests pass, 0 fail (full run). The 333 in this audit's scope passed three runs in a row. Typecheck clean, `oxfmt --check` clean, design rule tests pass. Lint has one warning, an unused parameter in `devices/__tests__/DeviceManager.test.ts`, the device reviewer's file. The other reviewers were editing `src/protocols` and `src/devices` during this run, and earlier full runs showed their in-progress tests failing, so re-run once they finish.
