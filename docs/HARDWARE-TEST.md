# First hardware test

Nothing in this app has run on a phone, a watch or the buds yet. The code passes its tests, but those tests use fake devices. This plan is the first real run. Do the steps in order, and keep the wire log from every step that goes wrong.

You need: an Android 14+ phone, the Active GT, the Buds ANC, a computer with `adb`, and `dist/qcy-app-v<version>.apk`.

## 1. Before you start

1. Update nothing. Note the watch firmware and buds firmware shown in the vendor app, for reference.
2. Close the vendor QCY app and swipe it away from recent apps. Force stop it in App info. **It must stay closed for this whole test.** Most watches take one BLE connection at a time, and a watch held by the vendor app does not advertise, so this app will not find it.
3. Leave the vendor app installed. It is still how you update firmware, and this app installs next to it (package `com.local.qcyapp`).

## 2. Install

Turn on USB debugging, connect the phone, then from the project root:

```bash
adb install -r dist/qcy-app-v<version>.apk
```

Open **QCY** from the launcher. Check you see the lime watch icon and that the app opens straight on Today with "Nothing connected yet". There is no login, and no permission prompt yet: that is intended.

To watch for crashes, keep this running in a terminal:

```bash
adb logcat -s ReactNativeJS:V QcyForegroundService:V AndroidRuntime:E
```

To update later, use the same command. Every build is signed with the same key, so your data stays. Never uninstall to fix an update error: that deletes your health history.

## 3. Bind the watch

1. Wake the watch and keep it close.
2. Devices > Add a device. Android asks for **Nearby devices**, then **Notifications**. Allow both. The app must never ask for location. If it does, that is a bug.
3. The watch appears. Tap it.
4. The screen says "Connecting", then "Your watch is asking to pair". **Tap the tick on the watch.** If you miss the prompt, the app shows a message and you can try again.
5. The watch was last bound to the vendor app under a different user ID, so it may **restart by itself** and may ask you to confirm again. Wait, keep the phone close, and confirm again if asked. The app waits about 8 seconds and reconnects. See section 8, item W3.
6. The app goes back to Devices, and the quiet background notification appears ("Keeping your devices connected").

If nothing is found in 45 seconds, the screen says so. Check the vendor app is really stopped, then Search again.

Then do these in order:

1. Today shows the status strip, then fills in with data. First sync takes up to a few minutes. See item W8 on what data to expect.
2. Me > Profile: fill it in. The watch uses it for calories.
3. Me > Permissions: work down the list. Allow the battery optimisation exemption: without it, a connection dropped in the background may not get its service back until you open the app.
4. Today > Weather > Set location: search for your city and pick it. It should appear on the watch.

### Notification access and "Allow restricted settings"

Android blocks notification access and SMS for apps not installed from a store. `adb install` usually avoids this, but check:

1. Me > Permissions > Notification access. If the toggle for QCY is greyed out, tap it once anyway so Android records the block.
2. Open App info for QCY, tap the three-dot menu at the top right, and choose **Allow restricted settings**. Confirm.
3. Go back and turn on notification access. Do the same for SMS if it was refused.

## 4. Bind the buds

1. Take the buds out of the case so they advertise.
2. Devices > Add a device. Tap Buds ANC. Android may show a Bluetooth pairing dialog for the audio side: accept it.
3. The app saves the buds at once and connects in the background, so this works even if the buds went back in the case.
4. If audio does not connect, pair them in Android's Bluetooth settings. Hidden Android calls may be refused on your phone, see item N3.

## 5. What to do first

Run these while the wire log records. Note the time of anything odd.

**Watch**

1. Pull to sync on Today. Compare steps, heart rate and sleep against the watch.
2. Change one setting at a time in Devices > Active GT > Display and controls, such as raise to wake, and check the watch follows.
3. Change the same setting on the watch and check the app follows.
4. Send yourself a notification and a phone call. Check they appear on the watch.
5. Find watch. Find phone from the watch.
6. Install one watch face from the gallery.
7. Take a photo with the camera remote and check it reaches the gallery. This path no longer asks for any media permission.

**Buds**

1. Switch noise cancelling, off and transparency. Press the earbud and check the app follows.
2. In Buds ANC > Sound, tap the curve and drag it in the editor. The sound should change as you drag, and the final curve should stick after leaving and reopening the screen.
3. Change a touch control in Buds ANC > Touch controls and check it works.
4. Try the voice language in Buds ANC > Modes. It is always shown here, unlike the vendor app.
5. Buds ANC > Find device, with the buds out of your ears. See item B1.

