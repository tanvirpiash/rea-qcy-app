# Hidden watch features: implementation (owner's list 3, 4, 5, 6, 7, 8, 10, 11)

**REMOVED 2026-11-04 (owner):** phone left behind (10). On hardware `01 A5 AB 05 01 01` flipped general-config slot 5 (the `01 A5 AA 01` 'jump rope' TLV) from 0 to 1, writing 0 did not clear it, and the link degraded for about 25 min. The command was removed from the protocol layer too. Everything else read back correctly after restarts.

Status 2026-11-04: done, static only. Nothing built, nothing sent to the watch, no phone run. Research and vendor refs: `docs/work/hidden-features-watch.md` (its section numbers differ from the owner's list; both are given below).

Verified: `bun run typecheck` clean, `bun run lint` clean, oxfmt on the changed files (whole `src` checks clean), `bun test` 1391 pass, 0 fail (92 files). `expo-doctor` not run (no dependency or config change).

## How it fits together

Every feature is a watch setting, so each one is a field in `app/src/store/settingsModel.ts` and an item (or a change to an item) in `WATCH_CONFIG` (`app/src/devices/watchConfig.ts`). Screens only call `update()`. `reconcile` sends the item when its value differs from what the watch last accepted, offline changes go out at the next session, and items with `read` adopt the watch's own value (first session: the watch wins). A refused item lands in `useWatchStore().configFailed`; besides the existing generic banner, the new rows show "The watch has not accepted this yet" as their subtitle (`useConfigFailed(name)` and `NOT_ACCEPTED` in `app/src/features/watch/ui.tsx`). A refused item is retried at the next reconcile (next settings change or next session).

None of the new fields is app-only, so all of them wake reconcile (`APP_ONLY_SETTINGS` unchanged).

## Per feature

### 3. All-day Do not disturb (research section 2)

- Setting `disturbAllDay` (default off). The `doNotDisturb` item now sends `allDay = disturbAllDay` instead of a fixed 0; the schedule fields are sent unchanged alongside it, so the watch keeps the nightly window for when all day ends.
- Bytes: `01 EA AB 01 08 <allDay> <timing> <fromH> <fromM> <toH> <toM> 01 01`. Example, now on with 22:00-08:00 scheduled: `01 EA AB 01 08 01 01 16 00 08 00 01 01`.
- Read (`01 EA AA 01`) and push (`01 EA AC 01`) both adopt `allDay` into `disturbAllDay`. Change from before: all day used to be read as "schedule on, 00:00-23:59", which overwrote the owner's schedule. Now, while all day is on, a window of 00:00-00:00 or 00:00-23:59 is treated as "no schedule" and the saved schedule is kept; a real window is adopted with its timing flag.
- UI, Display and controls > Do not disturb: "Do not disturb now" switch above "Scheduled". Two switches with different jobs: now (until turned off, here or on the watch) versus a nightly window. While both are on, Scheduled reads "Takes over again when Do not disturb now is off". The control centre's Display tile says "Do not disturb is on" while it is.
- Close-vibration and close-message flags stay 1/1 (research: what 0 does is unknown). Not offered.
- Confidence: high (the watch reports the field).

### 4. Separate high and low heart-rate alerts (research section 13)

- `alertHeartRateOn` is gone, replaced by `alertHighHeartRate` and `alertLowHeartRate` (both default to the product's `alertHeartRateOn`, false). The single `heartRateAlerts` item became `highHeartRateAlert` and `lowHeartRateAlert`, each with its own read and push.
- Bytes: high `01 E1 AB 03 02 <en> <limit>`, low `01 E1 AB 04 02 <en> <limit>`. Reads `01 E1 AA 15` / `AA 16`, pushes `AC 05` / `AC 06`, each now changing only its own switch (before, either push flipped the shared switch).
- UI, Health monitoring > Heart rate: "High heart rate alert" with its limit slider, then "Low heart rate alert" with its slider. Each slider shows only while its switch is on.
- Confidence: high (watch answered both reads separately).

### 5. Measurement intervals (research section 3)

- New `heartRateInterval` (default 10). SpO2 (`oxygenInterval`) and stress (`moodPressureInterval`) already went out and were read back; they now have UI.
- Offered: 10, 30, 60, 120, 180, 240 min (`S7_CAPABILITIES.measureIntervalMinutes`). The set commands carry one byte, so the vendor's 360/480 stress choices are not offered. If the watch reports a value outside the list (for example set on the watch), it is shown as an extra choice rather than lost (`intervalOptions`).
- Bytes:
  - SpO2: `01 C4 AB 03 01 01` (switch), then `01 E1 AB 0C 01 <min>`, e.g. 60 min `01 E1 AB 0C 01 3C`.
  - Stress: composite `01 E1 AB AB` data `AB 07 01 01 AB 0D 01 <min>`, then the mood pair as before (`setStressMonitoring`).
  - Heart rate (new item `heartRateInterval`): composite `01 E1 AB AB` data `AB 02 01 01 AB 0B 01 <min>`, sent only while Auto heart rate is on (the composite also carries the switch). Kept separate from the verified `01 E1 AB 02` switch item, so a refused interval cannot break the switch. Read `01 E1 AA 0B` (never asked before), push `01 E1 AC 07` now consumed.
- UI, Health monitoring: a "Measure every" row under Auto heart rate, SpO2 and Stress, each shown while its switch is on, opening one option sheet.
- Confidence: med-high SpO2/stress (watch reports 10), medium heart rate (read never tried).

### 6. Richer weather (research section 4)

- `toWatchWeather` (`app/src/cloud/weather.ts`) now fills:
  - Today `AB 0C`: wind direction from `wind360` degrees (fallback the 16-point `windDir` name) to the watch's 8 sectors (1 NE, 2 E, 3 SE, 4 S, 5 SW, 6 W, 7 NW, 8 N; 0 when calm or variable). Wind level from `windSpeed` km/h via Beaufort (watch 0 = up to force 2, 1 = force 3-4 ... 9 = 11-12), fallback the top of `windScale`.
  - Today `AB 0F`: humidity (already sent) and UV from today's forecast `uvIndex` (the current conditions have none).
  - Each future day (`AB 0E`): sunrise, sunset, moonrise, moonset as Unix seconds, moon phase, humidity, UV.
- Moon: included, because it is trivial: the server already sends `moonrise`, `moonset` and `moonPhaseIcon` 800..807, which map one-to-one onto the watch's phases 1..8. No local calculation.
- Times: the server gives `HH:mm` on `fxDate`, local to the place. The offset comes from `nowWeather.obsTime` (`+06:00`), else the phone's zone. Missing times (a day with no moonrise) send 0.
- Example from the capture: today `AB 0C 02 08 00` (north, breeze), `AB 0F 02 37 03` (55 %, UV 3); tomorrow sunrise `07 04 6A E9 25 2C` (2026-11-03 06:05 +06:00 = 1793664300).
- Known gap, unchanged: the future block starts tomorrow (`days.slice(1, 7)`), so today's sunrise/sunset never reach the watch. Whether the watch shows any of these fields is unverified (worst case it ignores them).
- No UI: the weather push already runs per session.

### 7. Sedentary reminder days (research section 8)

- New `sedentaryDays` (week bits Sun 0x01 .. Sat 0x40, default 127, never 0; `isWeekDays` guards the store). The `sedentary` item sends it as the cycle byte instead of the fixed 127, and the read adopts the watch's cycle when it is 1..127.
- Bytes: `01 C4 AB 01 08 <en> 00 3C <fromH> <fromM> <toH> <toM> <cycle>`, e.g. weekdays 09:00-21:00 `01 C4 AB 01 08 01 00 3C 09 00 15 00 3E`.
- UI, Display and controls > Sedentary reminder: a "Days" row (while on) opening a "Remind on" sheet. The day picker was taken out of the alarm sheet into `DayPicker` (`features/watch/ui.tsx`) and both use it, so the days follow the app's week start; bits never move. Chips: Weekdays, Every day. Save is disabled with no day chosen.
- Interval: NOT changed, still 60. The research rates other intervals low and unverified (the vendor forces 60 on S7), so the task's condition ("if the research shows them accepted") is not met. Probe to settle it: write 45, read `01 C4 AA 01` back, wait for a reminder.
- Note for the owner: "Weekdays" is Mon-Fri (`WEEK_CYCLE.workdays`, same as alarms), not the Sun-Thu working week; the day toggles cover any other set.

### 8. Date format (research section 10)

- New `dateFormat`: `yyyyMmDd` (default, what was always sent), `ddMmYyyy`, `mmDdYyyy`, `mmDdE`. The `timeFormat` item now sends both: `01 A3 04 01 <date> 08 01 <time>`, date 1 YYYY-MM-DD, 2 MM-DD-YYYY, 3 DD-MM-YYYY, 4 MM-DD weekday. Example 24 h, day first: `01 A3 04 01 03 08 01 02`.
- No read exists, so it is phone-held, as the hour format is. Its applied value changed shape, so it is sent once at the next session.
- UI, Display and controls > Regional: "Date format" row showing today's date in the chosen form, opening an option sheet ("Day first (04-11-2026)"). The separator shown is a guess; the watch face draws its own.
- Unverified whether built-in faces honour it. The watch already acks this packet form.

### 10. Phone left behind (research section 5)

- New `disconnectRemind: boolean | null`, default null. No read exists and the vendor never sends it on S7, so null means "never chosen" and nothing is sent; the first time the owner flips the switch it goes out, and every later change. This keeps an unasked, unverified command off the wire (and out of `configFailed`) for a watch that might not answer it.
- Bytes: `01 A5 AB 05 01 01` on, `01 A5 AB 05 01 00` off.
- UI, Display and controls > Phone: "Phone left behind", "The watch alerts you when it loses the phone".
- Confidence: med-low (vendor S7 path is a stub). If the watch never acks, the row shows the not-accepted subtitle.

### 11. Low SpO2 alert (research section 7)

- New `oxygenLowAlert` (default off) and `oxygenLowLimit` (75, 80, 85, 90; default 90). New item `oxygenLowAlert` with read and push; a reported limit outside those four is ignored (a watch that never stored one).
- Bytes: `01 C4 AB 04 02 <en> <limit>`, e.g. on at 85 `01 C4 AB 04 02 01 55`, off `01 C4 AB 04 02 00 55`. Read `01 C4 AA 03`, push `01 C4 AC 03`.
- Disabling with 00 is unverified (the SDK hardcodes 01; `UNVERIFIED_SPO2_REMIND_SENDS_ENABLE` = true sends the real flag).
- UI, Health monitoring > Automatic checks, under SpO2 while it is on (it needs automatic SpO2): "Low SpO2 alert" switch and an "Alert below" 75/80/85/90 % segmented control.
- Confidence: low-med.

## Files

- `app/src/store/settingsModel.ts`: new fields, `DATE_FORMATS`, `isWeekDays`, validation.
- `app/src/protocols/watch/capabilities.ts`: `measureIntervalMinutes`, `oxygenAlertPercents`.
- `app/src/protocols/watch/client.ts`: `setTimeDisplay` date parameter typed `number` (was the literal 1).
- `app/src/devices/watchConfig.ts`: items `heartRateInterval`, `highHeartRateAlert`, `lowHeartRateAlert`, `oxygenLowAlert`, `disconnectRemind`; `timeFormat`, `sedentary`, `doNotDisturb` changed; new event adoptions.
- `app/src/cloud/weather.ts`: `windDirection`, `windLevel`, `placeTime`, `moonPhase`, mapping.
- `app/src/features/watch/ui.tsx`: `DayPicker`, `useConfigFailed`, `NOT_ACCEPTED`.
- `app/src/features/watch/format.ts`: `intervalText`, `intervalOptions`, `dateFormatExample`, `dateFormatLabel`.
- Screens: `features/watch/screens/Health.tsx`, `Display.tsx`, `Alarms.tsx` (uses `DayPicker`), `ControlCentre.tsx` (tile status).
- Tests: `devices/__tests__/watchConfig.test.ts`, `cloud/__tests__/weather.test.ts`, `features/watch/__tests__/format.test.ts`, `protocols/watch/__tests__/commands.test.ts`, `store/__tests__/persistence.test.ts`.

## Phone checks

Install a build (owner asks), reinstall, bind the watch, open Me > Debug wire log. "Wire" lines are what the log should show.

### 3. Do not disturb now
1. First connect: wire `01 EA AA 01` and its reply. If the watch's own DND was on, the app's "Do not disturb now" shows on and the schedule stays as saved.
2. Display and controls > Do not disturb now: on. Wire `01 EA AB 01 08 01 ...` with an ack. Send a test notification: the watch should stay silent. Tile on the control centre reads "Do not disturb is on".
3. Turn it off: `01 EA AB 01 08 00 ...`; notifications vibrate again outside the schedule.
4. Turn DND on from the watch itself: a push `01 EA AC 01 08 01 ...` (or at the next connect the read) turns the app's switch on without changing the schedule rows.
5. Offline: toggle with the watch away; at reconnect the same packet goes out once.

### 4. Separate heart-rate alerts
1. First connect: reads `01 E1 AA 15` and `AA 16`; switches match the watch.
2. Turn on only Low heart rate alert: wire `01 E1 AB 04 02 01 <min>` only; no `AB 03` packet.
3. Turn on High: `01 E1 AB 03 02 01 <max>`. Move the high slider: only `AB 03` is resent.
4. On the watch (if it has the setting), change one alert: only that switch changes in the app.

### 5. Intervals
1. First connect: wire `01 E1 AA 0B` (new). Note the reply; a timeout is logged as `read heartRateInterval` and skipped for the session.
2. Health > Auto heart rate on > Measure every 30 min: wire `01 E1 AB AB` composite with data `AB 02 01 01 AB 0B 01 1E`, then an FD ack. Reconnect: `AA 0B` should answer `1E`. If not, the row shows "The watch has not accepted this yet" or the value reverts to the watch's.
3. SpO2 every 60 min: `01 E1 AB 0C 01 3C`; reconnect, `01 E1 AA 0C` answers `01 3C`.
4. Stress every 120 min: composite data `AB 07 01 01 AB 0D 01 78` plus the mood pair; `01 E1 AA 0D` answers `01 78` after reconnect.
5. Over a day: readings in Today appear at the chosen spacing.

### 6. Weather
1. Pick a weather place, connect. Wire: today push data contains `AB 0C 02 <dir> <level>` with nonzero direction (unless calm) and `AB 0F 02 <hum> <uv>` with a nonzero UV in daytime.
2. Future push: each `AB 0E 32` block has nonzero `07 04` / `08 04` (sunrise/sunset) and `03 01` 1..8.
3. On the watch's weather screen, look for wind, UV, humidity, sunrise/sunset and moon. Note which appear; anything not shown is ignored by the firmware.
4. Check a sunrise time on the watch matches the phone's weather view for that day.

### 7. Sedentary days
1. Display and controls > Sedentary reminder on > Days: the day row starts on the app's week start (Saturday by default).
2. Choose Sun-Thu, Save: wire `01 C4 AB 01 08 01 00 3C ... 1F` (0x1F = Sun..Thu). Reconnect: the read `01 C4 AA 01` ends with `1F`, and the Days row still shows those days.
3. On a Friday, sit for an hour inside the window: no reminder. On a Sunday: a reminder.
4. Deselect every day: Save is disabled.

### 8. Date format
1. Display and controls > Date format > Day first: wire `01 A3 04 01 03 08 01 02` (24 h) with an ack.
2. Check the date on the default watch face and on any face showing a date: DD-MM-YYYY. Try Month and weekday (`... 04 01 04 ...`).
3. Switch hour format: the same packet carries the current date format.

### 10. Phone left behind
1. Fresh install, first connect: NO `01 A5 AB 05` packet.
2. Display and controls > Phone left behind on: wire `01 A5 AB 05 01 01` with an ack (or a timeout, then the row shows "The watch has not accepted this yet").
3. Turn the phone's Bluetooth off or walk away: the watch should buzz / show a disconnect alert within a minute or so.
4. Turn it off: `01 A5 AB 05 01 00`; repeat step 3, no alert.

### 11. Low SpO2 alert
1. First connect: wire `01 C4 AA 03` and a reply (note the bytes; a timeout means likely unsupported).
2. Health > SpO2 on > Low SpO2 alert on, 85 %: wire `01 C4 AB 04 02 01 55` with an ack.
3. Reconnect: the read reply shows `01 55`; the app keeps 85 % on.
4. Turn it off: `01 C4 AB 04 02 00 55`. Reconnect: does the read report off? If it still reports on, the firmware ignores 00 and `UNVERIFIED_SPO2_REMIND_SENDS_ENABLE` needs revisiting.
5. An actual alert needs a reading below the limit; probably not testable on demand.

## Not done

- Sedentary interval choice (see 7).
- Close-vibration / close-message DND flags (unknown firmware meaning).
- Today's sunrise/sunset in the weather push (the future block starts tomorrow; changing that is a separate decision).
- `docs/PROGRESS.md` left to the coordinating agent (another agent edits in parallel).
