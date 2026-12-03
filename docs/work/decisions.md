# Owner decisions, 2026-11-02

Status: all four applied, static checks only. Nothing here has run on a phone. JS only, no native change. Nothing committed: commits only when the owner says.

## 1. Buds tone switch removed

The app is English only, so the voice language option is gone: no row, sheet, control, tile status or snapshot field, no `setToneLanguage` or `readToneLanguage`. Panel type 1001 is dropped by `parsePanel` (`IGNORED_LAYOUTS`), so it is not listed as unsupported either and `readCmdIds` no longer holds 0x19. The other reads keep their order. The `QCY.VoiceName` decoder went too: removing it touched no other command, and `hexKey` stays for Standby. A report of 0x19 from the buds is ignored. Nothing is sent to change the language. The Find device opcode 0x19 is JL RCSP, a different thing, and is untouched.

Modes now follows the switches alone: the tile hides with none, and its fallback line is "Gaming, sleep, dual device".

## 2. Sleep ranges

See `docs/work/screens-health.md`. Two calls the brief did not spell out:

- **Light with no REM.** The vendor hides REM on S7, and with none reported REM time counts as light, so 50 to 60% would read High every night. Light then uses 70 to 85%, the light and REM ranges added, labelled "with REM". To undo it, make `lightRange` return `SLEEP_RANGES.light`.
- **Denominator.** Shares stay shares of all four stages, awake included, so label and on-screen number agree. Guidance is usually quoted against sleep alone, so with 10% awake a share reads about a tenth lower.

Bedtime and wake rules removed: unused, and not meaningful guidance. Labels appear on Week and Month only, as before.

## 3. Saturday week start

Superseded: Saturday is now only the default of a setting, see `docs/work/week-start.md`. `weekStart` is passed to `dayOfWeek`, `weekOf`, `last8Weeks`, `periodOf`, `canGoForward`, `periodLabel`, `monthGrid`, `weekDays` and `repeatText`.

Left alone on purpose: `WEEK_CYCLE` bits and every wire mask. The "Weekdays" alarm chip stays the Monday to Friday mask (62), since that is what the word means on the watch. The weather's next days and the cycle tile's next days run from today, not from a week boundary.

Tests: Friday and Saturday boundary, month and year crossings, New York, Havana (no midnight on the change day) and London changes.

## 4. Reset app data

- **Where:** under Try again on the failure screens: `DeviceGate` in its failed state (Today, Devices), and `ErrorScreen` for a `LocalReadError`. Separate danger button, then `RESET_CONFIRM` naming what is lost.
- **Never automatic:** only `ResetAppData.tsx` calls `resetAppData`, after a yes in `runAppReset`. Nothing in startup does, and a source-scanning test holds that.
- **Transient failures:** the button appears only when `checkDatabase` says damaged (`PRAGMA quick_check`, or an open failure). Locked, busy, disk full, out of memory and timeouts count as transient: only Try again shows. Even when damage is misread, nothing happens without the press and the yes.
- **Transactions:** `SerialDb.hold` stops new work and waits up to 5 s. If a transaction outlasts that, the reset is refused and nothing was touched. A running sync refuses it too.
- **Devices:** read before the delete from the open connection, or a throwaway one. If unreadable, what the running app holds in memory stands in, and otherwise they must be added again, which the owner is told.
- **Handle:** the serial wrapper is now the one `Db` handle for the life of the process, and a reset swaps the connection under it. This matters because the foreground service keeps the JS runtime alive after the app is closed, so "reopen" alone would not rebuild repositories or the wire log's store.
- **Restart:** with nothing loaded it runs `startApp` straight away. If the manager is already loaded it says "Close QCY and open it again to finish". Data is already replaced by then; reopening remounts the screens. In that case settings and profile stay in memory until the process ends, and are saved back on the next change.

Not removed: photo face image files on disk stay as orphans, cached weather (AsyncStorage) and app lock (native prefs) are outside the database. Watch data still on the watch can sync again, as the sync cursors are gone.

Check on a phone: real corruption (for example overwrite `qcy.db` with adb on a debug build), that the sheet appears, that devices survive, that `deleteDatabaseAsync` is not refused. Its Android message "not found" is treated as already gone.

Tests: `src/db/__tests__/serial.test.ts`, `reset.test.ts`, `src/features/devices/__tests__/resetFlow.test.ts`. Not testable here: the screens and expo-sqlite itself. `db/index.ts` wiring is covered by typecheck and review only.
