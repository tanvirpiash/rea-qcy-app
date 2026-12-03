# Expo audit: native module and device layer

Scope: `app/modules/qcy-native`, `app/plugins/withQcyNative.js`, `app/src/background.ts`, `app/index.ts`, `app/src/ble`, `app/src/devices`, client lifecycle in `app/src/protocols/{watch,buds}`.

Read-only and static. Nothing was compiled or run. Checked against `node_modules` sources (react-native-ble-plx 3.5.1, expo-modules-core 58.0.29, RN 0.88.1 ReactAndroid) and docs.expo.dev (module API, v58 navigation-bar). Items already fixed in `audit-native.md` and `audit-devices.md`, and everything in the Decisions section of `PROGRESS.md`, are not repeated.

Counts: Critical 0, High 1, Medium 2, Low 4.

## High

### 1. Reconnecting depends on JS timers, and nothing wakes the CPU while a device is down

- **Where:** `src/devices/DeviceManager.ts:599-601` and `:806-812`, `src/devices/supervisor.ts:112`, `src/ble/plxCentral.ts:164`, `modules/qcy-native/.../QcyBudsReady.kt:30-47`, `QcyBudsReady.kt:56-63`
- **What is wrong:** the only native wake-up is `QcyPeriodicWake`, and JS cancels it on `disconnected` (`setPeriodicSync(false)`). So the alarm runs only while the watch is up, which is when it is least needed, and it is never armed for buds. Retries are `setTimeout` in `ConnectionSupervisor.schedule`. The decision log and `DeviceManager.ts:6-10` both record that JS timers stop while the CPU sleeps. Each attempt is also a short direct connect (`autoConnect: false`, 10 to 15 s), so no connection stays pending in the Bluetooth controller.
- **Scenario:** the owner walks away from the phone with the screen off. The watch drops. The next backoff timer does not fire until something else wakes the CPU. The owner comes back and the watch sits there disconnected: no notifications, no call alerts, no sync, until the screen is turned on and `onForeground` nudges it. Buds have a partial way out, because classic audio coming up sends `profileConnectionState` and a nudge. The watch has none.
- **How it should be done:** give the reconnect path a native wake source, in this order of simplicity:
  1. Keep `setPeriodicWake` armed while a device is bound, wanted and down, at a short interval (Doze throttles `setAndAllowWhileIdle` anyway). On a tick with a device down, take a wake lock, `nudge()`, and release when the attempt ends. `onPeriodicTick` has to handle this case.
  2. Forward what native already sees. `QcyBudsReadyReceiver` gets adverts with the app asleep, and `QcyBluetoothLinkReceiver` gets `ACL_CONNECTED`, but neither tells JS. Emit an event from both and nudge the supervisors.
  3. Try a pending `autoConnect: true` connect after a session loss, so the controller watches for the device and wakes the app. Needs a hardware test: it depends on the address not rotating, and `QcyBudsReady.kt:276` notes that the buds' address may.
- **Confidence:** the code path is confirmed by reading. The size of the delay needs a device test: screen off, watch out of range for 15 minutes, back in range, then see how long reconnecting takes.

**Status: fixed, device test pending.** The alarm now stays armed while a wanted device is down: 10 min for the watch, 30 min for buds (`RECONNECT_WAKE_MS`), since buds are down whenever they are in the case. A tick calls the new `retryIfDue`, which keeps the backoff, unlike `nudge`. Attempts and the first retry after a drop hold a wake lock, released when the attempt ends. Native forwards `budsNearby` (from `QcyBudsReady.onAdvert`, at most once a minute, with no link up) and `bluetoothLinkUp` (from `ACL_CONNECTED`), both as nudges. `budsNearby` needs the Buds ready setting on, as that scan is the source. Step 3, a pending `autoConnect`, not done: it needs a hardware test and depends on the address not rotating. Kotlin uncompiled.

## Medium

### 2. ble-plx leaves the old GATT session alive across a JS reload

