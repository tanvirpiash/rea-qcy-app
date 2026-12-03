# Polish: shared transitions and disconnected states

Status: done, static checks only: typecheck, lint, 867 tests, expo-doctor 20/20, format:check. No build was made, nothing has been seen on a phone. All of it is JS: no native rebuild is needed for it to exist, but `dist/qcy-app-release.apk` predates it, so it appears only in the next build (or a dev build with Metro).

## Task 1: shared transitions, decision

Picked: JS overlay flight (measure source, fly a copy on the UI thread, land on the destination), not Reanimated `sharedTransitionTag`.

Evidence, from the installed sources (Reanimated 4.7.1, worklets 0.13.0, Screens 4.30.1, expo-router 58.0.29, RN 0.88.1):

- `ENABLE_SHARED_ELEMENT_TRANSITIONS` defaults to false (`src/featureFlags/staticFlags.json`). Without it `_configureSharedTransition` returns at once and `sharedTransitionTag` is a silent no-op.
- The flag is `if constexpr` in C++ (`Common/cpp/reanimated/LayoutAnimations/*`) and is read from `package.json` `reanimated.staticFeatureFlags` at Gradle time (`android/build.gradle.kts`), so turning it on needs a native rebuild.
- Reanimated docs (4.x): "experimental feature available behind a feature flag, not recommended for production use yet". Native stack is the only supported navigator; tabs are "not supported yet, using it in on path that uses shared transitions may result in no animation being ran".
- Our sources are inside tabs: Today and Devices live in `(tabs)`, under the root stack. That is the unsupported path. `SharedTransitionBoundary` exists in 4.7 for this kind of case, but that cannot be verified without a build.
- The Android C++ path has open TODOs, for example "Support borderRadius on Android", and every back navigation becomes a progress transition.
- expo-router has no Android option: its zoom transition files are `.ios` only, the non-iOS versions are stubs.
- The app has never run on a phone and building is off limits, so an experimental native path could not be verified at all. A JS flight needs no rebuild and can fail safe.

## Task 1 design (fail safe by construction)

Forward-only flight, `src/components/Hero.tsx` plus pure `src/components/heroFlight.ts`. `fly()` measures the source, starts a flight, navigates. The destination `HeroTarget` hides itself only while a flight names it, measures, and only then does the overlay appear; source hides, overlay flies on the UI thread, then all three swap in one commit. If no target reports within the wait limit nothing was ever shown: flight clears, screen stays normal. Deep link: no flight, target renders at once. Back during flight: target unmount aborts. Reduced motion: no flight at all. Back is the normal stack pop.

Face preview is a Sheet (native Modal), which the root overlay cannot draw over, so Sheet hosts its own `HeroLayer` and targets inside it use `measureLayout` against the Sheet root, which ignores transforms (the panel is still sliding up).

## Task 2 verified facts

- Reconcile queues only `WATCH_CONFIG` items (profile, goals, units, temperature, time format, continuous heart rate, heart alerts, SpO2, stress, sedentary, DND, raise to wake, screen-on, language, find phone, SMS quick reply switch). `runReconcile` returns with no client, the store persists, `onWatchSession` sends the difference; a change made on both sides goes out from the phone.
- NOT queued: alarms, contacts, quick reply texts, face install, Bluetooth call switch. They need the watch live.
- Phone-side, apply at once with no watch: notification filter, SMS switch, call reminder, call delay.
- Alerts arriving offline are dropped (`watch()?.sendMessage`), so the old copy "Alerts wait for the watch" was false.
- Buds snapshot survives a disconnect (`emptySnapshot` only in the constructor), so last known values stay on screen.
- `faceFailureText` said "Nothing was changed" on a drop, false: `installWatchFace` deletes the replaced face before the upload.

## Transitions wired

| From | To | Layer |
|---|---|---|
| Today heart, SpO2, stress, sleep tile number | Metric detail hero number | root |
| Devices card image (watch, buds), Today buds card image | Control centre hero image | root |
| Watch face gallery tile | Preview in the install sheet | sheet |

Root stack uses `animation: "fade"` for `metric/[metric]`, `watch` and `buds/index`, because a slide would drag the destination under the flight. No flight from a `--` tile: nothing to carry. Back is the normal pop, not a reverse flight.

Limits: the flight is forward only. The number may step slightly on landing if the tile and the hero format a value differently. All rectangles assume the surface starts at the window origin, true with `edgeToEdgeEnabled=true`. Tunables: `HERO_WAIT_MS`, `HERO_LAND_GRACE_MS` in `heroFlight.ts`. If a metric hero is often late because of the SQLite read, the flight is dropped unseen, which is the intended failure.

## Disconnected states

Shared: `features/devices/linkState.ts` maps the store to `loading, unbound, bluetoothOff, connecting, confirming, retrying, offline, connected` with wording and the action. `useDeviceLink(kind)` is live and ticks the retry countdown. `DeviceNotice` for screens that stay useful, `DeviceGate` for what cannot work, `LastKnownTag`/`LAST_KNOWN`, `requireBound` on routes for a device never paired. Bluetooth off opens Bluetooth settings (`classicBluetooth.openSettings`, already in the build). The direct enable dialog was not used: it cannot be verified without a build.

