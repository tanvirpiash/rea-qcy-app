# Expo audit: UI layer

Read-only audit, 2026-11-02. Scope: `src/app`, `src/components`, `src/features/*` screens and components, `src/theme`. Every finding comes from reading the code and, where named, library source in `node_modules`. Nothing was run, built or rendered. File paths are under `app/src/`.

Installed: reanimated 4.7.1, worklets 0.13.0, gesture-handler 3.3.0, expo-router 58.0.29, screens 4.30.1, RN 0.88.1, babel-plugin-react-compiler 1.0.0.

Counts: Critical 0, High 2, Medium 10, Low 13.

## High

### H1. Alarms can be saved before the watch's list was read, overwriting it
- **Where:** `features/watch/screens/Alarms.tsx:216-222` (add button), `:174-187` (`commit`), `:224-230` and `:234-241` (failed read)
- **Wrong:** The alarms live on the watch and the table only mirrors them, but Add is offered whenever `online && !full`, including while `read()` is running and after it failed. `commit` then sends the list it has with `setAlarmList(next)`.
- **Should be:** While `reading` or `readFailed`, hide Add and make rows read-only, so no write can happen before a good read in this session. On a failed read show the Notice alone, not the "No alarms" empty state too.
- **Failure:** Watch has three alarms and the table is empty, as after a fresh bind. The first read times out, the screen says "No alarms" under the Notice, and the user adds one. The list sent holds only the new alarm, so the three are replaced.
- **Confidence:** Flow confirmed by reading code. Whether the watch clears the slots left out needs a device test. The write is built as a whole list and the screen's own comment treats it as one.

**Status: fixed.** Add and row edits need a good read in this connection: `features/watch/alarmAccess.ts` (tested), used by `Alarms.tsx`. Hidden and read-only while reading, after a failed read and offline, and the sheet's Save and Delete follow the same rule. A failed read shows only the Notice, which says why changes are unavailable, with Try again. Whether the watch clears omitted slots is still a device question, but no write can now happen without a read first.

### H2. No pushed screen handles the keyboard
- **Where:** `components/TopBar.tsx:99-110` (`Screen`), `app/metric/weather-location.tsx:45-55,87-98`, `features/watch/screens/PickContacts.tsx:125-135,193-210`, `features/watch/screens/OtherApps.tsx:56-65,72-79`, `app/me/profile.tsx:198-205`
- **Wrong:** Edge-to-edge is on (`android/gradle.properties:53`), so `adjustResize` does not shrink the React root. `ReactRootView` only reads IME insets to emit keyboard events, and it applies no padding. `Sheet` works around this for itself (`Sheet.tsx:37-49`), but `KeyboardAvoidingView` and `react-native-keyboard-controller` appear nowhere in `src`.
- **Should be:** Add `react-native-keyboard-controller` with `KeyboardAwareScrollView` in `Screen` and a keyboard-aware list wrapper, which is the option Expo's keyboard guide recommends for forms. A smaller fix is to reuse `useKeyboardHeight` as bottom padding on `Screen` and the lists. Also set `keyboardDismissMode="on-drag"` on these lists.
- **Failure:** Weather location auto-focuses, so results arrive with the keyboard up. Rows behind the keyboard cannot be reached when the content is shorter than the window, so nothing scrolls. In Choose contacts, "Add 3 to watch" sits behind the keyboard after a search. Back closing the keyboard is the only way out.
- **Confidence:** Needs a device test. Native behaviour was read in RN source.

**Status: fixed, needs a phone check.** One approach in `components/keyboard.ts`: `useKeyboardHeight` shrinks the frame instead of padding the content, so nothing can sit behind the keyboard, and a focused field is brought into view after the frame changes (`keyboardMath.ts`, tested). `Screen` does this for every pushed screen, and the new `ListScreen` for lists with a bottom button (Choose contacts, Other apps). No new package. RN 0.88 reports the IME inset minus the system bars (`ReactRootView.java:946`), so this height added on top of an existing `insets.bottom` lands exactly at the keyboard's top. `keyboardDismissMode="on-drag"` on `Screen` and both lists.

## Medium