- **Where:** `node_modules/react-native-ble-plx/android/src/main/java/com/bleplx/BlePlxModule.java` (no `invalidate` override), `.../adapter/BleModule.java:1609`, `src/ble/index.ts:12`, `src/ble/plxCentral.ts:157`
- **Dev builds only.** No code in `src` reloads the runtime (no `reloadAppAsync`, `reloadAsync` or `DevSettings`), so a release build cannot reach this. It matters because all phone testing happens on the dev build.
- **What is wrong:** the registered module is `BlePlxModule`. The only `invalidate()` is on `BleModule`, a plain object that React never invalidates, and `BlePlxModule` does not forward to it. On reload the old module keeps its connection and monitor subscriptions. The new runtime builds a new `BlePlxModule` and `RxBleClient.create(context)`:
  - `isDeviceConnected` asks the new `RxBleDevice`, which reports false, so JS opens a second `BluetoothGatt` on the same link. That accounts for each reload adding one GATT client.
  - `link.disconnect()` closes only the new client. The old one holds the LE link up until the process dies, so a Disconnect or unbind after a reload leaves the device connected.
  - The old module's events still reach JS. `BridgelessReactContext` routes `getJSModule` calls through `reactHost.callFunctionOnModule`, and the host is the same object across reloads, so they land in the new runtime. The monitor filter in `BleManager.js` only compares `transactionId`, and the counter restarts from zero in each runtime. Replaying the same startup sequence gives the same ids, so a notification can arrive twice per reload.
- **The "Reconnecting after a reload" sighting:** this leak is real, but it does not prove that was the cause. A second client on a live link should normally connect at once. The 19:13 to 19:17 gap fits a backoff run of repeated failures, which also fits buds that were away. The wire log from that session would settle it: look for doubled `rx` lines, `orphan response` notes and `connect failed` notes after the reload.
- **How it should be done:** patch ble-plx with `bun patch` so `BlePlxModule.invalidate()` calls `bleAdapter.destroyClient()` and clears `bleAdapter`, wrapped so a late `sendEvent` during teardown cannot throw. Interop modules get `invalidate()` from the TurboModule manager on reload. This cannot be fixed from our JS, because the new runtime has no handle on the old adapter.
- **Scenario:** dev session, buds connected, reload. Inbound frames can double, which pollutes the wire logs used to verify the protocol, and may add device command acks. Pressing Disconnect then shows disconnected while the buds stay linked. After several reloads the leaked clients add up toward Android's GATT client limit.
- **Confidence:** missing cleanup and event routing confirmed by reading. Doubled frames need a device test.

**Status: fixed, device test pending.** `app/patches/react-native-ble-plx@3.5.1.patch` (`bun patch`, in `package.json`, `bun.lock` and `node_modules`) adds `BlePlxModule.invalidate()`, which detaches the adapter and calls `destroyClient()` in a try/catch. Java uncompiled, and no JS test is possible. `invalidate()` reaching this module was confirmed in `TurboModuleManager.kt`.

### 3. Forwarded notifications, SMS and calls run with no wake lock

- **Where:** `src/devices/phoneBridge.ts:96-113` and `:130-136`, `modules/qcy-native/.../QcyNotificationListener.kt:61`, `PlatformMonitors.kt:130` and `:160`. `DeviceManager.ts:839` is the only `holdWakeLock` caller in `src`.
- **What is wrong:** these paths start in a listener or receiver. Android keeps the CPU up only for that callback at best. The contact lookup then hops to an executor, the event hops to the JS thread, and the send is a multi-packet stop-and-wait over BLE. Nothing holds the CPU for that chain. The 3 s gate and request timeouts are JS timers too. The design note in `native-layer.md` says work that must finish with the screen off should use `holdWakeLock`, and only sync does.
- **Scenario:** SMS arrives, screen off. The receiver returns, the CPU sleeps before or between fragments, and the watch buzzes late, possibly many seconds later. `callDelaySeconds` is a plain `setTimeout` (`phoneBridge.ts:136`), so a delayed call alert has the same problem while the phone rings with the screen off, though a ringing phone usually has the screen on.
- **How it should be done:** take a short timed wake lock (5 to 10 s) natively before emitting, in the three event sources, so it starts before the hop to the executor and to JS. Use a lock separate from the sync lock, see finding 4.
- **Confidence:** confirmed by reading. Actual latency needs a device test.

**Status: fixed.** `PhoneBridge.forward` holds a JS claim until the send settles, and a call delay holds one until it fires or is cancelled. Native takes a separate 10 s `qcy:handoff` lock before the executor and JS hops in all three sources, only while the service runs. It only times out, so a sync release cannot drop it. Latency needs a device test. Kotlin uncompiled.

## Low

### 4. One wake lock is shared by the alarm tick and the sync

