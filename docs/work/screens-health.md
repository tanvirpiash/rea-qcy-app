# Health screens (task E1)

Status: done, static only. Nothing has been seen rendered or run on a phone or against a device. Checks at finish: `bun run typecheck`, `bun run lint`, `bun test` (`src/features/health`, `src/features/me` 66 tests), `bunx expo export --platform android` bundles.

## Layout

- Pure, tested: `app/src/features/health/model/*`, `app/src/features/me/model/*`. All week and month figures are DERIVED (`local-data.md` 7).
- UI and flows: `features/health/` (`MetricDetail`, `MonthCalendar`, `SleepStages`, `WorkoutParts`, `ui.tsx`, `today/*`, `workoutSession.ts`, `cycleSync.ts`, `sounds.ts`, `store.ts`, `hooks.ts`), `features/me/` (`permissionActions.ts`, `exportRun.ts`).
- Routes: `(tabs)/index`, `(tabs)/activity`, `(tabs)/me`, `metric/[metric]`, `metric/cycle`, `metric/cycle-edit`, `metric/weather`, `activity/{start,live,finish,goals,history}`, `activity/workout/[start]`, `me/{profile,units,settings,export,debug,about}`, `permissions`.

## Decisions

- Phone-started workouts are in: spec 5d.13 and `WatchClient.startWorkout` support them on S7. The watch is the source of truth: reports carry time, distance and state, the phone sends start, pause, resume and stop. Watch-started or pre-restart workouts are adopted through `getDeviceOperatorState` and can be paused or ended from the phone. No phone GPS.
- A phone-started workout's watch record is matched by sport and nearest start within 2 minutes (`matchRecord`), since the watch keys it by its own start time.
- Workout state is memory only. Preferences (workout goal, My sports, goal flags, active-time goal) live in `useHealthPrefs` on the settings table, so `settingsModel` is unchanged.
- Active time = minutes with steps, from per-minute samples. Its goal (default 30 min) is phone-only: the watch has no such goal, and the product `sportDurationTask` of 8000 has no clear unit.
- `summaryForToday` drops the in-memory watch summary once it is from an earlier day, so yesterday's totals never show as today's.
- Cycle: saved locally first, pushed with `setMenstrual`, and retried on connect through a persisted pending flag (`flushCycle`, run by Today).
- Sleep status labels use standard adult guidance, not the vendor's ranges (owner, 2026-11-02), in `SLEEP_RANGES`, `src/health/sleep.ts`: total 7 to 9 h, deep 13 to 23%, REM 20 to 25%, light 50 to 60%, awake under 10%. Still DERIVED, and the explanation calls it a general wellness guide, not medical advice. Shares compare as the whole percentages the screen shows. They are shares of all four stages, time awake included, the same numbers as on screen, so they read slightly lower than a share of sleep alone. With no REM reported, REM minutes count as light, so light alone would always read High: light then uses the two ranges added together, 70 to 85%, labelled "with REM".
- The vendor's bedtime and wake rules (`bedtimeOnTime`, `wakeOnTime`) are removed: nothing used them, and "before midnight" and "after 06:00" are not sleep guidance. Total and stages are what the labels rate.
- Weeks follow the `weekStart` setting for every metric, Saturday by default: see `docs/work/week-start.md`. `MonthCalendar` headers come from the grid, so they follow.
- REM shows only when the watch reported REM minutes. The vendor hides it on S7, but its data path handles it and showing real data costs nothing.
- Metric history is not capped at 14 days, 8 weeks, 12 months: data is local, so the pager goes back as far as it exists, with a date sheet to jump.
- Monitor link: metrics with a switch show it in place (it writes the store) and link to `/watch/health`. Steps and calories link to goals. Sleep has no switch.

## Foundation changes

Additive only.
- `expo-audio` (sport voice cues) and `expo-image-picker` (avatar) added through `expo install`.
- `app.json`: `expo-audio` plugin with no microphone, no background playback. `RECORD_AUDIO` stays blocked.
- No foundation source file was edited.