| Screen | Offline behaviour | Queues? |
|---|---|---|
| Today watch chip | State in words, battery marked last known. Tap reconnects or opens Bluetooth, otherwise opens the device | - |
| Today note, metric detail | `OfflineNote` from the shared hook, saved data stays | - |
| Today buds card | Stays. Last known battery, Reconnect from `useDeviceLink`, no ANC control | - |
| Devices | State in words, battery marked last known | - |
| Control centre | Notice, last known battery, pull to refresh off, Find and Camera tiles say why; Find disabled | - |
| Find watch (tile, no screen) | Disabled with reason. A drop while ringing resets and says so | No |
| Faces | Browse stays. Installed list marked last known. Sheet shows a focused gate instead of Install | No |
| Face install | Drop fails with an honest reason, Try again keeps the downloaded file and waits for connection | No |
| Your photo | Compose stays, focused gate replaces Send | No |
| Notifications, Add an app | Works: phone side. Copy corrected, offline alerts are not delivered later | Applies now |
| Calls | Off and Reminder work (phone side). Bluetooth option locked with reason. Quick reply switch and edits disabled with reason | Applies now |
| Contacts, pick | Rows read-only, disabled with reason. Selection survives a drop; a failed send says saved on phone | No |
| Health monitoring | Works, says changes reach the watch on reconnect | Yes |
| Alarms | Last read list, read-only. Open editor keeps the draft, Save disabled until back | No |
| Display | Works and queues. Language disabled if the watch never listed them | Yes |
| Camera | Focused gate, no permission prompt while offline. Drop mid session swaps to the gate, returns by itself | No |
| Watch device info | Marked last known, reset disabled, unpair always works | No |
| Buds home | Notice, battery and tile status last known, ANC dimmed, tiles still open their pages | No |
| Buds Sound, Modes, Power | Notice, last known tag, controls dimmed, open sheets close on a drop | No |
| EQ | Last known curve, saved curves stay local | No |
| Touch | Last known actions, picker closes on a drop | No |
| Buds find | Focused gate. A drop mid ring explains and offers Stop after reconnect | No |
| Buds device info | Notice, paired phones marked last known, rename and reset explained, product colour, wake notification and Bluetooth pairing card still work | No |

Recovery needs no reload: every state is a store selector, and existing `online` effects re-read faces, alarms, languages, call state and paired phones. `DeviceManager.test` now proves an offline change survives the read-back and goes out on reconnect.

Known edge: an item with a read adopts the watch's value in the very first session after a bind, so an offline change made before that session completes would lose. Bind connects first, so this is only reachable if the session dies during setup.

Bugs found and fixed on the way: `Nothing was changed` on a dropped install was false when replacing a face (the old face is deleted first, the text now warns). Installing with the watch gone returned silently. `runFaceJob` could double start during a download. Turning on quick reply offline queued the switch but dropped the texts and toasted, so that switch now needs the watch. `Alerts wait for the watch` was false.

## Buds hub split into tile pages (2026-11-02)

Status: done, static checks only, nothing seen on a phone or built. The owner found the one-page hub confusing, so `/buds` now matches the watch control centre. See "Buds control centre" in `design-system.md` for the structure and `screens-buds.md` for where each panel row went.

- `Tile` moved from `features/watch/ui.tsx` to `src/components/Tile.tsx`, so buds does not import the watch feature. It gained `minHeight`: the hub uses 104 instead of 124.
- One-screen sums, unmeasured: the hero went from a column with a 184 image to a row with a 112 image, and battery tiles got shorter. By arithmetic that is about 890 dp with no ANC scenes and about 1010 with them, so a noise-cancelling state on a small phone scrolls a little. Check on the phone.
- `/buds/eq` lost its preset chips (one home rule). Its Custom chip is gone with them: reach the editor from the Sound curve or Custom chip.
- `useSwitchStates` in `controls.ts` is `useBudsValue` over a list, for the Modes tile. `useLiveSheet` closes a sheet on a drop, as the hub did.
- The Device page title is now "Device", matching its tile.
- The Power tile timer can go stale: the remaining minutes change only on a read of the power state, as they did on the old hub.

## Today buds card (2026-11-02)

Status: done, static checks only. `features/buds/TodayBudsCard.tsx` replaces `BudsCard` (health `Tiles.tsx`) and `CompactAncControl` (never rendered). Card id stays `budsControl`, because it is in saved layouts; its label is now "Buds ANC". `visibleCards` takes `budsBound`.

- `BudBatteries` (from `BudsHero`) is the one battery display, used by the hub and this card.
- The card is a hero flight source for `device:buds`, the same as the Devices card. Both sources hide during a flight; the other tab is off screen.
- `StatusStrip` is watch only, and shows only with a watch bound, so buds have one home on Today. Hiding the card in customise leaves no buds status on Today. That is the owner's choice to make there.
- The ANC mode label is "Noise cancel" on this card only: three segments do not fit the full wording.
