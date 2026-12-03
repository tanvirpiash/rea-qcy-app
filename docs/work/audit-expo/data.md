# Expo audit: data and state

Scope: `src/db`, `src/store`, `src/cloud`, `src/health`, feature hooks and data loading, `src/lib`, plus the call sites they reach. Read-only, 2026-11-02. No tsc, tests or builds were run. Library facts were read from `app/node_modules` (expo-sqlite 58.0.15, expo-file-system 58.0.13, @tanstack/react-query 5.105.1, zustand 5.0.16). Items already fixed in `docs/work/audit-app.md` and the settled decisions are not repeated.

Counts: Critical 0, High 2, Medium 7, Low 12.

## High

### 1. File writes and copies are async in SDK 58, and nothing awaits them

- Severity: High
- Where: `src/features/me/exportRun.ts:43`, `src/ble/wireLogInstance.ts:25` and `:33`, `src/app/me/profile.tsx:137`, `src/features/watch/photoFace.ts:38`, `src/cloud/queries.ts:303`
- What is wrong: in expo-file-system 58, `File.write`, `File.copy` and `File.move` return `Promise<void>` (`src/internal/NativeFileSystem.types.ts:211`, `:93`, `:103`; `AsyncFunction("write")`, `AsyncFunction("copy")`, `AsyncFunction("move")` in `FileSystemModule.kt:188`, `:254`, `:264`). The sync versions are `writeSync`, `copySync`, `moveSync`. All five call sites use the async name and drop the promise, so the surrounding `try/catch` never sees a failure, and the code after them runs before the bytes exist. `promote(): void` and `keepPhoto(): string` hide it in their types.
- How it should be: `await` the async form everywhere. `keepPhoto` becomes async and is awaited before `customDials.add`. `DialFileStore.promote` returns `Promise<void>` and `fetchDialFile` awaits it inside its `try`.
- Failure scenarios:
  - Export with the phone nearly full, or to a folder that goes away: the toast says "File saved", the file is empty or short, and the rejection is unhandled. This is the owner's only copy of local-only health data.
  - Debug log export reports done before the file is complete.
  - Avatar: `setAvatarUri(target.uri)` runs while the copy is in flight, so the preview can load a file that does not exist yet. If the copy fails, the broken URI is saved and "Could not use that photo" never shows.
  - Photo face: `customDials.add` stores a URI for a file that may never appear, so the saved list shows a blank tile for ever.
  - Dial `.part` move: a failure is an unhandled rejection after the mutation has already resolved.
- Confidence: confirmed by reading code. The exact visual effect of the avatar race needs a device test.
- Status: fixed. Every write, copy and move is awaited: `exportRun.ts`, `wireLogInstance.ts`, `photoFace.ts` (`keepPhoto` now async, its one call in `screens/PhotoFace.tsx` awaited), `DialFileStore.promote` returns a promise and `fetchDialFile` awaits it inside its try. The avatar copy in `src/app/me/profile.tsx:137` belongs to the UI agent and is not changed here.

### 2. Sleep sync can cut the start off a night, and a changed night leaves its old row behind