**App**

1. Me > App settings > Appearance: try Light and Dark, including the navigation bar. Close the app and reopen: the splash and the app should keep the choice.
2. Set System, then change the phone's dark theme with the app open. The app should follow straight away.
3. Set the phone's language to something else. The app stays in English, and weather and buds text stay in English.

**Staying alive**

1. Turn the screen off for an hour, then check the watch is still connected and Today has new data. Periodic sync runs about every 20 minutes.
2. Swipe the app from recents. The notification should stay, and the connection should hold.
3. Turn Bluetooth off, then on. The app should say Bluetooth is off, then reconnect by itself.
4. Reboot the phone with "Start with the phone" on. The service should start and reconnect without opening the app.
5. Put the watch out of range for ten minutes, then bring it back.

## 6. Export the wire log

Me > Debug > Export. Pick a folder when asked. It writes a text file of every BLE frame, with times. The log keeps recent traffic only, so export soon after a problem.

For deeper trouble, turn on **Bluetooth HCI snoop log** in Android Developer options, reproduce the problem, and take a bug report with `adb bugreport`.

## 7. If it will not connect at all

| What you see | Try |
|---|---|
| Add device finds nothing | Force stop the vendor app. Toggle Bluetooth. Wake the watch. |
| Bind fails right after tapping | Wire log: look for the GATT table, item G1 |
| Buds stay on Connecting | Me > Debug, turn on **Authenticate buds on timeout**, reconnect. Item B2 |
| Crash on open | Send the `adb logcat` output |
| Screen shows "Could not read your data" | Reinstall. This is a database failure, send the logcat output |

## 8. Unverified items

These are guesses from the decompiled app, marked `UNVERIFIED` in code. Each is one constant or one small change once we know. Only the ones that still matter are listed: workout, GPS and firmware flashing items are gone with those features.

### General

| # | Unknown | How to check | Where to fix |
|---|---|---|---|
| G1 | **GATT tables.** Are the services where we expect? | First connect logs the table. Watch: `56ff` with `34f1`, `34f2`, and `35f1`, `35f2`. Buds: `a002`, also look for `a001` and `ae00` | `protocols/*/constants.ts` |
| G2 | **CCCD barrier.** ble-plx does not report when notifications are enabled, so we read the CCCD until it shows on, then write | If the first command after connect times out but a retry works, the barrier is not holding. Wire log shows the first write before any reply | `ble/plxCentral.ts` `subscribe`, settle delay |
| G3 | **Bluetooth off while connected.** Does ble-plx report a disconnect when the adapter goes off? | Step 3 under Staying alive. The app must leave "Connected" | `devices/DeviceManager.ts` |
| G4 | **Timers with the screen off** | JS timers run from the service's headless task. After an hour screen off, the wire log should show traffic at about 20 minute gaps | `QcyPeriodicWake.kt`, `foregroundService` |

### Watch

