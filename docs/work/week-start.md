# Week start and clock changes

Static checks only: typecheck, lint and 1199 tests pass. Not seen on a phone.

## Week start

Me > App settings > Start of week: any of the seven days, Saturday by default. Stored as `weekStart`, a `Date.getDay` value, validated against `WEEK_STARTS` when settings load.

It is app-only (`APP_ONLY_SETTINGS`), so changing it sends nothing to the watch. Alarm repeat bits (`WEEK_CYCLE`) never move: only the order of the day picker and repeat text changes. "Weekdays" stays the Monday to Friday mask.

Used by the period model (week ranges, pager label, forward limit), `MonthCalendar` and the cycle calendar through `monthGrid`, and the alarm picker through `weekDays` and `repeatText`. Week and month ranges are worked out when read, so nothing stored changes with the setting.

## Clock and time zone changes

There is no timezone setting: the app follows the phone.

`PlatformMonitors.kt` listens for `ACTION_TIMEZONE_CHANGED` and `ACTION_TIME_CHANGED` and emits `timeChanged`. `DeviceManager.onTimeChanged` then:

1. Clears the sync and weather gaps, which would otherwise hold both back after a clock set backwards.
2. Bumps `clockChanges`, which makes `useToday` recheck the day at once.
3. After a 2 s debounce: refreshes the stored status and the notification, sets the watch time, waits for any running sync, syncs, and pushes weather.

The sync comes after the time lands, because until then the watch totals belong to its old day and would be saved under the phone's new one. A watch that is not ready gets the time when its session comes up.

`summaryDay` records the day a summary was read as text. A timestamp would give a different day once the zone has moved.

## Limits

- The installed dev build v1.0.2 has no `timeChanged` Kotlin, so the JS listener stays silent until a native rebuild. Everything else above reloads live.
- Daylight saving sends neither broadcast, so the watch keeps the old hour until its next session. Nothing handles this yet. Neither broadcast is needed in a zone without daylight saving.