- Severity: High
- Where: `src/protocols/watch/sync.ts:72-76`, `src/db/repositories/health.ts:181-210` (`saveSleep`, line 185), driven by the 20 minute periodic sync in `src/devices/DeviceManager.ts`
- What is wrong, part one: the sleep range starts at local midnight of the cursor's day minus one hour, always 23:00 the day before. The formula comes from the vendor, which syncs rarely. This app syncs every 20 minutes while connected, so with the phone by the bed the cursor is past midnight before the night ends. Bed at 22:30, sync at 00:30, then the morning sync asks from 23:00. If the watch clips records to the range, the first 30 minutes are gone (`docs/re/watch-protocol.md:3782` lists clipping as unknown). `integrity()` then invents a START at the first record it got, so the stored night has the wrong bedtime and total.
- What is wrong, part two, independent of clipping: `saveSleep` replaces a night only by exact `start`. `groupAndMerge` decides sessions from whatever range arrived, so two sessions from one sync can merge in a later one, or a start can move. The old row stays. A stale row then overlaps the new one, and shows up as a nap or feeds `mainSleep`. Nothing ever removes it.
- What is wrong, part three: if the watch returns a night still in progress, `integrity()` adds its END marker at `first.start` (`commands/sleep.ts:60-67`), so `quit` equals `enter` in `summarizeSleep`. That stores a zero-length or bad row keyed on the real start. A later truncated range will not have that start, so the bad row is permanent.
- How it should be: start the sleep range from a window that always covers the whole night, such as cursor minus 24 h. In the same `saveSleep` transaction, delete every stored session overlapping the incoming `[start, end]`, not just the same `start`. Emit only sessions with a real END record.
- Failure scenario: bed before 23:00 with the phone nearby. Every morning shows bedtime 23:00 or later and a short total, and duplicates or 0-minute naps can appear in the sleep detail.
- Confidence: the overlapping-row fault is confirmed by reading code. The truncation and the in-progress row depend on the watch's clipping and need a device test.
- Status: fixed. Part one: the range starts at the last local noon at least 24 h before the cursor (noon, so the start itself is unlikely to cut a stored sleep). Part two: `saveSleep` deletes every stored session overlapping the incoming one, touching edges excepted. Part three: `completeSleepRuns` in `sync.ts` keeps only runs with a real END, and drops a first run with no START, which would otherwise replace a whole stored night with its clipped tail. Whether the watch clips is still a device test.

## Medium

### 3. The serial queue does not isolate transactions: anything else on the connection joins them

- Severity: Medium
- Where: `src/db/serial.ts:40-47`
- What is wrong: `statement` runs at once while a transaction is open, for all callers, because it cannot tell the transaction's own work from unrelated work. It is one connection, so unrelated writes commit or roll back with that transaction, and reads see its uncommitted state. The wire log opens a transaction every 2 seconds during BLE traffic, and sync opens long ones, so the windows are frequent. Update hook events also fire per write, not on commit, so `useLiveQuery` reads land inside open transactions by design. A rollback sends no event, so a screen can keep showing rows that no longer exist.
- How it should be: hand the transaction a scoped handle, `withTransactionAsync((tx) => ...)`, have repositories use `tx`, and queue every outside write behind `tail`. Give reads a second read-only connection: WAL gives them a clean snapshot without waiting. Refresh live queries after commit rather than on each row.
- Failure scenarios:
  - `saveSleep` deletes then reinserts a night. A live read between the two shows "No data yet" or a night with half its stages, on every re-sync, then corrects itself.
  - A settings save lands inside a sync transaction that then rolls back on a full disk, or the process dies before COMMIT. The setting is lost while memory still holds it, and the log shows no failure.
- Confidence: confirmed by reading code. How often the flicker is visible needs a device test.
- Status: fixed. `withTransactionAsync((tx) => ...)`: repositories use `tx`, every outside write queues behind `tail`, reads use a second connection with `query_only` (`useNewConnection: true`). `ChangeFeed` (`db/changes.ts`) holds table events while a write runs and sends them when it ends, so live queries refresh after commit and after rollback. Reset closes both connections. Calling the outer handle inside a transaction now deadlocks by design: only `tx` may be used there, and no repository does otherwise.

### 4. `useLiveQuery` returns the previous key's data for the new key

- Severity: Medium
- Where: `src/db/hooks.ts:53` (`return data`), used by `src/features/health/MetricDetail.tsx:217-234`
- What is wrong: when `key` changes, the hook still returns the old result until the new read lands. `MetricDetail` then runs `buildMetricView` with the new period and old rows. There is no loading state between them, and the data has no key of its own to compare.
- How it should be: return `undefined` when `loadedKey !== key`, or return `{ data, isStale }` so the chart can dim old data on purpose.
- Failure scenario: `buildMetricView` filters the old rows to the new period. Paging to the previous day leaves nothing, so "No data" flashes and the fade-in plays on it, then the chart pops in with no animation. Day to Week keeps only the one day's rows, so the hero shows that day as the week's total for a moment. Worse on month views, whose reads are the slowest (finding 6).
- Confidence: confirmed by reading code.
- Status: fixed. Returns `undefined` until the current key has loaded (`resultFor` in `live.ts`). `MetricDetail` already shows its skeleton for that. `kind` and the maximum heart rate joined its key, since the data shape and bands depend on them.