| # | Unknown | How to check | Constant |
|---|---|---|---|
| W1 | Does the watch ack every fragment of a long write? | A long notification or face install crawling at one fragment per 3 s means no | `UNVERIFIED_ACK_EVERY_FRAGMENT` |
| W2 | Write type on `34f1` | Wire log shows the properties. Silent failures after connect mean the wrong type | `UNVERIFIED_PREFER_WRITE_WITH_RESPONSE` |
| W3 | Account change. Does a new user ID restart the watch, and does it wipe its data? | Step 3.5 of this plan. Wire log shows `account different` or a disconnect after the ID. Check whether old steps survive | `UNVERIFIED_ACCOUNT_CHANGE_RESTARTS_WATCH` |
| W4 | Must the ID be digits only? | Ours always is. Only matters if the bind is refused | `UNVERIFIED_USER_ID_DIGITS_ONLY` |
| W5 | Does the pairing prompt come back on every reconnect? | Reconnect after moving out of range. Should need no tap | `protocols/watch/client.ts` `handshake` |
| W6 | Notification type numbers | Notifications with the wrong app icon or treated as a call | `VENDOR_MESSAGE_TYPE` |
| W7 | Function list bits, face record size | First connect logs both function lists. Face list wrong or empty means the record size is wrong | `UNVERIFIED_FACE_RECORD_18`, `UNVERIFIED_HEALTH_EXPANSION`, `UNVERIFIED_UNKNOWN_FEATURE_BYTES` |
| W8 | **First-bind data.** The first sync asks for the last 10 days. A restart may clear what the watch holds | Compare Today with what the watch shows. History older than 10 days is not fetched, by design | `SYNC_FIRST_RUN_SECONDS` |
| W9 | **Watch reads.** 7 of the 12 setting reads were never called by the vendor app on this watch: heart-rate switch, both heart-rate limits, sedentary, raise to wake, SpO2 interval, stress interval | After first connect, check Display and Health screens match the watch. A timeout is harmless. A wrong value gets adopted, so check these first | `devices/watchConfig.ts` |
| W10 | Disable commands. The SDK could only send "on" for two reminders | Turn sedentary reminder and low SpO2 alert off, check they stop | `UNVERIFIED_ACTIVITY_REMIND_SENDS_ENABLE`, `UNVERIFIED_SPO2_REMIND_SENDS_ENABLE` |
| W11 | Alarm record layout | Set an alarm, check it reads back in the same slot | `UNVERIFIED_ALARM_QUERY_HAS_SLOT_PREFIX` |
| W12 | Inbound checksum | Wire log notes mismatches. We log them and carry on | `UNVERIFIED_REJECT_BAD_INBOUND_XOR` |
| W13 | Repeated set inside 500 ms | Tap a switch off and on fast. Neither should time out | `UNVERIFIED_DEDUPE_RESETS_ON_REQUEST` |
| W14 | Photo face: must a custom face be installed first, does it activate, LZ4 limits | Try one photo. Failure shows a reason and changes nothing | `features/watch/screens/PhotoFace.tsx` |
| W15 | Installed face matching to cloud records | An installed face with no preview | `features/watch/screens/Faces.tsx` |
| W16 | Emoji filter and dual-SIM call events | Send an emoji notification. Take a call on each SIM | `TextFilters.kt`, `PlatformMonitors.kt` |

### Buds

| # | Unknown | How to check | Constant |
|---|---|---|---|
| B1 | **Find device.** Opcode 0x19 is from the JieLi library. The vendor app never sends it for these buds | Wire log line `target attr 19 ..., find device true/false`. False: the screen says unsupported and sends nothing. True: try it with the buds out of your ears. A refusal or silence means it is unsupported. The meaning of result 0 and `op 0` is inferred | `protocols/buds/client.ts` |
| B2 | Is authentication needed? We assume not | GetTargetInfo timing out, then working with **Authenticate buds on timeout** on | `TREAT_UNSOLICITED_CHALLENGE_AS_AUTH_DEMAND` |
| B3 | **QCY set replies.** Does the firmware answer settings at all? | Wire log after a change: an `FE DC BA` response, or a timeout about 8 s later. No reply means every set is soft-failing: controls stay right but feel slow to confirm. Live EQ does not depend on this | `protocols/buds/session.ts` |
| B4 | Long writes | Only matters if MTU 512 is refused. Look at the logged MTU | `CHUNK_OVERSIZE_FRAMES` |
| B5 | ANC level direction: is 2 stronger than 0? | Listen | `features/buds` labels |
| B6 | Custom EQ band type 255 | The curve should audibly apply | `CUSTOM_EQ_BAND_TYPE` |
| B8 | Dual device and paired phones | The phones list hides itself if unanswered. That is fine | `QCY.PhoneInfo`, `QCY.PhoneStatus` |
| B9 | Unavailable commands | The snapshot's `unavailableCmdIds` lists what this firmware ignored | `protocols/buds/client.ts` |

### Native and Android

| # | Unknown | How to check |
|---|---|---|
| N1 | Boot start. Does the service and JS come up with no activity? | Reboot test |
| N2 | Foreground service start from the background is refused by Android | If you background the app before the watch connects, the service starts next time you open it. A battery exemption lifts this |
| N3 | Hidden Bluetooth calls: `BluetoothA2dp.connect`, `BluetoothHeadset.connect` | Audio does not connect by itself. Use Android's Bluetooth settings instead |
| N4 | `TelecomManager.endCall` | Reject a call on the watch |
| N5 | Gallery save with no media permission | Camera remote photo appears in the gallery |
| N6 | Scanning with location off | Turn phone location off, then scan. It must still find devices |
| N7 | Periodic alarm in Doze | Item G4 |
| N8 | Geocoding and weather | City search returns places. `locationId` weather loads, in English |

