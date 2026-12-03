# Notifications

**SUPERSEDED 2026-11-04** by `notifications-minimal.md`: the rich ongoing notification, its pills and Buds ready were removed (owner). Kept for history only.

Ongoing and Buds ready notifications, as decorated custom views. Static checks only: NOT COMPILED, never seen on a phone, not in `dist/`.

## What each state shows

Ongoing, collapsed: one block per bound device: image, connection dot, short label, value. Watch `72%`, buds `L 80  R 78`, bolt when charging. Offline with values: label `Watch · last`. Offline without values: `Offline`.

Ongoing, expanded: a card per bound device.

- Watch: image, name, dot and state, Battery bar with % and bolt, Steps bar with `4,210 / 8,000` (no bar without a goal), heart rate, sync age.
- Buds: colour-matched image, name, dot and state, Left, Right, Case bars with % and bolt, ANC mode.
- Below the cards, pills: Noise cancel, Transparency, Off when buds are connected (the current one filled accent), Sync when the watch is connected.
- Not connected: state reads `Not connected`, a `Last known` line appears, the values stay, charging marks go, pills for that device go.
- Missing values are left out. A device that is not bound has no card.

Buds ready: collapsed and heads-up: image, name, `L 80%`, `R 78%`, `C 60%` cells with bars and bolts. Expanded: larger image and Left, Right, Case bar rows. A case level that is only last seen shows in the expanded view with a note, and is left out of the 48dp row. Rendered natively from the advert, no JS.

## Data flow

`DeviceManager` builds a `DeviceStatus` (`modules/qcy-native/types.ts`) with `src/devices/deviceStatus.ts`, which is pure. `StatusThrottle` sends changes only, at most once per 5 s, first change at once and the newest held one when the gap ends. Native stores the JSON in `QcyPrefs.deviceStatus`.

What triggers an update: connection phases, battery, ANC, name, heart rate report, end of a sync, step goal, colour. EQ and other controls never do. A service start sends at once and counts as sent.

Last known values: `withLastKnown` fills a not-connected device from the previous status, which comes from native storage after a restart. Charging is dropped, and steps only carry within their calendar day (`stepsDay`).

Sync age is a `Chronometer` below 1 h, so it stays right between updates with no timer or wake-up. An older sync shows a fixed time or date.

## Decisions and why

- **Pills, not `Notification.Action`.** Android shows at most 3 actions and the fourth is dropped silently, so Sync would vanish whenever buds are connected. Pills also allow a real filled highlight. Cost: they are 34 dp high, under the design system's 48, and they count against the 252 dp content limit.
- **`Noise cancel` on the pill**, full `Noise cancelling` in the card and for accessibility. The Today card already shortens it for the same reason. Android 16's new templates leave about 240 dp of width (`notification_2025_content_margin_start` 72 dp), and four full labels do not fit.
- **Highlight by a second layout** (`qcy_notif_pill_on`), so no runtime colour call is needed.
- **Only typed `RemoteViews` setters.** `setInt` and friends with a method name fail if that method is not remotable.
- **A fresh process believes nothing is connected.** `statusLive` is false until JS reports, so a boot start draws last known values and no buttons.
- **Taps are dropped when no JS listens** (`QcyEvents.emitIfObserved`), not queued: an ANC change applied a minute later would be a surprise.
- **ANC goes through `features/buds/controls.setAnc`**, injected as `deps.setAnc` and loaded with `import()`, because controls imports `devices`. So the overlay, reconcile and soft-failure path match the screens.
- Removed `statusText.ts` and its test. `statusLine` in Kotlin supplies the plain text for redacted lock screens.
- Swipe behaviour untouched: `hidden`, `ACTION_HIDE`, `ACTION_DISMISSED`, `shownSince`, channel ids and importance, `setOnlyAlertOnce`.
- Owner's explicit exception to the one-home rule: notification ANC and Sync are shortcuts, and both also live in the app (buds hub, Today pull to refresh).

## Height budget (limit 252 dp, 48 dp collapsed)

| View | Height |
|---|---|
| Ongoing compact | 33 |
| Ready compact | 40 |
| Watch card | 20 + 19 × 3 = 77, +15 with Last known |
| Buds card | 20 + 19 × 4 = 96, +15 with Last known, +10 gap when below the watch |
| Pills | 8 + 34 = 42 |
| Worst real case (one device offline) | 77 + 15 + 106 + 42 = 240 |
| Both connected | 225 |

Pill row at 240 dp width: about 168 text + 48 padding + 16 margins = 232.

## New files

`app/modules/qcy-native/android/src/main/`:

- `java/.../QcyDeviceStatus.kt`, `QcyNotificationViews.kt`, `QcyNotificationActions.kt`
- `res/layout/qcy_notif_{compact,big,card_watch,card_buds,bar,cell,pill,pill_on,ready_compact,ready_big}.xml`
- `res/drawable/qcy_notif_{bar_battery,bar_steps,dot_connected,dot_connecting,dot_offline,pill_bg,pill_on_bg}.xml`
- `res/drawable/qcy_notif_ic_{bolt,heart,sync,ear}.xml`: Lucide zap, heart, refresh-cw, ear, generated
- `res/drawable-nodpi/qcy_notif_{watch,buds_black,buds_white,buds_green,buds_blue}.png`: 144 px, about 26 KB each, generated
- `res/values/qcy_notif_colors.xml`, `res/values-night/qcy_notif_colors.xml`