### 5. Live queries throttle rather than settle, and reads can overlap without limit

- Severity: Medium
- Where: `src/db/live.ts:26-44`
- What is wrong: the timer is a 100 ms throttle: while writes continue, a read starts every 100 ms. Nothing waits for the previous read, and `mine === generation` throws away all but the newest result. If a read takes longer than 100 ms, as a month of heart samples will, reads pile up on the native queue, and every result is dropped until writes stop. `wire_log` rows also send one JS event per row to every mounted listener (`SQLiteModule.kt:219`), and only the set lookup filters them.
- How it should be: one read in flight at a time, plus a dirty flag that runs one more after it. Use a longer trailing debounce with a maximum wait, or a single signal from `runSync` when it finishes. Keep the wire log in its own database file without `enableChangeListener`.
- Failure scenario: the first sync brings up to 10 days of minute rows. With Today and a metric screen open, each tile re-reads every 100 ms through the whole transaction, the JS thread stays busy, and the open chart stays stale until the end.
- Confidence: logic confirmed by reading code. The real cost needs a device test.
- Status: fixed. One read at a time plus a dirty flag, trailing debounce of 150 ms with a 1 s maximum wait, every finished read is delivered. One native listener shared through `ChangeFeed`, removed when nothing is mounted. The wire log moved to its own file `qcy-wire.db` with no change listener; Reset app data still clears it, as `RESET_CONFIRM` promises.

### 6. Week and month views load every raw sample into JS

- Severity: Medium
- Where: `src/features/health/MetricDetail.tsx:84-89`, `src/health/vitals.ts:21-32`, `src/health/activity.ts:54-65`, `src/db/repositories/health.ts:245-264`
- What is wrong: samples are per minute (`frameToRecords`, `time = startTime + offset * 60`). A month of heart rate can be tens of thousands of rows through `getAllAsync`, then filtered and bucketed in JS on the render path, and repeated on every change (finding 5). The charts need one min, max and average per day. Today has the same shape at a smaller size: `useHeartRates(addDays(today, -1), today)` fetches two days to show five hours (`src/features/health/today/Tiles.tsx:71`, `:97`, `:123`).
- How it should be: `SELECT calendar, MIN(rate), MAX(rate), AVG(rate), COUNT(*) ... GROUP BY calendar` for weeks and months, plus band counts with `SUM(CASE ...)` for the shares. Add a `since(time)` read on the primary key for the trend tiles. Keep raw rows for the Day view only.
- Failure scenario: after some months of history, the Heart rate Month tab takes a visible pause on each pager step, and paging quickly starts overlapping reads.
- Confidence: code path confirmed. Row counts depend on the watch's measuring interval, so the cost needs a device test.
- Status: fixed. Week and month views use `heartRateDays`, `oxygenDays`, `stressDays`, `activityDays` (GROUP BY calendar, SUM(CASE-style) bands) and `metricSummaries.test.ts` proves every shown value equals the raw-sample route for both week and month. `heartRatesSince`, `oxygenSince`, `stressSince` and the hooks `useRecentHeartRates`, `useRecentOxygen`, `useRecentStress` exist. The Today tiles now use `useRecent*(5)`, and the old three hooks are gone. Fixed.

### 7. Row-at-a-time writes cost three bridge hops each

- Severity: Medium
- Where: `src/db/repositories/health.ts:98-109`, `:131-152`, `:159-170`, `:182-208`, `src/db/repositories/wireLog.ts:8-19`
- What is wrong: `db.runAsync` is prepare, execute and finalize, each its own awaited native call (`expo-sqlite/src/SQLiteDatabase.ts:393-402`). Every row repeats that inside the transaction. Findings 3 and 5 grow with how long these transactions stay open.
- How it should be: add `prepareAsync` to `Db` and reuse one statement per loop, or insert in chunks with multi-row `VALUES`. `bun:sqlite` tests can support either through the same interface.
- Failure scenario: first sync or a rebind brings 10 days at one row a minute, up to 14,400 heart rows. That is a long transaction with the sync wake lock held, and everything else on the connection joins it meanwhile.
- Confidence: confirmed by reading code. Duration needs a device test.
- Status: fixed. `repositories/batch.ts` `insertMany` writes up to 100 rows per statement, which needs no change to `Db` and costs fewer bridge hops than a reused prepared statement. An empty save opens no transaction.

