# Foundation layer (task D)

Status: done, static only. Nothing has run on a phone or against a device, and no screen has been seen rendered. Verified: `bun run typecheck`, `bun run lint`, `bun test` (686 pass), `bunx expo-doctor` (20/20), `bunx expo export --platform android`.

Rules this layer follows: `AGENTS.md` (never port vendor logic above the wire bytes), `docs/design-system.md` (UI), `docs/best-practices.md` (Expo).

## Guide for screen builders

### Data flow

| Data | Comes from | How to read | How to change |
|---|---|---|---|
| Health history, alarms, contacts, app list | SQLite, the source of truth | Live hooks in `@/db/hooks` | Repositories, `(await getRepos()).alarms.replaceAll(...)` |
| Connection, battery, sync state | `useDeviceStore` | Zustand selector | `getDeviceManager()` methods |
| Live watch state | `useWatchStore` | Zustand selector | Written by DeviceManager only |
| Buds state | `useBudsStore`, `.snapshot` | Zustand selector | `manager.buds?.setAncMode(...)` |
| Profile | `useProfileStore` | Zustand selector | `.update({...})`, reaches the watch by itself |
| Settings | `useSettingsStore` | Zustand selector | `.update({...})`, reaches the watch by itself |
| App lock | Native prefs, mirrored in `useLockStore` (`docs/work/app-lock.md`) | Zustand selector | `lockController` from `@/features/lock/instance` |
| HTTP | TanStack Query hooks in `@/cloud` | Hook | Never `fetch` directly |

TanStack Query is for HTTP only: BLE and SQLite are not wrapped in it. Live hooks re-read when a table changes, so a screen updates as a sync writes. `undefined` means the first read has not finished.

### Calling devices

```ts
const manager = await getDeviceManager();
manager.watch?.setFindWear(1);          // null unless the watch can take commands
manager.buds?.setAncMode('transparency');
await manager.syncNow();                // pull to refresh, single flight
manager.reconnect('watch');             // "tap to reconnect"
await manager.disconnect('watch');      // stays down until reconnect
await manager.unbind('buds');           // local, always succeeds, keeps history
manager.startScan(); manager.stopScan();// results in useDeviceStore().found, only our two models
await manager.bindWatch(found);         // rejects with WatchBindError
await manager.bindBuds(found);
await manager.applyNotificationFilter();// after changing the app table
```

Do not send watch settings commands from a screen. Update the store: `reconcile` in `devices/watchConfig.ts` sends what differs from what the watch last accepted, on change and on each new session, and offline changes wait for the next one. A new setting is one entry in `WATCH_CONFIG`. Commands that are actions, not state (find watch, install face, alarms list), go straight to `manager.watch`.

Buds: treat `set*` timeouts as soft, per the design doc: stay optimistic and reconcile from `snapshot`.

### Store shapes

- `useDeviceStore`: `{ loaded, bluetooth, watch: DeviceSlot, buds: DeviceSlot, scanning, found: FoundDevice[], syncing, lastSyncAt }`. `DeviceSlot` is `{ bound, phase, battery, nextRetryAt }`. `phase`: `unbound | disconnected | connecting | awaitingConfirm | restarting | connected`. `useDeviceHome()` gives `none | watch | buds | both`.
- `useWatchStore`: `{ batteryInfo, deviceInfo, firmwareVersion, summary, liveHeartRate, workout, camera, findPhoneRinging }`.
- `useProfileStore`: canonical units, `{ nickname, avatarUri, gender, birthDate, heightCm, weightKg, completed }`. Convert for display from `settings.units`.
- `useSettingsStore`: see `store/settingsModel.ts`. `todayCards` is the Today order; a card left out is hidden.

### Live hooks (`@/db/hooks`)

`useHeartRates`, `useOxygen`, `useStress`, `useSteps(from, to)`, `useDailyTotal(day)`, `useSleep(from, to, includeNaps?)`, `useLatestVitals()`, `useWorkouts(from, to, type?)`, `useWorkout(start)`, `useAlarms`, `useContacts(list)`, `useNotificationApps`, `useQuickReplies`, `useMenstrualCycle`, `useWeightRecords`, `useCustomDials`. Anything else: `useLiveQuery(tables, key, read)`. Days are `yyyyMMdd`.