### Background notification and buds wake scan

The ongoing notification is one fixed line, "Keeping your devices connected", in the lowest-priority channel "Background connection". There is no Buds ready notification; the background advert scan only tells the app to connect.

| # | Check | How |
|---|---|---|
| R1 | Quiet: no status bar icon, folded at the bottom of the shade, no sound. Vivo may raise a foreground service to low; note what it does | Bind a device, pull down the shade |
| R2 | A swipe keeps it gone while the service runs, and it never comes back on its own (it is never updated) | Swipe it, walk, connect and disconnect the buds |
| R3 | The buds connect when taken out, with the app closed: wire log shows `connect attempt: advert` | Wait past the 3 quick retries, then take the buds out |
| R4 | The scan survives: Android holds it, and it restarts at boot, on app start and after Bluetooth toggles | Toggle Bluetooth with the app swiped away, then take the buds out |
| R5 | What starts adverts (Me > Debug > Buds adverts), and whether they run while connected | Note the time of each action and compare |

### Hidden features (2026-11-04)

Nine features the vendor app hides for these devices, plus the watch defaults read. In-ear detection (9) and phone left behind (10) were removed after the 2026-11-04 phone check: the buds have no in-ear attribute, and `01 A5 AB 05` set an unrelated watch config slot. The exact steps and expected wire bytes for each are in `docs/work/hidden-features-impl-buds.md` (buds 1, 2, 9) and `docs/work/hidden-features-impl-watch.md` (watch 3 to 8, 10, 11). In short:

| # | Feature | Pass when |
|---|---|---|
| 1 | Buds touch and hold remap | Set left hold to Volume up, holding the bud raises volume, the value survives reopening; restore `2B 02 09 07` / `0A 0B` |
| 2 | Buds quadruple touch | Four taps do the chosen action; if nothing happens the rows should go |
| 3 | Do not disturb now | Switch sends `01 EA AB 01 08 01 ..`; the watch is silent; DND toggled on the watch flips only this switch |
| 4 | Separate HR alerts | Only the low alert on sends only `E1 AB 04` |
| 5 | Measure every | After reconnect `E1 AA 0B`, `C4 AA 0C/0D`-style reads return the chosen values |
| 6 | Richer weather | Weather push carries `AB 0C`, `AB 0F`, filled `AB 0E`; note what the watch shows |
| 7 | Sedentary days | Sun to Thu sends cycle `1F`, read returns it |
| 8 | Date format | Day first sends `01 A3 04 01 03 08 01 02`; check faces |
| 11 | Low SpO2 alert | `C4 AA 03` read first; on sends `01 C4 AB 04 02 01 55`; off sticks after reconnect |
| D | Watch defaults read | Each watch connect logs `defaults: sleep tracking on/off, continuous HR ...`; then wear the watch one night and check sleep syncs |

## 9. Reporting back

For each failure send: which step, the time, the exported wire log, and the logcat output if the app crashed. Item numbers from section 8 help. Most fixes are a one-line constant change and a rebuild.

## Transitions and offline states (polish)

Needs a build made after this work. Static checks only so far.

- Tap a Today tile with a value, the Today buds card, a Devices card, a gallery face: the number or image flies and lands with no flash or offset. Offset means the rectangle assumption in `polish.md` is wrong.
- Press back immediately after tapping: no stuck overlay, no invisible hero.
- Turn on Remove animations in Android settings: no flight, screens still open.
- Open `qcyapp`-scheme links or any route directly: hero shows at once.
- Walk the watch out of range on each screen in the `polish.md` table: states match, Try now works, the screen recovers by itself on return.
- Bluetooth off: Open Bluetooth settings lands on the right page, and the app reconnects after turning it on.
- Drop the watch during a face install and a find ring, then Try again.
- Change a Display setting offline, reconnect, confirm it reaches the watch.

## App lock and forwarding

Needs a build made after this work, with new Kotlin that has never been compiled. Notes in `docs/work/app-lock.md`.