Elsewhere: `app/src/devices/deviceStatus.ts` and its test, `app/scripts/lucide.ts`, `app/scripts/generate-notification-assets.ts`. Re-run the last with `bun scripts/generate-notification-assets.ts`. `generate-icons.ts` now imports `lucide.ts`; not re-run, its output is unchanged by the move.

Changed: `QcyForegroundService.kt`, `QcyBudsReady.kt`, `QcyPrefs.kt`, `QcyEvents.kt`, `QcyNativeModule.kt`, `index.ts`, `types.ts`, `plugins/withQcyNative.js` (receiver), `DeviceManager.ts`, `nativeBridge.ts`, `devices/index.ts`.

## XML and Kotlin self-review

Scripted, across all of `res/` and the Kotlin:

- [x] All XML parses.
- [x] Every layout element is a class marked `@RemoteView` in the android-37 stubs. No `View`, `Space` or `ConstraintLayout`.
- [x] Every `@drawable`, `@color`, `@id` resolves. Every `R.layout/id/drawable` in Kotlin resolves (62 references).
- [x] Every `@android:` style and id and every `android:` attribute is in the SDK's public resource list.
- [x] No duplicate id inside a layout. Every element has `layout_width` and `layout_height`.
- [x] `values` and `values-night` define the same colour names.
- [x] No `setInt`, `setBoolean`, `setColor`, `setFloat`, `setImageAlpha` in the views file.

By hand against the SDK (`android-stubs-src.jar`, `data/res`):

- [x] `RemoteViews(String, int)`, `addView`, `removeAllViews`, `setViewVisibility`, `setImageViewResource`, `setTextViewText`, `setProgressBar`, `setChronometer`, `setOnClickPendingIntent`, `setContentDescription`, `setViewPadding(int × 5)` all exist.
- [x] `Notification.DecoratedCustomViewStyle()`, `setCustomContentView`, `setCustomBigContentView`, `setCustomHeadsUpContentView`, `setStyle` exist.
- [x] `Widget.Material.ProgressBar.Horizontal` sets no tint, so the layer-list colours show. Its 16dp `minHeight` is overridden in each bar.
- [x] Progress layer-list uses `@android:id/background` and `@android:id/progress`, with `<clip>` on the progress layer.
- [x] `TextAppearance.Material.Notification*` colours are `notification_*_text_color_current`, which `values-night` overrides, so text follows the shade.
- [x] Each id is used against the layout that function inflates (compact, bar, cell, both cards, ready views).
- [x] Every `addView` follows `removeAllViews` on the same container and view object.
- [x] Each nested root (`qcy_bar_row`, `qcy_pill`, `qcy_card_root`) is targeted through its own `RemoteViews`, where `findViewById` includes the root.
- [x] Weights and margins on nested roots: `RemoteViews` inflates them with the parent, so `LinearLayout` params apply.
- [x] Imports in the three new files are all used and all exist. `R` needs no import: same package as the module namespace `com.local.qcynative`.
- [x] `when` uses `R` ids only as results, never as constant conditions, since library ids are not final.
- [x] Smart casts only on `val`s or locals. `JSONObject(json)` follows `isNullOrEmpty`, whose contract gives non-null.
- [x] Nothing else calls the old `refreshNotification`, now private. `statusTitle` and `statusText` are gone from Kotlin and JS.
- [x] `QcyEvents.ALL` holds the new event, so `Events()` and `OnStartObserving` cover it.
- [x] New receiver is in the plugin, not exported. All PendingIntents are `FLAG_IMMUTABLE`, with distinct request codes.
- [x] `onAdvert` still stores the case level before the link check, and the dedupe text matches the old wording.
- [x] Service: `hidden`, `ACTION_HIDE` and the delete intent unchanged. Ready: `onDismissed`, `setDeleteIntent`, `setTimeoutAfter`, `setAutoCancel` unchanged.

Not checked, needs a real build: Kotlin compilation itself, and `aapt2` linking.

From memory of AOSP, not confirmed here because the SDK holds stubs without bodies: the 3-action limit, nested `RemoteViews` inflating with their parent (pill weights and margins depend on it), `removeAllViews` before `addView` on reapply, and decorated heads-up behaviour. The 252 dp limit is from the Android docs. If pills render at the wrong width, look at the nested inflate first.

## Verification

`bun run typecheck`, `bun run lint`, `bun test` (909 pass), `bunx expo-doctor` (20/20), `bunx oxfmt` all clean. No build was run and `dist/` is untouched.

## Check on the phone

- **Run `expo prebuild` on the next build.** `app/android/app/src/main/AndroidManifest.xml` is from before this work and lacks `QcyNotificationActionReceiver`, so without it the pills do nothing.
- Light and dark shade, on the phone's real Android version. Widths above are from the Android 16+ templates in the SDK.
- Width of the four pills, with large font or display size. Heights are dp estimates, and big font scales could clip the bottom of the expanded view.
- The decorated header's top line next to the 48dp row.
- `Synced 12:34 ago` reads a little like a clock; that is the price of an always-right age.
- Watch photo on a dark shade: it is a black watch and may be low contrast.