### Aggregates (`@/health`)

Pure and tested. Dates: `toCalendar`, `weekOf`, `monthOf`, `last14Days`, `last8Weeks`, `last12Months`. Vitals: `dailyRangeSeries`, `rangeSummary`, `heartRateDay`, `stressDay`, `heartRateState`, `stressLevel`. Sleep: `sleepAverages`, `sleepProportions`, `sleepStatuses`, `circularMeanMinutes`. Activity: `rollupDay`, `hourBuckets`, `dailyActivitySeries`, `rangeActivity`, `goalProgress`, `checkTodayGoal`. Sport: `formatPace`, `formatDuration`, `heartRateZones`, `goalPercent`, `isTooShortToSave`, `gpsDistance`. Also `cycleDayAt`, `cycleCalendar`, `fiveDayForecast`, `todayPhase`, `bmi`, `bmiCategory`. Sleep status, week and month values are DERIVED: the vendor's are server-side and unpublished. Sleep labels use standard adult ranges (`SLEEP_RANGES`). Weeks follow the `weekStart` setting, Saturday by default (`dayOfWeek`).

### Cloud hooks (`@/cloud`)

`useWatchFirmware(version, name)`, `useBudsFirmware(version)` (display only), `useWeather(position)`, `useDialStyles`, `useDialSections`, `useDialList(styleType)` (infinite), `useDialDownload` (mutation, bytes for `installWatchFace`), `useControlPanel(firmware)` (`data` is always a `PanelModel`, the capture until the server answers), `useProduct(kind)`. Failures are silent: render `data` or the empty state, never an error, and never mention a session. A new endpoint goes in `cloud/queries.ts`, with `meta: { persist: true }` if it should survive offline. Outside React use `queryClient.fetchQuery`.

Images: `WATCH_IMAGE`, `budsImages(colorIndex)` (`icon, left, right, box`), `deviceImage(url)`, through `expo-image`.

### Components (`@/components`)

`Screen` (large collapsing title: `title`, `back`, `right`, `refreshControl`, `inTabs`), `Card`, `Section`, `SectionTitle`, `Text` (`variant`, `tone`, `numeric`, `mono`), `Button`, `IconButton`, `TextField`, `ListRow`, `SwitchRow`, `Labeled`, `Switch`, `SegmentedControl`, `Chip`, `Slider` (`onCommit` sends to the device), `Sheet`, `OptionSheet`, `Tile`, `MetricTile`, `Ring`, `Sparkline`, `BarChart` (`segments` for stacks), `LineChart`, `RangeChart`, `ChartLegend`, `BatteryPill`, `ConnectionDot`, `Skeleton`, `EmptyState`, `Notice`, `Badge`, `AnimatedNumber`, `ScalePressable`, `ErrorScreen`. Imperative: `toast('text')`, `await confirm({ title, message, destructive })`.

Device connection on a screen: `useDeviceLink(kind)`, `DeviceNotice`, `OfflineNote`, `DeviceGate`, `LastKnownTag`, `requireBound` from `@/features/devices/DeviceLink`, see `docs/work/polish.md`. Never write a new offline banner. Shared transitions: `useHeroSource(id)` with `HeroAnchor` on the source, `HeroTarget id` on the destination, a stack `animation: "fade"` on that route, and `Sheet hero` if it lands in a sheet.

Charts scrub by themselves; `onSelect(index)` tells the screen, `dataKey` redraws on a range change. With two series or more, add `ChartLegend`: identity is never colour alone.

Theme: `const { colors, metric, scheme } = useTheme()`, plus `space`, `radius`, `iconSize`, `GUTTER`, `MIN_TAP`, `ROW_HEIGHT`, `DISABLED_OPACITY`, `ICON_STROKE`. lucide icons with `strokeWidth={ICON_STROKE}`.