### 8. `sleep()` is N+1, and multi-statement reads have no snapshot

- Severity: Medium
- Where: `src/db/repositories/health.ts:284-315`
- What is wrong: one query per session for its stages. The Today tile does 7 on every change, a month 30, and export "Everything" one per night, sequentially. Each is three bridge hops, and they interleave with a sync's delete and insert, so a session and its stages can come from different moments.
- How it should be: one query for stages by `session_start BETWEEN` the first and last session start, grouped in JS, or a join. The primary key `(session_start, start)` already serves it.
- Failure scenario: scrubbing back through sleep months is slow, and during a sync a night appears with `stages: []` while its totals are present, so the Day chart draws empty.
- Confidence: confirmed by reading code.
- Status: fixed. One LEFT JOIN statement, so a session and its stages always come from one snapshot.

### 9. Export holds everything in memory and on one JS string

- Severity: Medium
- Where: `src/features/me/exportRun.ts:16-45`, `src/features/me/model/exportData.ts:16-28`
- What is wrong: "Everything" reads all rows through `getAllAsync`, then `JSON.stringify(..., null, 2)` or `toCsv` builds one string on the JS thread. Nothing yields and there is no progress: only `busy`. Size grows with every year of history, and history never expires. The picker opens after all that work, so dismissing it wastes it, and the first failure of a CSV set leaves earlier files behind.
- How it should be: open the folder picker first. Read a month at a time and append with `write(chunk, { append: true })`, yielding between pages. Check the append path on a `content://` file on the phone first, since `FileSystemFile.write` goes through `outputStream(append)`.
- Failure scenario: a year of minute data freezes the UI for several seconds, and may run out of memory on a large history.
- Confidence: code path confirmed. Time and memory limits need a device test.
- Status: fixed in code, `content://` append unverified. `readBundle` now only counts rows (no screen change needed), `saveBundle` opens the picker first, then reads and appends a month at a time, yielding between pages, and deletes partial files on failure. JSON output is byte for byte what `JSON.stringify(..., null, 2)` gave. `write(text, { append: true })` on SAF uses mode `wa`, which a provider may refuse: then the export fails cleanly with "Nothing saved". Needs a phone test. No progress display: that is a UI change.

## Low

