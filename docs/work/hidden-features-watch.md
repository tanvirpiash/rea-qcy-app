# Hidden and unexposed watch features (QCY Active GT, S7, 0xBAF4)

Status: research done 2026-11-04, static only. Nothing implemented, nothing sent to the watch. The owner picks.
Sources: `.re-work/src/sources` (jadx, data only), `docs/re/watch-protocol.md` (spec), wire logs `debug-log/qcy-wire-2026-11-03*.txt` and `-11-04*.txt`, our app in `app/src`.
Paths below: `UWM` = `com/qcymall/earphonesetup/v3ui/mamager/watchmodel/UTEWatchManager.java`, `QWM` = `.../v3ui/mamager/QCYWatchManager.java`, `QCW` = `.../watchmodel/QcWearWatchManager.java` (another watch family, Apex SDK, not S7).

Rule used: "the watch supports it" is only claimed where the watch answered on the wire or a capability bit says so. Everything else is **unverified** and needs a probe first (each section gives the probe bytes).

## Summary

| # | Feature | What the owner gets | Confidence | Risk | In our app? |
|---|---|---|---|---|---|
| 1 | Sleep recording check: read default config, sci-sleep switch | Sleep that actually records (none has been recorded in 2 nights) | Med (problem confirmed, fix unverified) | Low: 1 read, 1 bool write | No. Health screen says "Always on", which the logs contradict |
| 2 | All-day Do not disturb, and DND options | One switch to silence the watch now, not just a nightly window | High (watch reports the field) | Low | Reads allDay, can't set it |
| 3 | Measurement frequency for SpO2, stress, heart rate | Choose battery vs detail (watch now on 10 min) | Med-high for SpO2/stress, med for HR | Low | Config sends them; no UI |
| 4 | Richer weather on the watch: UV, wind, humidity, sunrise/sunset, moon | Fuller weather screen on the watch | Med (fields in protocol, display unverified) | Low | Encoder has the fields; mapping leaves them out |
| 5 | Disconnect (anti-lost) reminder | Watch buzzes when the phone is left behind | Med-low (vendor feature exists, stubbed on S7) | Low | No (command encoded, unused) |
| 6 | Heart-rate alert history | List of high/low HR episodes with samples | Med-low (read, never called by anyone) | None (read) | No (command encoded, unused) |
| 7 | Low SpO2 alert | Watch alerts below 75/80/85/90 % | Low-med | Low | No (command encoded, unused) |
| 8 | Sedentary reminder: weekday choice, other intervals | "Weekdays only", 30/45/90 min instead of fixed 60 | Med (days), low (interval) | Low | Fixed every day, 60 min |
| 9 | Dismiss on phone removes it from the watch | No stale notifications on the watch | Low-med | Low | No |
| 10 | Date format on the watch | DD/MM/YYYY instead of YYYY-MM-DD | Med | Low | Fixed YYYY-MM-DD |
| 11 | Screen-on choices read from the watch | Longer screen-on times if the firmware has them | Med-low | None (read) | Hardcoded 5/10/15 |
| 12 | Notification type table read from the watch | Right app icon per notification (spec 9.1 item 2) | Med | None (read) | No |
| 13 | Separate high and low HR alert switches | Low-HR alert at night without high-HR alerts | High | Low | One switch drives both |
| 14 | Phone lock state to the watch | Possibly: watch stays quiet while the phone is in use | Low | Low | No |
| 15 | World clock | Second time zone on the watch | Low (capability bit clear) | None (probe is a read) | No |
| 16 | HR zones / exercise HR alert | Personal max/rest HR; alert above a limit in workouts | Low, and workout-adjacent | Low | No |
| 17 | Watch runtime log download | Debug only: crash/event log from the watch | Med | None (read) | No |

Best candidates: 1 (it fixes a real gap), 2, 3, 13 and 4. 6, 11, 12 and 17 are free reads that can go in Me > Debug first to settle the unknowns.

## Capability decoding (backbone)