- Build check: `QcyNativePackage` must be in the generated Expo package list, or recents privacy never reapplies on launch.
- Me > App settings: App lock asks before turning on and before turning off, and cancel leaves it as it was.
- With the phone's screen lock removed: the switch is disabled, the notice shows, Open security settings lands on the right page, and the switch works after setting a PIN and coming back.
- Cold launch: lock screen with no flash of Today, including after force stop and after a reboot with the service already running. The prompt opens by itself once.
- Cancel the prompt: stays locked, no second prompt, Unlock works. Pressing Home during the prompt and returning does the same.
- Pick the device PIN in the prompt: no relock after success, on Immediately. This is the prompt-events path, and it can differ between phones.
- Fail biometrics until lockout: the screen lock still gets you in.
- Immediately: leave and return. 1 minute: return at 40 s (no lock) and 70 s (lock). Repeat 5 minutes with the screen off for longer, so the phone sleeps.
- Set the clock back and forward while away: 5 minutes behaves the same.
- Swipe the app from recents with the service running, reopen within the timeout: locked.
- Leave with content on screen: no content for a frame on return, including with a sheet open. The sheet comes back after unlock.
- Back on the lock screen does nothing. TalkBack cannot reach the content behind.
- Recents: blank thumbnail with lock on, normal after turning it off and leaving again. Screenshots still work inside the app.
- Remove all fingerprints with lock on: the PIN unlocks. Remove the screen lock too: the app opens, the lock is off, the sheet says why.
- Locked, app in background: sync, foreground notification, Find phone from the watch, Stop ringing on the lock screen.
- Locked: open the camera from the watch. Nothing opens over the lock, the camera appears after unlock, and closing it from the watch first cancels that. With the camera already open, locking turns off the camera indicator.
- Forwarding: a notification with only a title and one with only text reach the watch, and the watch shows both fields sensibly. An empty body is never sent, the title is repeated instead.
- Navigation, music, a timer: no buzz. A WhatsApp or similar VoIP call: arrives while ringing, and note whether it buzzes again on connecting.
- Phone call with notify-others on: the watch rings once, follows the call delay and is silent with the call switch off. Check on any phone whose in-call screen is its own package.
- Start of week: try a few days, including a midweek one. Week pager, month calendar and alarm day picker follow, and an alarm set to Sunday still fires on Sunday after changing it.
- After a native rebuild, change the phone's time zone with the watch connected: the watch time follows within a few seconds, and today's steps stay on the right day. Repeat by setting the clock back by hand.

## Phone checks after the audit

Everything here is unverified on hardware.

- Build: fonts are Manrope with no system-font flash, navigation bar matches the theme in light and dark, no dark flash in light mode.
- Keyboard: Edit alarm label field (the sheet rises, title stays visible), weather city results reachable, "Add to watch" stays above the keyboard, Profile name field visible.
- Slider (watch Health, Calls, buds balance): tap commits, drag commits, a scroll that takes over cancels.
- Sheets: drag past 96 dismisses, a shorter drag springs back.
- Charts: horizontal scrub, tap to select, vertical scrolling over a chart.
- Customise Today: drag to reorder, including past the list edge. Reset to default confirm opens over it.
- EqGraph: a drag stays on its band, a touch with no change does not turn a preset into Custom.
- Time wheels: a flick lands cleanly, in alarm and do not disturb sheets.
- Hero flights land. Find buds: ring, Stop, leaving mid-ring.
- Back on Profile and Cycle asks about unsaved changes. Save leaves with no prompt.
- Goal reached appears on return to Today, not over a pushed screen. Clear cache does not bring it back.
- Vitals tiles show their 5-hour trend. Week and month charts match earlier values. Paging shows a skeleton, not No data.
- Export: JSON and CSV complete, a cancelled or failed export leaves no partial file. Wire log export.
- Reset app data clears the debug log. With a bound watch, check that a reset does not push unwanted defaults to it.
- Reconnect with the screen off, for the watch out of range and back. Note the delay and battery cost. Notification, SMS and call forwarding latency with the screen off.
- Settings openers: Security, Notification access, Bluetooth.
- Watch, once bound: alarms cannot be added before the list is read, and whether saving clears omitted slots. Remote shutter, contacts replace and multi-add, sleep ranges, held-back cycle on reconnect, a gender change.
- Imperial height does not drift on save. Replaced or abandoned avatar files are deleted.
- Large font sizes and TalkBack: top bars, chart axes, ring rows, sliders, wheels, EQ, calendar days.
- Date of birth: row shows the year, tapping opens the calendar, tapping the month label opens the month and year wheels on top, Done jumps there, a future month lands on the latest allowed one.
- Face install with a full watch: chips show a small picture when the app has one, name only otherwise.