Contrast rule, enforced by `theme/__tests__/tokens.test.ts`: readable text uses `text`, `textMuted`, `accent` or `danger`. `textFaint` is under 4.5:1 in both themes, and light steps, calories, SpO2 and stress are under it too, so metric colours go on marks and icons with values in text tokens.

### Adding a route

A file in `src/app`, and nothing else goes there. Tabs are in `(tabs)`; a pushed screen goes at the root, which hides the floating bar. Wrap it in `<Screen title back>`, and `export const ErrorBoundary = ErrorScreen` on key routes. Navigate with typed `useRouter`. No hand-written `useMemo` or `useCallback`, the React Compiler is on.

Stubs to replace: `src/app/watch.tsx`, `buds.tsx`, `permissions.tsx` (`readPermissionHealth()` is ready), `metric/[metric].tsx`. Shells to fill: `(tabs)/index.tsx`, `activity.tsx`, `me.tsx`. `add-device.tsx` and `(tabs)/devices.tsx` work end to end. Also ready: `exportWireLogToFolder()`, `RESTRICTED_SETTING_GUIDANCE` from qcy-native.

## Design decisions

- **Reconnect:** `ConnectionSupervisor`, one per device, never gives up. Attempts come from real signals (adapter on, foreground, classic audio up), with a 5 s to 5 min backoff as the fallback. Android GATT `autoConnect` would avoid timers altogether but could wait forever silently and cannot be tested here, so decide it on hardware.
- **Sync:** no polling. Runs on a new session, `fitnessDataUpdate`, foreground and pull to refresh. Each data kind commits on its own, so a dropped link keeps the rest. Data arrives late if the watch sends no update while the app is backgrounded; check on hardware.
- **Config:** two-way since task E2, see `docs/work/screens-watch.md`. The first session keeps the watch's values where the protocol has a read, watch-side changes are adopted through events and session reads, and only settings with no read are pushed at first connect.
- **Differences from vendor behaviour:** one set of heart-rate bands, whole percentages by largest remainder, rounded means, above-max heart rate counts as the top zone, real hourly weather forecast, missed calls reach the watch, cycle prediction works from any old start date, 2.5 h nights are shown rather than `--`, profile in canonical units, call and SMS switches are settings rather than pseudo-apps.
- **Dropped endpoints:** no analytics or health upload. `userWatch/setWatchDial` and `setFirmwareUpgradeRecord` are left out as telemetry. `useProduct` reports the live product-list URL but does not fetch the password-protected ZIP, the capture is the data.

## Verified facts

- ble-plx 3.5.1 builds on AGP 9.2.1, Gradle 9.4.1, compileSdk 37, new architecture (real `assembleDebug` of the module, not only reading). It is a legacy module on the TurboModule interop, `ReactPackageTurboModuleManagerDelegate` still reads `createNativeModules`, marked deprecated. It would break if RN drops the interop.
- ble-plx quirks handled in `ble/plxCentral.ts`: the monitor promise does not resolve on CCCD completion (QUICK_SETUP), so `subscribe` reads the CCCD as a queue barrier, unverified on hardware. Only the last 0xFF AD survives parsing, so `rawScanRecord` is parsed instead.
- `img.qcymall.com` and `qcyimg.qcymall.com` are http only (https refused), so `usesCleartextTraffic` is on. Dial previews and files need it.
- Real responses captured to `docs/re/captured/`: dials, weather (numbers are strings), firmware (`data: null` for the probe values). They used the existing guest token and made-up versions and a Dhaka-area coordinate.
- modelId 47860 works for dial and weather calls.
- Permissions: see the release manifest check in the final report. `CAMERA` stays for the watch camera feature. `RECORD_AUDIO`, `WRITE_CONTACTS`, `SYSTEM_ALERT_WINDOW`, badge and install-referrer permissions are blocked. Debug builds still get `SYSTEM_ALERT_WINDOW` from the dev menu's debug manifest.
- `FOREGROUND_SERVICE_LOCATION` is not declared. Add it if a phone-GPS workout must track with the screen off.

## Regenerating

`bun run assets` (`--fetch` also downloads product photos), `bun run strings`, `bun scripts/generate-icons.ts`.