| # | Where | What is wrong | How it should be | Failure scenario | Confidence |
|---|---|---|---|---|---|
| 10 | `src/features/devices/ResetAppData.tsx:21-27`, `src/devices/index.ts:130-141` | After Reset app data, zustand stores keep the old state in memory and `ensureHydrated` is a no-op once hydrated. The next `update()` writes the whole old state back. Live queries get no event either, because the file was swapped. `watchUserId` and `watchClassicMac` sit in the settings blob, so a reset that keeps the watch can drop its user id. | Clear and re-read the stores on the done path, or force a process restart. Keep the watch's user id with the bound device, so it survives alongside it. | The sheet promises settings are gone, then a change brings them back. Or the next launch sends a new id, and the watch treats the phone as a new user (`restarting` phase). | Stale stores confirmed by reading code. Watch reaction needs a device test. |
| 11 | `src/db/repositories/phone.ts:159-165`, `src/devices/index.ts:67` | `seedIfEmpty` uses "no rows" to mean "first run", so an emptied list is refilled at the next launch. `seed()`'s comment promises to keep the user's changes. | Store a seeded flag, in the settings table. | Delete every quick reply: the defaults are back after a restart, on the phone only, so phone and watch disagree. | Confirmed by reading code |
| 12 | `src/features/watch/screens/Contacts.tsx:85-87`, `src/features/watch/screens/PickContacts.tsx:111` | Replacing the emergency contact is remove then add, and adding picks is a loop, each without a transaction. | `contacts.replaceList` and `contacts.addMany` in one transaction. | A failure or kill between the two leaves no emergency contact on the phone while the watch still has the old one. | Confirmed by reading code |
| 13 | `src/features/health/cycleSync.ts:50-55`, `src/app/(tabs)/index.tsx:72-75` | A device-session duty lives in a Today screen effect, and reads a persisted flag with no hydration wait. | Call it from `onWatchSession`, after `ensureHydrated`. | Watch reconnects while the process runs from the service with no UI: the changed cycle waits until the app is opened. | Confirmed by reading code |
| 14 | `src/app/me/settings.tsx:62-64` | Clear cache resets `goalFlags` with no `day`, so `checkTodayGoal` treats the day as fresh. The message does not mention goals. | Leave goal flags out of Clear cache. | Clear cache after hitting a goal, and the "Goal reached" sheet shows again today. | Confirmed by reading code |
| 15 | `src/cloud/queries.ts:64-66`, `:122-126` | `source` and `deviceName` are used by `queryFn` but are not in the query key, so a UI weather read and a watch read share one entry, and which `source` the server sees depends on who asked first. | Add them to the key, or drop `source` from the shared query. | Harmless in practice today, and the entry is correct for both. Wrong if the server ever varies by `source`. | Confirmed by reading code |
| 16 | `src/cloud/instance.ts:46` | `Platform.OS === "android"` branch, against the Android-only rule. It is always true. | Remove it. | None at runtime. | Confirmed by reading code |
| 17 | `src/cloud/queries.ts:361-381`, `src/ble/wireLogInstance.ts:22-27` | Dead code: `useProduct` and `productListQuery` have no caller, and nor does `exportWireLogToCache`. | Delete them. | None at runtime. | Confirmed by grep |
| 18 | `src/app/(tabs)/me.tsx:20`, `src/app/me/profile.tsx:107`, `src/features/watch/screens/Calls.tsx:182`, `Display.tsx:102`, `Health.tsx:43`, `Notifications.tsx:135` | Whole-store subscriptions. Each screen re-renders on any setting, including ones the watch writes during a reconcile. | Field selectors, as the rest of the app does. | Small: an extra render of a settings screen per change. | Confirmed by reading code |
| 19 | `src/app/me/profile.tsx:136-139`, `src/db/repositories/personal.ts:107` | Every photo pick makes a new `avatar-*.jpg`, and neither the old one nor a discarded pick is ever deleted. `weight_records.bmi` stores a derived value that goes stale when height changes. | Delete the previous file on save. Compute BMI when read. | `documents/` slowly fills, and the history shows a BMI that disagrees with the current height. | Confirmed by reading code |
| 20 | `src/features/me/model/profile.ts:11-14` | In imperial mode height goes through whole inches, so opening the profile and pressing Save rewrites 171 cm as 170 cm. | Only convert a field the user changed. | The saved height drifts, and is pushed to the watch. | Confirmed by reading code |
| 21 | `src/features/health/model/metricView.ts:261-265`, `src/db/repositories/health.ts:6-14` | Day charts use `minute` as x, which repeats during the DST fall-back hour, so a sorted-by-time line steps backwards for an hour. Keys and days stay correct. | Plot `time` for Day views. | One day a year in a DST zone, in one chart. Irrelevant in zones without DST. | Confirmed by reading code |

### Low finding status