- **Where:** `QcyPeriodicWake.kt:24`, `QcyForegroundService.kt:216-225`, `DeviceManager.ts:818-823`, `:839`, `:855`
- **What is wrong:** `QcyForegroundService.wakeLock` is one non-counted lock. A timed `acquire` replaces the earlier timeout, and `release` drops it whoever took it.
- **Scenario:** an event-driven sync is running with its 3 minute lock when the alarm fires. The tick shortens the lock to 30 s. JS sees the sync as recent, so `due` is false and it calls `releaseWakeLock()`, dropping the lock under the running sync. The sync stalls until the next wake. No data is lost, since cursors move only after rows are saved. It needs the two to collide, so it is rare.
- **How it should be done:** in `onPeriodicTick`, skip the release while `this.syncing` is set. Separate locks per purpose are cleaner, or use a reference-counted lock with timeouts.
- **Confidence:** confirmed by reading.

**Status: fixed.** New `src/devices/wakeLocks.ts`: every user holds a claim, the native lock covers the longest, and it goes only with the last. A tick calls `settle()`, which restores the timeout the alarm shortened. JS only.

### 5. The periodic alarm does not come back after a service restart in the same process

- **Where:** `QcyForegroundService.kt:128`, `QcyPeriodicWake.kt:57-66`, `DeviceManager.ts:293-296`, `:593`
- **What is wrong:** `onDestroy` calls `cancel`, which sets `intervalMs` to 0, so the later `resume` in `onStartCommand` does nothing. JS arms the alarm only on the watch reaching `ready`, and the `serviceState` listener ignores `running: true`. Fix #12 in `audit-native.md` covers an alarm firing while the service is down, but not this path.
- **Scenario:** Android stops the service without killing the process and it starts again, with the watch still connected. Periodic sync stays off until the next watch session. Event-driven sync still runs.
- **How it should be done:** in the `serviceState` listener, on `running: true` with a ready watch, call `setPeriodicSync(true)`.
- **Confidence:** confirmed by reading. How often Android does this is unknown.

**Status: fixed.** `serviceState` with `running: true` clears the cached interval and arms again.

### 6. A failed background start is not retried when no UI is open

- **Where:** `modules/qcy-native/index.ts:103-109`, `src/background.ts:7-9`, `src/devices/index.ts:108-114`
- **What is wrong:** `runBackgroundHandler` logs a rejected `startDevices()` and stops. `startFailed` and its retry exist only on the UI path (`startApp`, `useDeviceRuntime`), and that path is not mounted after a boot or sticky start.
- **Scenario:** after a reboot `startDevices` fails once, for example on the database open or hydration. The service stays up with the task pending and nothing connects until the owner opens the app. Opening it does recover, through `startApp`.
- **How it should be done:** retry in `restoreDeviceConnections` with a capped backoff, stopping on success. The manager is already safe to call again (`manager = null` on failure).
- **Confidence:** confirmed by reading. It needs a transient failure, so it is unlikely.

**Status: fixed.** `restoreDeviceConnections` retries through `retryUntilDone` at 5 s, 15 s, 60 s, then every 5 min until it succeeds, single flight. These are JS timers, so they run while the CPU is awake, which is enough for a transient failure.

### 7. Settings openers could use React Native's `Linking`

- **Where:** `QcyNativeModule.kt:200-202`, `:210-216`, `:350-352`, `:361-363`
- **What is wrong:** five `launch(Intent(...))` functions duplicate what `Linking.openSettings()` and `Linking.sendIntent(action, extras)` already do (`react-native/Libraries/Linking/Linking.js:77`, `:103`). `best-practices.md` says to use an existing library before native code. They work, so there is no failure scenario: it is only less native code to keep.
- **How it should be done:** replace them when next in this file. Check `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` by hand: it needs a `package:` data URI, which `sendIntent` extras cannot carry, so that one stays native.
- **Confidence:** API presence confirmed by reading. The data URI limit comes from the `sendIntent(action, extras)` signature.

**Is anything else better done with an existing Expo module?** No. The rest needs to run with no JS (listener, receivers, scan, Find phone), or has no Expo equivalent (`setApplicationNightMode`, profiles, bonds). `setNavigationBarLight` could move to `expo-navigation-bar`, but the v58 page marks `NavigationBar.setStyle` deprecated in one section and not in another, and it would add a dependency to replace four lines. Left as is.

