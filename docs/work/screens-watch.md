# Watch control centre (task E2)

Status: done, static only. Nothing has run on a phone or against a watch, and no screen has been seen rendered. Verified: typecheck and lint clean for these paths, `bun test` 839 pass, `bunx expo export --platform android` bundles every route.

## Findings

### Firmware lookup (checked live 2026-11-02 with the guest token)
- Correct request: `GET public/getFirmwareVersion?flagId=21020&modelId=47860&type=2&currentVersion=002464&versionName=QCY Active GT`.
  `versionName` is the product `title` (`QCYWatchBean.java:1017`), `modelId` is `vendorId`.
- `currentVersion` must NOT carry the V. The watch reports `002464`; the vendor screen prints `"V" + firmwareVersion`
  (`QCYWatchBean.getShowFirmwareVersionString`, `ExifInterface.GPS_MEASUREMENT_INTERRUPTED` is the literal "V"). ui-inventory says "raw", which is wrong.
- `currentVersion=V002464` (or any V-prefixed value) gives `code 500 "Please check the application version"`. Digits or dotted give `code 200, data:null`.
- `data:null` came back for every valid value tried: 002464, 2464, 2.4.64, 0.2.464, 0.0.0.1, 9.9.9. It does not vary with the version, so it means "no release listed", not "up to date". The UI says unknown.
- Up to date is only claimed when a release record with a comparable version comes back.

### Face size
- The brief says 540x540, but that is only the vendor's FALLBACK string. All captured S7 dials say `466*466`, and spec 5c.5's worked header uses 466. Code reads `getWatchFaceParams()` and never hardcodes a size.

### Settings flow (done, tested in `src/devices/__tests__/watchConfig.test.ts`)
- `WATCH_CONFIG` items gained `read`. `readWatchConfig` runs once per session inside the reconcile single flight, before anything is sent. `subscribeWatchSettings` adopts pushed changes (12 events).
- First session (no applied value): the watch wins. Later: a watch change is adopted unless the phone has an unsent change to the same item, where the phone wins and the wire log notes it.
- Applied map is written BEFORE the store changes, because the store change wakes reconcile. That is what stops a watch value being sent back.
- A failed read counts as in step, so a product default is never pushed over the watch. Timed-out reads are skipped for the rest of the process.
- No read exists on the wire for length unit, temperature unit, hour format, goals, find phone, quick reply switch: these remain phone-held and are pushed at first connect.
- New config items: `screenOnSeconds` and `language`, missing from foundation.

### Foundation edits (additive)
- `store/settingsModel.ts`: `watchLanguage`, `watchClassicMac`. `store/watch.ts`: `bt3`, `findWatch`, `faceReportSeq`, `configFailed`.
- `devices/DeviceManager.ts`: read-back and adoption in `runReconcile`, `refreshBluetoothCall()`, classic unpair on unbind (it only removed the BLE address before).
- `cloud/firmware.ts` new; `cloud/queries.ts`: firmware query sends no V and returns `verdict`, plus `useDialsByIds`, `useCallGuide`.
- Packages: expo-image-picker, expo-image-manipulator, expo-media-library, fflate.

## Routes

`src/app/watch/`: `index` (control centre), `faces`, `photo-face`, `notifications`, `other-apps`, `calls`, `contacts/[list]`, `contacts/pick`, `health`, `alarms`, `display`, `camera`, `device`. Screens are in `src/features/watch/screens/`. `WatchCameraOpener` is mounted in the root layout so the watch can open the camera from anywhere in the app (2 additive lines in `src/app/_layout.tsx`).

## Custom photo face

Built, using `installImageFace`. The app is the "simple template": pick and square-crop a photo, resize to the size the watch reports, black out what a round screen cannot show, optional dim for legibility, RGB565 + LZ4 + header, upload. The watch draws its own clock, so the phone preview is labelled as a preview. Pixels come from `expo-image-manipulator` PNG output decoded in `png.ts` (with fflate). Earlier photos are kept in `custom_dials`.

Unknown until tried on the watch (spec 5c.5, 9.2): whether a customizable face must already be installed, whether a new photo activates by itself, and the watch's LZ4 limits. Failure shows the reason and changes nothing else.

## Checklist against ui-inventory section 4

| Item | State |
|---|---|
| Device tab: faces, health, notices, telephone, clock, camera, weather, find watch, watch settings, firmware, background permission, about | Done as tiles. Weather opens the health builder's `/metric/weather` |
| Update prompt overlay | Left out on purpose: no install path, a red dot on Device info instead |
| NoticeRemind, app list, master switch, listener access + restricted-setting help, other apps, SMS switch | Done |
| Quick reply | Done. Up to 5 (the protocol limit), the vendor fixed it at 3 |
| Telephone: off, reminder, BLE phone, delay 3-30 s, guide link | Done. Guide opens in the browser rather than a web view |
| BT3 classic linking (bond, profiles, unpair on unbind) | Done in DeviceManager |
| Frequent contacts, up to 100, multi-select from the phone | Done |
| Emergency contact, 1, device picker | Done. Empty list has no wire form, the UI says so before removal |
| Health monitor: auto HR, alerts, high 100-170, low 40-60, SpO2 switch, stress switch | Done. Sleep has no setting on S7, shown as always on |
| Schedule editor: sedentary (interval fixed 60) and DND | Done as sheets |
| More settings: raise to wake, screen 5/10/15 s, language from the watch, units, temperature, hour format, reset, unbind | Done |
| Device info rows | Done |
| Find phone modal | Banner on the control centre, plus the native notification's Stop |
| Background guide wizard | Link to `/permissions` |
| Alarms: 5 slots, add, edit, delete, repeat, label up to 6 | Done, read from the watch on open. Edit in a sheet, swipe-delete replaced by a button |
| Camera: preview, shutter, switch camera, watch shutter, watch close | Done. GAP: the last-photo thumbnail does not open the gallery |
| Dial market by category, paging, install, replace when full, progress, errors | Done. Replace chooser names faces by position only |
| My faces: list, apply, delete | Done, delete per row rather than select-all |
| Custom dial reset to default background | GAP: no default image exists at this size |
| Dial carousel of sibling faces in the detail view | GAP: single preview |

## Risks for the first hardware run

- 7 of the 12 reads have no vendor caller on S7, so they are untested even in the APK: heart-rate switch, both heart-rate limits, sedentary, raise to wake, SpO2 interval, stress interval (`isSupportRead*` is false for rate and sedentary). The vendor does call the other 5: SpO2 switch, stress switch, DND, screen time, language. A timeout just skips them. A wrong answer would be adopted, so check these first. Zero or implausible values are ignored.
- Where a read is unanswered, the phone keeps showing its own value, which may differ from the watch until the user changes it.
- Events echoed for phone-initiated changes are harmless (same value). Watch-originated events have never been observed.
- A setting changed on both sides while apart: the phone's change goes out, noted in the wire log only.
- `Asset.create` for gallery saves and `requestPermissionsAsync(true, ["photo"])` are untested on Android 14.
- A rebuild is needed: expo-image-picker, expo-image-manipulator and expo-media-library are native. They add `READ_MEDIA_VISUAL_USER_SELECTED`; capped storage permissions do not apply at minSdk 34. Check the release manifest.
- Dial ids from the watch are matched to cloud records by `id` or `sortPage`; which one is right is unknown, so an installed face may show without a preview.

## Not this task's

`bun run typecheck` fails on `src/features/health/cycleSync.ts`, `expo-doctor` on the `expo-asset` peer of `expo-audio`: both from other builders' work in progress.