Our parser: `app/src/protocols/watch/capabilities.ts` (`parseFunctionLists`, `supportedServices`, `NAMED_FUNCTION_BITS`). Byte layout matches `utedo/utetry.java:249-318` (35F1: list 7 u16, then lists 6..1 u24 BE; 34F1: phoneMtu u16, then lists 13..8). Constants: `com/yc/nadalsdk/ble/open/DeviceModeJX.java`. Service table: `utefor/utefloat.java:72-100` (list 1 bits 0..23 = services 1..24, list 2 bits 0..13 = 25..38).

Real values (firmware AT303DAV002464, read 2026-11-03 and 11-04):

| List | Value | Bits set | Decoded |
|---|---|---|---|
| 1 | 0x100000 | 20 | service MENSTRUAL (50) |
| 2 | 0x020001 | 0, 17 | service OTA (9); `IS_SUPPORT_HEALTH_DATA_EXPANSION` (selects `01 C5 AA 04`, `utefor/utebyte.java:618`, used and working) |
| 3 | 0x000020 | 5 | No reader anywhere in `com.yc.nadalsdk` |
| 7 | 0x8000 | 15 | `IS_PLATFORM_JXATS3085L` (platform code 2, `utenew/uteint.java:70`); `IS_PLATFORM_JLAC701` clear, so 10-byte face records (confirmed on wire) |
| 8 | 0x000020 | 5 | No reader in `com.yc.nadalsdk`. The classic UTE SDK reads the same 34F1 list 8 and treats 0x20 as "use the newer step/sleep sync commands" (`com/yc/pedometer/sdk/WriteCommandToBLE.java:3159,3171`). Consistent with this watch, adds no feature |
| 4-6, 9-13 | 0 | - | - |

Bits that are CLEAR on our watch: `IS_SUPPORT_HID_SERVICE` (2:0x4000), `WORLD_CLOCK` (2:0x8000), `LANGUAGE_PACK` (2:0x10000), `BLOOD_PRESSURE` (2:0x40000), `EMOTIONAL` (2:0x80000), `SM_GAME` (2:0x100000, the motion-sensing game), `CHAT_GPT` (2:0x200000), `TWO_WAY_SETTINGS` (2:0x400000), `EPHEMERIS_SERVICE` (1:0x100), `JXATS3085S` (13:0x10000).

How much the bits can be trusted: the service table is NOT a full feature map on this firmware. ALARM, NOTIFICATION, HEART_RATE, MUSIC, WEATHER, WATCH_FACE, CALL, CONTACT_PERSON and STRESS are all clear, yet the watch does every one of them on the wire. So a clear service bit proves nothing. The named DeviceModeJX bits in list 2 (14..22) look deliberate (bit 17 is set and its feature works), so a clear named bit is weak evidence the feature is absent.

Re-check of the 'S7 lacks' list (PROGRESS 'Open items') against the bits:

| Said to be missing | Bits / SDK say | Verdict |
|---|---|---|
| Blood pressure | `IS_SUPPORT_BLOOD_PRESSURE` clear; no BP feature in motion frames seen | Stays missing |
| Mood | `IS_SUPPORT_EMOTIONAL` clear | Stays missing |
| Breathing rate | No bit, no command in the nadal SDK | Stays missing |
| App-started SpO2/stress tests | No start-measure command exists in `UteBleConnection` at all | Nothing to send. Stays missing |
| Exercise HR alert | No bit, but `setHeartRateZone` carries `rateWarnSwitch` + `rateWarnMaxRate` (tags 07/08). See finding 16 | Possible, unverified, workout-adjacent |
| Menu, password, standby | No command in the SDK | Stays missing |
| World clock (not on the list) | Bit clear, but the SDK has `01 ED` | See finding 15 |

No feature has its capability bit set while being hidden by the vendor UI, apart from menstrual (excluded by the owner). The findings below are therefore all category 1 (vendor UI hides or stubs it on S7) or 2 (SDK command no vendor code calls), each with a probe.