**Status: fixed in part.** Security, notification listener and Bluetooth settings use `Linking.sendIntent`, and their Kotlin is gone. `openAppDetailsSettings` stays native as well as the battery request: `Linking.openSettings` adds `FLAG_ACTIVITY_NO_HISTORY`, which can end App info during the "Allow restricted settings" confirmation that this screen exists for. `sendIntent` checks `resolveActivity` first, and the Settings app should be visible through the manifest's launcher query: confirm the three openers on the phone.

## Checked and fine

**Module and contract**
- All 15 events match between `QcyEvents.ALL` and `types.ts`, and the payload shapes match what Kotlin sends.
- Every function in `index.ts` exists in `QcyNativeModule.kt` with matching arguments and sync or async kind, and the reverse. `getBudsAdvertLog`, `getAppIcon`, `setPeriodicWake` with null and `configureBudsReady` with nullable arguments convert correctly.
- One harmless type gap: `SmsEvent.number` is `string`, but `displayOriginatingAddress` can be null. `encodeMessage` handles that with `??`.
- `QcyDeviceStatus.kt` matches `DeviceStatus`, and it ignores `stepsDay`, which JS already applies through `withLastKnown`.
- The module definition follows the docs: `OnCreate`, `OnDestroy`, `OnActivityEntersForeground`, per-event `OnStartObserving`, `Coroutine` functions, `Events`.
- `AsyncFunction`s run in order on one `HandlerThread` (`AppContext.kt:70`), so status updates cannot reorder.
- Exceptions: async ones reject, sync ones surface as JS errors, and `QcyEvents.deliver` guards the event path.
- `QcyNativePackage` matches the autolinking scan (`*Package.kt` importing `expo.modules.core.interfaces.Package`).
- `timeChanged` Kotlin, the one piece never compiled, shows no compile or runtime problem on reading, and it needs no manifest change.

**Service and system rules**
- Android 14+ rules hold: service type and permissions, export flags on all runtime receivers, `FLAG_IMMUTABLE` everywhere except the explicit mutable scan intent, and explicit component intents.
- `stopWithTask=false`, boot and package-replaced handling, and manifest entries for all 2 services and 6 receivers are correct.
- No Context leaks: only application context is kept, and receivers registered from `QcyBootReceiver` go through `applicationContext`, so `ReceiverCallNotAllowedException` cannot occur.
- `setAndAllowWhileIdle` is right for a 20 minute alarm under Doze, with no exact alarm permission.

**Headless JS and reload**
- The task is registered before the runtime can start it, and `app/index.ts` sets the handler in the same synchronous evaluation. The comment at `index.ts:133-136` says to register before `expo-router/entry` while the entry does it after: this is harmless.
- `start` is idempotent, and `boot` reads adapter, database and stored status again.
- On JS reload the service restarts the task per context, listeners do not double, `linkUp` is cleared, and events go to the new module through the identity-checked `detach`.
- Reopening after a swipe from recents re-runs `startApp` safely, and `AppState` subscriptions are removed.

**BLE and supervisors**
- Every `PlxLink` promise has a deadline, the epoch guards hold, and the drop, monitor error and own-unsubscribe paths cannot double-fire or take down a new session.
- `onDeviceDisconnected` being added after connect resolves is not a race, because the promise and the event arrive in order on the JS thread.
- The native call order of cancel then connect holds when a client is replaced.
- Supervisor: `nudge`, `abort`, `down` and the generation guard leave no stuck state, and a refused attempt reschedules. The 120 s deadline cannot cut a healthy buds connect: with every read timing out, `refreshAll` stays well below it (2 s per read).
- MTU: handled on both devices, and refused is not fatal. `device.mtu` comes from the native update.
- ble-plx rejects are safe on RN 0.88: `SafePromise` and `getErrorCode` never pass a null code.
- `base64`, monitor and subscription cleanup on `teardown` and `close` are correct. A throw inside a notify callback would be fatal, but buds guard per frame, the watch guards decode and listeners, and `Reassembler.feed` has no throw path.
- Scanning: bounded to 45 s, stopped on leaving the screen and on adapter off. Permissions are asked on the add-device screen, and a missing one degrades instead of crashing.
- `autoStart` reaches native on toggle through `updateService`. Classic MAC casing matches between JS and Kotlin (both uppercase with colons).