## Checklist against ui-inventory

Section 1 (top level)

| Item | State |
|---|---|
| 1.2 permission guide | `permissions.tsx`: guided next step, skip, battery, notification access, restricted settings. Vendor auto-start page and overlay step dropped: no generic intent; overlay is blocked in `app.json` |
| Post-bind profile prompt | Today shows "Finish your profile" until `completed` |
| 1.8 Me | Profile header, Devices, Goals (via Activity), workouts (via Activity). Help, feedback, messages, banner excluded |
| 1.9 Profile | Avatar, nickname, gender, birth, height, weight. Local, reaches the watch through the store |
| 1.10 Settings | Record location on disconnect, background running, clear cache. Plus start with phone, delete history. Music floating control dropped: overlay blocked. Account, logout excluded |
| 1.11 About | Version, website, device firmware. Policy pages dropped, they are server-delivered vendor text |

Section 3 (health and sport)

| Item | State |
|---|---|
| Status card, sync time, reconnect, battery | `StatusStrip`, `OfflineNote` |
| Today's activity rings, distance | `RingsCard`. Design's steps/calories/active rather than vendor's steps/kcal/distance; distance shown as text |
| Health cards SpO2, sleep, steps, HR, stress, period | Tiles with sparkline or stage bar. Steps is the rings card |
| Weight card | Moved to Profile with BMI and history. Not a Today card, design and `TODAY_CARDS` have none |
| Manage cards | Long press: drag, hide, restore, reset |
| HealthV2 list | Replaced by Today |
| Detail shared structure | Template: period, pager, date jump, scrub, statement |
| HR, sleep, steps, SpO2, stress | All done incl. bands, stages, naps, status chips. Sleep star rating omitted: no formula exists. Calories gets its own view (design) |
| Steps info: rings, `checkTodayGoal` dialog | Today and `GoalReached` |
| Today goals | `activity/goals`, synced by the store. Picker ranges kept |
| Workout start rules | Battery, busy, connected, countdown |
| Sports list, groups, my sports | 222 ids from spec 5d.18, search, stars. Reorder of My sports not done: order is order added. No server groups |
| Workout goal | Type and value within custom limits; steppers replace wheels |
| Voice broadcast | Switch on Activity, cues via `expo-audio` |
| Live workout | Timer, goal progress, HR, per-sport stats, pause, hold to end, watch-side pause and stop |
| Finish | Live then replaced by the watch record. HR zones |
| Records | Month groups with totals, filter by sport, earlier months. Date picker replaced by paging months |
| Detail | Stats, derived speed and cadence, zones, HR trace, SVG route when points exist, delete |
| Menstrual | Guide, calendar, legend, edit, reminder switch, watch sync, forecast tile. Plus mark period start on a day |
| Weather | Conditions, high/low, hourly, week, facts. Also fixes the out-of-order server hours |
| Not on S7 | BP, breathing, mood, app-started tests: not shown |

## Gaps

- Shared element transitions into detail screens: not done. Reanimated's are feature-flagged; cards use press scale, stack slide, list fade-in, counting numbers and chart draw-in.
- `useLiveQuery` only logs a failed read, so a broken query shows a skeleton forever instead of an error. Fixing it means changing a foundation hook. Render errors do reach the `ErrorBoundary`.
- Screen scroll views use no `keyboardShouldPersistTaps` (foundation `Screen`), so Search and name fields may need a second tap on some rows.

## To verify on hardware

- Whether a phone start really produces realtime reports and whether they carry `operatorType`. `forbidPause: true` is what the vendor sends yet it still pauses. The local timer keeps running if reports are sparse.
- `getDeviceOperatorState.startDate` is assumed to be epoch seconds.
- Sport ids the S7 does not offer may be rejected: the picker lists the whole table.
- Whether GPS tracks exist for S7 at all. The route section only appears when points were stored.
- Summary `jumpTimes`, `tripTimes`, `swimPullTimes` as the count for jump rope.