---

## 1. Sleep recording: read the watch's defaults, sci-sleep switch

**CORRECTION 2026-11-04 (owner):** the watch was not worn the night of 11-03/04, so the empty downloads below are expected and do not show a fault. Unconfirmed until a worn night is logged.

**Problem, confirmed on the wire.** In the 2026-11-04 log the owner slept (device event at 05:55 local, no steps for 496 min before it), yet every sleep download after waking returned empty: `01 C6 AA 04 FD FD 00` at 03:33, 03:53, 04:14, 04:34 UTC, and the summary `01 C3 AA AA` had no sleep details (no `AA 06`/`AA 07` TLVs, only `AA 0D`, `AA 0C`). No `C5 AC AC` with type 4 (sci sleep) or 16 (fall asleep) ever came. Same on 11-03. The watch is not recording sleep.

**Likely causes (unverified):** continuous heart rate is off (`01 E1 AA 10 01 00` every connect; the owner kept the watch's own off setting), and/or the "scientific sleep" switch is off. The vendor never calls `setSciSleep` for any device (no caller in `com/qcymall`), but the vendor turns continuous HR on at connect (`UWM:1027`, product default `autoRateCheck: true`), so vendor users likely got sleep through HR.

**Probe first (read, safe):** `getDefaultConfiguration` `01 A5 AA 01` (`utefor/utenew.java:165`, spec 5a.3). Reply TLV(type u8, len u8): 1 SciSleepEnable, 2 ContinuousHeartRateEnable, 3 RunningCourseEnable, 4 AutoHeartRateEnable, 5 SupportJumpRopeEnable, 6 SupportScientificFatLoss, 7 SupportFitnessAge. The vendor has a wrapper (`UWM:1886`) with no caller. Our client: `getDefaultConfiguration()` exists, unused. This one read also says whether features 4..7 exist on this firmware.

**Fix candidates:**
- `setSciSleep(true)`: `01 C4 AB 02 01 01` (`utefor/utebyte.java:1432`). Our command exists (`protocols/watch/commands/health.ts`, `client.ts`), unused.
- Or tell the owner that sleep needs Auto heart rate on (one night test with HR on settles it).
- Either way the Health screen's "Sleep tracking: Always on" (`features/watch/screens/Health.tsx:117-124`) should stop promising that until a night is recorded.

Risk: low (a boolean the SDK exposes). Confidence: problem high, cause medium.

## 2. All-day Do not disturb and DND options

The DND command has 8 fields: `01 EA AB 01 08 <allDay> <timing> <fromH> <fromM> <toH> <toM> <closeVibration> <closeMessageRemind>` (`utefor/utetry.java:41`). The vendor always sends allDay=0, closeVibration=1, closeMessageRemind=1 (`UWM:1271-1285`); our `watchConfig.ts` (`doNotDisturb` item) copies that.

Evidence the watch uses allDay: the vendor maps the watch's `allDayEnable` to `isDisturbFirmwareOpen` and shows 00:00-23:59 when it is set (`v3ui/activity/SettingSecondActivity.java:208-219`), i.e. the watch's own on-device DND toggle reports through allDay. Our `fromDoNotDisturb` already reads it. Writing allDay=1 is the app-side twin of that toggle.

User value: "Do not disturb now" switch (until turned off), next to the scheduled window. The two close flags could become "Also silence vibration" / "Hide notifications": unverified what the firmware does with 0.
Risk low. Confidence high for allDay, low for the two flags.

## 3. Measurement frequency for SpO2, stress and heart rate

Vendor hides all three intervals on S7 (`QWM:6250` oxygen time, `:6265` stress time, `QWM:301` HR time all false). The watch answers:
- SpO2 interval `01 E1 AA 0C` -> `01 E1 AA 0C 01 0A` (10 min), every connect.
- Stress interval `01 E1 AA 0D` -> `01 0A` (10 min).
- HR interval `01 E1 AA 0B`: never asked. Probe it.

Writes: SpO2 `01 E1 AB 0C 01 <min:u8>` (`utefor/utechar.java:222`); stress composite `01 E1 AB AB` with `AB 07 01 <on> AB 0D 01 <min>`; HR composite `01 E1 AB AB` with `AB 02 01 <on> AB 0B 01 <min>` (spec 5b). Values must be u8 (<= 255). The watch also pushes `AC 07`/`AC 08`/`AC 09` when changed on the watch; we consume 08 and 09, not 07.

Our app: `watchConfig.ts` already sends SpO2 and stress intervals and adopts the watch values; there is no UI to pick one. HR interval is not modelled.
Check after a write: read back (the SDK treats any reply as success, so only a readback proves acceptance).
Options to offer (vendor lists, other models): 10, 30, 60, 120, 180, 240 min. Risk low (battery only). Confidence med-high SpO2/stress, med HR.

## 4. Richer weather on the watch

The weather payload carries more than the vendor fills (spec 5a.14): today `AB 0C` wind direction/level and `AB 0F` humidity/UV; per day sunrise, sunset, moonrise, moonset, moon phase, humidity, UV (50-byte day block). Vendor leaves them 0 (`ute2/UTE2WatchUtils.java` setFutureWeather).
Our encoder (`protocols/watch/commands/weather.ts`, `TodayWeather.windDirection/windLevel/uv`, `DayWeather.sunrise/sunset/moonPhase/humidity/uv`) already supports them, and the server data we get has `windDir`, `windScale`, `sunrise`, `uvIndex` (`cloud/weather.ts:24-40`, already shown in the phone's weather view). `toWatchWeather` (`cloud/weather.ts:96-140`) just doesn't map them. Moon data would need the server field or a local calculation.
Whether the watch face/weather app shows them is unverified; worst case it ignores them. Risk low. Confidence medium. Small change, JS only.

## 5. Disconnect (anti-lost) reminder

SDK: `setDisconnectRemind(bool)` `01 A5 AB 05 01 <0|1>` (`uteif/utefor.java:657`).
Vendor has the feature ("bandLostOpen", `v3ui/mamager/WatchSettingInfoManager.java:373-395` saves it and syncs to the cloud) and implements it for the QC Wear family (`QCW:1322-1327`). For S7 `UWM:1299 setLostSwitch` is a stub that only runs the next queued command, and the S7 settings list omits the row (`UTEWatchSettingInfoManager.java:140-192`). So: feature exists in the vendor product, the S7 SDK has the command, the S7 app path is stubbed.
Unverified whether S7 firmware acts on it. Probe: send 1, then turn phone Bluetooth off and see whether the watch buzzes. Our command `setDisconnectRemind` exists, unused. Risk low. Confidence med-low.

## 6. Heart-rate alert history

`getWarningEvent` `01 E1 AA 01 09 <start:u32> <end:u32> <type>` (type 0 high, 1 low), 2-byte-index multi-packet reply with episodes: start, end, min, max, limit, then `{time u32, bpm u8}` samples (`utefor/utechar.java:304`, parser `:941`, spec 5b). No caller in the vendor app for any device.
Value: the watch's high/low HR alerts become a reviewable list ("12 min above 140 on Tuesday"), under Today > heart rate. Our client has `getWarningEvent()`, unused.
Read only, so no risk; a malformed body only fails the read. Unverified that S7 stores episodes (needs alerts on and one alert to have fired). Confidence med-low.

## 7. Low SpO2 alert

`setBloodOxygenLowestRemind` `01 C4 AB 04 02 01 <limit>` (limit 75/80/85/90), query `01 C4 AA 03`, watch push `01 C4 AC 03` (`utefor/utebyte.java:600,1955,2013`, spec 6a.8). The SDK hardcodes enable=1 (spec 9.3); disable with 00 is unverified. No vendor caller for any device; also listed in the two-way setting table (type 13) of the SDK.
Probe: read `01 C4 AA 03` first; a reply with a plausible limit suggests support. Our commands exist, unused; the `bloodOxygenLowestRemind` event decodes but nothing listens. Only useful with automatic SpO2 on. Risk low. Confidence low-med.

## 8. Sedentary reminder: days and interval

`setActivityRemind` `01 C4 AB 01 08 <en> <interval:u16> <fromH> <fromM> <toH> <toM> <cycle>` (`utefor/utebyte.java:591`). Cycle bitmask Sun 0x01 ... Sat 0x40, 0x7F every day.
- Days: the watch stores and returns the cycle byte (`01 C4 AA 01 08 00 00 3C 08 00 14 00 7F` on every connect), so a weekday-only reminder is plausible. Our `watchConfig.ts` always sends `EVERY_DAY` (127). Confidence medium.
- Interval: vendor forces 60 for S7 (`SettingSecondActivity.java:190-199`), other models 30..180 in 5 min steps. The field is u16 minutes. Whether S7 honours other values is unverified: write 45, read back, wait for a reminder. Confidence low.
Risk low (the reply is read back on every connect anyway).

## 9. Notification removed on phone -> removed on watch

`deleteMessage` `01 B2 AB 05 01 <id>` (`utefor/utevoid.java:91`), matching TLV `AB 04 01 <id%255>` in `sendMessage`. The vendor implements "notice removed" for QC Wear (`QCW:741-756`, `sendNoticeRemRemoved`); for S7 the interface default is a no-op (`WatchManagerInterface.java:235`, UTE does not override).
Needs: our `sendMessage` to include an id (it supports `id`, `protocols/watch/commands/notifications.ts:41`, `phoneBridge.ts` doesn't pass one) and the native listener to forward `onNotificationRemoved` (`QcyNotificationListener.kt` has none today). Unverified the firmware keys messages by that id. Risk low (worst case nothing happens; sending an id the vendor never sent is the only behaviour change). Confidence low-med.

## 10. Date format

`setTimeDisplay` `01 A3 04 01 <date> 08 01 <time>`, date 1 YYYY-MM-DD, 2 MM-DD-YYYY, 3 DD-MM-YYYY, 4 MM-DD-weekday (`utefor/uteshort.java:70`, enum `bean/TimeDisplay`). Vendor always sends 1 (`UWM:1214-1217`), we do too (`watchConfig.ts` `timeFormat` item, `DATE_FORMAT.yyyyMmDd`). The watch acks the `04` form already. Could follow the phone's locale or be a choice in Display. Unverified whether built-in faces render it. Risk low. Confidence medium.

## 11. Screen-on choices from the watch

`queryScreenOnDurationList` `01 A5 AA 0B`, reply `[4]=N`, then N/2 u16 BE seconds (`utefor/utenew.java:502`). Vendor wrapper `UWM:1879` has no caller; S7 UI hardcodes {5,10,15} (`WatchSettingInfoManager.java:174`), as does ours (`S7_CAPABILITIES.screenOnSeconds`, `features/watch/screens/Display.tsx:20`). Read, safe. If it lists more (20, 30...), offer them. Confidence med-low.

## 12. Notification type table from the watch

`getMessageConvention` `01 B1 AA AA` (bitmap of supported message types, max text length, encoding) and `getSupportMessageType` `01 B3 AA AA` (spec 5a.10-5a.11). Never called by the vendor. Spec 9.1 item 2 (which type number gives which icon) is still open; this read is the watch's own answer. Reads, safe. Value: correct icons per app, and the real max text length instead of the fixed 244-byte cut. Confidence medium that it answers; mapping of the bits stays partly [unk].

## 13. Separate high and low heart-rate alerts

The protocol has independent enables: `01 E1 AB 03 02 <en> <limit>` (high) and `01 E1 AB 04 02 <en> <limit>` (low), with separate queries `AA 15`/`AA 16` and pushes `AC 05`/`AC 06`. The watch answers both separately (`01 E1 AA 15 02 00 8C`, `01 E1 AA 16 02 00 32` = off, 140, off, 50). Our `heartRateAlerts` item (`watchConfig.ts`) drives both from one `alertHeartRateOn`, as the vendor does. Splitting it is a UI change with known wire bytes. Risk low. Confidence high.

## 14. Phone lock state

`setPhoneState` `01 C4 AB 06 01 <0 unlocked | 1 locked>` (`utefor/utebyte.java:646`, `bean/PhoneState`). No vendor caller. Probable use: the watch skips vibrating for notifications while the phone is unlocked and in hand. Pure guess from the name: unverified. Would need screen on/off events from native. Risk low. Confidence low.

## 15. World clock

`setWorldClock` `01 ED AB 01` (city UTF-16BE + offset), `queryWorldClock` `01 ED AA 01`, `querySupportWorldClockCount` `01 ED AA 02` (spec 5a.7). `IS_SUPPORT_WORLD_CLOCK` (list 2, 0x8000) is CLEAR on our watch, so likely absent. A count read costs nothing: a reply with count > 0 would overturn the bit. Our commands exist. Confidence low.

## 16. HR zones and exercise HR alert

`setHeartRateZone` `01 E1 AB 08`, 16 TLVs incl. 07 `rateWarnSwitch`, 08 `rateWarnMaxRate`, 0A max HR, 0B rest HR (`utefor/utechar.java:887`, spec 5b; tag 04 vendor bug noted). Vendor calls it only for QC Wear (`QCWearCallback.java`, `QCW`), never for S7; `isSupportHeartSportWarn` false (`QWM:6441`). Would give personal zones (from age/rest HR, which we have) and the "exercise HR alert" listed as missing. It only matters during watch workouts, which the owner excluded, so low priority. Write, no readback exists. Confidence low.

## 17. Watch runtime log (debug)

`downloadRuntimeBetaLogFile` `01 D1 AA 04`, 2-byte-seq reply, ends `FD FD` (`utefor/utelong.java:72`). No vendor caller. Format [unk] (hex dump). Could explain the `01 D1 AC 01 04` events and drops. Read; Me > Debug only. Confidence medium that it answers.

---

## Data the watch already sends that nobody uses

| Data | Seen? | Note |
|---|---|---|
| Device info `AA 12` powerSaveModel = 1 | Yes, every connect | No SDK command toggles it. Could show "Power saving: on" in Device info; low value |
| Device info `AA 16` (battery TLVs inside device info) | Yes | Same data as `A4 AA 16` |
| Battery TLVs 3..6 (other %, last charge times) | No: watch sends types 1 and 2 only | Nothing to add |
| `E1 AC 04` RRI (HRV) | Never seen (HR off) | SDK doesn't parse it either; bean hints at intervals + signal quality. Would need a capture with HR on. Low |
| `E1 AC 07` HR interval changed | Never seen | Not consumed; pair with finding 3 |
| `C4 AC 03` SpO2 low remind changed | Never seen | Not consumed; pair with finding 7 |
| `C5 AC AC` types 4 / 16 (sci sleep, fall asleep) | Never seen | Would trigger an early sleep sync once finding 1 is fixed |
| Motion features 4, 10, 13 (resting HR v1-v3), 14, 15 | 0 so far (HR off) | We already store resting HR; v2/v3 unknown |
| `D1 AC 01 04` | Twice, around wake-up | Already logged with context (wire-log 11-04) |

## Ruled out

- Motion-sensing game (`01 EE`): `IS_SUPPORT_SM_GAME` clear.
- ChatGPT (`01 EF`), two-way settings (`01 A6`), language packs, HID: bits clear, no value.
- Electronic card (`01 A2`): no meaning for this owner.
- Weight unit (`01 A5 AB 09`): the watch never shows weight as far as known; owner is metric.
- Vendor debug screen `SDKTestActivity` targets the Apex (EA) watches, not S7.
- Server product entry for 47860 (`docs/re/captured/products-two-devices.json`) has `supportRem: true` (the vendor UI forces it off); our sleep model already handles REM.