### M1. React Compiler silently skips the main screens
- **Where (`try/finally`):** `app/(tabs)/index.tsx:91`, `app/add-device.tsx:96`, `app/metric/cycle-edit.tsx:78`, `app/me/export.tsx:65`, `features/buds/screens/BudsFindScreen.tsx:119`, `features/watch/screens/PickContacts.tsx:117`, `ControlCentre.tsx:268`, `Device.tsx:92`, `Calls.tsx:229`, `WatchCamera.tsx:99`, `Contacts.tsx:60`
- **Where (suppressions):** `eslint-disable-next-line react-hooks/exhaustive-deps` at `permissions/index.ts:39`, `app/me/debug.tsx:45`, `BudsFindScreen.tsx:91`, `features/lock/LockGate.tsx:36`, `features/me/permissionActions.ts:51`, `WatchCamera.tsx:49,116`, `Display.tsx:72`, `db/hooks.ts:35`
- **Wrong:** Compiler 1.0.0 stops with a Todo on a `finally` clause (`dist/index.js:79222`), and an error in a nested closure is merged into the component (`:81206`). Its default suppression rules also skip any function holding that eslint comment (`:107058`). Today, the watch hub, Calls and others therefore run uncompiled, with no message, while `docs/best-practices.md` forbids hand memoisation on the assumption the compiler covers them.
- **Should be:** Move async handlers with `finally` to plain functions outside the component, or use `.finally()`. Replace suppressions with `useEffectEvent`. Add a test that scans for both, like `designRules.test.ts`.
- **Failure:** No crash. Today rebuilds every card's props on each render, and Choose contacts filters and rebuilds on each keystroke and selection.
- **Confidence:** Confirmed by reading compiler source. A direct compile run was not done (forbidden here), so other bailouts may exist.

**Status: fixed, checked by running the compiler.** `babel-plugin-react-compiler` was run alone over every file in `src` (no app build), which found more than this finding lists: 29 bailouts across 24 files, now 0. Extra causes, none visible by reading for `finally`: a conditional, `?.`, `??` or `&&` inside a `try` (`cycle.tsx`, `pairing.tsx`, `Alarms.tsx`, `PhotoFace.tsx`, `Calls.tsx`, `WatchCamera.tsx`, `export.tsx`), a computed key in a destructure (`PickContacts.tsx`), a ref field read off a prop (`Hero.tsx`), and a self-calling named function in an effect (`AnimatedNumber.tsx`, invariant).

