# Whole-app Expo audit (2026-11-02)

**All findings are handled, see the Status line under each one in `audit-expo/`. The owner settled the six sign-off items on 2026-11-02, see `docs/PROGRESS.md`. Nothing has been compiled or tried on a phone.**

Static review of about 35k lines of TypeScript and 3.2k of Kotlin. Nothing was compiled or run for it, and no code was changed. Detail, fixes and "Checked and fine" lists are in `audit-expo/platform.md`, `data.md`, `ui.md` and `native-devices.md`.

| Area | Critical | High | Medium | Low |
|---|---|---|---|---|
| Platform | 0 | 1 | 3 | 7 |
| Data and state | 0 | 2 | 7 | 12 |
| UI | 0 | 2 | 10 | 13 |
| Native and devices | 0 | 1 | 2 | 4 |
| Total (64) | 0 | 6 | 22 | 36 |

The six High findings were rechecked against the code and installed packages. Medium and Low findings carry the reviewers' verification only, except where noted.

## High

1. **Alarms can be overwritten.** `src/features/watch/screens/Alarms.tsx:174-187, 216-222`. Add is offered while the read is running or after it failed, and `commit` sends the whole list. Code confirmed. Whether the watch clears omitted slots needs a device test.
2. **File writes are not awaited.** `File.write`, `copy` and `move` are `AsyncFunction`s in `expo-file-system` (`FileSystemModule.kt:188, 254, 264`). Sites: `src/features/me/exportRun.ts:43`, `src/ble/wireLogInstance.ts:25, 33`, `src/app/me/profile.tsx:137`, `src/features/watch/photoFace.ts:38`, `src/cloud/queries.ts:303`. Failures skip every `try/catch`, and success can be reported early. Confirmed.
3. **Sleep sync.** `src/protocols/watch/sync.ts:72-76`, `src/db/repositories/health.ts:185`. The range starts at 23:00, so an earlier bedtime can be cut if the watch clips to the range (device test). `saveSleep` replaces only an exact `start`, so a moved night keeps its old row (confirmed).
4. **Reconnect stalls with the screen off.** `src/devices/DeviceManager.ts:599-601, 806-812`, `src/devices/supervisor.ts:112`, `src/ble/plxCentral.ts:164`. The alarm is cancelled on disconnect, retries are JS timers, connects are short and direct. Path confirmed, delay needs a device test.
5. **No keyboard handling on pushed screens.** `components/TopBar.tsx:99-110`, `app/metric/weather-location.tsx:87-98`, `features/watch/screens/PickContacts.tsx:193-210`. Only `Sheet` compensates, and edge-to-edge is on. Needs a device test.
6. **Auto Backup is on.** `android:allowBackup="true"` in the generated manifest, nothing in `app/app.json`. A restore can bring back an old database, against the clean reinstall the no-migrations rule relies on. Manifest confirmed, whether this phone has a backup is not.

## Medium, grouped

- **Expo and library currency:** deprecated `Gesture.*` and `runOnJS` throughout (rechecked); fonts loaded at runtime instead of the config plugin; no `anchor` on the root stack; `withReleaseSigning` not idempotent, so plain `expo prebuild` fails.
- **React Compiler:** 11 `try/finally` sites and 9 lint suppressions silently skip compilation, including Today and the watch hub (`finally` bailout rechecked in compiler 1.0.0).
- **Local data:** transactions not isolated (`db/serial.ts`), `useLiveQuery` returns the old key's data while paging (rechecked), overlapping live reads, week and month views load raw samples into JS, row-at-a-time writes, N+1 in `sleep()`, export held in memory.
- **UI behaviour:** `Sheet` has no height limit, concurrent alarm commits, contacts permission not rechecked on return, Goal reached sheet over any screen, Back drops Profile and Cycle edits, stepper hold, time wheel commits mid-fling, Devices tab flashes "No devices".
- **Native:** ble-plx leaves the old GATT session across a JS reload (dev only); forwarded notifications, SMS and calls run with no wake lock.

## Clean

Native folder generated and ignored, module wiring, startup order, permissions, foreground service rules, dependencies, Kotlin and JS contract (all 15 events and all functions), Router structure, error boundaries, back handling, safe areas, effect cleanup, reduced motion, list virtualisation, one-home rule, Lucide and token use, all HTTP through TanStack Query.

## Fix order

1. `allowBackup: false`, await the file writes, block alarm edits until the list is read.
2. `saveSleep` overlap, sleep range after a device check, keyboard handling.
3. Reconnect wake-ups and wake locks for forwarding, with a device test. Needs a native rebuild.
4. `useLiveQuery` key, then the database read costs.
5. `try/finally` and suppressions, then the gesture and worklet migration.