- #10: fixed. `replaceDatabase` now tells `onDatabaseReplaced` listeners: stores on the settings table go back to defaults in memory (`resetsWithDatabase`, keeping `watchUserId` and `watchClassicMac` while the watch stays bound) and every live query re-reads. `src/features/buds/prefs.ts` is included. The watch's reaction after a reset is untested on hardware.
- #11: fixed. `seedIfEmpty` uses a `seeded.quick_replies` row in the settings table. Name kept, so `src/devices/index.ts` needs no edit.
- #12: fixed. `contacts.replaceList` and `contacts.addMany` exist with tests, and `screens/Contacts.tsx` and `screens/PickContacts.tsx` call them.
- #13: fixed. `flushCycle` waits for hydration of its own flag and the profile. `DeviceManager.onWatchSession` calls it through a new `flushCycle` dep, after history sync so a 30 s push timeout cannot hold that up, and a failure does not cost the weather. Today's effect also fired on a gender change, so `devices/index.ts` flushes on that too. Tested in `DeviceManager.test.ts`.
- #14: fixed. Clear cache no longer touches `goalFlags`.
- #15: fixed. `source` and `deviceName` are in the query keys. Wire requests are unchanged; the UI and the watch now each fetch their own weather entry.
- #16: fixed.
- #17: fixed. `productListQuery`, `useProduct`, the `productList` key and `exportWireLogToCache` deleted.
- #18: fixed. Field selectors in `Calls`, `Display`, `Health`, `Notifications` and `(tabs)/me.tsx`. `me/profile.tsx` takes a snapshot of the store when it opens, as it is an edit form that holds drafts, and subscribes only to `update`.
- #19: fixed. The `bmi` column is gone, export works it out from the current height, and Save deletes the replaced avatar. Also fixed: in `pickPhoto` a local `picked` shadowed the ref of that name, so `picked.current` was never tracked and abandoned picks were never deleted (typecheck caught it).
- #20: fixed. `heightFromInput(value, units, savedCm)` keeps the saved height when the field was not changed, and `me/profile.tsx` passes the height it opened with.
- #21: fixed differently. `time` would be wrong on a day whose rows were stored in another zone, because `minute` is deliberately kept from when it was written, and it would also need a 25 hour axis. So x stays `minute` and never moves backwards: the repeated hour stacks at one x and labels stay true.

## Checked and fine

- All HTTP goes through TanStack Query. The only network calls are `queryFn`s and one `useMutation` in `cloud/queries.ts`, plus two `fetchQuery` wrappers. No component calls `fetch`, and `cloud.data` and `cloud.request` appear only in `queries.ts`.
- `networkMode: always` with `refetchOnReconnect: true`, retries bounded and off when offline, 404 not retried. Persist: only `meta.persist` successes, `gcTime` equals `maxAge`, and a buster. `controlPanelQuery`'s `select` is correctly bypassed by `fetchControlPanel`, which parses by hand.
- 401 flow: single flight on session and on storage read, one retry, a fallback to a new guest, corrupt storage reads as none. Concurrent refresh is reused.
- `File.downloadFileAsync` in 58 honours `signal` (`File.ts:445-492`), so the dial deadline does cancel. `file.delete`, `file.create` and `Directory.createFile` are sync.
- `withTransactionAsync` in 58.0.15 is still plain BEGIN and COMMIT on the shared connection, as `serial.ts` says. `PRAGMA foreign_keys` is per connection and runs in `migrate` on every open, outside a transaction, so the sleep cascade works.
- `deleteDatabaseAsync` removes the `-wal` and `-shm` files too (`SQLiteHelpers.kt`). The update hook sends `tableName` per row, all tables are rowid tables, and the listener is removed on stop.
- Zustand: no selector returns a new object or array. Module subscriptions in `devices/index.ts` run once per singleton, and `DeviceManager.boot` guards its own subscribing. `tableStorage` keeps writes off until a read, and `persist` writes keep order through the FIFO native queue.
- Hydration: Today's cards stay hidden until `boot` fills `watch.bound`, which waits for `storesHydrated`, so defaults do not flash. `CycleGate` and `GoalReached` check hydration.
- Sync: each kind's cursor moves only after its rows commit, a partial fitness read keeps the cursor, upserts are idempotent, and `runSync`'s `now` is seconds where it should be. Cursors clear on unbind, and Delete history leaves them so the rows do not come back.
- Health math: `calendar.ts` works on dates, not 86400 s, and `daysBetween` uses UTC. `basicStats` loops rather than spreading, so large arrays cannot overflow the stack. `shiftAnchor` lands months on the 1st. Empty aggregates give 0.
- UI refresh after a sync: every health screen is on `useLiveQuery` with the right tables, and `todayActivity` takes the freshest of live, stored and summed.
- Indexes: every health table has `calendar`, and `time` is the rowid, so `latest*` are O(1). `wire_log` is capped at 50,000 rows, and its pending backlog is capped too. `sync_cursors` and `bound_devices` are small. Health tables grow without a limit by design, at sizes SQLite handles easily.