- `finally`: `lib/withBusy.ts` (tested) for busy flags, `.finally()` for the rest. `add-device`, `BudsFindScreen`, `WatchCamera` and `Calls` keep the same order of effects.
- Suppressions: all 9 gone. `useEffectEvent` where a value was read but must not retrigger (`useLiveQuery`, `WatchCameraOpener`, the camera's request effect, which also replaces its ref, `WaitingLink`, `Language`, `useBlePermission`, `usePermissionHealth`, Debug). `silence` in `BudsFindScreen` is now module level. Effect dependencies are unchanged, so none fires more often. A one-off `react-hooks/exhaustive-deps` run on these files is clean.
- `useLiveQuery`: `read` stays outside the dependencies through `useEffectEvent`. Tables come from `tableKey`.
- Once compiled: `PhotoFace.tsx` read `new Date()` in render for the preview clock, which would have frozen at open. It now uses `useNow`. No other render-time clock, `getState()` or ref read was found in the 24 files that began compiling, and no mutation during render.
- `theme/__tests__/compilerRules.test.ts` scans for `finally` in components, computed destructures, suppressions, `Gesture.*` and `runOnJS(`. It cannot see the other causes above, so rerun the compiler after large screen work.

Runtime behaviour on a phone is unverified.

### M2. Deprecated gesture and worklet APIs throughout
- **Where:** `Gesture.*` at `components/Sheet.tsx:80`, `components/controls.tsx:244`, `components/charts/ChartFrame.tsx:101,107`, `features/health/today/CustomizeSheet.tsx:48`, `features/buds/components/EqGraph.tsx:91`. `runOnJS` at `Sheet.tsx:71,84`, `controls.tsx:246-248`, `Hero.tsx:167`, `EqGraph.tsx:93-95`.
- **Wrong:** Gesture-handler 3.3 marks the `Gesture` builder deprecated, to be removed (`gestureObjects.ts:19-40`). Worklets 0.13 marks `runOnJS` deprecated in favour of `scheduleOnRN` (`threads.native.ts:272`).
- **Should be:** `usePanGesture` and `useTapGesture` with the v3 detector, and `scheduleOnRN` from `react-native-worklets`. Do it as one pass across the five files.
- **Failure:** Works today. An SDK bump that removes either breaks every sheet, slider and chart at once.
- **Confidence:** Confirmed by reading code.

**Status: fixed, needs a phone check of every gesture.** All six files use `usePanGesture`, `useTapGesture`, `useCompetingGestures` and `scheduleOnRN`, with no `Gesture.*` or `runOnJS(` left. Thresholds and callbacks are the same. Read from gesture-handler 3.3, Android included:

- **Slider.** v3's `canceled` is true for FAILED and CANCELLED, and the event no longer has `state`, but a tap with no movement ends FAILED and must commit. Native sends a touch cancel just before a gesture ends with a finger down (`moveToState`), and a tap's finger has already lifted, so `onTouchesCancel` sets a flag that `onFinalize` reads. Tap commits, scroll takeover cancels, as before.
- **Workletisation.** The compiler hoists a config object into a temporary, so the plugin's automatic pass could not see it. Each UI thread callback has an explicit `"worklet"`, confirmed in the output of the real Babel preset. Slider, Sheet and EqGraph callbacks are worklets. The `runOnJS: true` gestures (ChartFrame, CustomizeSheet) stay on JS as before.
- **Rebuilds.** Their callbacks changed each render, which in v3 would reconfigure the native handler and rebuild the worklet in mid-drag. New `lib/useLatestCallback.ts` keeps one function for the component's life, and the compiler then keeps each config stable. `useCompetingGestures` returns a new object each render, so ChartFrame re-sends its relations on each render: harmless, and the library offers no way round it.
- **Layout.** The v3 detector is `display: contents` and takes its child's bounding box (`RNGestureHandlerDetectorShadowNode.cpp`), so nothing moves and `e.x` stays relative to the same frame.
- A gesture's native handler now exists from the component's mount, not from when its detector mounts, so each closed `Sheet` holds one. Small, and a library design choice.

### M3. `Sheet` has no height limit or scrolling
- **Where:** `components/Sheet.tsx:100-138`, worst case `features/watch/screens/Alarms.tsx:64-142`
- **Wrong:** The panel has no `maxHeight` and no `ScrollView`, and it is bottom-anchored, so anything taller than the window runs off the top with no way to reach it. Keyboard height is added as bottom padding, which makes this worse.
- **Should be:** `maxHeight` of window height minus top inset, with a `ScrollView` around `children` using `keyboardShouldPersistTaps="handled"`. `OptionSheet`'s inner scroll needs `nestedScrollEnabled`.
- **Failure:** Edit alarm holds wheels (144), label, repeat row, chips and two buttons, roughly 590 tall. Typing a label adds the keyboard, and the wheels and title leave the screen. Larger font sizes reach this without the keyboard.
- **Confidence:** Missing limit confirmed. The exact overflow needs a device test.

**Status: fixed, needs a phone check.** The panel shrinks to the space under the status bar and its content scrolls, with the handle and title staying in view. The keyboard goes on the panel's padding, so the scroll frame ends at the keyboard. Measuring the window is avoided: `flexShrink` does it. `OptionSheet`'s list has `nestedScrollEnabled`.

### M4. Concurrent alarm commits use a stale list
- **Where:** `Alarms.tsx:156,174-187,267`, also `Calls.tsx:98-109`
- **Wrong:** `commit` builds on `alarms` from the last render, which only changes after a live query round trip. Calls are not queued, and `read()` can replace the table in the middle of one. Rollback restores a snapshot taken before any other change.
- **Should be:** Queue writes in one function that reads the current list from the repository, and ignore a read that started before the latest write.
- **Failure:** Two alarm switches tapped quickly: the second list still has the first alarm's old value, so the first change is undone on the watch.
- **Confidence:** Confirmed by reading code. The timing window needs a device test.

**Status: fixed.** `features/watch/listQueue.ts` (tested) runs every read and write of a list in turn, each change a function of the list as it stands in the repository, with rollback to that change's own start. A read can no longer land inside a write, because it waits its turn. Used for alarms and for quick replies in `Calls.tsx`.

### M5. Contacts screen does not notice a permission granted in app info
- **Where:** `features/watch/screens/PickContacts.tsx:66-83,143-152`
- **Wrong:** After "don't ask again" the only action is Open app info, and nothing re-reads permission on return. The camera and `useBlePermission` both listen to `AppState`; this screen does not.
- **Should be:** Re-run `load()` on `AppState` active while `state === "denied"`.
- **Failure:** The user turns on Contacts, comes back and still sees "Contacts access needed", with a button that returns to app info, until they leave the screen.
- **Confidence:** Confirmed by reading code.

**Status: fixed.** `PickContacts.tsx` reruns `load()` on `AppState` active while denied and blocked. Only then: otherwise it would prompt again on every return.

### M6. Goal reached sheet opens over any screen
- **Where:** `features/health/today/GoalReached.tsx:34-54,69`, mounted at `app/(tabs)/index.tsx:210`
- **Wrong:** Today stays mounted under pushed routes, and a `Sheet` is a Modal, so it appears wherever the user is. No code in `src` checks focus.
- **Should be:** Hold the result until the Today tab is focused, using `useIsFocused`.
- **Failure:** A sync passes the step goal while the user is editing an alarm or using the camera remote, and a trophy sheet covers it.
- **Confidence:** Code confirmed. Stacking over the current sheet needs a device test.

**Status: fixed, needs a phone check.** `GoalReached` holds the result until `useIsFocused`, which also covers Today being under a pushed screen.

### M7. Back silently drops edits
- **Where:** `app/me/profile.tsx:109-114,264`, `app/metric/cycle-edit.tsx:50-52,125`
- **Wrong:** Both screens hold a draft and save only on a button at the bottom, but back has no guard.
- **Should be:** Compare the draft with the saved value and use `usePreventRemove` with `confirm()`.
- **Failure:** Change height and weight, press back from habit, and nothing is saved or said.
- **Confidence:** Confirmed by reading code.

**Status: fixed, needs a phone check.** `components/useUnsavedGuard.ts` wraps `usePreventRemove` with `confirm()`. Expo Router's version differs from React Navigation's: the callback gets `repeat`, and leaving after a save goes through the returned function. Profile compares with what it opened with (`profileFormChanged`, tested), Cycle likewise (`features/health/cycleDraft.ts`, tested). Cycle with no record compares with the defaults, so opening and leaving asks nothing.

### M8. Stepper hold is one jump, and large values have no direct entry
- **Where:** `features/health/ui.tsx:165,198`, used at `app/me/profile.tsx:81-89,223-231`
- **Wrong:** The doc comment says tapping or holding, but `onLongPress` fires once for 5 steps. There is no repeat and no typed entry.
- **Should be:** Repeat while held, using `onPressIn`/`onPressOut` with an accelerating timer cleared on unmount. For date of birth use year, month and day wheels or a number field.
- **Failure:** From the default birth date of 2000, reaching 1975 needs 25 taps or 5 holds, then month and day. Weight moves 0.5 per tap.
- **Confidence:** Confirmed by reading code.

**Status: fixed in part.** A hold now repeats, speeding up and moving in strides after ten ticks (`features/health/holdRepeat.ts`, tested), cleared on release, unmount and at the limit: 25 years is under 3 s. Not done, needs the owner's visual sign-off: date of birth wheels or a typed number, because that replaces the steppers on the sheet.

### M9. Time wheel commits mid-fling through a controlled `contentOffset`
- **Where:** `features/watch/ui.tsx:40-46,67-70`
- **Wrong:** `onScrollEndDrag` fires at finger-up, while momentum is still running, and calls `settle`. That changes `value`, which writes `contentOffset` back to the native scroll view. The highlight also moves only after settling.
- **Should be:** Use `contentOffset` for the initial position only, then commit from `onMomentumScrollEnd`, and from `onScrollEndDrag` only when velocity is zero.
- **Failure:** A flick to change the hour stops short or jumps, in the alarm and do not disturb sheets.
- **Confidence:** Needs a device test.

**Status: fixed, needs a phone check.** `contentOffset` is set once, a form is keyed by opening, commits come from `onMomentumScrollEnd` and from `onScrollEndDrag` only at zero velocity, and the highlight follows the scroll.

### M10. Devices tab claims there are no devices before they have loaded
- **Where:** `app/(tabs)/devices.tsx:75,113-120`
- **Wrong:** The tab reads `startFailed && !loaded` but never handles `!loaded`. Today guards this at `index.tsx:109`.
- **Should be:** Show skeletons of the two product cards until `loaded`.
- **Failure:** On a cold start with both devices bound, "No devices" and Add a device flash, or stay for as long as the start takes.
- **Confidence:** Confirmed by reading code.

**Status: fixed.** `(tabs)/devices.tsx` shows two card skeletons until `loaded`.

## Low

### L1. Sheet content empties during the exit
`Sheet` stays mounted for the exit, but parents clear what it shows at once. Hold the last value, as `ConfirmSheet` and `Faces.tsx:230-233` do.
- `features/watch/screens/Alarms.tsx:64-65`: body disappears.
- `features/buds/screens/BudsTouchScreen.tsx:151-155`: list empties.
- `app/metric/cycle.tsx:135,139-141`: title goes and the text flips to "Before your recorded period".
- `Display.tsx:196`: title goes.
- `app/me/profile.tsx:265`: `BirthSheet` unmounts with no exit animation. Use a `key` instead.

**Status: fixed.** Alarms, Touch controls, Cycle and Display keep their last value with a separate open flag. `BirthSheet` stays mounted, keyed by opening, so it has its exit.

### L2. Effects copying props into state
`cycle-edit.tsx:55-64`, `Calls.tsx:63-65`, `watch/ui.tsx:127-129`, `PowerSheets.tsx:117-119`, `EqSaveSheet.tsx:24-26`, `Notifications.tsx:96`. Sheets show the previous draft for one frame, and a new `saved` value in cycle edit overwrites what the user is editing. Use a `key` on open, or `saved ?? draft` derived.

**Status: fixed.** New `useOpenCount` in `Sheet.tsx`: `TimeSheet`, `ReplySheet`, `RenameSheet` and `EqSaveSheet` have a form keyed by it, so state starts from props with no effect. Cycle edit mounts its form once the record has loaded, so a later `saved` cannot overwrite a draft. `AppRow` in Notifications derives its value from a pending override.

### L3. Clock text frozen by the compiler
`Date.now()` is not a dependency, so results stay memoised on their other inputs in compiled components.
- `ControlCentre.tsx:84`: the sync label keeps its old age while the hub stays mounted.
- `Tiles.tsx:279` and `metric/weather.tsx:31`: `nowMs`.
- `Tiles.tsx:74,100,126`: sparkline window.

Use a ticking state, as `StatusStrip.tsx:51-55` does. Inferred from compiler behaviour, needs a device test.

**Status: fixed, unverified at runtime as the audit's cause is inferred.** New `lib/useNow.ts`, used in the hub's sync line, the three vitals tiles (window and age caption) and both weather views. Ticks 30 s on the hub, 60 s on Today. Also the clock on the Photo face preview, which M1's fix would have frozen.

### L4. Sliders show stale readouts
`features/watch/screens/Health.tsx:26-34` and `Calls.tsx:266-273` pass no `onChange`, so "120 bpm" does not move during a drag. `BalanceCard.tsx:46-50` clears `dragging` only in `onCommit`, which a cancelled gesture never calls (`controls.tsx:241-243`), so the Left and Right percentages stick.

**Status: fixed.** `Health.tsx` and `Calls.tsx` readouts follow the drag. `Slider` has a new `onCancel`, called for a cancelled gesture, which `BalanceCard` and those two use to drop the readout. The gesture code itself was not touched.

### L5. Rejections with no catch
A failed tap does nothing visible.
- Opening a system screen: `permissions.tsx:126,167,182`, `(tabs)/devices.tsx:93`, `Notifications.tsx:122,127,145,150`, `ControlCentre.tsx:185`, `BudsFindScreen.tsx:201` (use `openBluetoothSettings`).
- Media and links: `ControlCentre.tsx:98,174`, `Calls.tsx:297`.
- Pickers: `app/me/profile.tsx:126`, `PhotoFace.tsx:54`.
- Writes and reads: `Calls.tsx:100`, `Contacts.tsx:111`, `PhotoFace.tsx:97`, `me/debug.tsx:67`, `Notifications.tsx:47`, `BudsDeviceScreen.tsx:73`.

**Status: fixed.** New `toastOnFailure` in `overlays.ts` (tested) for system screens, media, links and pickers. Writes and reads got a `catch` with a "Could not ..." toast, the app icon a silent one, as its placeholder already says enough. Find device uses `openBluetoothSettings`.

### L6. Tap targets under the 48 rule
- `MonthCalendar.tsx:94-96`: 40 with margins, and it overlaps neighbours on a 360 dp card.
- `Alarms.tsx:97-98`: 42.
- `Calls.tsx:148`, `Faces.tsx:185`: 40 with `hitSlop`.
- `Contacts.tsx:142`, `PhotoFace.tsx:213`: 44.
- `Sheet.tsx:119-130`: drag handle 28.

**Status: fixed in part.** Calls, Faces, Contacts and PhotoFace icons reach 48 through `hitSlop`, alarm days through a 3 and 2 `hitSlop`, and the sheet's drag area reaches 48 through padding and a matching negative margin, so nothing moves. Calendar: the sideways margin is gone, which ends the overlap on a 360 dp card with the circles where they were, and height reaches 48 by `hitSlop`. Not done, needs the owner's visual sign-off: calendar width. Seven columns on a 360 dp card are about 40 wide, so 48 is impossible without a wider grid.

### L7. Destructive actions with no confirmation
`Calls.tsx:149-151` deletes a quick reply at once. `CustomizeSheet.tsx:183-186` Reset to default drops the custom order. `Faces.tsx:277-283` asks which face to replace with chips "Face 1" and "Face 2", no name or preview.

**Status: fixed.** Reply delete and Reset to default use `confirm()`. Face chips show the face's name when the gallery knows it, falling back to the number. Not done, needs the owner's visual sign-off: a preview on the chip.

### L8. Tile subtitles will truncate
`Tile.tsx:81` is one line. At 360 dp about 122 px remain, roughly 18 characters, so these lose their end: "Gallery and your photo", "Screen, DND, language", "Gaming, sleep, dual device", "Timer and auto power off", "Equaliser and balance", and live text from `touchStatus` (`Double: a, b`). The status line is the point of the buds tiles. Allow two lines or shorten the strings. Needs a device test.

**Status: not done: needs the owner's visual sign-off.** Both fixes show: two lines makes a tile taller, on a hub sized to fit one screen, and shorter strings change the wording. Unconfirmed that they truncate on the phone at all. A look at the buds and watch hubs settles it. Suggested if so: allow two lines, since live text like `Double: a, b` cannot be shortened.

### L9. Font scaling
No `maxFontSizeMultiplier` exists in `src`. Fixed heights will break at large sizes: `TopBar.tsx:57,81` (52 with a 34 line title), chart axes `ChartFrame.tsx:22,145,204`, and `CustomizeSheet.tsx:58`. `RingsCard.tsx:42-57` has no shrink, so a large step count runs into the card padding at 360 dp. Use `minHeight` and cap captions in charts. Needs a device test.

**Status: fixed in part, needs a phone check at large font sizes.** Bars use `minHeight`. Chart axes cap at 1.2 and Customise rows at 1.3, as both sit in fixed space. Ring rows can wrap instead of running into the padding. None of this shows at default size. `RingsCard` number size itself is unchanged.

### L10. TalkBack gaps
- `controls.tsx:252-257` Slider is marked adjustable with no `accessible` or actions, so it cannot be adjusted.
- `watch/ui.tsx:61-62` wheels have no alternative.
- `EqGraph.tsx:98-103` has no way to select a band.
- `BudsDeviceScreen.tsx:68-70` radio uses `selected`, where `OptionSheet` uses `checked`.
- `MonthCalendar.tsx:85-88` days read a bare number, with no month or cycle state.
- `TopBar.tsx:65` `ListHeaderBar` lacks the header role that `Screen` has.
- `Tile.tsx:66-67` the update badge is not in the tile's label.

**Status: fixed, unverified with TalkBack.** Slider is `accessible` with increment and decrement (`sliderMath.ts`, tested), time wheels likewise, wrapping round. EQ graph has Next band and Previous band actions, after which the existing Raise and Lower buttons appear. Colour sheet uses `checked`. Calendar days read the date and the cycle state. `ListHeaderBar` has the header role. The tile label includes the update badge.

### L11. Faces progress gaps
`Faces.tsx:348-361` has no footer for loading or a failed next page, so the gallery just ends. `PhotoFace.tsx:180` shows only "Sending to watch" for a transfer of minutes, though `job.progress` is in the store.

**Status: fixed.** Gallery footer shows a skeleton while loading the next page and a Notice with Try again on failure. The photo button reads `Sending to watch 42%`, or `Preparing your photo` before sending.

### L12. Find watch forgets it is ringing
`ControlCentre.tsx:110,120`: `ringing` is local. Leave the hub and come back during a ring and the tile offers "Ring it now" with no Stop. Use the store or a module-level deadline.

**Status: fixed.** `features/watch/findWatch.ts` (tested) holds the state and deadline outside the screen. The hub only clears it when the watch's report changes away from ringing, since coming back mid-ring is not a change.

### L13. Design rule misses and leftovers
- `app/me/settings.tsx:131-139`: Delete health history is not under a Danger zone heading.
- `app/me/about.tsx:34`: About shows the `Watch` glyph, the logo is `audio-waveform`.
- `app/me/profile.tsx:136`: each pick writes a new `avatar-*.jpg` that is never deleted, even if Save is not pressed.
- `features/watch/screens/PickContacts.tsx:99-101`: `toast()` inside a state updater, which should stay pure.
- `components/Text.tsx:5` and `theme/tokens.ts:11` say `textFaint` is below 4.5:1, against the PROGRESS decision that it passes.

**Status: fixed in part.** Fixed: avatar copy is awaited, a replaced or abandoned pick is deleted, and Save deletes the old one. `toast()` left the state updater. `textFaint` comments corrected: it passes, 4.51 at worst. Not done, needs the owner's visual sign-off: the Danger zone heading on Delete health history and the About glyph. Both are correct and tiny but visible.

## Checked and fine

- Routes: every route except `+not-found` exports `ErrorBoundary`. `metric/[metric]` and `watch/contacts/[list]` handle bad params. `requireBound` and `requireCycle` cover unbound and unavailable states. Buds routes returning `null` on `!bound` sit behind `requireBound`.
- Back: `goBack` on deep links, sheets close on Android back, the lock swallows back, and `navigation.isFocused()` guards long transfers.
- Safe areas: insets are applied in `Screen`, `ListHeaderBar`, `TabBar`, `Sheet`, the toast, the camera and the lock panel. `keyboardDidShow` height already excludes the nav bar (`ReactRootView.java:946`), so `Sheet` does not double count.
- Reanimated: `.get()` and `.set()` used everywhere, no render-time shared value reads, and no `sharedTransitionTag`.
- Reduced motion: `ReduceMotion.System` on timings, with `useReducedMotion` on skeletons, the connection dot, numbers, hero flights and tabs. Layout animations default to the system setting.
- Effects: timers, intervals, `AppState`, native listeners and keyboard listeners are all removed on cleanup. `AnimatedNumber` cancels its frame.
- Lists: Faces, Other apps and Choose contacts are virtualised. The notification app list is 22 seed rows, filtered to installed apps, so mapping is fine. The rest are bounded by watch limits. Keys are stable.
- Sheets: reopen during exit, `Sheet` hidden while locked, and `confirm` replacing `confirm`.
- Soft states: loading, empty, offline and failed exist on every device screen. Permission denied is handled on add device, camera, contacts and permissions.
- One home: no duplicated controls found. Repeats are links, the allowed Today ANC shortcut, or the allowed Stop ringing on the lock.
- Project rules: only Lucide icons, tokens and shared components are used. Raw colours appear only over the camera and photo previews, on purpose.
- Theme: both palettes match `design-system.md`.
- Camera remote saving: `Asset.create` on API 34 goes through MediaStore with no permission check (`AssetModernFactory.kt`), so the blocked media permissions do not break it.
- Face replacement: the first chip shown as selected matches the client's fallback (`client.ts:1287`).
- Long text in sheets: the longest panel `info` is 243 characters, which fits.
- Toast under a Modal: every sheet that toasts closes first, so nothing is hidden behind it in practice.
- Bundled panel: `useBudsStore` starts from the capture, so "no settings" empty states do not flash before the server answers.
- AncControl's tall pill tabs were not reviewed, on instruction.
