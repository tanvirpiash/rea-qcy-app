# Expo platform and project setup audit

Read-only review, 2026-11-02, against SDK 58.0.22 sources in `app/node_modules` and the versioned docs. Nothing under `app/` changed, nothing built, no heavy command run. The only things executed were a small `prompts` test in the scratchpad and a read-only regex check on the generated `build.gradle`.

Counts: Critical 0, High 1, Medium 3, Low 7.

## High

### 1. Auto Backup is on, so a reinstall can restore an old database and an old native state

- File: `app/app.json:11` (`android` block has no `allowBackup`), generated `android:allowBackup="true"` in `app/android/app/src/main/AndroidManifest.xml`.
- What is wrong: `android.allowBackup` defaults to `true` (https://docs.expo.dev/versions/v58.0.0/config/app/). Android backs up `getFilesDir()` and shared preferences to Google Drive and restores "whenever the app is installed", explicitly including `adb` install, before first launch (https://developer.android.com/identity/data/autobackup). expo-sqlite's `qcy.db`, AsyncStorage's guest session and `QcyPrefs` (bound device, app lock flag, auto start) are all in scope.
- Failure: the owner uninstalls and reinstalls to get a clean slate, and the no-migrations rule depends on that. If a backup ran overnight, the same-signature reinstall comes back with the previous build's database and bindings. A changed schema then meets an old file with no migration, and a fresh-install test is not actually fresh. Separately, the docs say the system shuts the app down during a backup: whether a foreground service counts as foreground for that check needs a device test, and if it does not, the overnight backup drops the watch link. Health data also leaves the phone, against the local-first intent, without anyone having chosen that.
- Fix: `"allowBackup": false` in `app.json` under `android`. One line, no code. The owner may instead want backup for the health data, but that should then be chosen, with an explicit include list and with a schema check, since restore of an older schema is otherwise unhandled.
- Confidence: manifest confirmed by reading. Whether a backup exists on this phone needs a device test (`adb shell bmgr list transports`, or look at Drive backups).

**Status: fixed.** `"allowBackup": false` in `app/app.json`, covered by `app/scripts/config.test.ts`. Reaches the manifest at the next build. Any backup already in Drive is not removed by this.

## Medium

### 2. No `anchor` on the root stack: Back from a cold-start deep link leaves the app

- File: `app/src/app/_layout.tsx:31` area (no `unstable_settings` export), link source `modules/qcy-native/android/src/main/java/com/local/qcynative/QcyBudsReady.kt:324` (`qcyapp://buds`).
- What is wrong: with no anchor, a link opened into a new activity builds a stack holding only `buds/index`. `lib/goBack.ts` covers the on-screen back button (`replace("/")`), but the hardware back and back gesture go to the native stack, which has nothing to pop. Expo Router has a setting for exactly this: the anchor "sets the default screen of the stack", and is "only used for deep links" (https://docs.expo.dev/router/advanced/router-settings/).
- Failure: the watch or buds service keeps the process alive, the owner swipes QCY from recents, then taps the Buds ready notification. Back gesture on the buds hub exits to the launcher, while the arrow on the same screen goes to Today.
- Fix: `export const unstable_settings = { anchor: "(tabs)" };` in `src/app/_layout.tsx`. This does not conflict with `best-practices.md:19`: `/` still comes from the file structure, and the anchor applies to deep links only. The watch stack should stay without one: the camera opener pushes `/watch/camera` from anywhere, and Back must return there. Works only with sync routes, which this app uses.
- Confidence: code confirmed by reading and docs. Back behaviour needs a device test.

**Status: fixed.** `unstable_settings = { anchor: "(tabs)" }` in `src/app/_layout.tsx`, checked against `expo-router/build/layoutAnchor.js` (the `initialRouteName` form is deprecated there). Back behaviour needs a device test.

### 3. `withReleaseSigning` is not idempotent, and is a regex edit of Gradle

- File: `app/plugins/withReleaseSigning.js:19-26`.
- What is wrong: after one run the release block no longer contains `signingConfig signingConfigs.debug`, so the second run throws. Confirmed on the generated `app/android/app/build.gradle`: the insert would apply again, and the release regex does not match. The plugin's own message then blames the template: "the app build.gradle template changed". Expo calls regex edits of native code dangerous ("Avoid regex: static modification is key", https://docs.expo.dev/config-plugins/development-and-debugging/). The guard that throws on a template change is good and should stay.
- Failure: `bunx expo prebuild` without `--clean` on an existing `android/` stops with a misleading error. `docs/work/audit-native.md:7` and `docs/PROGRESS.md:31` both tell the reader to run exactly that. `withQcyNative.js` is idempotent, so this is the only blocker. The build script is safe because it uses `--clean`.
- Fix: at the top of `applySigning`, return unchanged when the text already has `signingConfig signingConfigs.release`. A second run then changes nothing and the error keeps its meaning.
- Confidence: confirmed by reading and by the regex run.

**Status: fixed.** `applySigning` returns the text unchanged once it holds `signingConfig signingConfigs.release`; the template guard stays. Tested in `app/scripts/config.test.ts`, including a second run and an unknown template. It remains a text edit, since Expo offers no typed mod for this.

### 4. Fonts load at runtime, where Expo says to embed them

- File: `app/src/app/_layout.tsx:90-98`, `:100`, `app/app.json:34`.
- What is wrong: the expo-font docs: "We recommend using the config plugin instead whenever possible", and "Use `useFonts` only if you can't use the config plugin" (https://docs.expo.dev/versions/v58.0.0/sdk/font/). Nothing stops the plugin here: `node_modules/@expo-google-fonts/manrope/500Medium/Manrope_500Medium.ttf` exists, and on Android "the file name becomes the font family name", which matches the existing `font` tokens (`src/theme/tokens.ts:81-83`).
- Failure: the splash stays up for a font load on every cold start and the root renders `null` until then, for files that could be in the APK. If loading fails, `fontError` lets the app through on system fonts, a state that cannot exist with embedded fonts.
- Fix: add `["expo-font", { "fonts": ["node_modules/@expo-google-fonts/manrope/500Medium/Manrope_500Medium.ttf", ...600, ...700] }]` to `plugins`, and remove `useFonts` and the `ready` gate. Splash hiding then needs no font condition: `SplashScreen.hide()` from an effect, or drop `preventAutoHideAsync` and let the router hide it. Needs a native rebuild. Keep the package as a dependency, for the files.
- Confidence: confirmed by reading.

**Status: fixed.** `expo-font` plugin with the three Manrope files in `app.json`, `useFonts` and the `ready` gate removed, `SplashScreen.hide()` from a mount effect. `@expo-google-fonts/manrope` stays for the files. Until the next build lands, the phone shows system fonts.

## Low

### 5. Custom native call where `expo-navigation-bar` exists

`app/modules/qcy-native/android/src/main/java/com/local/qcynative/QcyNativeModule.kt:172`, `src/app/_layout.tsx:83`. `best-practices.md:9` says to use an existing library first, and the module offers `setStyle` plus an `enforceContrast` plugin option (https://docs.expo.dev/versions/v58.0.0/sdk/navigation-bar/). The Kotlin does the right thing, so this only trades 7 lines for a dependency. The one behavioural difference: with 3-button navigation Android keeps its contrast scrim, since nothing sets `enforceContrast: false`. Needs a device test on 3-button navigation. Fix if the look matters, otherwise leave it.

**Status: fixed.** `<NavigationBar>` from `expo-navigation-bar` beside `<StatusBar>` in the root layout, `setNavigationBarLight` removed from Kotlin and JS. `enforceContrast` stays at its default on purpose: turning it off would remove the 3-button scrim, a visible change. No plugin entry is needed for the default. New native package.

### 6. AsyncStorage is an extra dependency next to expo-sqlite

`app/src/cloud/instance.ts:3,13,19`, `app/package.json:22`. `expo-sqlite/kv-store` is a drop-in replacement, "without needing to add another dependency", changing only the import (https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/), and the package is installed. Today the app has a second native storage module holding only the guest session and the query cache. Nothing is broken. Fix: swap the import, remove the package. Rebuild needed.

**Status: fixed.** `src/cloud/instance.ts` uses `expo-sqlite/kv-store` for the guest session and the query persister, `@react-native-async-storage/async-storage` removed from `package.json` and `bun.lock` (nothing else depended on it). No migration, per the no backward compatibility rule: the guest session and query cache start empty. The data sits in its own `ExpoSQLiteStorage` file, so Reset app data leaves it alone, as before.

### 7. The window background is dark in light mode

`app/app.json:10` sets `#0B0D10`, which becomes `activityBackground` with no `values-night` split (`android/app/src/main/res/values/colors.xml`), while the splash has both variants. `SplashScreenManager.keepSplashScreenOnScreen` is a process-wide flag that stays false after the first hide (`node_modules/expo-splash-screen/android/.../SplashScreenManager.kt`). So when the service keeps the process alive and the activity is recreated, nothing holds the splash, and in light mode a dark frame may show before React paints. Fix: light value in `backgroundColor`, plus a small config-plugin entry for `values-night`. Confidence: colours confirmed, the flash needs a device test.

**Status: fixed.** `backgroundColor` is now the light `#F5F5F2`, and `withQcyNative.js` adds `activityBackground` `#0B0D10` to `values-night`. Applies at the next build. The flash needs a device test.

### 8. A missing signing file fails late, not at the start

`app/plugins/withReleaseSigning.js:8`. With no `signing.properties`, the release config is simply empty, and the build runs to the end before failing or producing an unsigned output, which `build-apk.ts:60` then fails to copy. `AGENTS.md` promises a failure, and that holds, only late and with an unrelated message. Fix: check for the file at the start of `build-apk.ts` for release builds. Do not throw in the Gradle block, since that would also break debug builds.

**Status: fixed.** `signingProblem()` in `scripts/build-apk.ts` checks the file, the four keys and the keystore before the version bump, release builds only. Tested; passes on this machine's real setup.

### 9. An Android-only branch remains

`app/src/cloud/instance.ts:46`: `if (Platform.OS === "android")` is always true, against the Android-only rule. Remove it and the `Platform` import. It is the only one in `src` and `modules/qcy-native/*.ts`.

**Status: fixed.** Branch and `Platform` import removed from `src/cloud/instance.ts`.

### 10. Forty hand-copied `ErrorBoundary` exports

Every file in `src/app` has `export const ErrorBoundary = ErrorScreen`, and all are present today, but a new route that forgets it falls through to the root boundary, which unmounts the navigator and `OverlayHost`. `best-practices.md:22` prefers the single setting: `unstable_settings.screenErrorBoundary` on a layout (`node_modules/expo-router/build/useScreens.js:196-226`). It is marked unstable, so this is optional. Fix: set it in the root layout, keep the root export, delete the rest.

**

Status: fixed. `unstable_settings.screenErrorBoundary` in the root, tabs and watch layouts, route copies removed, `src/theme/__tests__/routeBoundaries.test.ts` guards coverage.

### 11. Redundant `SafeAreaProvider`

`app/src/app/_layout.tsx:103`. Expo Router already wraps the app in one (`node_modules/expo-router/build/ExpoRoot.js:124`), and a nested one only inherits from it. Remove it.

**Status: fixed.** Removed from `src/app/_layout.tsx`, confirmed `AppWrapper` in `expo-router/build/ExpoRoot.js` provides one.

## Checked and fine

- **CNG:** `app/android/` is ignored (`.gitignore`) and has no tracked files. Nothing depends on a hand edit. All native config is in `app.json` and the two plugins. `withQcyNative.js` is idempotent: permissions, queries and components are filtered and replaced. `bun.lock` is the only lockfile.
- **Local module:** `expo-module.config.json`, `package.json` and `build.gradle` are right. `QcyNativePackage` matches the autolinking rule (file name plus `Package` import, `expo-modules-autolinking/build/platforms/android/android.js:136-141`).
- **Entry:** `index.ts` evaluates `expo-router/entry`, then registers the headless task and handler synchronously, before any task can run. `wireQueryRuntime` also runs on the background path (`src/devices/index.ts:74`), so a headless start is wired.
- **Router:** only route files in `src/app`, `+not-found` with a way home, `(tabs)` group, `Stack.Screen` names all valid, typed routes on (one justified `as Href`, `LockGate.tsx:29`), `.expo/types` generated. `qcyapp://buds` parses to `/buds` (`expo-router/build/fork/extractPathFromURL.js`), and links during the first lock are held by `LockGate`.
- **Splash and startup:** `preventAutoHideAsync` at module scope, hidden in an effect after the first ready render. A throw before that cannot strand the splash, because `Try` force-hides it (`expo-router/build/views/Try.js:74`). `SplashScreenManager` handles a headless start then a later activity. Plugin config matches the generated resources, with light and dark variants.
- **Permissions versus code:** contacts with `WRITE_CONTACTS` blocked is safe, since the module checks the manifest first (`expo-contacts/.../next/ContactsPermissionsDelegate.kt:19`). `Asset.create` on API 34 goes through MediaStore with no permission check (`AssetModernFactory.kt`), so blocking `READ_MEDIA_*` is safe and the code comment is correct. `launchImageLibraryAsync` needs no permission. `ACCESS_NETWORK_STATE`, `USE_BIOMETRIC` and `VIBRATE` merge in from their modules. `RECORD_AUDIO` blocked does not affect stills.
- **Foreground service, Android 14+:** type declared in the manifest, `FOREGROUND_SERVICE_CONNECTED_DEVICE` present, type passed to `startForeground`, `canStart` guards the runtime prerequisite, `ForegroundServiceStartNotAllowedException` and `SecurityException` caught. Runtime receivers pass `RECEIVER_EXPORTED`. `connectedDevice` is not on the Android 15 boot restriction list. `ACL_CONNECTED` receiver is valid and starts no service.
- **`usesCleartextTraffic`:** needed, since `img.qcymall.com` and `qcyimg.qcymall.com` are http only (`docs/work/foundation.md:95`, `docs/re/captured`). A host-limited network security config would be tighter, but nothing else uses http: both API hosts and geocoding are https.
- **Packages for SDK 58:** every dependency is used, directly or as a plugin or peer (`expo-localization` is plugin-only, on purpose). Nothing imported is missing. `@resvg/resvg-js`, `oxlint`, `oxfmt`, `typescript`, `@types/*` are correctly dev. No direct dependency has an install script that `trustedDependencies` would need. Current APIs in use: expo-file-system `File`/`Directory`/`Paths` including `signal`, `ImageManipulator.manipulate`, `expo-contacts/next`, expo-media-library `Asset`, `mediaTypes` string form, `addNetworkStateListener`, `addDatabaseChangeListener`, `expo-router/js-tabs`.
- **ble-plx 3.5.1:** no config plugin on purpose, New Architecture build handled by the package's gradle, `SafePromise` guards null reject codes. Location permissions from its manifest are removed.
- **Localization and RTL:** English-only `locales_config`, `supportsRtl=false`.
- **Build and TS config:** `minSdkVersion` 34, `arm64-v8a`, New Architecture, Hermes, edge-to-edge all confirmed in `gradle.properties`. React Compiler plugin installed. `tsconfig` and `bunfig` fine.
- **`build-apk.ts` and the dirty-tree prompt:** a `prebuild --clean` prompt with the child's stdin unset would exit 0 silently (reproduced with `prompts` under a pty), but it does not arise: `EXPO_NO_GIT_STATUS` defaults to true (`@expo/cli/build/src/utils/env.js:91-92`), so the git check returns before prompting. It would only bite if someone set `EXPO_NO_GIT_STATUS=0`.
- **Kotlin version guards:** no `SDK_INT` branches in the module.
