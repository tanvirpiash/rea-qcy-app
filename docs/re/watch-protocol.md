# QCY Active GT (WA23S7A, "S7") watch BLE protocol

Target: model ID 47860 = 0xBAF4, firmware V002464, backend `UTEWatchManager` using `com.yc.nadalsdk` (SDK v1.0.9).

**How far to trust this document.** Everything here comes from static analysis of the decompiled Android app. No device was available and no packet was captured, so nothing has been tested against a watch. All hex examples are built from the code, not captured from traffic. Read section 9 before writing code.

Evidence tags: [obs] observed in code, [inf] inferred, [unk] unknown. Source paths are relative to the jadx `sources/` root. The obfuscated SDK packages are `utefor/`, `uteif/`, `utedo/`, `uteint/` and `utenew/`. Where a section uses shorter aliases, it defines them at its start.

Contents:

- 1 Discovery, binding, unbinding
- 2 GATT layer
- 3 Transport framing
- 4 Handshake, authentication, encryption
- 5a Settings, device info, notifications, alarms, weather, music, menstrual
- 5b Health configuration
- 5c File transfer, watch faces, OTA, GPS/ephemeris, logs
- 5d App-side usage: call order and value mappings
- 6a Fitness, sleep, history sync
- 6b Workouts and GPS tracks
- 7 Device events
- 8 S7 capability matrix
- 9 Open questions and risks

Where a command-specific section disagrees with the general description in section 3, the command-specific section wins.

Machine-readable command table: `watch-commands.json`.

## 1. Discovery, binding, unbinding

Paths in this section are relative to `com/qcymall/earphonesetup/` unless they start with `utedo/`, `utefor/` or `uteif/`. Aliases: `BSM` = `manager/BleScanManager.java`, `BWM` = `v3ui/mamager/BindWatchManager.java`, `QWM` = `v3ui/mamager/QCYWatchManager.java`, `UWM` = `v3ui/mamager/watchmodel/UTEWatchManager.java`, `bind/` = `v3ui/activity/bind/`.

Byte layouts of the commands named here are in sections 2.3 and 4. This section covers the flow around them.

### 1.1 Advertisement

**Scan filters** (`BSM:300-309`, OR-ed) [obs]:

| Filter | Value | For |
|---|---|---|
| Manufacturer data, company `21020` = `0x521C` (`BuildConfig.java:9`), empty data mask | any payload | **Watch, including S7** |
| Manufacturer data, company `21036`, prefix `47 7E`, mask `FF FF` | | Earphones |
| Manufacturer data, company `1494` = `0x05D6` (`JL_VID`) | | JL devices and JL DFU mode |

There is **no name filter and no service-UUID filter** [obs]. Settings: `SCAN_MODE_BALANCED` (`setScanMode(1)`, `BSM:341`), default report delay. Scan auto-stops after 30 s (`BSM:352`); on `onScanFailed` it retries after 10 s (`BSM:275`).

**Classification order** in `onScanResult` (`BSM:143-213`):

1. Company 1494 with length >= 12 and bytes 0..4 = ASCII `ATOLJ`: JL DFU, returns. Not S7 [inf].
2. Company 21020, else 21036. Length >= 20: earphone (`Devicebind`), returns (`BSM:175-187`).
3. If the MAC equals the bound watch and it is disconnected and not connecting: `connectWatch` (`BSM:188-195`). This is the auto-reconnect path, and it does not check payload length.
4. Only if a bind screen set a scan flag (`scanWatchDevice != 0`) **and length is exactly 10**: build a `QCYWatchBean`, post event 1013 (`BSM:196-210`).

**S7 advertisement.** `ScanRecord.getManufacturerSpecificData` strips the 2-byte company ID, so offsets below are after it. On air (little-endian company ID, per the BLE spec [inf]): `0D FF 1C 52 <10 bytes>`.

| Offset | Field | Use |
|---|---|---|
| 0..1 | modelId, **big-endian** | `(d[1]&0xFF) + ((d[0]<<8)&0xFFFF)` (`BSM:201`). Stored as both `modelId` and `vendorId` |
| 2 | [unk] | Never read |
| 3 | battery, u8 | `d[3]&0xFF` (`BSM:204`), percent [inf] |
| 4..9 | [unk] | Never read |

**The MAC is not parsed from the advertisement.** It is `scanResult.getDevice().getAddress()` (`BSM:205`). Name is `getDevice().getName()`, `""` on `SecurityException`. Bytes 4..9 are the right size for a MAC, but the app gives no evidence either way [unk]. This matters on iOS, where the address is not exposed.

Worked example, modelId 47860 = `0xBAF4`, battery 100:

```
Manufacturer data as returned to the app:  BA F4 ?? 64 ?? ?? ?? ?? ?? ??
(0xBA<<8) + 0xF4 = 0xBAF4 = 47860
0xBAF4 & 0xF000 = 0xB000 -> UTEWatchManager
```

TS filter for a watch: `companyId == 0x521C && data.length == 10`. For S7: additionally `data[0] == 0xBA && data[1] == 0xF4`.

`testBindS7` (`BSM:217`, matches names containing `T10`) has no caller. It is dead code [obs].

### 1.2 Model routing

`modelId & 0xF000` selects the backend (`QWM:798-809` on connect, `QWM:541-549` on load from DB) [obs]:

| Mask result | Backend |
|---|---|
| `0x8000` | UTEPedManager |
| `0x9000` | EAWatchManager |
| `0xA000` | JLWatchManager |
| **`0xB000`** | **UTEWatchManager** (`checkDevice`: `UWM:463`) |
| `0xC000` | QcWearWatchManager |

`MODEL_ID_S7 = 47860` (`BWM:59`) is the only `BindWatchManager` constant in the `0xB000` family [obs], so UTE family gates are effectively S7 gates in this build.

Other `BindWatchManager` facts: `EXTRA_MAC = "mac"`, `EXTRA_MODEL_ID = "model_id"` (intent keys only), `COUNTDOWN_TIME = 60` (no use traced).

### 1.3 Bind entry points

Three routes reach `PairReadyActivity`. All require the watch to be seen advertising first.

| Route | Path |
|---|---|
| Auto list | `ScanAllDeviceActivity` shows beans from event 1013. Tap: `checkOneWatchBind`, `setBindingWatchProduct`, `BindingActivity`, 1500 ms delay, `PairReadyActivity` (`bind/ScanAllDeviceActivity.java:157-159`) |
| Scan list | `ScanWatchActivity` tap: `setBindingWatchProduct`, then `BindingActivity`, 1500 ms delay, `PairReadyActivity` (`bind/ScanWatchActivity.java`, `bind/BindingActivity.java:26-32`) |
| QR | `QRcodeWatchV3Activity`, then `BindingFromQRActivity`, then `PairReadyActivity` |

Before any of these, `checkOneWatchBind` refuses if a watch is already bound and offers the unbind page: **the app supports one bound watch at a time** (`BWM:246-274`).

The vendor UI drops any scanned watch whose `modelId` is not in the server catalogue (`setInfoFromJson(...) == null`, `bind/ScanWatchActivity.java`, `bind/BindingFromQRActivity.java:180`). See 1.8.

### 1.4 QR payload

Only `QRcodeWatchV3Activity` is reachable (`bind/BindBaseActivity.java:174`, `bind/ScanWatchActivity.java:75`, `bind/AllProductsActivity.java:326`, `v2ui/fragment/DeviceMainFragment.java:667`). `QRcodeWatchActivity` and `QRcodeWatchV2Activity` have no launcher in the code [obs], but share identical parsing. Decoder: ZXing `QR_CODE_HINTS`, luminance invert on (`bind/QRcodeWatchV3Activity.java:128`).

Parsing (`bind/QRcodeWatchV3Activity.java:143-200`) [obs]:

1. Lowercase the whole text.
2. Reject unless it **contains** `qr.watch.qcy.com`. This is a substring test: scheme, path and query are not validated.
3. Split on the literal `&mac=`. Fewer than 2 parts is invalid.
4. `vendorId` = last **4 characters** of part 0, parsed as hex.
5. `mac` = first **17 characters** of part 1, uppercased.

There is no other variant and no other field. No separate format check is applied to the MAC; a MAC that does not match an advertiser simply times out at step 4 of 1.5. The key that precedes the model hex is not checked, and the real URL prefix does not appear anywhere in the APK [unk]. So the accepted shape is:

```
<anything>qr.watch.qcy.com<anything><4 hex>&mac=AA:BB:CC:DD:EE:FF<anything>
```

Example accepted by the parser (illustrative, the prefix and key are invented): `https://qr.watch.qcy.com/?id=BAF4&mac=AA:BB:CC:DD:EE:FF` gives `vendorId=47860`, `mac="AA:BB:CC:DD:EE:FF"`.

Edge case: `hexToDec` and `substring(len-4)` sit outside the `try` in all three activities, so a non-hex suffix crashes the vendor app. A replacement parser should reject it instead.

The QR is used **only to pick the device**. The final bean's `modelId` comes from the advertisement, not the QR. The QR `modelId` is checked non-zero and used for UI text (`bind/BindingFromQRActivity.java:184`). There is **no** token, key, or secret in the QR [obs].

### 1.5 End-to-end sequence

| # | Actor | Step | Timeout / failure | Source |
|---|---|---|---|---|
| 1 | User | Watch shows QR (or is simply on), app scans it. Step key `ScantheQRcodeonthewatchscreen` | Invalid QR: toast | `BWM:34` |
| 2 | App | `BindingFromQRActivity`: set scan flag 1, start BLE scan, fetch catalogue | | `bind/BindingFromQRActivity.java:40-58` |
| 3 | App | Arm **30 s** timer (re-armed on each `onResume`) | Fires: `pairFail()` | `:142,163-166` |
| 4 | App | On event 1013, match `bean.mac == QR mac` (case-insensitive). First match: cancel timer, store bean | | `:176-197`, `:223-237` |
| 5 | App | Wait **1500 ms**, open `PairReadyActivity` | | `:196` |
| 6 | App | Start **30 s hard timer** (1 Hz, `>= 30` calls `pairFail`), then `bindWatch(bean)` | Never reset by S7 retries | `bind/PairReadyActivity.java:50-56,132-146` |
| 7 | App | `bindWatch`: set backend null, route, `initManager` (which calls `setSupportUserIdPair(true)`), `connectWatch` | Throttle: see below | `QWM:784-840`, `UWM:826-838` |
| 8 | SDK | `connectGatt(ctx, autoConnect=false, cb, TRANSPORT_LE)` | | `utedo/uteint.java:80` |
| 9 | SDK | GATT setup queue | Section 2.3 | |
| 10 | SDK | `01 E7 AB 02 01 01`, retried once | Two failures: report state 0 (GATT is **not** closed) | `utedo/uteif.java:146-158` |
| 11 | **User** | **Confirm on watch.** This is the only on-watch step in the flow [inf for the screen itself] | Cancel gives state != 1 | section 4.2 |
| 12 | Watch | `01 E7 AC 02 .. <state>` | state != 1: status 146, event 1028, `pairFail` | `UWM:511-521`, `bind/PairReadyActivity.java:173-177` |
| 13 | App | Status 141: read logged-in `UserInfo`, `sendAccountId(userId)` (`01 E7 AB 01 ...`) | `userInfo == null`: nothing sent, ends at step 6 timer | `QWM:1959-1970`, `UWM:1550` |
| 14 | SDK | Status 0 or 2: connected state 2. Status 1: nothing, see 1.6 | | `utefor/uteelse.java:94-104` |
| 15 | App | State 2: status 20, then 142: persist bean, `syncBLETime`, event 1024 | | `UWM:176-195`, `QWM:1971-1991` |
| 16 | App | Event 1024: stop timer, `BindWatchUtils.bindFinish`. If profile gender/weight/height is missing, open profile page | | `bind/PairReadyActivity.java:181-188`, `v3ui/utils/BindWatchUtils.java` |
| 17 | App | Status 6 (once per connection): settings push and sync, 1.9 | | `QWM:1548-1720` |

`PairReadyActivity.java:162` and :166 are the disconnect handler: on S7 it schedules a re-bind (1.6); other models fail if `seconds > 25`.

**Failure handling.** `pairFail` calls `clickToUnpair` then opens `PairFailActivity`. `clickToUnpair` (`QWM:510-514`) clears `unBindWatch`, deletes **all** `QCYWatchBean` rows, and disconnects (`QWM:488-508`). Its button returns to `ScanAllDeviceActivity`; it does **not** retry in place. If a late event 1024 reaches `PairFailActivity`, bind still finishes after 800 ms (`bind/PairFailActivity.java:128-150`). Event 1029 (status 101, connect timeout) also fails; `UWM` never emits 101 [obs].

Status codes 143, 144, 145 (`QWM:1992,2010,2015`, "band clicked confirm", "valid ID exists", "no valid ID") are **not emitted by `UTEWatchManager`** [obs]. The whole 143 branch (including `deleteWatchUserLog`) never runs for S7.

**Other timers**: scan screens show a "restart Bluetooth" dialog after 60 s with no result (`bind/BindBaseActivity.java:78-81`). `ScanAllDeviceActivity`/`ScanWatchActivity` have no bind-related retry beyond the user tapping again.

### 1.6 S7 behaviour: `isUserIDRestartDevice`

`isUserIDRestartDevice(bean)`: `modelId` is 47860, 36081 or 36082 (`QWM:6223-6229`). It has exactly one caller [obs]:

```
PairReadyActivity, on EVENT_WATCH_DISCONNECTED (1001), bind/PairReadyActivity.java:160-171
  true  (S7): bindWatchDelayed(8000), i.e. re-run bindWatch 8 s later
  false:      if seconds > 25 then pairFail, otherwise ignore
```

So on S7 a disconnect during pairing is **expected and non-fatal**. The name, plus step 14 taking no action on `ACCOUNT_DIFFERENT`, implies the watch restarts when it receives an account ID that differs from the stored one, then comes back with no account (status 2) [inf]. There is no code that states this.

Three details a replacement should get right [obs]:

- The re-bind shares the original 30 s limit. The timer is not reset, so restart plus reconnect must fit in it. A replacement should use a longer limit.
- `connectWatch` skips the attempt if the last attempt for this MAC was under 15 s ago (`QWM:834`, `bool=false` on this path). A re-bind firing 8 s after a disconnect that came under 7 s after the attempt is silently dropped. On a first bind `curWatchBean` is still null, so neither the scan reconnect (1.1 step 3) nor handler message 3 applies, and the bind then runs out the 30 s timer [inf].
- `disconnect` during bind posts 1001 via `unBindWatch` since `curWatchBean` may still be null (`QWM:2112-2124`).

### 1.7 Connection and bonding facts

- **`setSupportUserIdPair`** is a plain SDK boolean (`utedo/uteif.java:utefinal`, default `true`), set `true` in `initManager` (`UWM:830`). Its effects: after GATT setup run the account handshake rather than reporting connected, and gate writes on `isConnectedGatt` rather than `isConnected`.
- **No Android bonding on the BLE link.** `createBond` and pairing-request handling are absent from `com/yc/nadalsdk` and the obfuscated SDK packages. The only watch-related `createBond` is classic BT (1.10). The app never handles `ACTION_PAIRING_REQUEST` for the watch [obs]. If the watch demands SMP on some attribute, Android would prompt on its own [inf]; nothing suggests it does.
- **Every connection repeats the handshake**, not only first bind. State 2 can only come from `setHonorAccount` status 0 or 2 (`utefor/uteelse.java:100-102`). So a reconnecting bound watch must also send `AC 02` state 1 for the app to proceed [inf]. Section 4.2 lists whether it re-prompts as [unk]; the absence of any UI path for it suggests it does not [inf].
- **Auto-reconnect**: on status 19, re-try via handler message 3 after 30 s, max 2 times per disconnect streak (`QWM:2127-2131`, `QWM:2549`). Reset to 0 on connect. Also the scan path in 1.1 step 3. After a watch reset event, reconnect after 10 s (`UWM:739-750`).

### 1.8 Persistence and server calls

**Persisted by the app** [obs]:

| Store | Key | Content | Written |
|---|---|---|---|
| LitePal `QCYWatchBean` | `mac` | MAC, modelId, vendorId, name, settings | `addDevice` at status 142 (`QWM:411-423`, `v3ui/bean/QCYWatchBean.java:197-208`) |
| LitePal `SyncStartTime` | `mac` | Sync watermarks | status 142 |
| SPUtils | `SP_BLE_ADDRESS + mac` | Classic BT address | `onDeviceBt3State`, switch == 1 (`QWM:5706`) |

**Persisted by the SDK** (`com/yc/nadalsdk/utils/open/SPUtil.java`): last MAC, function lists 1..13, `phone_mtu_sp`, `needToRegenerateRandom63E`, BT3 random. A replacement needs: MAC, modelId, account ID string, classic address. Function lists and `phoneMtu` should be re-read on connect, since nothing guarantees they are stable across OTA [inf].

**Server calls in the flow.** None is needed by the watch [inf: no server value reaches a BLE write except the user ID].

| Call | Purpose | Essential to BLE? |
|---|---|---|
| `requestCommonProductList` (`findQcyDeviceList`) | Catalogue of icons, step texts, images (`linkProcess`) | No. Only a UI filter |
| Login / `UserInfo.getUserId()` | Numeric account ID for `setHonorAccount`. Default `-1`, positive when logged in (`model/UserInfo.java:40`) | **Value yes, server no.** Any stable decimal string works, per section 4.2 |
| `POST wactchBind/bind` (`WatchHttpAPI.java:326`, via `saveToDB(true)`) | Records the binding | No. Failure only logged |
| `POST wactchBind/unbandwactch` form `mac`, `modelId` (`WatchHttpAPI.java:331`) | Records unbind | No. Local unbind runs on failure too |
| `wactchBind/mac?mac=` (`checkWatchisBind`) | Called from `v2ui/fragment/DeviceMainFragment.java:221`, not the bind flow | No |
| `updateDefaultUserData`, dial list, menstrual fetch | Post-bind sync | No |

To take over a watch bound by the vendor app without triggering a restart, send the same numeric user ID the vendor app sent (if known). Otherwise expect 1.6.

### 1.9 After bind

Sent at status 6, once per connection, roughly in this order. All from `QWM:1548-1720` unless noted. These are ordinary commands, and none is shown to be required for the session to stay up [inf].

`setTimeClock` (and `setSmsReplyEnable(true)` if quick reply is on, `UWM:1586-1600`), `queryScreenOnDuration`, `findPhoneSwitch` (`UWM:185-191`), `getWatchLanguage`, weather, `queryDeviceBt3State`, `getDonDisturbInfo`, `syncSetting2Watch(true)`, mood pressure auto-test and period, 24 h heart-rate switch, sedentary reminder, unit and hour format, battery, today targets (steps, calories, distance), standby dial, read oxygen setting, read mood pressure setting, breathe auto-test and period, lost switch, `syncAllWatchData`, `sendEndCallToBle(true)`.

Which branch of each is taken is driven by the gates in section 8.

### 1.10 Classic Bluetooth (BT3) pairing

BT3 is the audio and call side. It has a separate MAC, obtained over BLE. Commands are in section 4.4.

1. At status 6, `isSupportBT30Agreement()` is true (`UWM:267`), so `queryDeviceBt3State` runs (`QWM:1575-1589`, `UWM:1525-1537`).
2. `onDeviceBt3State` (`QWM:5656-5709`): **only if `deviceBtSwitch == 1`**:
   - Search bonded devices for `deviceAddressBt3` (compared uppercased).
   - Bonded: `ClassicBtUtil.connectHeadsetAndA2dp(addr, adapter, headsetProxy, null)`. The A2DP argument is `null`, so only HFP `connect` is invoked, by reflection (`utils/ClassicBtUtil.java:107-137`).
   - Not bonded: classic inquiry via `BluetoothClient.search(searchBluetoothClassicDevice(30000, 6))`. On address match call reflective `createBond(1)` (`TRANSPORT_BREDR`) and stop (`utils/ClassicBtUtil.java:224`). The OS pairing dialog is then the user's step [inf].
   - Save the address under `SP_BLE_ADDRESS + mac`.
3. If the switch is 0, nothing is paired. The user turns it on via the phone-call settings page: `setBluetoothCall(true)`, then `openDeviceBt3(true)` (`v3ui/activity/settings2/phone/TelephoneS3Activity.java:366-373`). `UWM:1540-1547` first sends `setNotificationConfig` with notifications and incoming enabled, then `01 EB AB 02 01 <z>`.
4. `requestDevicePairBt3` exists in the SDK but the app never calls it [obs].

`getDeviceBtConnectStatus` is forwarded to the UI (`BusEvent 12290`). Nothing makes the BLE session depend on BT3 state [obs].

Porting note: reflective `createBond(BREDR)` and classic inquiry have no equivalent in common RN BLE libraries, and iOS apps cannot trigger classic pairing. The simplest replacement flow is: query the address, show it, and have the user pair from system Bluetooth settings [inf].

### 1.11 Unbind

Entry points: `WatchSettingInfoManager.setUnbind` (`v3ui/mamager/WatchSettingInfoManager.java:256`), `WatchSettingMoreActivity`, `WatchInfoFragment:353`, `DevicesListActivity:339`. All call `unBindCurDevice` (`QWM:425-456`):

1. BT3 is supported and not S9: `ClassicBtUtil.unPairDevices(adapter, savedAddr)`: reflective `removeBond` on the classic bond.
2. `POST wactchBind/unbandwactch`.
3. Success **or failure**: `unBindResponse` (`QWM:458-474`): delete `SyncStartTime` and the bean, `watchManagerInterface.unbindWatch()`, `disconnectWatch()`, delete local data.

**`UTEWatchManager.unbindWatch()` is a no-op** (`UWM:870`, only `runNextCMD`). So **no BLE command is sent on unbind** [obs], and the watch keeps its stored account ID until reset. The next bind with the same ID gets status 0.

**Reset** (`setReset`, `WatchSettingInfoManager.java:234`, also `WatchSettingMoreActivity.java:193`): `deleteDevicesAllData` runs `resetFactory(0)` over BLE (`UWM:1702`, via `utenew.utefor().utedo(2, 1, i)`), then `unBindCurDevice`. Watch-initiated reset arrives as `01 E7 AC 01 .. <r>`; `r == 0` schedules a reconnect in 10 s, and event 1116 has no subscriber in the code [obs].

## 2. GATT layer

### 2.1 Services and characteristics

Constants are in `uteif/uteif.java:7-39`.

| Role | Service | Characteristic | Ops used by SDK | Purpose |
|---|---|---|---|---|
| Capability read | `000055ff-0000-1000-8000-00805f9b34fb` | `000035f1-…` | READ | 20-byte function list 1..7 (section 2.5) |
| Notify A | `000055ff-…` | `000035f2-…` | NOTIFY | Watch-to-app packets ("BLE4" in logs) |
| Command write | `000056ff-0000-1000-8000-00805f9b34fb` | `000034f1-…` | WRITE, READ | All app-to-watch packets. Read returns max-write-length + function list 8..13 |
| Notify B | `000056ff-…` | `000034f2-…` | NOTIFY | Watch-to-app packets ("BLE5" in logs) |
| Secondary | `0000ae00-0000-1000-8000-00805f9b34fb` | `0000ae01-…` | WRITE (no read) | "JL" raw channel, `sendDataToJlDevice`; see OTA section |
| Secondary | `0000ae00-…` | `0000ae02-…` | NOTIFY | "JL" raw channel; forwarded to `GattCallbackListener`, not to the command dispatcher |
| Platform marker | `0000d0ff-3c17-d293-8e48-14fe2e4da212` | `0000ffd3-0000-1000-8000-00805f9b34fb` | READ (code path 13, never enqueued in this flow) | If this service exists, `devicePlatform=0`, otherwise `2` (`utedo/utetry.java:434,448-449`) |
| ACTS OTA (firmware update for S7) | `e49a25f8-f69a-11e8-8eb2-f2801f1b9fd1` | notify `e49a28e1-f69a-11e8-8eb2-f2801f1b9fd1`, write `e49a25e0-f69a-11e8-8eb2-f2801f1b9fd1` | NOTIFY, WRITE without response | Separate frame format, see section 5c. Traffic forwarded to `GattCallbackListener` (`utedo/utetry.java:162,327`; `com/yc/pedometer/utils/UUIDUtils.java:9-10`; `v3ui/mamager/otapresenter/ActsOtaUtil.java:34-36`) |

Other UUIDs in `uteif/uteif.java` (`0000fef5`, `8082caa8…`, `724249f0…`, `6c53db25…`, `9d84b9a3…`, `457871e8…`, `5f78df94…`, `00006287…`, `00002a37`) are present but unused by the command flow, except that the `5f78df94…` branch (type 3) is never enqueued and `2a37` only appears in the notification helper [obs]. CCCD is `00002902-…`.

**Notifications from both 35F2 and 34F2 feed the same dispatcher** with no difference in handling (`utedo/utetry.java:166-204`). Subscribe to both and treat them as one inbound stream.

**Write type.** No `setWriteType` exists anywhere in the SDK (grep over `utefor uteif utedo uteint utenew com/yc/nadalsdk`), so writes use the Android default for that characteristic. Android initialises the default from the characteristic properties: write-with-response unless only WRITE_NO_RESPONSE is set [inf]. The SDK waits for `onCharacteristicWrite` before the next write through a busy flag (`utedo/uteif.java:502-536`, `utedo/utetry.java:322-330`). In TS, use `writeWithResponse` if the characteristic advertises it; if it only advertises no-response, fall back. Properties of 34F1 are [unk]: read them at runtime.

### 2.2 Connection parameters

- `connectGatt(ctx, autoConnect=false, cb, TRANSPORT_LE=2)` (`utedo/uteint.java:80`).
- **Connection priority: not requested.** PHY: not requested. `requestConnectionPriority`, `setPreferredPhy` and `createBond` do not occur in the SDK packages [obs, grep].
- **Bonding: the SDK never calls `createBond`.** See the app-layer note in section 1 for the classic-BT side.
- MTU: `requestMtu(247)` (`dalvik.bytecode.Opcodes.OP_IPUT_OBJECT_QUICK` is inlined as 247; confirmed in fallback bytecode, `utedo/uteif.java:558`).

### 2.3 Connect sequence (exact order)

Source: `utedo/utetry.java:333-352,426-463`, `utedo/uteif.java:193-229,422-459,707-746`.

1. `onConnectionStateChange(status=0, CONNECTED)`: wait **800 ms**, then `discoverServices()`. `onPhyUpdate` shortens this to 20 ms if discovery has not started. Any non-zero status or DISCONNECTED: `gatt.close()`, report state 0.
2. Discovery timeout 8000 ms. If `discoverServices()` returns false: retry after 500 ms, up to 3 times. If discovery fails or times out: retry up to 3 times, then disconnect (and reconnect if the SDK's auto-reconnect flag is set, which is an internal flag `utelong` on `utedo/utetry`).
3. On success, if the MAC differs from the last connected one the SDK clears its stored function list and sets `needToRegenerateRandom63E=true`.
4. A work queue is built in GATT discovery order:
   - CCCD write `01 00` on each of 35F2, 34F2, AE02 that exists. One at a time, wait for `onDescriptorWrite(status=0)`. **Non-zero status aborts and disconnects.** The order is discovery order, there is no required fixed order [obs].
   - `requestMtu(247)`. Proceeds after `onMtuChanged` + 100 ms.
   - READ 35F1, then READ 34F1 (the AE01 branch only logs; it is not enqueued [obs from fallback]).
   - When only the sentinel `-1` remains, `requestMtu(247)` runs **again** (always once; repeated up to 5 times total if `phoneMtu<=20`). This second pass exists because the 34F1 read overwrites `phoneMtu`, and `onMtuChanged` clamps it afterwards.
5. Each queue step has a 3000 ms watchdog. First timeout: re-issue that step. Second: disconnect (`utedo/uteif.java:182-191`).
6. Queue empty: `CountDownLatchUtil.setDelayTime()` sets the base wait to 2 s (9 s when `phoneMtu<=20`). Then:
   - `supportUserIdPair==true` (always, for this app: `UTEWatchManager.java:830`): run the pairing handshake, section 4.
   - otherwise report state 2 (connected) immediately.

### 2.4 Effective maximum packet length ("phoneMtu")

Default 20 (`SPUtil.getPhoneMtu`, `com/yc/nadalsdk/utils/open/SPUtil.java:161`). Set from two places:

1. Read of 34F1: `phoneMtu = (v[0]<<8)|v[1]` big-endian (`utedo/utetry.java:284-291`). Unconditional overwrite.
2. `onMtuChanged(mtu, status=0)`: `if (mtu-3 < phoneMtu) phoneMtu = mtu-3` (`utedo/utetry.java:382-397`). Clamp only.

So `maxPacket = min(watchValue, negotiatedMtu-3)`. In TS: request MTU 247 before **and** after the 34F1 read (or simply read 34F1, then take the min with the negotiated value). Note the value is persisted across connections in the SDK; a fresh implementation can compute it per connection.

### 2.5 Function list decoding

The app stores these as ints and `DeviceModeJX.isHasFunction_N(mask)` tests `(listN & mask) == mask` [inf from naming; capability section lists bit meanings]. Reads are only parsed when exactly 20 bytes were returned. All fields are **big-endian**.

**35F1** (`utedo/utetry.java:249-283`)

| Bytes | Field |
|---|---|
| 0..1 | list 7 (16 bits) |
| 2..4 | list 6 |
| 5..7 | list 5 |
| 8..10 | list 4 |
| 11..13 | list 3 |
| 14..16 | list 2 |
| 17..19 | list 1 |

**34F1** (`utedo/utetry.java:284-318`)

| Bytes | Field |
|---|---|
| 0..1 | phoneMtu (max write length) |
| 2..4 | list 13 |
| 5..7 | list 12 |
| 8..10 | list 11 |
| 11..13 | list 10 |
| 14..16 | list 9 |
| 17..19 | list 8 |

Service-support queries (`querySupportService`, `utefor/utefloat.java`) are answered **locally** from lists 1 and 2: there is a fixed table of service IDs, and bit `n` (0-based, 24 bits per list) of list 1/2 maps to the n-th entry. `querySupportCommand` (`utefor/uteconst.java`) is a purely local table. Neither puts bytes on the air.

## 3. Transport framing

### 3.1 Packet shape

There is no length field, no sequence number and no per-packet CRC. A packet is one ATT value.

```
Single packet:   [head_hi head_lo][flag_hi flag_lo][payload…]
Fragment:        [head_hi head_lo][flag_hi flag_lo][idx][chunk…]
End of message:  [head_hi head_lo][flag_hi flag_lo][FD][xor]
```

- `head` is 2 bytes, `0x01A2`..`0x01EF`. The dispatcher only reads these two bytes (`utedo/utebyte.java:38-158`). Packets with any other head are ignored.
- `flag` byte 2 is conventionally `0xAA` query/response, `0xAB` set/ack, `0xAC` device-initiated. Byte 3 is the sub-command. This convention is not universal; see each command.

### 3.2 Sending a single packet

`uteint.utefor.uteif(byte[])` writes the given bytes as-is, no splitting (`uteint/utefor.java:149`). The caller is responsible for it fitting in `phoneMtu`. There is no check.

### 3.3 Sending a fragmented message

`uteint.utefor.utedo(head, flag, data)`. Control flow below is from fallback bytecode because the Java rendering of `uteint()` is wrong (it drops an `else`) [obs].

```ts
function fragment(head: number, flag: number, data: Uint8Array, phoneMtu: number): Uint8Array[] {
  const max = phoneMtu - 5;
  const full = Math.floor(data.length / max);
  const rem = data.length % max;
  const out: Uint8Array[] = [];
  let xor = 0;
  const hdr = (i: number) => [head >> 8, head & 255, flag >> 8, flag & 255, i & 255];
  for (let i = 0; i < full; i++) {
    const p = Uint8Array.from([...hdr(i), ...data.subarray(i * max, (i + 1) * max)]);
    p.forEach(b => (xor ^= b));
    out.push(p);
  }
  if (rem !== 0) {
    const p = Uint8Array.from([...hdr(full), ...data.subarray(full * max)]);
    p.forEach(b => (xor ^= b));
    out.push(p);
  }
  out.push(Uint8Array.from([head >> 8, head & 255, flag >> 8, flag & 255, 0xfd, xor & 255]));
  return out;
}
```

- The XOR covers **every byte of every data packet including the 5-byte headers**, and excludes the end packet (`uteint/utefor.java:70,158`).
- The running XOR is reset to 0 after the end packet is queued.
- `idx` is `(byte)section`, i.e. it wraps at 256. Index 0xFD would collide with the end marker, so a message of 254 or more packets is ambiguous. Avoid it [inf].
- Empty `data` produces only the end packet with `xor=0` (`full=0, rem=0`, but note the SDK sends FD only when `isSendDataFD` was set, so in the SDK an empty message sends nothing at all and wedges the queue) [obs]. Never send empty fragmented messages.

**Worked example** (head `0x01C7`, flag `0xABAB`, 25 data bytes `10 11 … 28`, phoneMtu 20, chunk 15), computed by script:

```
01 c7 ab ab 00 10 11 12 13 14 15 16 17 18 19 1a 1b 1c 1d 1e
01 c7 ab ab 01 1f 20 21 22 23 24 25 26 27 28
01 c7 ab ab fd 29
```

The head/flag pair in this example only illustrates the algorithm.

The checksum is not checked on inbound messages. Handlers read but discard byte 5 of the `FD` packet (e.g. `byte b2 = bArr[5];` at `utefor/utenew.java` case 43521) [obs for those handlers; per-class exceptions noted in sections 5/6].

### 3.4 Receiving

Common pattern, `utefor/utenew.java`, case 43521 and many others:

```
[head][flag][idx=0]  data → buffer = data
[head][flag][idx=n]  data → buffer += data       (any idx other than 0 and 0xFD)
[head][flag][FD][xor]     → parse buffer, complete request
```

A second framing is used by some responses: **2-byte big-endian index, terminated by `FD FD`, XOR in byte 6**.

```
[head][flag][idx_hi idx_lo] data
[head][flag][FD FD][xor]
```

Which one applies depends on the flag, not on anything in the packet, so keep a per-flag table. Known 2-byte families: `01 C6 AA 04`, `01 E1 AA 01`, `01 E4 AA 02`, `01 E8 AA 01/02/03/04/09` (sections 5b, 5c, 6a, 6b). The 2-byte index family `01 E9 AB 04` is an upload with a 6-byte packet header (section 5c). Sections 5 and 6 give the framing for each command and take precedence over this general description.

Indices are not verified for order or gaps. An implementer should: key the reassembly buffer on `(head, flag)`, and optionally verify XOR the same way as for sending. Verifying inbound XOR is **[inf]** to work, since the SDK never exercises it; log rather than reject.

Short responses are simple one-packet messages with no `FD`, typically `[head][flag][len][value…]` or a bare ack; see each command.

### 3.5 Acknowledgement, pacing, stop-and-wait

This is not visible in the packet format and is the most important behaviour to reproduce.

**Outbound gate** (`utedo/uteif.java:502-536`, `utedo/utetry.java:166-204`, `uteint/uteif.java`). All writes run on a single handler thread. After a successful write, unless excluded, that thread **blocks until the next inbound notification or 3 s**, whichever comes first. So at most one packet is outstanding.

Exclusions from the wait (first 4 bytes of the packet):
`01 E4 AB 01`, `01 E4 AB 02`, `01 E9 AB 04` when the packet is longer than 4 bytes. These are bulk-file data packets (`31763201`, `31763202`, `32090884`).

**Which notifications release the gate.** Any inbound notification releases it except those matching this filter (`uteint/utefor.java:114`), which covers *mid-stream packets of multi-packet watch-to-app transfers and device-initiated reports*. A packet (uppercase hex) does **not** release the gate when:

| Starts with | …and does not contain |
|---|---|
| `01E1AA02` | `01E1AA02FD` |
| `01C6AA04` | `01C6AA04FDFD` |
| `01C7AAAA` | `01C7AAAAFD` |
| `01A4AAAA` | `01A4AAAAFD` |
| `01A5AA01` | `01A5AA01FD` |
| `01C3AAAA` | `01C3AAAAFD` |
| `01C6AA01` | `01C6AA01FD` |
| `01C6AA02` | `01C6AA02FD` |
| `01C6AA03` | `01C6AA03FD` |
| `01E1AA01` | `01E1AA01FDFD` |
| `01B1AAAA` | `01B1AAAAFD` |
| `01E8AA01` | `01E8AA01FDFD` |
| `01E8AA02` | `01E8AA02FDFD` |
| `01E8AA03` | `01E8AA03FDFD` |
| `01E3AAAA` | `01E3AAAAFD` |

And unconditionally when it starts with any of:
`01C5ACAC 01E2AC01 01E2AC03 01E2ACAC 01C0ACAC 01C0AC01 01C0AC02 01C0AC03 01E9AC01 01A4AC01 01A5AC01 01A5AC02 01A5AC03 01A5AC04 01A5AC05 01E1AC03 01E1AC04 01E7AC01 01E7AC02 01C8AC01 01D1AC01 01E6AC01 01E6AC02 01A2AC01 01E3AC01 01E4AC01 01E0AC01 01E0AC02 01E5ACAC 01E8AC01 01E8AC02 01E9AC01 01E9AC02 01E9AC03 01E9AC04`.

The `contains` test scans the whole hex string, so it can also match payload bytes at an odd nibble offset. Replicating the exact byte positions is a safe simplification [inf]: `p[4]===0xFD` for 1-byte index flags and `p[4]===0xFD && p[5]===0xFD` for the `FDFD` rows, which are the 2-byte index families in section 3.4.

**Implication for fragmented writes.** Each fragment of a fragmented write goes through the same gate. Combined with handlers such as `utefor/utenew.java` case 43947 (`01 A5 AB AB`), which only signal success when byte 4 is `0xFD`, this strongly implies that the watch acknowledges **each fragment** with a notification echoing `head flag idx`, and the end packet with `head flag FD…` [inf]. Without an ack the SDK would simply stall 3 s per packet and the outer request wait (below) would expire first. Implement: after each fragment, wait for any non-filtered notification, or 3 s, then continue regardless, as the SDK does.

**Request/response wait.** Each public call is synchronous: it sets `result=408`, enqueues the write and waits on a latch (`CountDownLatchUtil.myWait(list)`):

```
n = max(pending, 0) + 1;  pending = n
timeout seconds = n + base        (base 2, or 9 when phoneMtu <= 20)
```

So a lone request waits 3 s. Success is `100000`, timeout `408`, not-supported stub `701`. `pending` is decremented on `removeCountDownLatch`. There is **no retransmission**: a 408 is returned to the caller. Only `requestDevicePairing` retries, in the connect flow.

Latches are per response type and FIFO within that list (`mySignal` releases `list.get(0)`), so concurrent identical requests are matched in order. There is no correlation ID on the wire. Do not send two commands that share a response flag concurrently.

**Inbound de-duplication** (`utedo/utetry.java:199-204`, confirmed from fallback): a notification identical to the previous one is **dropped** if it arrives less than 500 ms after the previous accepted one, unless byte 2 is `0xAC`. Device-initiated reports are never de-duplicated. Reproducing this matters if the watch repeats packets; dropping a legitimate identical data chunk within 500 ms is an SDK quirk, and you may prefer to keep the filter to stay compatible with what the firmware expects from the SDK [inf].

**Write failure path.** If the busy flag stays set for 3000 ms the packet is dropped (log "没发"). A failed `writeCharacteristic` is retried once after 20 ms (`utedo/uteif.java:475-500`).

**Global blocks** (`utedo/uteif.java:356-373`). While `isUpgrade(true)` is set all commands are silently dropped. While `isJLUpgrade(true)` likewise. While `isSetWatchFace(true)` only packets passing `uteint.utefor.utedo(byte[])` are sent; (`uteint/utefor.java:118`); these are prefixes `01 E3 AB 03`, `01 E3 AB 04`, `01 E4 AB 01`, `01 E4 AB 02`, `01 E4 AA 02`.

### 3.6 Disconnect handling

`disconnect()` calls `gatt.close()` directly (no `gatt.disconnect()`) and reports state 0 after 20 ms (`utedo/uteint.java`). Status non-zero on connection change releases all latches (`CountDownLatchUtil.removeAllLatch`). Pending requests then return their last result, normally 408.


## 4. Handshake, authentication, encryption

### 4.1 Summary

- **There is no link-layer or application-layer encryption of the command channel.** Payloads are plaintext. [obs]
- **There is no key exchange or cryptographic authentication.** "Authentication" is a user confirmation on the watch plus a decimal account-ID string stored by the watch. [obs]
- **Payload format is custom binary**, not protobuf. Each command has its own layout; a few use `[type][len][value]` TLV. The `eastapex_*.proto` files in the APK root belong to the excluded EA backend. [obs for nadalsdk: no protobuf use in the classes traced]

The only AES in the SDK is `uteint/utedo.java` (AES/CBC/PKCS5, IV = key). Its only caller is `com/yc/nadalsdk/utils/open/SPUtil.java:344-406`, with key `U6woFMMEYEjgb+Ep`, and it obfuscates **local SharedPreferences**. It never touches BLE. Do not implement it. [obs]

The only randomness on the wire is the 4-byte value in `requestDevicePairBt3` (section 4.4), and the app never calls that method. [obs]

### 4.2 Sequence (app with `setSupportUserIdPair(true)`, `UTEWatchManager.java:830`)

Runs after the GATT queue in section 2.3 completes. Sources: `utedo/uteif.java:146-158,741-745`, `utefor/uteelse.java:92-100,130-175`, `UTEWatchManager.java:511-520,1550-1563`, `QCYWatchManager.java:1959-1970,2020-2024`.

| # | Dir | Bytes | Meaning |
|---|---|---|---|
| 1 | app to watch | `01 E7 AB 02 01 01` | `requestDevicePairing(1)`. Short packet, `[len=1][value=1]` |
| 2 | watch to app | `01 E7 AB 02 …` | Ack. If length > 5, byte 5 = pairedState (stored, unused by the app). Success is simply receipt |
| | | | On timeout, repeat step 1 once. A second timeout: report disconnected |
| 3 | on watch | | User confirms or cancels on the watch screen for a new pairing [inf: the app logs "band clicked cancel" for state != 1; whether an already paired watch skips the prompt is [unk]] |
| 4 | watch to app | `01 E7 AC 02 <?> <state>` | Device-initiated. Byte 5 state: `1` confirmed, otherwise cancelled (`DevicePairedState.STATE_CONNECTED=1, STATE_DISCONNECT=0`). Byte 4 is not read; by the general convention it is a length [inf] |
| 5a | app | | state != 1: app status 146, event 1028, bind fails |
| 5b | app to watch | `01 E7 AB 01 <len> <ascii…>` | state == 1: `setHonorAccount`. The value is `String.valueOf(userId)`, encoded US-ASCII, short packet. It must fit `phoneMtu-5` |
| 6 | watch to app | `01 E7 AB 01 <?> <status>` | Byte 5: `0` ACCOUNT_SAME, `1` ACCOUNT_DIFFERENT, `2` ACCOUNT_NO (none stored) |
| 7 | app | | status 0 or 2: SDK reports **connected (state 2)**. Status 1: no state change from the SDK |
| 8 | app | | On state 2: app status 20, 142 (bind success), then `syncBLETime`, status 6, `queryScreenOnDuration`, `findPhoneSwitch` (`UTEWatchManager.java:171-195`) |

Example, user ID 12345: `01 E7 AB 01 05 31 32 33 34 35`.

**No command other than steps 1-5 should be sent before step 7.** Notifications are enabled throughout. Sending earlier is not forbidden by the SDK transport (its gate uses `isConnectedGatt` while `supportUserIdPair` is true), but the app does not do it, so behaviour is [unk].

**ACCOUNT_DIFFERENT and restart.** `isUserIDRestartDevice` is true for model IDs 47860, 36081 and 36082 (`QCYWatchManager.java:6223-6229`). On such devices, a disconnect during pairing does not fail the bind: `PairReadyActivity.java:162` calls `bindWatchDelayed(8000)`. This suggests the watch restarts (or wipes) itself when it receives a new account ID and then has to be reconnected after about 8 s [inf]. A TS implementation should treat a disconnect after step 5b as expected for S7 and reconnect, running the whole handshake again, after 8 s. On that pass the stored ID should match (status 0). Whether the data on the watch is wiped by this restart is [unk].

**For a replacement app:** the ID is only a stable string to the watch. Pick a fixed decimal ID and always send the same one. If it differs from the ID stored by the vendor app, expect status 1 and the restart behaviour on first bind. Numeric-only is the safe assumption since the app only ever sends digits [inf].

### 4.3 Related events

`01 E7 AC 01 <?> <r>`: `DEVICE_RESET_NOTIFY`, `resetResult = (byte5 == 0)` (`utefor/uteelse.java`, handler case 44033).

### 4.4 BT3 (classic Bluetooth, call audio) commands

Handled by head `0x01EB` (`utefor/uteelse.java`).

| Name | Bytes | Response |
|---|---|---|
| `queryDeviceBt3State` | `01 EB AA 01` | Fragmented reply on flag `0xAA01`, ending `FD`. Reassembled: see below |
| `openDeviceBt3(on)` | `01 EB AB 02 01 <0/1>` | Any `01 EB AB 02…` |
| `requestDevicePairBt3` | `01 EB AB 01 06 02 00 <r0 r1 r2 r3>` | Any `01 EB AB 01…`. Random 4 bytes from SecureRandom, regenerated when the MAC changes, otherwise persisted. **Never called by the app.** |

Reassembled BT3 state (`utefor/uteelse.java`, `utedo(byte[])`):

| Offset | Len | Field |
|---|---|---|
| 0 | 1 | Unused [unk] |
| 1 | 1 | deviceBtSwitch |
| 2 | 1 | deviceBtPairedState |
| 3 | 1 | deviceBtConnectState |
| 4 | 6 | BT3 MAC, present if total >= 10; order as received, uppercased |
| 10 | 20 | BT3 name, ASCII, NUL-terminated, present if total >= 30 |


## 5a. Settings, device info, notifications, alarms, weather, music, menstrual commands

Scope: `utefor/` classes uteshort, uteint, utenew, utesuper, utetry, utebreak, uteimport, utegoto, utelong, utefinal, utevoid, uteif, utedo, utewhile, utecatch, utethis.
Tags: [obs] read in code, [inf] inferred, [unk] unknown. Untagged byte layouts are [obs]. "vendor" means the behaviour of `com/qcymall/earphonesetup/v3ui/mamager/watchmodel/UTEWatchManager.java` (abbreviated `UTEWatchManager`), the app code that drives this SDK for the S7; it shows how fields are really filled, but it is not a protocol definition.

### 5a.0 Conventions used by this section

**Hex values of the integer constants in the code.** Heads: 418=0x01A2, 419=0x01A3, 420=0x01A4, 421=0x01A5, 422=0x01A6, 432..435=0x01B0..B3, 448=0x01C0, 455=0x01C7, 465=0x01D1, 480=0x01E0, 482=0x01E2, 486=0x01E6, 490=0x01EA, 493=0x01ED, 494=0x01EE. Flags: 43521=0xAA01, 43690=0xAAAA, 43777=0xAB01, 43947=0xABAB, 44033=0xAC01, 44204=0xACAC.
Inlined accidents resolved from their classes: `MMI_Commands_267.USR_ANC_SET_PROFILE`=0xB1, `USR_ANC_SET_FF_GAIN`=0xB2, `USR_HT_ONOFF`=0xB3, `USR_GET_CUR_ANC_STATE`=0xC0, `FotaStatusCode.FOTA_ERROCODE_SUCCESS_NEED_DELAY_NEXT`=0xD1, `TransportLayerPacket.SYNC_WORD`=0xAA, `ErrorCode.ERR_OUTPUT_EXCEPTION`=-128, `CodeUtils.DEFAULT_REQ_WIDTH`=480, `HiAnalyticsConstant.KeyAndValue.NUMBER_01`="01".

**Framing shorthand.**
- *short*: the array is one ATT write.
- *frag(head, flag)*: `uteint.utefor.utedo().utedo(head, flag, data)`; the chunk/index/0xFD-xor framing in the shared brief applies. All layouts below show `data`, the bytes before chunking.

Fragmented example, `setLanguage(2, 0)` with an MTU large enough for one chunk: `01 A5 AB AB 00 AB 06 01 02 AB 07 01 00` then `01 A5 AB AB FD A7` (A7 = XOR of the 13 bytes of the data packet).

**Ack rule.** For every *set* command the handler matches only on the 2-byte flag and sets result 100000. Bytes after the flag are not read unless stated, so the ack layout beyond `head flag` is [unk] and a clone should not depend on it.
- Commands marked "ack FD" match flag `ABAB` (or their stated flag) with `[4]==0xFD`, then signal. `[5]` (watch XOR) is only logged, never compared [obs]. Non-FD packets with the same flag are ignored, except in utewhile (see weather).
- Fragmented responses from the watch: `head flag idx payload...`, ending `head flag FD xor`. Idx 0 resets the buffer, other idx values append, and FD parses. The xor is read but never checked.

**TLV parser** `uteif.utedo.utedo().utedo(start, typeLen, lenLen, bytes)` (`uteif/utedo.java:21`): from `start`, repeated `type(typeLen BE) len(lenLen BE) value(len)`. Numeric `packetValue` is BE for len 1..4 and 0 for any other len; `packetData` is the raw value. There is no bounds check on a short buffer. Written below as TLV(start,typeLen,lenLen).

**Strings.**
- `GBUtils.string2unicode` (`com/yc/nadalsdk/utils/open/GBUtils.java:431`) outputs UTF-16BE code units as hex, one per Java char, so non-BMP text becomes a surrogate pair.
- It **drops** characters, tested per char by `codePointAt`: anything below U+0020, U+007F..U+009F, U+2005, U+26C4, U+2614, and a **final** character ≤ U+0020 (a trailing space) [obs].
- Length bytes are UTF-16 **byte** counts (`hex.length()/2`), written `%02X`. Where no truncation exists, values over 255 bytes produce a 3-digit hex length and corrupt the stream (SDK bug; [obs]). Keep every length ≤ 255.
- `hexStringToBytes("")` returns null (`GBUtils.java:285`).
- `unicode2String` decodes UTF-16BE pairs (`GBUtils.java:466`).
- `asciiByteToString` maps each byte to one char (`GBUtils.java:134`).
- `ByteDataUtil.copyTwoArrays` is plain concatenation (`com/yc/nadalsdk/utils/open/ByteDataUtil.java:16`).

**Timeouts/result.** Each wait lasts 2s + the count of waits in progress + 1 (`com/yc/nadalsdk/utils/open/CountDownLatchUtil.java`, `myWait`); the no-argument signal `mySignal()` releases only the older `myWait()` latch, which no class in this section waits on, so it does not complete a pending request [obs]. Result 408 = timeout, 100000 = success, 701 = local parameter failure with nothing sent.

### 5a.1 uteshort: time, clock display, electronic card (heads 0x01A2, 0x01A3)

#### setTimeClock (`01 A3 01 04 ...`)
Dir: app->watch. Source: `utefor/uteshort.java:138`. Framing: short. No AA/AB flag: byte 2 is a TLV type.
Request: `01 A3 | 01 04 <t:u32BE> | 10 02 <tz:u8> <frac:u8>`

| Field | Encoding |
|---|---|
| t | seconds; vendor sends Unix UTC seconds (`currentTimeMillis()/1000`, `UTEWatchManager.java:1593-1598`) |
| tz | whole-hour offset: `tz>=0 ? tz+0x80 : abs(tz)`; so +6=0x86, 0=0x80, -3=0x03 |
| frac | `abs(minuteOffset*100/60)` (integer division), hundredths of an hour: 30 min=0x32, 45 min=0x4B |

Vendor offsets: `tz = offsetSec/3600`, `minuteOffset = (offsetSec%3600)/60` (both truncate toward zero; `ute2/UTE2WatchUtils.java` getTimeZoneValue/getTimeZoneMinuteOffset). A -00:30 zone encodes as `80 32`, indistinguishable from +00:30 [obs].
Response: any packet with `[2]==0x01` (`uteshort.java:152`) on head 0x01A3. Rest not read.
Example, 1700000000 at UTC+6: `01 A3 01 04 65 53 F1 00 10 02 86 00`.

#### getTimeClock (`01 A3 AA`)
Dir: app->watch. Source: `utefor/uteshort.java:129`. Framing: short, **3 bytes**.
Request: `01 A3 AA`
Response: head 0x01A3, `[2]==0xAA`, TLV(3,1,1) over the packet (`uteshort.java:161-164`):

| Type | Len | Meaning |
|---|---|---|
| 0x01 | 4 | timeSeconds, BE |
| 0x04 | ? | ignored by the SDK; date format [inf from setTimeDisplay] |
| 0x08 | ? | ignored by the SDK; time format [inf from setTimeDisplay] |
| 0x10 | 2 | `[0]`: `>=0x80 ? v-128 : -v` = timeZone; `[1]`: returned raw as minuteOffset, i.e. hundredths of an hour, **not** reconverted to minutes [obs] |

#### setTimeDisplay (`01 A3 04 ...` / `01 A3 08 ...`)
Dir: app->watch. Source: `utefor/uteshort.java:70`. Framing: short.
Request: dateFormat≠0: `01 A3 04 01 <date> 08 01 <time>`; dateFormat==0: `01 A3 08 01 <time>`.
Enums (`bean/TimeDisplay`): date 1 YYYY_MM_DD, 2 MM_DD_YYYY, 3 DD_MM_YYYY, 4 MM_DD_E. time 0 follow system, 1 12-hour, 2 24-hour. Vendor always sends date=1 (`UTEWatchManager.java:1214-1217`).
Response: `[2]` is 0x04 or 0x08 (`uteshort.java:156`).

#### activateElectronicCard (`01 A2 AB 01`)
Dir: app->watch. Source: `utefor/uteshort.java:60`. Framing: short.
Request: `01 A2 AB 01 06 <t:u32BE> <tz:u8> <frac:u8>`; t/tz/frac as in setTimeClock.
Response: flag 0xAB01 (`uteshort.java:106`).

#### setElectronicCardStatus (`01 A2 AB 02`)
Dir: app->watch. Source: `utefor/uteshort.java:52`. Framing: short.
Request: `01 A2 AB 02 01 <status:u8>`; `constants/ElectronicCardStatus`: 0 fail, 1 success.
Response: flag 0xAB02.

#### (device) electronic card activation (`01 A2 AC 01`)
Dir: watch->app. Source: `utefor/uteshort.java:112-119`.
Layout: `01 A2 AC 01 <len?> <operation:u8>`; `[5]` read only when length > 5. `[4]` is not read; length byte [inf].
NotifyType: `ELECTRONIC_CARD_ACTIVATION` 6659 (0x1A03), payload operation (1 = OPERATE_ELECTRONIC_CARD_ACTIVATION).

### 5a.2 uteint: battery, device info (head 0x01A4)

#### getBatteryInfo (`01 A4 AA 16`)
Dir: app->watch. Source: `utefor/uteint.java:131`. Framing: short.
Request: `01 A4 AA 16`
Response: flag 0xAA16, single packet: `01 A4 AA 16 <[4]> TLV(5,1,1)` (`uteint.java:144-145`, `:183`). `[4]` is skipped, total length [inf].

| Type | Field | Notes |
|---|---|---|
| 1 | percents | value BE [inf: 0..100] |
| 2 | status | 0 IDLE, 1 CHARGING, 2 FULL (`bean/BatteryInfo`) |
| 3 | otherPercents | meaning [unk] |
| 4 | lastFullChargedTime | unit [unk] |
| 5 | lastChargedDurationTime | unit [unk] |
| 6 | lastChargedTime | unit [unk] |

#### (device) battery report (`01 A4 AC 01`)
Dir: watch->app. Source: `utefor/uteint.java:151-154`.
Layout: `01 A4 AC 01 <[4]> TLV(5,1,1)`, same TLVs as above.
NotifyType: `DEVICE_BATTERY_REPORT` 264 (0x0108), payload BatteryInfo.

#### getDeviceInfo (`01 A4 AA AA`)
Dir: app->watch. Source: `utefor/uteint.java:213`. Framing: short. `DeviceInfoRequest` is ignored: the request has no field selector (`uteif/utefor.java:301`).
Request: `01 A4 AA AA`
Response: fragmented, flag 0xAAAA; on FD parse TLV(0,**2**,1) (`uteint.java:150-178`).

| Type | Field | Value |
|---|---|---|
| AA01 | address | 6 raw bytes -> `AA:BB:CC:DD:EE:FF`; ignored unless exactly 6 bytes |
| AA02 | certModel | ASCII |
| AA03 | deviceBtModel | ASCII; `010404` HFP supported, `010303` HFP unsupported (`bean/DeviceInfo`) |
| AA04 | deviceIdToServerType | int; 0 MAC, 1 SN |
| AA05 | deviceType | int |
| AA06 | deviceUdId | ASCII |
| AA07 | deviceUdIdParameter | ASCII |
| AA08 | deviceVersion | ASCII |
| AA09 | deviceVersionType | ASCII string; bean constants 0 release, 1 beta are ints, so the mapping to text is [unk] |
| AA0A | emmc | ASCII |
| AA0B | imei | ASCII |
| AA0C | linkId | ASCII |
| AA0D | model | ASCII |
| AA0E | opensourceVersion | int |
| AA0F | otaArea | int; 1 domestic, 2 overseas, 3 overseas Europe, 4 Middle East/Africa, 5 HK/MO/TW, 6 Japan/Korea |
| AA10 | otaPackageName | ASCII |
| AA11 | phoneNumber | ASCII |
| AA12 | powerSaveModel | int; 0 no, 1 yes |
| AA13 | protocolVersion | ASCII |
| AA14 | serialNumber | ASCII |
| AA15 | systemVersion | ASCII; also cached as firmware version (`uteint.java:175`) |

### 5a.3 utenew: general settings (head 0x01A5)

All flag handling is in `utefor/utenew.java:248`. Most short sets share the builder `utedo(sub, 1, value)`, `utenew.java:194`: `01 A5 AB <sub> 01 <value:u8>`.

Short sets summary (detail below): ack is the flag `AB<sub>`, payload unread.

| Public API | Request | Source | Value |
|---|---|---|---|
| setScreenAutoLight(bool) | `01 A5 AB 01 01 <v>` | `utenew.java:194`, `uteif/utefor.java:157` | 0/1, raise-to-wake |
| resetFactory(int) | `01 A5 AB 02 01 <v>` | `uteif/utefor.java:753` | vendor sends 0 (`UTEWatchManager.java:1702`); other values [unk] |
| setCameraStatus(int) | `01 A5 AB 03 01 <v>` | `uteif/utefor.java:209` | vendor: on = 1 then 0; off = 2 (`UTEWatchManager.java:1347-1357`); meaning [inf] |
| setFindWearCmd(int) | `01 A5 AB 04 01 <v>` | `uteif/utefor.java:729` | vendor sends 1 to start; FindWearState 0 close, 1 open, 2 device-closed [inf applies] |
| setFindMyPhone(int) | `01 A5 AB 04 01 <v>` | `uteif/utefor.java:649` | **same packet** as setFindWearCmd; v=2 is remapped to 0 first. The SDK logs that the protocol is missing and reuses this one |
| setDisconnectRemind(bool) | `01 A5 AB 05 01 <v>` | `uteif/utefor.java:657` | 0/1. **Do not send** (hardware 2026-11-04, Active GT AT303DAV002464): writing 1 set general-config slot 5 as read by `01 A5 AA 01` (the 'jump rope' TLV) and the link degraded for ~25 min; writing 0 did not clear the slot. Not a disconnect reminder on this watch. |
| setLanguage(int) | `01 A5 AB 06 01 <lang>` | `utenew.java:175` | see language table |
| setLengthUnits(int) | `01 A5 AB 07 01 <v>` | `utenew.java:567` | vendor: 0 metric, 1 imperial (`UTEWatchManager.java:1199-1200`) [inf] |
| setScreenOnDuration(int) | `01 A5 AB 08 01 <v>` | `utenew.java:511` | u8, value list from queryScreenOnDurationList; seconds [inf] |
| setWeightUnit(int) | `01 A5 AB 09 01 <v>` | `utenew.java:603` | values [unk]; no vendor caller |
| sendFindPhoneSwitchStatus(bool) | `01 A5 AB 0A 01 <v>` | `utenew.java:575` | 0/1; vendor sends it when phone-search starts/stops (`UTEWatchManager.java:2208`) |
| sendCameraPermission(bool) | `01 A5 AB 0B 01 <v>` | `utenew.java:228` | 0/1 |

Note that the setLanguage/setLengthUnits acks are distinct flags 0xAB06, 0xAB07 even though sub-commands 01..05 share a latch [obs `utenew.java:383-396`].

#### setLanguage(lang, unit) (`01 A5 AB AB`)
Dir: app->watch. Source: `utefor/utenew.java:183`. Framing: frag(0x01A5, 0xABAB).
Data: `AB 06 01 <lang> AB 07 01 <unit>`, an 8-byte batched set; the same sub-ids as setLanguage and setLengthUnits, so i2 is the length unit [inf].
Response: ack FD, flag 0xABAB (`utenew.java:332`). The vendor uses the 1-argument form instead.

#### getDefaultConfiguration (`01 A5 AA 01`)
Dir: app->watch. Source: `utefor/utenew.java:165`. Framing: short.
Request: `01 A5 AA 01`
Response: fragmented, flag 0xAA01; on FD parse TLV(0,1,1) (`utenew.java:132`, `:259`). Boolean = `value==1`.

| Type | Field |
|---|---|
| 1 | SciSleepEnable |
| 2 | ContinuousHeartRateEnable |
| 3 | RunningCourseEnable |
| 4 | AutoHeartRateEnable |
| 5 | SupportJumpRopeEnable |
| 6 | SupportScientificFatLoss |
| 7 | SupportFitnessAge |

#### queryDeviceSupportLanguage (`01 A5 AA 03`)
Dir: app->watch. Source: `utefor/utenew.java:107`. Framing: short.
Request: `01 A5 AA 03`
Response: fragmented, flag 0xAA03. On FD, every reassembled byte from offset **1** is one language id; byte 0 is skipped (`utenew.java:281-299`; loop verified in fallback), count [inf].

#### sendPermissionResultList (`01 A5 AA 05`)
Dir: app->watch. Source: `utefor/utenew.java:209`. Framing: short, always **7 bytes**, flag byte is 0xAA, not 0xAB.
Request: `01 A5 AA 05 02 <r0> <r1>`; missing entries stay 0x00; more than 2 entries overflows the array (exception).
Response: flag 0xAA05 (`utenew.java:343`). Reply to the 0xAC03 check below [inf].

#### getScreenAutoLightState (`01 A5 AA 06`)
Dir: app->watch. Source: `utefor/utenew.java:594`. Framing: short.
Request: `01 A5 AA 06`
Response: flag 0xAA06, `[5]` = state, 0 close, 1 open (`utenew.java:349`).

#### getFindWearState (`01 A5 AA 07`)
Dir: app->watch. Source: `utefor/utenew.java:558`. Framing: short.
Request: `01 A5 AA 07`
Response: flag 0xAA07, `[5]` = 0 close, 1 open, 2 device-closed (`bean/FindWearState`).

#### queryDeviceCurrentLanguage (`01 A5 AA 08`)
Dir: app->watch. Source: `utefor/utenew.java:617`. Framing: short.
Request: `01 A5 AA 08`
Response: flag 0xAA08, `[5]` = language id. If it times out the SDK returns default 2 with result 408.

#### queryScreenOnDuration (`01 A5 AA 09`)
Dir: app->watch. Source: `utefor/utenew.java:124`. Framing: short.
Request: `01 A5 AA 09`
Response: flag 0xAA09, `[5]` = value (u8).

#### queryScreenOnDurationList (`01 A5 AA 0B`)
Dir: app->watch. Source: `utefor/utenew.java:502`. Framing: short.
Request: `01 A5 AA 0B`
Response: flag 0xAA0B, `[4]`=N byte count, then N/2 u16BE values from `[5]` (`utenew.java:312-319`). Single packet, no idx.

#### queryJlLanguageSizeMax (`01 A5 AA 0D`)
Dir: app->watch. Source: `utefor/utenew.java:116`. Framing: short.
Request: `01 A5 AA 0D`
Response: flag 0xAA0D, `[4]`=len (0..4+), value BE from `[5]` via `uteif(bArr)` (`utenew.java:535`): len 0 -> 0, 1/2/3 use that many bytes, any larger len reads 4 bytes. Units [unk].

#### querySupportAbilitySet (no wire traffic)
Source: `utefor/utenew.java:519`. Returns a hard-coded local answer (fileTypes 1,2; licenses 1,2,4,16,8); nothing is sent.

#### Device-initiated packets on 0x01A5
Source: `utefor/utenew.java:424-490`. Unless noted, `[5]` is read and `[4]` is unread (length [inf]).

| Packet | Layout | NotifyType | Payload |
|---|---|---|---|
| `01 A5 AC 01` | `[5]` instruction | CAMERA_CONTROL 297 | 1 open camera, 2 take photo, 3 close camera |
| `01 A5 AC 02` | `[5]` | FIND_MY_PHONE 2817 | ringRequired = `[5]==1`; vendor: start ringing / stop otherwise (`UTEWatchManager.java:582-596`) |
| `01 A5 AC 03` | `[4]=n`, n=1: `[5]`; n=2: `[5] [6]`; other n: empty list | CHECK_APP_PERMISSION 312 | AppPermissionSet.permissionResultList (verified in fallback, `utefor.utenew` L271-L299) |
| `01 A5 AC 04` | `[5]` | SCREEN_AUTO_LIGHT 323 | state 0/1, switchType=1 |
| `01 A5 AC 05` | `[5]` | FIND_WEAR_STATE 325 | 0 close, 1 open, 2 device-closed |
| `01 A5 AC 06` | `[5]` | TIME_FOLLOWS_APP_SWITCH 605 | 0 close, 1 open |
| `01 A5 AC 07` | `[5]` | LANGUAGE_FOLLOWS_APP_SWITCH 606 | 0 close, 1 open |
| `01 A5 AC 08` | `[4]=len`, BE value from `[5]` | DEVICE_SET_LANGUAGE_NOTIFY 612 | language id |
| `01 A5 AC 09` | `[4]=len`, BE value from `[5]` | DEVICE_SCREEN_ON_DURATION_NOTIFY 613 | duration |

No SDK reply is sent to any of these [obs].

#### Language ids (`constants/LanguageType`, `BAND_LANGUAGE_*`)
0 system, 1 CN, 2 EN, 3 KO, 4 JA, 5 DE, 6 ES, 7 FR, 8 IT, 9 PT, 10 AR, 12 HI, 13 PL, 14 RU, 15 NL, 16 TR, 17 BN, 18 UR, 19 IN, 20 PA, 21 TH, 22 CS, 23 HK, 24 IW, 25 SK, 26 HU, 27 RO, 28 BE, 29 SQ, 30 DZ, 31 AM, 32 AZ, 33 GA, 34 OC, 35 OR, 36 OM, 37 EU, 38 BG, 39 BS, 40 FA, 41 FIL, 42 KM, 43 GU, 44 KK, 45 HT, 46 HA, 48 CA, 49 KN, 50 XH, 51 HR, 52 QU, 53 KU, 54 LA, 55 LB, 56 RW, 57 DA, 59 RM, 60 MG, 61 MR, 63 ML, 64 MS, 65 MK, 66 MAI, 67 GV, 68 MY, 69 NAP, 70 NE, 71 NO, 72 PS, 73 NY, 74 SV, 75 SR, 76 SI, 77 SL, 78 SW, 79 CEB, 80 SO, 81 SM, 82 TL, 83 TG, 84 TE, 85 TA, 86 TI, 87 TK, 88 UK, 89 UZ, 90 EL, 91 SD, 93 SYR, 94 IG, 95 ILO, 96 ID, 97 YO, 98 FI, 99 VI, 100 ZU, 101 MN, 102 ES_419, 103 ES_BR, 104 ES_UY, 105 ES_US, 106 ES_PH, 107 ES_AR, 108 RU_BY, 109 LV_LV, 110 IT_LT, 111 ET_EE, 112 EN_NZ.

### 5a.4 utesuper: two-way settings (head 0x01A6)

#### queryTwoWaySetting (`01 A6 AA 01`)
Dir: app->watch. Source: `utefor/utesuper.java:133`. Framing: short.
Request: `01 A6 AA 01`
Response: fragmented, flag 0xAA01; on FD parse TLV(0,1,1) (`utesuper.java:47`, `:110`). All values int, stored unchanged; semantics of the value [inf: a capability flag saying the watch can change that setting].

| Type | Field | Type | Field |
|---|---|---|---|
| 1 | HeartInterval | 10 | BloodPressureAutoTesting |
| 2 | BloodOxygenInterval | 11 | HeartHighestRemind |
| 3 | PressureInterval | 12 | HeartLowestRemind |
| 4 | EmotionInterval | 13 | BloodOxygenLowestRemind |
| 5 | BloodPressureInterval | 14 | RaiseTheWristSwitch |
| 6 | HeartAutoTesting | 15 | NotDisturbSetting |
| 7 | BloodOxygenAutoTesting | 16 | DisplayTimeSetting |
| 8 | PressureAutoTesting | 17 | LanguageSetting |
| 9 | EmotionAutoTesting | | |

### 5a.5 utetry: do not disturb (head 0x01EA)

#### setDoNotDisturb (`01 EA AB 01`)
Dir: app->watch. Source: `utefor/utetry.java:41`. Framing: short.
Request: `01 EA AB 01 08 <allDay> <timing> <fromH> <fromM> <toH> <toM> <closeVibration> <closeMessageRemind>`; booleans 0/1.
Bean defaults: from 22:00, to 08:00, others false. Vendor sends allDay=0, timing=z, closeVibration=1, closeMessageRemind=1 (`UTEWatchManager.java:1271-1285`).
Response: flag 0xAB01.
Example 22:00-08:00: `01 EA AB 01 08 00 01 16 00 08 00 01 01`.

#### queryDeviceDoNotDisturb (`01 EA AA 01`)
Dir: app->watch. Source: `utefor/utetry.java:96`. Framing: short.
Request: `01 EA AA 01`
Response: flag 0xAA01, `[4]`=len. If len≥8, `[5..12]` are the 8 bytes above in the same order; boolean = `==1`. If len<8 the result is still success with bean defaults (`utetry.java:53-68`).

#### (device) DND changed (`01 EA AC 01`)
Dir: watch->app. Source: `utefor/utetry.java:70-86`.
Layout: same as the query response. NotifyType: `DO_NOT_DISTURB_NOTIFY` 627, payload DoNotDisturbInfo.

### 5a.6 utebreak: motion-sensing game (head 0x01EE)

#### motionSensingGameEnable (`01 EE AB 01`)
Dir: app->watch. Source: `utefor/utebreak.java:46`. Framing: short.
Request: `01 EE AB 01 01 <0|1>`
Response: flag 0xAB01 or 0xAB02 (both signal the same latch, `utebreak.java:83`).

#### (device) motion game data (`01 EE AC 01`)
Dir: watch->app. Source: `utefor/utebreak.java:88-107`, parser `:54`. Fragmented (idx/FD in `[4]`, payload from `[5]`).
Reassembled data: `recordSize = data[0]+1`; `count = data.length / recordSize`; each record starts at `n*recordSize`. Fields are parsed only when recordSize ≥ 18:

| Offset in record | Field | Size |
|---|---|---|
| 0 | body length (record size − 1) | 1 |
| 1 | x | 2 |
| 3 | y | 2 |
| 5 | speed | 2 |
| 7 | xThrow | 2 |
| 9 | yThrow | 2 |
| 11 | speedThrow | 2 |
| 13 | countThrow | 1, signed |
| 14 | xMoveDistance | 2 |
| 16 | yMoveDistance | 2 |

Two-byte fields are big-endian by position, but the SDK computes `(hi<<8)|lo` with signed bytes, so any low byte ≥0x80 sets all upper bits [obs bug]. True type is int16BE [inf]. Units [unk].
NotifyType: `MOTION_SENSING_GAME_NOTIFY` 608, payload List<MotionSensingGameInfo>, on the FD packet.

### 5a.7 uteimport: world clock (head 0x01ED)

#### setWorldClock (`01 ED AB 01`)
Dir: app->watch. Source: `utefor/uteimport.java:162`, encoder `:120`. Framing: frag(0x01ED, **0xAB01**).
Data: `<bodyLen:u16BE> body`; body = for each entry, in list order:
- City: `01 <n:u8> <city UTF-16BE, n bytes>`; hex truncated to 508 chars (254 bytes); an empty city is `01 00`.
- Offset: `02 02 <h> <frac>`; `i=(int)tz` truncates toward zero; `h = i>=0 ? i+0x80 : abs(i)`; `frac = abs((int)(tz*100 % 100))`, hundredths of an hour, so +5.5 = `85 32`, -3.5 = `03 32`.

A zone between -1 and 0 (for example -0.5) gets `i=0`, h=0x80 and reads back as positive [obs].
Empty list: data is `00 00`.
Response: ack FD on flag 0xAB01 (`uteimport.java:109`).
Example Dhaka +6: `00 10 01 0A 00 44 00 68 00 61 00 6B 00 61 02 02 86 00`.

#### queryWorldClock (`01 ED AA 01`)
Dir: app->watch. Source: `utefor/uteimport.java:144`. Framing: short.
Request: `01 ED AA 01`
Response: fragmented, flag 0xAA01; on FD, TLV(**2**,1,1): the first 2 bytes (bodyLen [inf]) are skipped. Type 1 starts a new entry (city, UTF-16BE). Type 2: `[0]>=0x80 ? ([0]-128)+f : -[0]-f`, `f=[1]/100.0` (`uteimport.java:48-75`).

#### querySupportWorldClockCount (`01 ED AA 02`)
Dir: app->watch. Source: `utefor/uteimport.java:153`. Framing: short.
Request: `01 ED AA 02`
Response: flag 0xAA02, `[5]` = maximum count.

### 5a.8 utegoto: JL passthrough

#### sendDataToJlDevice (no head)
Dir: app->watch. Source: `utefor/utegoto.java:69`. Null input returns 701.
Writes the given bytes verbatim, unframed, to characteristic `0000ae01-0000-1000-8000-00805f9b34fb` in service `0000ae00-...` via `utedo/uteif.java:235` -> `:651` (`uteif/uteif.java:9,24`), **not** the main command characteristic. It returns the current result (408 unless changed) without waiting. This class has no dispatcher entry and sets no latch. The chunking code at `utegoto.java:77` is unreachable: `f3090utenew` is never assigned [obs]. Payload is the Jieli protocol, outside this section.

### 5a.9 utelong: runtime log (head 0x01D1)

#### downloadRuntimeBetaLogFile (`01 D1 AA 04`)
Dir: app->watch. Source: `utefor/utelong.java:72`. Framing: short.
Request: `01 D1 AA 04`
Response: flag 0xAA04 with a **2-byte** sequence `seq=[4..5]` BE (`utelong.java:129`):

| seq | Layout |
|---|---|
| 0x0000 | `[6..9]` total:u32BE, data from `[10]` |
| 0xFDFD | end; `[6]` xor (read, unused); signals completion |
| other | data from `[6]` |

The first data packet resets the buffer; later ones append in arrival order. seq is not checked for order. The SDK saves the data as an uppercase hex text file, 320 chars per line, named `yyyyMMddHHmmss_<mac>_runtimeBetaLogFile.log`. Data format [unk]. The call waits on a single latch, signalled only at 0xFDFD.

#### (device) event report (`01 D1 AC 01`)
Dir: watch->app. Source: `utefor/utelong.java:115-126`.
Layout: `[4]=n`; n=1: `[5]` eventType; n=2: `[5]` eventType, `[6]` eventInfo; other n: both 0.
NotifyType: `DEVICE_EVENT_REPORT` 2571, payload LogFeedback. eventType 1 = READ; `LOG_EXP_*` 0 crash, 1 fatal error, 2 log, 3 event, 4 power; these apply to eventInfo [inf]. Vendor only logs it.

### 5a.10 utefinal: supported-message bit list (no packets)

No wire traffic; the 71 numbered fields are unused. `utefinal.java:135` defines an ordered list, and the watch's bitmap from getMessageConvention selects from it. Position p (1-based) ↔ bit p-1 of `value1`; `value1 = (b17<<16)|(b18<<8)|b19` of TLV AA01 (`utevoid.java:370`).

| Bit | Type | Bit | Type | Bit | Type | Bit | Type |
|---|---|---|---|---|---|---|---|
| 0 | 6 | 5 | 18 | 10 | 9 | 15 | 48 |
| 1 | 44 | 6 | 15 | 11 | 17 | 16 | 8 |
| 2 | 51 | 7 | 37 | 12 | 7 | 17 | 1 |
| 3 | 13 | 8 | 27 | 13 | 30 | 18 | 33 |
| 4 | 12 | 9 | 29 | 14 | 47 | | |

Bits 19-23 map to nothing. Positions 25-48 would use `PushMessageDisplay2`, which nothing sets [obs]. These list values go out as `Convention.messageType`, and they match neither table in 5a.11 cleanly, so which numbering they use is [unk].

### 5a.11 utevoid: message push and notification config (heads 0x01B0..0x01B3)

#### sendMessage (`01 B0 AB AB`)
Dir: app->watch. Source: `utefor/utevoid.java:348`, encoder `:249`. Framing: frag(0x01B0, 0xABAB).
Data: TLVs in this exact order, each `AB <id> <len:u8> value`; empty strings are omitted.

| Id | Field | Encoding | Present when |
|---|---|---|---|
| 01 | appName | UTF-16BE | non-empty |
| 02 | contact | UTF-16BE | non-empty |
| 03 | content | UTF-16BE, processed below | non-empty after filtering |
| 04 | id | 1 byte, `id % 255` | id≠-1 (default -1) |
| 05 | phoneNumber | UTF-16BE | non-empty |
| 06 | sourcePackage | UTF-16BE | non-empty |
| 07 | title | UTF-16BE, >244 bytes truncated as below | non-empty |
| 08 | type | 1 byte | type≠-1 (default -1) |
| 09 | vibrate | 1 byte 0/1 | always |

Content processing [obs `utevoid.java:260-277`]: the string goes through Gson JSON escaping (HTML escaping off) with the quotes removed, then string2unicode, then these hex replacements: `\n` and `\r` become U+000A; `\"` becomes `"`. By Gson's escaping rules [inf] other escapes stay literal: a backslash stays doubled, a tab stays as the two characters `\t`, and other control characters stay as `\uXXXX` text. A clone that wants the same result should send LF for newline and CR, and may simply send real text otherwise.
Truncation, content and title: if hex length > 488 (244 bytes = 122 UTF-16 units) keep the first 476 hex chars (119 units) and append `...` (`00 2E 00 2E 00 2E`), giving 244 bytes. Other strings are not truncated.
Response: ack FD, flag 0xABAB (`utevoid.java:330`).
Example, title Bob, content Hello, package com.x, type 7, vibrate:
`AB 03 0A 00 48 00 65 00 6C 00 6C 00 6F AB 06 0A 00 63 00 6F 00 6D 00 2E 00 78 AB 07 06 00 42 00 6F 00 62 AB 08 01 07 AB 09 01 01`

**Type numbering conflict.** The SDK defines `constants/MessageType` (below), while the vendor passes its own `appType` straight into AB08 (`UTEWatchManager.java:857-863`). The two disagree (vendor 1=QQ against SDK 1=incoming call; vendor 2=WeChat against SDK 2=SMS). Vendor app types come from `res/raw/notification_apps.json`:

| Type | App | Type | App | Type | App |
|---|---|---|---|---|---|
| 1 | QQ | 12 | LinkedIn | 19 | Gmail |
| 2 | WeChat | 13 | Instagram | 21 | Tumblr |
| 3 | SMS (`com/qcymall/earphonesetup/v3ui/mamager/QCYWatchManager.java:1341`) | 14 | Viber | 22 | Pinterest |
| 4 | other/custom (`SettingNotificationOtherActivity.java:80`; default in sendTextToBle) | 15 | KakaoTalk | 23 | YouTube |
| 5 | Facebook | 16 | VKontakte | 24 | Telegram |
| 6 | Twitter | 17 | Snapchat | 27 | Zalo |
| 7 | WhatsApp | | | 28 | Imo |
| 8 | Skype | | | | |
| 11 | Line | | | | |

Vendor type 0 is never sent as a message; it routes to notifyIncomingCall (`UTEWatchManager.java:850-855`). The vendor numbering is what ships on S7 traffic, so it is the safe choice [inf]; how the firmware treats SDK-numbered values is [unk]. Vendor TLVs used: 03 content, 06 package, 07 title, 08 type, 09=1.

`constants/MessageType` values: 1 incoming call, 2 SMS, 3 WeChat, 4 long sitting, 5 system affair, 6 affair alarm, 7 flight, 8 high rail, 9 fatigue, 10 weather, 11 QQ, 12 call hang up, 13 call answer, 14 missed call, 15 email, 16 mute incoming call, 17 find mobile app, 18 camera mode, 19 take picture, 20 scene intelligent expand, 21 intelligence flight, 22 rail, 23 tired, 24 weather, 25 hotel, 26 WhatsApp, 27 Facebook, 28 Twitter, 29 Messenger (facebook.orca), 30 Google Android, 31 Netflix, 32 Line, 33 Instagram, 34 Snapchat, 35 Nike+, 36 Strava, 37 Endomondo, 38 synergy disconnect, 39/40 menstruation begin/stop, 41/42 pregnancy begin/stop, 43 pregnancy enable, 44 air pressure warning, 45 Telegram, 46 Kakao, 47 health, 48 healthy living, 49 wear engine, 50 outgoing call, 51 calendar, 52 notepad, 53 Umetrip flight, 54 Yoyo, 55 Yoyo schedule, 56 Yoyo express, 57 Yoyo breath, 58 Yoyo stand, 59 Yoyo activity, 126 reject call, 127 unknown.

Text constants: encode 1 UCS2, 2 UTF8. Text type 0 unspecified, 1 content, 2 contact, 3 title, 4 app name, 5 yellow page, 6 phone mark, 7 phone.

#### getMessageConvention (`01 B1 AA AA`)
Dir: app->watch. Source: `utefor/utevoid.java:338`, parsers `:314`, `:360`. Framing: short.
Request: `01 B1 AA AA`
Response: fragmented, flag 0xAAAA; the idx/FD test needs length>5 (`utevoid.java:217`). On FD parse TLV(0,2,1):

| Type | Value |
|---|---|
| AA01 | at least 20 bytes; bytes 17..19 are the bitmap of 5a.10; other bytes [unk]; shorter crashes the SDK parser |
| AA02 | maxLength (packetValue) |
| AA03 | one text encoding (1 UCS2, 2 UTF8) |

The SDK then builds one `Convention` per supported type, all with the same TextConvention list: textType 4, 1, 3, each with that maxLength and encoding (`utevoid.java:323`, `:158-170`). The i=2/i=3 branches of `utedo(int,int,List)` are dead. maxLength is not applied by sendMessage [obs].

#### getSupportMessageType (`01 B3 AA AA`)
Dir: app->watch. Source: `utefor/utevoid.java:306`. Framing: short.
Request: `01 B3 AA AA`
Response: head 0x01B3, flag 0xAAAA, single packet, TLV(4,2,1) (`utevoid.java:389`, `:134`): type `AA01` with value 1 adds 2 to the list; type **`AB02`** with value 1 adds 1. The AB02 is 43778 in the code; AA02 may have been meant [inf]. Meaning of the 1/2 result [unk].

#### setNotificationConfig (`01 B2 AB AB`)
Dir: app->watch. Source: `utefor/utevoid.java:99`. Framing: frag(0x01B2, 0xABAB).
Data: `AB 01 01 <incomingEnable> AB 02 01 <notificationEnable>`
Response: ack FD on head 0x01B2, flag 0xABAB (`utevoid.java:423`).

#### setCallRemindEnable (`01 B2 AB 01`)
Dir: app->watch. Source: `utefor/utevoid.java:126`. Framing: short.
Request: `01 B2 AB 01 01 <0|1>`
Response: flag 0xAB01. A flag 0xAB02 on this head also sets success and signals the generic latch (`utevoid.java:413`); no SDK request produces it [obs].

#### deleteMessage (`01 B2 AB 05`)
Dir: app->watch. Source: `utefor/utevoid.java:91`. Framing: short.
Request: `01 B2 AB 05 01 <id:u8>`; id matches sendMessage TLV 04 [inf].
Response: flag 0xAB05.

### 5a.12 uteif: calls, contacts, SMS reply, SOS (head 0x01C0)

Handler: `utefor/uteif.java:268`.

#### notifyIncomingCall (`01 C0 AB AB`)
Dir: app->watch. Source: `utefor/uteif.java:476`, encoder `:381`. Framing: frag(0x01C0, 0xABAB).
Data: `AB 01 <n> <str UTF-16BE>`, then `AB 02 <n> <str2 UTF-16BE>`; each omitted when empty. Both empty returns 701 and sends nothing. Vendor: str = display text, str2 = number (`UTEWatchManager.java:855`).
Response: ack FD, flag 0xABAB.
Example Bob/123: `AB 01 06 00 42 00 6F 00 62 AB 02 06 00 31 00 32 00 33`.

#### notifyMissedCall (`01 C0 AB AB`)
Dir: app->watch. Source: `utefor/uteif.java:476`, facade `uteif/utefor.java:601`. Framing: frag(0x01C0, 0xABAB).
Data: `AB 03 <n> str`, `AB 04 <n> str2`. Response as above.

#### notifyOutgoingCall (no wire traffic)
Source: `utefor/uteif.java:477`. mode 2 returns 100000 immediately. TLVs AB05/AB06 in the encoder are unreachable through the public API [obs].

#### notifyAnswerCall / notifyHangup (`01 C0 AB 05`)
Dir: app->watch. Source: `utefor/uteif.java:152`; facade `uteif/utefor.java:701`, `:713`. Framing: short.
Request: answer `01 C0 AB 05 01 01`; hangup `01 C0 AB 05 01 00`.
Response: flag 0xAB05.

#### setSmsReplyEnable (`01 C0 AB 09`)
Dir: app->watch. Source: `utefor/uteif.java:209`. Framing: short.
Request: `01 C0 AB 09 01 <0|1>`
Response: flag 0xAB09.

#### syncContactsInfoToDevice (`01 C0 AB 06` + `01 C0 AB 07`)
Dir: app->watch. Source: `utefor/uteif.java:172`, encoder `:228`, sender `:532`. Empty result returns 701.
Handshake:
1. Send short `01 C0 AB 06 01 00` (`:423`).
2. The watch replies flag 0xAB06; `[5]` selects the next step (`:302-309`; state machine verified in fallback): 1 = start at segment 0, 2 = next segment, 3 = resend current segment, other = nothing.
3. Each segment goes as frag(0x01C0, 0xAB07) with data `<segLen:u16BE> records`.
4. Repeat from step 2. When the index passes the last segment the SDK sends nothing further; there is no end marker [obs].

Record: `<p:u8> <phone UTF-16BE> <n:u8> <name UTF-16BE>`.
- Phone cut to 20 chars, name to 40 chars. Contacts with empty phone are skipped.
- Empty name: the **phone** is written again as the name [obs `:243-249`].
- A segment closes at ≥1800 hex chars (900 bytes), or on the last list item. If that last item has an empty phone, the partial segment is dropped [obs].

Watch packets with flag 0xAB07 only advance a progress counter (no gating; `:311-313`). The result of the call is decided by the first 0xAB06.
Example Bob/123: `00 0E 06 00 31 00 32 00 33 06 00 42 00 6F 00 62`.

#### syncSmsReplyContent (`01 C0 AB 0A`)
Dir: app->watch. Source: `utefor/uteif.java:190`, encoder `:495`, sender `:431`. Framing: frag(0x01C0, 0xAB0A) per segment. Empty result returns 701.
Data per segment: `<segLen:u16BE>` then per reply `<n:u8> <text UTF-16BE>`; text cut to 122 chars; empty entries skipped; a segment closes at ≥1492 hex chars (746 bytes) or the last item.
Response: ack FD on flag 0xAB0A sends the next segment (`:329-336`). After the last, success is local.
Example "OK": `00 05 04 00 4F 00 4B`.

#### syncSosCallInfo (`01 C0 AB 08`)
Dir: app->watch. Source: `utefor/uteif.java:546`, encoder `:449`. Framing: frag(0x01C0, 0xAB08).
Data: `<len:u16BE>` plus records in the contact format above (same 20/40 limits, same name fallback). Empty list sends `00 00`. A non-empty list with only blank phones throws in the SDK (null array).
Response: ack FD on flag 0xAB08.

#### Device-initiated packets on 0x01C0
Source: `utefor/uteif.java:274-295`, `:340-362`.

| Packet | Layout | NotifyType | Payload |
|---|---|---|---|
| `01 C0 AC 01` | `[4]=n`, n bytes UTF-16BE from `[5]` | INCOMING_CALL_REJECT 1026 | RejectMessage.number only |
| `01 C0 AC 02` | `[4]=n`, n bytes UTF-16BE from `[5]` | INCOMING_CALL_REJECT 1026 | RejectMessage.content only |
| `01 C0 AC 03` | `[5]` | INCOMING_CALL_OPERATION 1025 | HangupOperation: 1 hang up, 2 mute |
| `01 C0 AC AC` | fragmented; on FD TLV(0,2,1): AC01 number, AC02 message, UTF-16BE | INCOMING_CALL_REJECT 1026 | RejectMessage with both fields |

Vendor: type 1 triggers phone hang-up; 1026 sends the SMS reply (`UTEWatchManager.java:528-545`).

### 5a.13 utedo: alarms (head 0x01C7)

#### setAlarmList (`01 C7 AB AB`)
Dir: app->watch. Source: `utefor/utedo.java:217`, encoder `:162`. Framing: frag(0x01C7, 0xABAB).
Data: **always exactly 5 slots**, index 1 to 5 in that order. Each slot is 5 TLVs, each value prefixed by the slot index:

| TLV | Layout | Notes |
|---|---|---|
| AB01 | `AB 01 02 <i> <i>` | index, repeated |
| AB02 | `AB 02 02 <i> <cycle>` | weekday bitmask |
| AB03 | `AB 03 02 <i> <0|1>` | enable |
| AB04 | `AB 04 03 <i> <hour> <minute>` | |
| AB05 | `AB 05 <n+1> <i> <name UTF-16BE, n bytes>` | no name: `AB 05 01 <i>` |

A slot with no matching alarm, or a null/empty list, is sent as cycle=0, disable, 00:00, no name. An alarm whose index is outside 1..5 is silently dropped [obs]. First match wins for duplicate indices.
Cycle (`constants/WeekCycle`): bit0 Sun=1, Mon=2, Tue=4, Wed=8, Thu=16, Fri=32, Sat=64; ONCE=0, WORKDAY=62, EVERYDAY=127. `setCycleList` sums the list (`bean/Alarm`).
Response: ack FD, flag 0xABAB (`utedo.java:238`).
Example slot 1, Mon-Fri 07:30 enabled, no name (25 bytes):
`AB 01 02 01 01 AB 02 02 01 3E AB 03 02 01 01 AB 04 03 01 07 1E AB 05 01 01`
Named slot 2 "Up", TLV 05 only: `AB 05 05 02 00 55 00 70`.

#### getAlarmList (`01 C7 AA AA`)
Dir: app->watch. Source: `utefor/utedo.java:110`, parser `:120`, `:80`. Framing: short.
Request: `01 C7 AA AA`
Response: fragmented, flag 0xAAAA; on FD the buffer is a sequence of alarm records:
1. Header `fn`: 1 byte if first byte <0x80, else 2 bytes **little-endian** `b0 | b1<<8` [obs].
2. For each of bits 0..4 of fn that is set, one TLV `AA 0n <len> value`; record length is computed from those len bytes alone. Bits 5+ are not counted. The fn bit↔TLV pairing is [inf] from the SDK's count.
3. Record TLVs, TLV(header,2,1):

| Type | Field |
|---|---|
| AA01 | index |
| AA02 | cycle |
| AA03 | enable (`==1`) |
| AA04 | `[0]` hour, `[1]` minute |
| AA05 | name UTF-16BE |

Unlike the set format, the parser has no slot-index prefix on values, so the response carries none [inf].

### 5a.14 utewhile: weather (head 0x01E0)

Handler: `utefor/utewhile.java:184`.

#### setTemperatureUnit (`01 E0 AB 02`)
Dir: app->watch. Source: `utefor/utewhile.java:93`. Framing: short.
Request: `01 E0 AB 02 01 <unit>`; 0 Celsius, 1 Fahrenheit [inf from TodayWeatherConfig, vendor].
Response: flag 0xAB02. Vendor sends it before setTodayWeather.

#### setAtmospherePressure (`01 E0 AB 01`)
Dir: app->watch. Source: `utefor/utewhile.java:101`. Framing: short.
Request: `01 E0 AB 01 05 <pressure:u16BE> <unit:u8> <decimal:u16BE>`; unit 1 = mb. `infoFiled` is not sent. Decimal scale [unk].
Response: flag 0xAB01.

#### setWeatherErrorInfo / setWeatherErrorInfoOld (`01 E0 AB 03`)
Dir: app->watch. Source: `utefor/utewhile.java:172`. Framing: short.
Request: `01 E0 AB 03 01 <type>`; 0 network, 1 position, 2 switch off.
Response: flag 0xAB03.

#### getFutureWeatherSupport (`01 E0 AA 01`)
Dir: app->watch. Source: `utefor/utewhile.java:84`. Framing: short.
Request: `01 E0 AA 01`
Response: flag 0xAA01, `[4]=n`: n=0 -> list [0]; n=1 -> `[5]`; n=2 -> `[5],[6]`; n>2 -> empty list (`utewhile.java:191-214`). Meaning of values [unk].

#### setFutureWeatherCapability (no wire traffic)
Source: `utefor/utewhile.java:180`. Stub returning 100000.

#### setTodayWeather (`01 E0 AB AB`)
Dir: app->watch. Source: `utefor/utewhile.java:302`, encoder `:274`. Framing: frag(0x01E0, 0xABAB).
Data: TLVs `AB <id> <len> value`, all present, in this order:

| Id | Len | Field | Encoding |
|---|---|---|---|
| 02 | 1 | unit | 0 C, 1 F |
| 04 | 2 | aqi | u16BE |
| 05 | n | cityName | UTF-16BE; empty is `AB 05 00` |
| 06 | 2 | currentTemperature | int16BE |
| 07 | 2 | highest | int16BE |
| 08 | 2 | lowest | int16BE |
| 09 | 1 | phenomenon | weather code |
| 0A | 1 | pm25 | u8; values above 255 corrupt the stream |
| 0B | 4 | publishTime | Unix seconds BE (vendor, obsTime/1000) |
| 0C | 2 | direction, level | 2 × u8 |
| 0F | 2 | hum, uv | 2 × u8 |

`publishSource` is not sent. There is no id 01 or 03.
Wind direction: 0 none, 1 NE, 2 E, 3 SE, 4 S, 5 SW, 6 W, 7 NW, 8 N, 9 whirlwind. Wind level: 0 breeze, 1 force 3-4, 2 4-5, 3 5-6, 4 6-7, 5 7-8, 6 8-9, 7 9-10, 8 10-11, 9 11-12.
Vendor leaves direction, level and uv at 0; defaults pm25=5, aqi=200, hum=50.
Example: C, aqi 42, Dhaka, 32/35/-5, code 1, pm25 12, wind 1/2, hum 50, uv 5:
`AB 02 01 00 AB 04 02 00 2A AB 05 0A 00 44 00 68 00 61 00 6B 00 61 AB 06 02 00 20 AB 07 02 00 23 AB 08 02 FF FB AB 09 01 01 AB 0A 01 0C AB 0B 04 65 53 F1 00 AB 0C 02 01 02 AB 0F 02 32 05`

#### setFutureWeather (`01 E0 AB AB`)
Dir: app->watch. Source: `utefor/utewhile.java:112`. Framing: frag(0x01E0, 0xABAB).
Data, in this order:
1. `AB 0B 04 <updateTime:u32BE>`.
2. For each hour: `AB 0D 0D` then inner `01 04 <timestamp:u32BE> 02 01 <phenomenon> 03 02 <temperature:int16BE>` (13 bytes).
3. For each day: `AB 0E 32` then inner, 50 bytes:

| Inner | Field | Encoding |
|---|---|---|
| `01 02` | highest | int16BE |
| `02 02` | lowest | int16BE |
| `03 01` | moonPhase | 1 new, 2 waxing crescent, 3 first, 4 waxing gibbous, 5 full, 6 "warning" (waning) gibbous, 7 last, 8 "warning" (waning) crescent |
| `04 04` | moonRiseTime | u32BE |
| `05 04` | moonSetTime | u32BE |
| `06 01` | phenomenon | weather code |
| `07 04` | sunriseTime | u32BE |
| `08 04` | sunsetTime | u32BE |
| `09 04` | timestamp | u32BE |
| `0A 01` | hum | u8 |
| `0B 01` | uv | u8 |

Vendor: 24 hour entries for hours 0-23 today, all using the current temperature and code; 6 days with timestamp `now + i*86400`, phenomenon, highest, lowest and the rest 0 (`ute2/UTE2WatchUtils.java` setFutureWeather).
Example start, one hour entry: `AB 0B 04 65 53 F1 00 AB 0D 0D 01 04 65 53 F1 00 02 01 01 03 02 FF FB`.

**Ack routing for both weather pushes** (`utewhile.java:234-254`). On flag 0xABAB:
- Non-FD packet with `[4]>0`: sets isToday=false.
- Non-FD packet with `[4]==0`: sets isToday=true.
- FD: success; signals the "future" latch if isToday is false, otherwise the "today" latch.

isToday starts true. So the SDK expects per-chunk acks from the watch [inf]: a future push must see an acked idx>0, and a today push must not, or the SDK reports a timeout even though the data arrived [inf]. A clone can just wait for the FD ack of the one outstanding push.
Flag 0xAB0F: sets success and signals the generic latch (`:230`). No SDK request corresponds to it.

**Weather codes.** Vendor mapping from QWeather icon codes (`ute2/UTE2WatchUtils.java:32`). The code labels are [inf] from the QWeather meaning; the numbers are [obs].

| Code | QWeather icon | Code | QWeather icon | Code | QWeather icon |
|---|---|---|---|---|---|
| 0 | 100, 150 clear | 12 | 312 | 22 | 315 |
| 1 | 101-103, 151-153 cloudy | 13 | 457 | 23 | 316 |
| 2 | 104 overcast | 14 | 400 light snow | 24 | 317 |
| 3 | 300, 301, 350, 351 shower | 15 | 401 | 25 | 318 |
| 4 | 302, 303 thunder | 16 | 402 | 26 | 408 |
| 5 | 304 hail | 17 | 403 | 27 | 409 |
| 7 | 305 light rain | 18 | 501 fog | 28 | 410 |
| 8 | 306 | 19 | 313 freezing rain | 29 | 504 dust |
| 9 | 307 | 20 | 507, 508 sandstorm | 30 | 503 sand |
| 10 | 310 | 21 | 314 | 53 | 502 haze |
| 11 | 311 | | | 99 | anything else |

Code 6 is unused. Code 31 appears in the mapping but is unreachable.

#### Device-initiated packets on 0x01E0
Source: `utefor/utewhile.java:256-267`. Bytes after the flag are not read; the bean fields stay empty.

| Packet | NotifyType | Expected reply |
|---|---|---|
| `01 E0 AC 01` | ATMOS_PRESSURE_REQUIRED 3843 | setAtmospherePressure [inf] |
| `01 E0 AC 02` | WEATHER_DATA_REQUIRED 3844 | vendor refetches weather and pushes it (`UTEWatchManager.java:599-601`) |

### 5a.15 utecatch: music (head 0x01E2)

Handler: `utefor/utecatch.java:126`.

#### setMusicAppPlayInfo (`01 E2 AB AB`)
Dir: app->watch. Source: `utefor/utecatch.java:202`, encoder `:174`. Framing: frag(0x01E2, 0xABAB).
Data (`MusicAppPlayInfo`), in order:

| TLV | Field | Encoding | Present |
|---|---|---|---|
| `AB 01 <n>` | singerName | UTF-16BE | non-empty |
| `AB 02 <n>` | songName | UTF-16BE | non-empty |
| `AB 03 01` | playState | 1 stop, 2 pause, 3 playing | always |
| `AB 04 01` | maxVolume | u8 | always |
| `AB 05 01` | currentVolume | u8 | always |

Vendor uses state 3/2 and Android stream volume values (`UTEWatchManager.java:978-1017`).
Response: ack FD, flag 0xABAB.

#### setMusicAppStatus (`01 E2 AB 06`)
Dir: app->watch. Source: `utefor/utecatch.java:77` (mapping verified in fallback). Framing: short.
Request: `01 E2 AB 06 01 <code>`; argument 136001 (permission denied) -> 2; 136002 (no music playing) -> 3; 100000 or anything else -> 1.
Response: flag 0xAB06.

#### setResponseMusicControl (`01 E2 AB 07`)
Dir: app->watch. Source: `utefor/utecatch.java:195`. Framing: short. Fixed bytes.
Request: `01 E2 AB 07 01 01`
Response: flag 0xAB07. The result code is not reset to 408 first, so the SDK can report a stale value [obs].

#### Device-initiated packets on 0x01E2
Source: `utefor/utecatch.java:149-167`, TLV parser `:95` (verified in fallback).

| Packet | Layout | NotifyType | Payload |
|---|---|---|---|
| `01 E2 AC 01` | `[4]=n`; n=1: `[5]` control; n=2: `[5]` control, `[6]` volume; other n: both 0 | MUSIC_DEVICE_CONTROL 9475 | control below |
| `01 E2 AC 03` | `[5]` | MUSIC_APP_STATUS 9473 | status value; meaning [unk], vendor treats it as "send music info" |
| `01 E2 AC AC` | single packet, TLV(4,2,1): type AC01 len 1/2 as AC01 above; type AC03 value | one Notify per TLV, as above | |

Control: 1 play, 2 pause, 3 previous, 4 next, 5 volume up, 6 volume down, 100 CONTROL_VOLUME_NO.
Vendor reply flow: AC01 -> `01 E2 AB 07 01 01`, then the action, and for volume a setMusicAppPlayInfo. AC03 -> `01 E2 AB 06 01 01`, then setMusicAppPlayInfo (`UTEWatchManager.java:695-733`).

### 5a.16 utethis: menstrual cycle (head 0x01E6)

Handler: `utefor/utethis.java:124`.

#### setMenstrualNotifyAbility (`01 E6 AB 01`)
Dir: app->watch. Source: `utefor/utethis.java:110`. Framing: short.
Request: `01 E6 AB 01 <3n:u8>` then n triples `<ability> 01 <0|1>`.
Ability (`bean/MenstrualNotify`): 1 activation switch, 2 on menstrual start, 4 on menstrual end, 8 on fertile start, 16 on fertile end. An empty list throws in the SDK (null array).
Vendor sends abilities 1 and 2 (`UTEWatchManager.java:1799-1800`).
Response: flag 0xAB01.

#### setAppMenstrualModifyTime (`01 E6 AB 02`)
Dir: app->watch. Source: `utefor/utethis.java:182`. Framing: short.
Request: `01 E6 AB 02 04 <t:u32BE>`
Response: flag 0xAB02. Reply to AC01 below [inf].

#### setMenstrualCycleData (`01 E6 AB 03`)
Dir: app->watch. Source: `utefor/utethis.java:95`, encoder `:196`. Framing: frag(0x01E6, **0xAB03**).
Data: header 8 bytes, then 18 bytes per record:

| Offset | Field | Size |
|---|---|---|
| 0 | historyCycleSize | 1 |
| 1 | futureCycleSize | 1 |
| 2 | modifyTime | 4 BE |
| 6 | manualMenstrualDays | 1 |
| 7 | manualCycleDays | 1 |
| Record +0 | menstrualStartTime | 4 BE |
| +4 | menstrualEndTime | 4 BE |
| +8 | easyToPregnantStartTime | 4 BE |
| +12 | easyToPregnantEndTime | 4 BE |
| +16 | cycleDays | 1 |
| +17 | isManual | 1 (0/1) |

No record count field exists; history+future presumably equals it [inf].
Vendor: sizes 1/1, one record; times are Unix seconds of local midnight of the `yyyyMMdd` start date; end = start + (days-1)×86400; fertile end = fertile start + N×86400 (`UTEWatchManager.java:1770-1796`).
Response: ack FD on flag 0xAB03.
Example: `01 01 65 53 F1 00 05 1C 65 53 F1 00 65 53 F1 00 65 53 F1 00 65 53 F1 00 1C 01`.

#### notifyDeviceUpdateMenstrualDataBle (`01 E6 AB 04`)
Dir: app->watch. Source: `utefor/utethis.java:79`. Framing: short.
Request: `01 E6 AB 04 01 <v>`; meaning of v [unk].
Response: flag 0xAB04.

#### setAppMenstrualCapability (`01 E6 AB 05`)
Dir: app->watch. Source: `utefor/utethis.java:87`. Framing: short.
Request: `01 E6 AB 05 01 <capability>`; 1 query, 2 update.
Response: flag 0xAB05.

#### Device-initiated packets on 0x01E6
Source: `utefor/utethis.java:128-144`.

| Packet | Layout | NotifyType | Expected reply |
|---|---|---|---|
| `01 E6 AC 01` | nothing read | GET_APP_MENSTRUAL_MODIFY_TIME 12802 | setAppMenstrualModifyTime [inf] |
| `01 E6 AC 02` | `[4]=n`; n=1: `[5]` history size; n=2: `[5]` history, `[6]` future | GET_MENSTRUAL_CYCLE_DATA 12803 | setMenstrualCycleData with those sizes [inf] |

The vendor switch in `UTEWatchManager.java` has no case for these two [obs: not in the 476-740 notify switch].

### 5a.17 Device-initiated index

| Head+flag | Notify | Value | Fragmented |
|---|---|---|---|
| 01A2 AC01 | ELECTRONIC_CARD_ACTIVATION | 6659 | no |
| 01A4 AC01 | DEVICE_BATTERY_REPORT | 264 | no |
| 01A5 AC01 | CAMERA_CONTROL | 297 | no |
| 01A5 AC02 | FIND_MY_PHONE | 2817 | no |
| 01A5 AC03 | CHECK_APP_PERMISSION | 312 | no |
| 01A5 AC04 | SCREEN_AUTO_LIGHT | 323 | no |
| 01A5 AC05 | FIND_WEAR_STATE | 325 | no |
| 01A5 AC06 | TIME_FOLLOWS_APP_SWITCH | 605 | no |
| 01A5 AC07 | LANGUAGE_FOLLOWS_APP_SWITCH | 606 | no |
| 01A5 AC08 | DEVICE_SET_LANGUAGE_NOTIFY | 612 | no |
| 01A5 AC09 | DEVICE_SCREEN_ON_DURATION_NOTIFY | 613 | no |
| 01C0 AC01, AC02, ACAC | INCOMING_CALL_REJECT | 1026 | ACAC only |
| 01C0 AC03 | INCOMING_CALL_OPERATION | 1025 | no |
| 01D1 AC01 | DEVICE_EVENT_REPORT | 2571 | no |
| 01E0 AC01 | ATMOS_PRESSURE_REQUIRED | 3843 | no |
| 01E0 AC02 | WEATHER_DATA_REQUIRED | 3844 | no |
| 01E2 AC01, ACAC(AC01) | MUSIC_DEVICE_CONTROL | 9475 | no |
| 01E2 AC03, ACAC(AC03) | MUSIC_APP_STATUS | 9473 | no |
| 01E6 AC01 | GET_APP_MENSTRUAL_MODIFY_TIME | 12802 | no |
| 01E6 AC02 | GET_MENSTRUAL_CYCLE_DATA | 12803 | no |
| 01EA AC01 | DO_NOT_DISTURB_NOTIFY | 627 | no |
| 01EE AC01 | MOTION_SENSING_GAME_NOTIFY | 608 | yes |

### 5a.18 Unknowns

- [unk] Ack payload beyond the flag for all set commands.
- [unk] Whether the firmware interprets AB08 by vendor appType numbers or `constants/MessageType`; other bytes of the AA01 convention TLV.
- [unk] Meaning of getSupportMessageType results (1/2), including whether the AB02 type is intentional.
- [unk] Battery fields otherPercents and the three time fields' units.
- [unk] deviceVersionType text; resetFactory values other than 0; setWeightUnit values.
- [unk] getFutureWeatherSupport values; atmosphere decimal scale.
- [unk] 0x01E2 AC03 status byte meaning; notifyDeviceUpdateMenstrualDataBle argument.
- [unk] queryJlLanguageSizeMax units; motion game units; runtime log data format.

## 5b. Health configuration and events (head `01 E1`)

Handler: `utefor/utechar.java`, entry `utefor(byte[])` at `utefor/utechar.java:539`, routed by case 481 in `utedo/utebyte.java`. Public names resolve through `utedo/utefor.java` and `uteif/utefor.java`.
Checked against jadx fallback output: the dispatch table of `utefor(byte[])`, plus `utedo(byte[])`, `uteint(byte[])` and `utedo(long)` in full. All agree with the Java rendering. [obs]

### Common rules

| Rule | Detail | Tag |
|---|---|---|
| Feature gating | No `DeviceModeJX.isHasFunction_*` or function-list check exists in this class or its one-line public wrappers. | [obs] |
| Flag decode | `flag = (b[2]<<8 \| b[3])`; unlisted flags are dropped silently (`utefor/utechar.java:546`, no default action at `:850`). | [obs] |
| Set acknowledgement | For AB01-04, 07, 09, 0A, 0C, 0E-11 only head and flag are read. Any such packet = success (100000). No status byte is read, so a device-side rejection cannot be seen. Layout after byte 3 is [unk]. | [obs] |
| Timeout | Result stays 408 if the latch expires: wait = `max(pending,0)+1+2` seconds, so minimum 3 s (`com/yc/nadalsdk/utils/open/CountDownLatchUtil.java`, `myWait(List)`). Not extended by incoming packets. | [obs] |
| Integers | All multi-byte fields here are big-endian (from shift patterns). | [obs] |
| Time fields | u32 Unix seconds: vendor passes `System.currentTimeMillis()/1000` based values (`com/qcymall/earphonesetup/v3ui/mamager/watchmodel/ute2/UTE2DataTool.java:842`) and the SDK does `value*1000` into `Date` (`utefor/utechar.java:390`). Java reads them as signed int. | [obs] |
| Interval units | Minutes. [obs] for stress blocks (`utefor/utechar.java:465`); [inf] for AB0B/AB0C/AB0D/AB0F/AB11, from UI options in `com/qcymall/earphonesetup/v3ui/activity/SettingSecondActivity.java:180,223` displayed with minute/hour strings. | mixed |
| Device-initiated packets | The handler writes nothing back for any `AC` packet: no ACK from this class. | [obs] |
| LZ4 | Not used anywhere in this class (no reference in the bytecode rendering). `utenew/utenew.java` is called only by `utefor/utethrow.java:551,633`, outside this scope. Stress data is uncompressed. | [obs] |

**Value-reader `utenew(byte[])`** (`utefor/utechar.java:1039`), used by every "generic value" response below. `b[4]` = L. [obs]

| L | Result |
|---|---|
| packet <5 bytes, or L=0 | 0 |
| 1 | `b[5]` |
| 2 | `b[5..6]` u16 BE |
| 3 | `b[5..7]` u24 BE |
| >=4 | `b[5..8]` 32-bit BE (L not otherwise used; signed in Java) |

**Interval/value encoding bug in `%02X`-built payloads** (ABAB composites and AB08). Values are rendered with `String.format("%02X", v)`, then `GBUtils.hexStringToBytes` (`com/yc/nadalsdk/utils/open/GBUtils.java:285`) converts `length/2` pairs and drops a trailing odd nibble. [obs]
- Value > 255 in an ABAB composite: the last hex digit is lost. 360 (`0x168`) goes out as `0x16` = 22; 480 (`0x1E0`) goes out as `0x1E` = 30. The vendor settings UI lists both (`SettingSecondActivity.java:223`), so choosing them would send those wrong values for stress. [inf] The composite is the only stress-interval setter, so stress interval is limited to 1..255 on the wire. [obs]
- Value > 255 or negative in AB08: every following nibble shifts and the whole TLV is corrupted. Your app must send u8 values only. [obs]

---

### Heart rate switches

#### setAutoHeartRate (`01 E1 AB 01`)
Dir: app->watch. Source: `utefor/utechar.java:922`; public `utedo/utefor.java:664`.
Request, short: `01 E1 AB 01 01 <enable:u8>`. enable 1=on, 0=off.
Response: `01 E1 AB 01 ...`, any packet = success (`utefor/utechar.java:694`).
Note: not called by `UTEWatchManager`; the vendor uses AB02 for its heart-rate toggle. Difference between AB01 and AB02 on the device is [unk].

#### setContinuousHeartRate (`01 E1 AB 02`)
Dir: app->watch. Source: `utefor/utechar.java:1071`; public `utedo/utefor.java:739`.
Request, short: `01 E1 AB 02 01 <enable:u8>`.
Response: `01 E1 AB 02 ...`, any packet = success (`utefor/utechar.java:699`).
Note: vendor `setWatch24HourRate` calls this (`.../watchmodel/UTEWatchManager.java:1027`).

#### queryContinuousHeartRate (`01 E1 AA 10`)
Dir: app->watch. Source: `utefor/utechar.java:870`; public `utedo/utefor.java:484`.
Request, short: `01 E1 AA 10`.
Response: `01 E1 AA 10 <b4> <enable:u8>`. `enable = b[5]==1`, read only if length >=6, else false. b4 is not read ([inf] L=1). Any packet = success (`utefor/utechar.java:634`).

#### setHeartRateInterval (`01 E1 AB AB`, sub AB02+AB0B; fallback `01 E1 AB 02`)
Dir: app->watch. Source: `utefor/utechar.java:268`; public `utedo/utefor.java:814`. Bean `HeartRateIntervalConfig{enable, interval}`.

| Condition | Wire |
|---|---|
| `interval <= 0` | Sends only setContinuousHeartRate (AB02), short. |
| `interval > 0` | Fragmented(head=0x01E1, flag=0xABAB), data = `AB 02 01 <enable:u8> AB 0B 01 <interval:u8>` |

The composite body is a sequence of `<flag:2><len:1><value>` sub-commands, which is the same shape as the short sets without the head. [inf] Note the enable used is AB02 (continuous), not AB01. AB0B exists only inside this composite: no short send, and no AB0B ack handled.
Response: `01 E1 AB AB FD ...`. Satisfied only when `b[4]==0xFD`; other ABAB packets are ignored; bytes after b4 are not read (`utefor/utechar.java:859`).
Example, enable, 60 min, one chunk:
```
01 E1 AB AB 00 AB 02 01 01 AB 0B 01 3C
01 E1 AB AB FD D4
```

#### queryHeartRateInterval (`01 E1 AA 0B`)
Dir: app->watch. Source: `utefor/utechar.java:1090`; public `utedo/utefor.java:514`.
Request, short: `01 E1 AA 0B`.
Response: `01 E1 AA 0B <L> <value>`, generic value-reader, returned as Integer. Any packet = success (`utefor/utechar.java:604`).

### Heart rate zones and rest heart rate

#### setHeartRateZone (`01 E1 AB 08`)
Dir: app->watch. Source: `utefor/utechar.java:887`, body builder `:423`; public `utedo/utefor.java:819`. Bean `HeartRateZonConfig`.
Request: fragmented(head=0x01E1, flag=0xAB08), data = `<total:u8> <TLVs>`. `total` = TLV byte count, 0x30 (48), not counting itself; data is 49 bytes. Each TLV is `<tag:u8> 01 <value:u8>`, always all 16, in this order:

| Tag | Bean getter sent | Meaning |
|---|---|---|
| 01 | warmUpRate | Warm-up zone. [inf] |
| 02 | fatBurnRate | Fat-burn zone. [inf] |
| 03 | aerobicRate | Aerobic zone. [inf] |
| 04 | **anaerobicAdvance** | Vendor bug, likely: field `anaerobicRate` is never sent, and tag 04 repeats the value of tag 10 (`utefor/utechar.java:428`). [obs] Tag 04 probably means anaerobic rate. [inf] |
| 05 | lowerLimitRate | Lower limit. [inf] |
| 06 | upperLimitRate | Upper limit. [inf] |
| 07 | rateWarnSwitch | 1=on, 0=off. |
| 08 | rateWarnMaxRate | Warning threshold. [inf] |
| 09 | heartRateType | 0=`TYPE_MAX`, 1=`TYPE_RESERVE`. |
| 0A | maxHeartRate | bpm. [inf] |
| 0B | restHeartRate | bpm. [inf] |
| 0C | aerobicBase | [inf] zone boundary |
| 0D | aerobicAdvance | [inf] zone boundary |
| 0E | lacticAcid | [inf] zone boundary |
| 0F | anaerobicBase | [inf] zone boundary |
| 10 | anaerobicAdvance | [inf] zone boundary |

Units (bpm vs percent) of tags 01-06 and 0C-10 are [unk]. Device-side range checks [unk]. Each value must be 0..255 (see `%02X` note).
Response: `01 E1 AB 08 FD <crc:u8>`. Only `b[4]==0xFD` satisfies; `b[5]` is logged, not compared (`utefor/utechar.java:721`).
Example data (values illustrative), with XOR for one chunk:
```
01 E1 AB 08 00 30 01 01 32 02 01 3C 03 01 46 04 01 5A 05 01 64 06 01 B4 07 01 01 08 01 BE 09 01 00 0A 01 BE 0B 01 3C 0C 01 6E 0D 01 82 0E 01 8C 0F 01 96 10 01 5A
01 E1 AB 08 FD 30
```
No query for zones exists in this class. [obs]

#### setRestHeartRateMeasureType(int) (`01 E1 AB 09`)
Dir: app->watch. Source: `utefor/utechar.java:879`; public `utedo/utefor.java:914`.
Request, short: `01 E1 AB 09 01 <type:u8>`. Enum values [unk]: no constants or vendor caller found.
Response: `01 E1 AB 09 ...`, any packet = success (`utefor/utechar.java:730`).

#### setRestHeartRateMeasureType(int,int) (`01 E1 AB 0A`)
Dir: app->watch. Source: `utefor/utechar.java:230`; public `utedo/utefor.java:919`.
Request, short: `01 E1 AB 0A 01 <type:u8>`. **The second int is discarded** by the SDK. [obs] Meaning of AB0A vs AB09 is [unk].
Response: `01 E1 AB 0A ...`, any packet = success (`utefor/utechar.java:735`).

### High and low heart rate reminders

#### setHighestRemind (`01 E1 AB 03`)
Dir: app->watch. Source: `utefor/utechar.java:282`; public `utedo/utefor.java:824`. Bean `RemindConfig{enable, warningLimit}`.
Request, short: `01 E1 AB 03 02 <enable:u8> <limit:u8>`. limit in bpm [inf]; vendor default 160 (`UTEWatchManager.java:1827`). Example `01 E1 AB 03 02 01 A0`.
Response: `01 E1 AB 03 ...`, any packet = success (`utefor/utechar.java:704`).

#### setLowestRemind (`01 E1 AB 04`)
Dir: app->watch. Source: `utefor/utechar.java:900`; public `utedo/utefor.java:859`.
Request, short: `01 E1 AB 04 02 <enable:u8> <limit:u8>`. Vendor default 60 (`UTEWatchManager.java:1829`).
Response: `01 E1 AB 04 ...`, any packet = success (`utefor/utechar.java:709`).

#### queryHeartRateHighestRemind (`01 E1 AA 15`)
Dir: app->watch. Source: `utefor/utechar.java:1030`; public `utedo/utefor.java:509`.
Request, short: `01 E1 AA 15`.
Response: `01 E1 AA 15 <b4> <enable:u8> <limit:u8>`. Read only if length >=7, else default false/0. `enable = b[5]==1`, `limit = b[6]`. b4 not read ([inf] L=2). Any packet = success (`utefor/utechar.java:674`).

#### queryHeartRateLowestRemind (`01 E1 AA 16`)
Dir: app->watch. Source: `utefor/utechar.java:1107`; public `utedo/utefor.java:519`.
Request, short: `01 E1 AA 16`.
Response: same layout as AA15 (`utefor/utechar.java:683`).

### Blood oxygen (SpO2)

The switch setter is not in this class: `setContinuousBloodOxygen` (public `utedo/utefor.java:734`) is `01 C4 AB 03 01 <enable>` in `utefor/utebyte.java:676`, documented with head 0x01C4. Likewise `setSciSleep` (public `utedo/utefor.java:924`) is `01 C4 AB 02 01 <enable>` at `utefor/utebyte.java:1432`, and sci-sleep data is in `utefor/utebyte.java`. This class has **no** sci-sleep command. [obs]

#### setAutoOxygenInterval (`01 E1 AB 0C`)
Dir: app->watch. Source: `utefor/utechar.java:222`; public `utedo/utefor.java:679`.
Request, short: `01 E1 AB 0C 01 <interval:u8>`. `(byte)i` truncation: 1 byte only. The vendor UI lists up to 1440 (`SettingSecondActivity.java:180`) but `UTEWatchManager.setOxygenAutomaticTest` ignores the interval and calls only the C4 switch (`UTEWatchManager.java:1031`).
Response: `01 E1 AB 0C ...`, any packet = success (`utefor/utechar.java:598`).

#### queryAutoOxygenInterval (`01 E1 AA 0C`)
Dir: app->watch. Source: `utefor/utechar.java:197`; public `utedo/utefor.java:459`.
Request, short: `01 E1 AA 0C`.
Response: `01 E1 AA 0C <L> <value>`, generic value-reader, Integer (`utefor/utechar.java:610`).

#### queryContinuousBloodOxygen (`01 E1 AA 11`)
Dir: app->watch. Source: `utefor/utechar.java:497`; public `utedo/utefor.java:479`.
Request, short: `01 E1 AA 11`.
Response: `01 E1 AA 11 <b4> <enable:u8>`, `enable = b[5]==1` if length >=6 (`utefor/utechar.java:642`).

### Stress and mood

#### setAutoStress(boolean) (`01 E1 AB 07`)
Dir: app->watch. Source: `utefor/utechar.java:1011`; public `utedo/utefor.java:689`.
Request, short: `01 E1 AB 07 01 <enable:u8>`.
Response: `01 E1 AB 07 ...`, any packet = success (`utefor/utechar.java:716`).

#### setAutoStress(AutoStressConfig) (`01 E1 AB AB`, sub AB07+AB0D; fallback `01 E1 AB 07`)
Dir: app->watch. Source: `utefor/utechar.java:254`; public `utedo/utefor.java:684`. Bean `AutoStressConfig{enable, interval}`.

| Condition | Wire |
|---|---|
| `interval <= 0` | Sends only setAutoStress(boolean), short. |
| `interval > 0` | Fragmented(head=0x01E1, flag=0xABAB), data = `AB 07 01 <enable:u8> AB 0D 01 <interval:u8>` |

Only 1..255 is representable here (see `%02X` note). AB0D exists only in this composite.
Response: `01 E1 AB AB FD ...` (same latch and rule as setHeartRateInterval).
Example, enable, 30 min, one chunk:
```
01 E1 AB AB 00 AB 07 01 01 AB 0D 01 1E
01 E1 AB AB FD F5
```
Vendor: `setMoodPressureAutomaticTest` sends this, then AB0E, then AB0F (`UTEWatchManager.java:1078-1082`).

#### queryAutoStress (`01 E1 AA 12`)
Dir: app->watch. Source: `utefor/utechar.java:205`; public `utedo/utefor.java:464`.
Request, short: `01 E1 AA 12`.
Response: `01 E1 AA 12 <b4> <enable:u8>`, `enable = b[5]==1` if length >=6 (`utefor/utechar.java:650`).

#### queryAutoStressInterval (`01 E1 AA 0D`)
Dir: app->watch. Source: `utefor/utechar.java:214`; public `utedo/utefor.java:469`.
Request, short: `01 E1 AA 0D`.
Response: `01 E1 AA 0D <L> <value>`, generic value-reader, Integer (`utefor/utechar.java:616`).

#### setAutoMoodEnable (`01 E1 AB 0E`)
Dir: app->watch. Source: `utefor/utechar.java:531`; public `utedo/utefor.java:669`.
Request, short: `01 E1 AB 0E 01 <enable:u8>`.
Response: `01 E1 AB 0E ...`, any packet = success (`utefor/utechar.java:742`).

#### queryAutoMoodEnable (`01 E1 AA 13`)
Dir: app->watch. Source: `utefor/utechar.java:1062`; public `utedo/utefor.java:449`.
Request, short: `01 E1 AA 13`.
Response: `01 E1 AA 13 <b4> <enable:u8>`, `enable = b[5]==1` if length >=6 (`utefor/utechar.java:658`).

#### setAutoMoodInterval (`01 E1 AB 0F`)
Dir: app->watch. Source: `utefor/utechar.java:246`; public `utedo/utefor.java:674`.
Request, short: `01 E1 AB 0F 02 <interval:u16be>`. Example 360 min: `01 E1 AB 0F 02 01 68`.
Response: `01 E1 AB 0F ...`, any packet = success (`utefor/utechar.java:747`).

#### queryAutoMoodInterval (`01 E1 AA 0E`)
Dir: app->watch. Source: `utefor/utechar.java:1098`; public `utedo/utefor.java:454`.
Request, short: `01 E1 AA 0E`.
Response: `01 E1 AA 0E <L> <value>`, generic value-reader (`utefor/utechar.java:622`).

### Blood pressure

#### setAutoBpEnable (`01 E1 AB 10`)
Dir: app->watch. Source: `utefor/utechar.java:336`; public `utedo/utefor.java:654`.
Request, short: `01 E1 AB 10 01 <enable:u8>`.
Response: `01 E1 AB 10 ...`, any packet = success (`utefor/utechar.java:752`).

#### queryAutoBpEnable (`01 E1 AA 14`)
Dir: app->watch. Source: `utefor/utechar.java:506`; public `utedo/utefor.java:439`.
Request, short: `01 E1 AA 14`.
Response: `01 E1 AA 14 <b4> <enable:u8>`, `enable = b[5]==1` if length >=6 (`utefor/utechar.java:666`).

#### setAutoBpInterval (`01 E1 AB 11`)
Dir: app->watch. Source: `utefor/utechar.java:238`; public `utedo/utefor.java:659`.
Request, short: `01 E1 AB 11 02 <interval:u16be>`.
Response: `01 E1 AB 11 ...`, any packet = success (`utefor/utechar.java:757`).

#### queryAutoBpInterval (`01 E1 AA 0F`)
Dir: app->watch. Source: `utefor/utechar.java:1002`; public `utedo/utefor.java:444`.
Request, short: `01 E1 AA 0F`.
Response: `01 E1 AA 0F <L> <value>`, generic value-reader (`utefor/utechar.java:628`).

### Warning events

#### getWarningEvent (`01 E1 AA 01`)
Dir: app->watch. Source: `utefor/utechar.java:304`; public `utedo/utefor.java:329`. Beans `WarningEventRequest`, `WarningEvent`.
Request, short, 14 bytes: `01 E1 AA 01 09 <start:u32be> <end:u32be> <type:u8>`.
`type`: 0=`HIGH_THRESHOLD`, 1=`LOW_THRESHOLD`. Any non-zero input is sent as 1.

Response, multi-packet, with a **2-byte** index (unlike the 1-byte index of the usual framing) (`utefor/utechar.java:547`):

| Packet | Bytes | Handling |
|---|---|---|
| First | `01 E1 AA 01 00 00 <data>` | index 0: buffer = data |
| Next | `01 E1 AA 01 <idx:u16be> <data>` | append bytes from offset 6 |
| Final | `01 E1 AA 01 FD FD <crc:u8>` | crc read, ignored. Parse, success, signal. |

Reassembled body, parser at `utefor/utechar.java:941`:
```
[0] eventType:u8
then repeated until end of body:
  +0  startTime:u32be
  +4  endTime:u32be
  +8  minHeartRate:u8
  +9  maxHeartRate:u8
  +10 warningLimit:u8
  +11 itemCount:u16be
  +13 itemCount x { timestamp:u32be, heartRate:u8 }   (5 bytes each)
```
Empty body: `WarningEvent` with eventType 0 and null list, still success. eventType values presumably echo request `type`. [inf] No bounds checks: a malformed body throws in the handler, so the latch expires as 408. [obs]
Example body (one high event, 2 samples), one packet:
```
01 E1 AA 01 00 00 00 69 00 00 00 69 00 00 78 7E 96 78 00 02 69 00 00 00 7E 69 00 00 78 96
01 E1 AA 01 FD FD <crc>
```

### Stress history file

There are two public entry points on one wire command. Reassembly is inline in this class via flag AA02; it does not use the sibling file-download commands. [obs]

#### downloadStressDataFile / syncStressHistoryData (`01 E1 AA 02`)
Dir: app->watch. Source: request `utefor/utechar.java:985`; driver `:359`; sync wrapper `:515`; reassembly `:569`. Public `utedo/utefor.java:189` and `:1036`. Beans `StressFileRequest{startTime,endTime}`, `StressData`.
Request, short, 13 bytes: `01 E1 AA 02 08 <start:u32be> <end:u32be>`.
Vendor: start = last sync time - 3600 s (or now - 7 days), end = now (`UTE2DataTool.java:830-842`).

Response, multi-packet, 1-byte index (`utefor/utechar.java:570`):

| Packet | Bytes | Handling |
|---|---|---|
| First | `01 E1 AA 02 00 <total:u16be> <data>` | buffer = bytes from offset 7. `total` only feeds onProgress. |
| Next | `01 E1 AA 02 <idx:u8> <data>` | idx not 0 or 0xFD: append bytes from offset 5 |
| Final | `01 E1 AA 02 FD <crc:u8>` | crc read, ignored. Transform, write, onCompleted, signal. |

- Any index byte equal to 0x00 resets the buffer, and 0xFD ends the transfer, so a stream of more than 253 packets would break in this SDK. Device behaviour there is [unk]. [obs]
- The XOR at the end is not checked by the SDK. It presumably follows the write-side rule. [inf]
- `total` is presumably payload bytes. [inf]
- Empty result (`FD` packet with no data): success with an empty list.
- No payload status byte. No compression.

**Wire payload (the real format).** Concatenated day blocks, parsed at `utefor/utechar.java:444`:
```
+0 baseStartTime:u32be   Unix seconds
+4 intervalMin:u16be     minutes between samples
+6 sample[N]:u8          N = floor(1440 / intervalMin)
next block at +6+N
```
- Sample `i` time = `baseStartTime + i*60*intervalMin`. [obs]
- Sample value 0 = no measurement, skipped. 1..255 = stress value (`pressureValue`). [obs]
- intervalMin=0 throws (division by zero) and a truncated block throws; either way the latch expires. [obs]
- SDK does not filter by the requested start/end. [obs]
- Whether baseStartTime is local or UTC midnight is [unk]; the name and the 1440 count imply a day-aligned block. [inf]

**Synthetic on-disk file.** The SDK re-encodes the payload (`utefor/utechar.java:444-495`, header `:407`), then writes it to the caller's `File`. This format never appears on the BLE link. It matters only if you want byte compatibility with `downloadStressDataFile` output.

| Offset | Size | Content |
|---|---|---|
| 0 | 8 | dataLength u64 BE = 66 x record count |
| 8 | 1 | `0x03` fixed |
| 9 | 1 | `0x40` fixed |
| 10 | 38 | zero |

Then one 66-byte record per non-zero sample:

| Offset | Size | Content |
|---|---|---|
| 0 | 4 | time u32 BE |
| 4 | 4 | time u32 BE (same) |
| 8 | 4 | zero |
| 12 | 1 | stress |
| 13 | 53 | zero |

Meaning of `03 40` is [unk]. Empty input gives a 48-byte header only.

**Back-parse (sync path)** at `utefor/utechar.java:372`: reject if file <48 or file < dataLength(from bytes 4..7)+48; count = dataLength/66; for each record take time at +0 and stress at +12. Output `StressData`: `calendarTime` "yyyy-MM-dd HH:mm" and `calendar` "yyyyMMdd" in the phone's local zone, `time` = minutes since local midnight, `pressureValue` = stress. `pressureDes` is not set. [obs]

**Result code.** syncStressHistoryData sets 100000 in its onCompleted; otherwise 408 (`utefor/utechar.java:166`). The download latch is the normal short timeout (>=3 s), not extended by packets. On timeout, sync returns 408 with an empty list, and downloadStressDataFile returns a done Future; this class never calls `onFail`. Failures in the transfer are silent. [obs] For your app: extend the timeout on each packet.

Example, 720-minute interval (N=2), sample[1]=42 (values illustrative; CRC per the assumed XOR rule):
```
01 E1 AA 02 08 69 00 00 00 69 01 51 80                       request
01 E1 AA 02 00 00 08 69 00 00 00 02 D0 00 2A                 data
01 E1 AA 02 FD D1                                            end
```
Decodes to one sample: time 0x6900A8C0 (base + 43200 s), stress 42. Synthetic file: `00 00 00 00 00 00 00 42 03 40` + 38 zero bytes + `69 00 A8 C0 69 00 A8 C0 00 00 00 00 2A` + 53 zero bytes.

### Device-initiated packets (`01 E1 AC xx`)

All watch->app, no ACK from the app. [obs] Source lines are in `utefor/utechar.java`. "Change notify" meaning (watch reports a setting changed on-device) is [inf] from names.

#### HEART_RATE_REPORT (`01 E1 AC 03`)
Dir: watch->app. Source: `utefor/utechar.java:764`, parser `:989`. Notify type 6403. Bean `HeartRateReport`.
Layout: `01 E1 AC 03 <L:u8> { <rate:u8> <timestamp:u32be> } x floor(L/5)`.
The SDK reads `rate` **without** `& 0xFF`, so rates >=128 appear negative in Java (`utefor/utechar.java:994`, confirmed in fallback). Read as u8. [inf] Packets shorter than L claims throw in the handler.
Example: `01 E1 AC 03 0A 48 69 00 00 00 49 69 00 00 3C` = 72 bpm at 0x69000000, 73 bpm at 0x6900003C.

#### HEART_RATE_RRI_REPORT (`01 E1 AC 04`)
Dir: watch->app. Source: `utefor/utechar.java:767`. Notify type 6405.
**Payload is not parsed.** The SDK emits an empty `HeartRateRriReport`. Wire layout [unk]. Bean fields hint at content ([inf]): timestamp, accState and motionState (0 less, 1 slight, 2 medium, 3 large, 4 unknown), intensity (1 stationary, 2 relaxation, 3 exercise), list of `{interval, sqi}`.

#### HEART_RATE_HIGHEST_REMIND_NOTIFY (`01 E1 AC 05`)
Dir: watch->app. Source: `utefor/utechar.java:773`. Notify type 616.
Layout: `01 E1 AC 05 <b4> <enable:u8> <limit:u8>`, requires length >=7. `enable = b[5]==1`. Delivered as `RemindConfig`.

#### HEART_RATE_LOWEST_REMIND_NOTIFY (`01 E1 AC 06`)
Dir: watch->app. Source: `utefor/utechar.java:780`. Notify type 617. Layout as AC05.

#### HEART_RATE_INTERVAL_NOTIFY (`01 E1 AC 07`)
Dir: watch->app. Source: `utefor/utechar.java:787`. Notify type 618.
Layout: `01 E1 AC 07 <L> <value>`, length >=6, generic value-reader, Integer.

#### OXYGEN_INTERVAL_NOTIFY (`01 E1 AC 08`)
Dir: watch->app. Source: `utefor/utechar.java:794`. Notify type 619. Layout as AC07.

#### STRESS_INTERVAL_NOTIFY (`01 E1 AC 09`)
Dir: watch->app. Source: `utefor/utechar.java:801`. Notify type 620 (literal in code, equals `NotifyType.STRESS_INTERVAL_NOTIFY`). Layout as AC07.

#### MOOD_INTERVAL_NOTIFY (`01 E1 AC 0A`)
Dir: watch->app. Source: `utefor/utechar.java:808`. Notify type 621. Layout as AC07.

#### AUTO_BP_INTERVAL_NOTIFY (`01 E1 AC 0B`)
Dir: watch->app. Source: `utefor/utechar.java:815`. Notify type 622. Layout as AC07, wrapped in `AutoBpIntervalInfo`.

#### CONTINUOUS_HEART_RATE_NOTIFY (`01 E1 AC 0C`)
Dir: watch->app. Source: `utefor/utechar.java:822`. Notify type 623.
Layout: `01 E1 AC 0C <L> <value>`, length >=6. `enable = (generic value)==1`.

#### AUTO_STRESS_SWITCH_NOTIFY (`01 E1 AC 0D`)
Dir: watch->app. Source: `utefor/utechar.java:829`. Notify type 624. Layout as AC0C.

#### AUTO_MOOD_SWITCH_NOTIFY (`01 E1 AC 0E`)
Dir: watch->app. Source: `utefor/utechar.java:836`. Notify type 625. Layout as AC0C.

#### AUTO_BP_SWITCH_NOTIFY (`01 E1 AC 0F`)
Dir: watch->app. Source: `utefor/utechar.java:843`. Notify type 626. Layout as AC0C.

### Flag map

| Sub | AA (query) | AB (set) | AC (notify) |
|---|---|---|---|
| 01 | warning events | auto HR | - |
| 02 | stress file | continuous HR | - |
| 03 | - | high remind | HR report |
| 04 | - | low remind | RRI report (unparsed) |
| 05 | - | - | high remind change |
| 06 | - | - | low remind change |
| 07 | - | auto stress | HR interval change |
| 08 | - | HR zones (frag) | SpO2 interval change |
| 09 | - | rest HR type | stress interval change |
| 0A | - | rest HR type (2 args) | mood interval change |
| 0B | HR interval | sub-only in ABAB (HR interval) | BP interval change |
| 0C | SpO2 interval | SpO2 interval | continuous HR change |
| 0D | stress interval | sub-only in ABAB (stress interval) | stress switch change |
| 0E | mood interval | mood switch | mood switch change |
| 0F | BP interval | mood interval | BP switch change |
| 10 | continuous HR | BP switch | - |
| 11 | continuous SpO2 | BP interval | - |
| 12 | stress switch | - | - |
| 13 | mood switch | - | - |
| 14 | BP switch | - | - |
| 15 | high remind | - | - |
| 16 | low remind | - | - |
| AB | - | composite (frag) | - |

## 5c. File transfer, watch faces, firmware OTA, GPS/ephemeris, log download

Tags: [obs] read in code, [inf] inferred, [unk] unknown. Paths relative to SRC. Control flow of `utethrow.utebyte(int)`, `utethrow.uteint(int)`, `utethrow.uteint(byte[])`, `utethrow.utedo(int,int,int)` and `BitmapUtils.getZeroBitIndexMap` was checked against jadx fallback output and matches what is stated here.

### 5c.0 Key findings

| # | Finding | Evidence |
|---|---|---|
| 1 | S7 firmware OTA does NOT use the `01 C8` command family or AE00. S7 (modelId 0xBAF4; `& 0xF000 == 0xB000`) routes to `ActWatchOTAPresenter` -> `ActsOtaUtil` -> Actions Semi `OTAManager`, on a third GATT service `e49a25f8-f69a-11e8-8eb2-f2801f1b9fd1`, with its own frame format (5c.6). | [obs] `UTEWatchManager.java:462`, `v3ui/activity/WatchOTAActivity.java:191-193`, `v3ui/mamager/otapresenter/ActWatchOTAPresenter.java:40-44`, `.../ActsOtaUtil.java:34-36,189-198` |
| 2 | No caller in the app uses nadalsdk `prepareUpgrade`, `notifyNewVersion`, `setDownloadConfirmResponse`, `getPackageHeader`, `cancelUpgrade`, `queryJlOtaStatus`, `sendDataToJlDevice`. The same-named calls in `QcWearWatchOTAPresenter`/`QCWearCallback` go to another SDK's `otaComponent` (com.qcteam), for QcWear watches only. The `01 C8` commands below are documented from the SDK but are not exercised by the vendor app on S7. | [obs] grep over `com/qcymall`; `QcWearWatchOTAPresenter.java:110`, `QCWearCallback.java:607` |
| 3 | AE00/AE01/AE02 not needed for S7. `sendDataToJlDevice` only forwards raw bytes to AE01; AE02 is subscribed if the service exists and otherwise silently skipped. JL OTA libraries (`com.jieli.jl_bt_ota`) belong to `JLWatchOTAPresenter` (JL-chip watches only). | [obs] `utefor/utegoto.java:69-75`, `utedo/uteif.java:651-672,628-631` |
| 4 | Watch face upload: no per-section CRC, no whole-file CRC in the protocol, no encryption, no compression of `.bin` files. Only custom image faces are compressed (LZ4 block, no size prefix) and they embed a CRC-32 in their 64-byte header. | [obs] `utefor/utethrow.java:162-253,531-555` |
| 5 | Fail-open flow control: a missing "continue" ack only stalls 5 s, then the next window is sent anyway. The SDK has no timeout on the final result and no app-side cancel packet. | [obs] `utenew/utefor.java:19,31-37`, `utefor/utethrow.java:378-397` |

### 5c.1 Shared helpers

**Endpoint.** All `01 xx` writes in this section: service `000056ff-...`, char `000034f1-...`; notifications on `000034f2-...`. [obs] `utedo/uteif.java:480-481,568`

**`phoneMtu`.** Max bytes per write. SharedPref `phone_mtu_sp`, default 20. Set from the first two bytes (BE) of a read of char 34F1; lowered to `ATT_MTU-3` in `onMtuChanged` if smaller. [obs] `com/yc/nadalsdk/utils/open/SPUtil.java:161`, `utedo/utetry.java:284-290,386-387`

**Write type.** The SDK never calls `setWriteType` on 34F1; Android default applies (no-response if the char advertises that property, else with-response). Which applies to S7 is [unk] (device property). Next write only happens after `onCharacteristicWrite` clears the busy flag. [obs] `utedo/utetry.java:322-326`

**Serialization.** After every write to 34F1 except heads `01E4AB01`, `01E4AB02`, `01E9AB04`, the writer thread blocks up to 3 s until a notification releases it. Treat this as one command in flight at a time. If still busy after 3000 ms a section write is dropped and `utepackage--`, so it is retried. [obs] `utedo/uteif.java:475-500,502-536`, `uteint/uteif.java:37-45`

**Latch timeout.** `(1 + concurrent waiters) + dt` seconds; `dt = 9` if MTU <= 20 else 2. So 3 s with a single waiter at MTU > 20. Result 408 on timeout. [obs] `com/yc/nadalsdk/utils/open/CountDownLatchUtil.java:73-85,172-176`

**Integer ids.** Watch-face id on the wire is `u32 BE` of `Integer.parseInt(idString)`; id string back is the decimal of that signed int. [obs] `com/yc/nadalsdk/utils/open/ByteUtil.java:205-213,39-45`

**TLV helper** `uteif.utedo.utedo().utedo(start, typeLen, lenLen, bytes)`: BE type, BE len, value. `packetValue` is BE for value length 1..4, otherwise 0. [obs] `uteif/utedo.java:21-62`

**Fragmented responses in `utethrow.uteint`.** `head flag idx payload...`; idx 0 replaces the buffer, other idx append, idx 0xFD finishes with `FD xor`. The xor is read but never checked. [obs] `utefor/utethrow.java:797-867`

**ACK-paced fragmented write (head 0x01E3 only; different from `uteint.utefor.utedo`).** Used by `sortWatchFace` (flag 0xAB01) and `setImageWatchFace` (flag 0xAB06). [obs] `utefor/utethrow.java:433-443,740-788,868-902,950-955`
1. Split into chunks of `MTU-5`: packet = `01 E3 <flag:2> <idx:u8> chunk`.
2. Send ONE packet, then wait for the watch's `01 E3 <flag:2> <idx>` ack. On ack, send `idx+1`. There is no timer on the individual ack; only the overall latch.
3. After the ack of the last data packet send `01 E3 <flag:2> FD <xor>`, xor over all bytes of all data packets including 5-byte headers.
4. Watch answers `01 E3 <flag:2> FD <crc>`: success (100000). The returned crc is only logged.

idx is a byte; 0xFD in `bArr[4]` means end, so payloads must stay under 253 packets [inf].

### 5c.2 Watch face queries and management (head 0x01E3)

#### getWatchFaceParams (`01 E3 AA AA`)
Dir: app->watch. Source: `utefor/utethrow.java:557-565`, parse `:682-732`, rx `:844-867`.
Request: short, `01 E3 AA AA`.
Response: fragmented, head 0x01E3 flag 0xAAAA. Concatenated payload is TLV with typeLen 2, lenLen 1, start 0:

| Type | Field | Parse |
|---|---|---|
| 0xAA01 | maxWatchFaceVersion | ASCII |
| 0xAA02 | width px | BE int |
| 0xAA03 | height px | BE int |
| 0xAA04 | supportFileType | BE int; enum [unk] |
| 0xAA05 | supportSort | ==1 |
| 0xAA06 | earlyWatchFaceVersion | ASCII |
| 0xAA07 | screenType / corner | len 1: screenType. len 3: `[0]` screenType, `[1..2]` screenCorner BE |
| 0xAA08 | maxFileSize | BE int (bytes [inf]) |
| 0xAA09 | watchFaceCount | BE int |
| 0xAA0D | watchFaceExtinguishCount | BE int |

0xAA0A..0xAA0C are ignored. Success requires FD packet and width>0 and height>0; otherwise result 408. Screen shape constants: 1 square, 2 circle, 3 rectangle (`WatchFaceUtil.java:46-48`); 0 is treated as 2 for server queries (`WatchFaceUtil.java:120-122`).

#### getWatchFaceInfo (`01 E3 AA 0B`)
Dir: app->watch. Source: `utefor/utethrow.java:638-646`, parse `:586-612`, rx `:797-819`.
Request: short, `01 E3 AA 0B`. The `int` argument of the public API is unused.
Response: fragmented, flag 0xAA0B. Payload = 1 byte (ignored; count or length [unk]) then records:

Branch `DeviceModeJX.isHasFunction_7(0x4000)`: true 18-byte record, false 10-byte record. Whether S7 sets this bit is device-reported at runtime [unk]; read the function list and branch. Also, the server-query code labels this bit platform 3 (`utenew/uteint.java:68-69`).

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | id u32 BE |
| 4 | 5 | version ASCII, e.g. `1.0.0` |
| 9 | 1 | type bitmask |
| 10 | 8 | watchPath ASCII (18-byte records only) |

Type bits (`com/yc/nadalsdk/watchface/bean/WatchFaceInfo.java`): 0x01 current, 0x02 preset, 0x04 deletable, 0x08 customizable, 0x10 Google preset, 0x20 photo.

Worked: payload `?? 00 00 04 D2 31 2E 30 2E 30 05` (10-byte record) = id "1234", version 1.0.0, current + deletable.

#### applyWatchFace (`01 E3 AB 05`)
Dir: app->watch. Source: `utefor/utethrow.java:297-314`, parse `:332-344`, rx `:885-891`.
Request: short, `01 E3 AB 05 <len:u8> <id:u32 BE> <version ASCII> <operate:u8>`. `len` = 4 + version bytes + 1. Empty version becomes `1.0.0`.
operate: 1 apply, 2 delete, 3 apply Google preset (`ApplyWatchFace.java`).
Response: short `01 E3 AB 05 <b4> <id:u32 BE> <version:5> <op:u8>`; offsets 5, 9, 14. Any 0xAB05 frame is success. `needReceiveFile = (op == 1)`. App ignores the data. Min frame length for parsing is 15 bytes (the code's `< 5` guard would not protect it).
Worked: delete id 1234 v1.0.0: `01 E3 AB 05 0A 00 00 04 D2 31 2E 30 2E 30 02`.

#### sortWatchFace (`01 E3 AB 01`)
Dir: app->watch. Source: `utefor/utethrow.java:316-330`, rx `:868-878`.
Request: ACK-paced fragmented, flag 0xAB01. Data = `<byteCount:u8> <id:u32 BE>...`. Empty list returns 701 without sending. Order meaning is inferred to be display order [inf]. Not called by the app for S7.
Worked ids [1,2], MTU >= 19:
```
-> 01 E3 AB 01 00 08 00 00 00 01 00 00 00 02
<- 01 E3 AB 01 00
-> 01 E3 AB 01 FD 43
<- 01 E3 AB 01 FD xx
```

#### getImageWatchFace (`01 E3 AA 0C`)
Dir: app->watch. Source: `utefor/utethrow.java:287-295`, parse `:346-376,668-680`, rx `:820-843`.
Request: short, `01 E3 AA 0C`. Not called by the app for S7.
Response: fragmented, flag 0xAA0C. TLV start=1 (first payload byte skipped), typeLen 1, lenLen 1:

| Type | Field |
|---|---|
| 1 | maxCount |
| 2 | canIntellectColor (==1) |
| 3 | imageType: 1 PNG, 2 bitmap |
| 4 | positionIndex |
| 5 | styleIndex |
| 6 | image list: nested TLV `index:u8 len:u8 nameASCII` |

#### setImageWatchFace (`01 E3 AB 06`)
Dir: app->watch. Source: `utefor/utethrow.java:648-666` (builder `:506-529`), rx `:892-902`.
Request: ACK-paced fragmented, flag 0xAB06. Data = `<tlvLen:u8> <TLVs>`:
```
01 01 <imageCount>  04 01 <positionIndex>  05 01 <styleIndex>  07 01 <transferNum>
06 <listLen> { <index:u8> <nameLen:u8> <name ASCII, max 20 bytes> }...
```
Null config or list: data is `01 00` (length byte 1, single 0x00) [obs `:652,662`].
positionIndex: 1 top center, 2 bottom center, 3 middle center.
Response: per-packet acks, then `01 E3 AB 06 FD xx` = success.
Worked (values the app sends; MTU >= 27):
```
-> 01 E3 AB 06 00 15 01 01 00 04 01 01 05 01 00 07 01 00 06 07 00 05 62 67 69 6D 67
<- 01 E3 AB 06 00
-> 01 E3 AB 06 FD 3E
<- 01 E3 AB 06 FD xx
```

#### Watch-face report (`01 E3 AC 01`)
Dir: watch->app. Source: `utefor/utethrow.java:903-905,567-584`.
TLV from offset 5 (byte 4 skipped), typeLen 1, lenLen 1: 1 id u32 BE; 2 version ASCII; 3 reportType (enum [unk]). Maps to NotifyType 9989; the app only logs it.

#### File-required report (`01 E4 AC 01`)
Dir: watch->app. Source: `utefor/utethrow.java:957-967,1013-1034`.
`01 E4 AC 01 <n:u8> <value BE of n bytes>`; n 0 => 0, n >= 4 uses 4 bytes. Maps to NotifyType 10241 (`SingleFileRequired.index`). Not handled by `UTEWatchManager`. Semantics are presumably a request for image `index` [inf].

### 5c.3 Upload engine: `uploadWatchFace` / `uploadImageWatchFace`

Source: `utefor/utethrow.java:169-253,378-417,906-946,1036-1044,109-149`.

| Item | Watch face `.bin` | Image face |
|---|---|---|
| type byte T | 1 | 2 |
| data flag F | 0xAB01 (`01 E4 AB 01`) | 0xAB02 (`01 E4 AB 02`) |
| payload | file bytes verbatim | 64-byte header + LZ4 block (5c.5) |

#### Packets

| Step | Bytes | Notes |
|---|---|---|
| Start | `01 E3 AB 03 01 <T>` | short |
| Start ack | `01 E3 AB 03 ...` | content ignored; only stops the latch |
| Ready | `01 E3 AC 02 01 02` | watch->app; triggers section 0 |
| Section | `01 E4 <F:2> <section:u16 BE> <P bytes>` | `P = MTU-6`, section from 0; last is shorter. No per-section CRC. |
| Continue | `01 E3 AC 02 01 07` | after each 4096-byte window |
| End | `01 E3 AB 04 01 <T>` | response frame 0xAB04 is ignored by the handler |
| Result | `01 E3 AC 02 01 <status>` | see table |

Byte 4 of 0xAC02 is a length byte [inf]; the SDK reads only byte 5 (and 6..7 for status 6). Log text `01E3AC020107` confirms the shape of status 7 [obs `:246`].

The watch sends no per-section ack; any `01 E4 AB 0x` frame is ignored. [obs `:957-968`]

#### Status (0xAC02 byte 5)

| Status | Meaning | SDK action | Callback code |
|---|---|---|---|
| 1 | complete | `onCompleted()` | - |
| 2 | ready | release latch, send section 0 | - |
| 3 | cancelled by watch | `onFail` | 3 |
| 4 | CRC failure | stop sender and clear data, `onFail` | 4 |
| 5 | file too large | `onFail` | 5 |
| 6 | discontinuity; bytes 6..7 = section BE | if frame >= 8 bytes, set next section to that value | - |
| 7 | continue | cancel timer, resume after 20 ms | - |
| 8 | too many faces | `onFail` | 140004 |
| other | - | ignored | - |

Disconnect during send: `onFail(620)`. [obs `:132-135`]

#### Sender algorithm [obs `:179-253`]

```ts
const P = mtu - 6;
const full = Math.floor(data.length / P);
const rem  = data.length % P;
const total = rem ? full + 1 : full;       // progress denominator
let window = 0;
for (let i = 0; i < full; i++) {
  await writeSection(i, data.subarray(i * P, (i + 1) * P));
  if (i === full - 1 && rem === 0) break;   // last section, no window wait
  const w = Math.floor(((i + 1) * P) / 4096);
  if (w !== window) {
    window = w;
    await waitContinue(5000);               // on timeout: proceed anyway
    await sleep(20);
  } else if (i > 0 && i % 10 === 0) {
    await sleep(20);
  }
}
if (rem) await writeSection(full, data.subarray(full * P));
await sleep(500);                           // always 500 ms before End
await writeEnd(T);                          // 01 E3 AB 04 01 T
```
Between sections, wait for write completion (SDK re-polls every 2 ms while busy). `WatchFaceUtil.DELAY_SYNC_WATCH_FACE_DATA_TIME = 20`.

Timers:

| Timer | Value | On expiry |
|---|---|---|
| Latch on Start | 3 s (see 5c.1) | returns silently; no `onFail` |
| Window timer `utenew/utefor.java:19` | 5000 ms | "treat as OK": next section after 20 ms |
| Final delay | 500 ms | sends End |
| Result wait | none | SDK waits forever |

Retry/resume: status 6 is the only resume. The SDK sets `section = N-1`; the next pending tick increments to N. It does not itself fire a tick, so an idle sender only continues on timer expiry. If the watch rewinds after End was sent, `utestrictfp` prevents a second End [obs `:202-207`]. There is no resume across connections: Start always begins at section 0 unless status 6 says otherwise [obs `:260-269`].
Recommendation for the TS client: on status 6, seek to N and continue immediately; apply a whole-transfer timeout on the Result step [inf].

Note: `window` compares with `!=`, so a rewind into a lower window also triggers one wait [obs `:244`].

### 5c.4 End-to-end: install and delete

**Install** (`UTEWatchManager.syncWatchDial`, `:2017-2043`, `:1895-1906`, `:1941-1969`, `:1990-2014`):

1. `getWatchFaceParams` (`01 E3 AA AA`). On failure stop silently.
2. `getWatchFaceInfo` (`01 E3 AA 0B`).
3. Count faces with `type & 4`. If count >= 2 (app policy constant, not from the watch): delete the one matching `replaceID` if deletable, otherwise the first deletable; `applyWatchFace` op=2. Response result is not checked.
4. HTTP-download the `.bin` to `<ext>/<name>.bin`.
5. `uploadWatchFace` with T=1 per 5c.3. `watchFaceId` is set on the bean but never sent; the id on the watch comes from inside the file [inf].
6. onCompleted -> app state 2; any onFail -> state -1.

`.bin` internal format is server-supplied and opaque to the SDK: `readBinToByte` and send verbatim [obs `WatchFaceUtil.java:170-198`].

**`.bin` header (S7, measured 2026-11-05 on gallery dials 103, 116, 149 from `qcyimg.qcymall.com`)** [obs]: 24 bytes, little-endian, then the body.

| Offset | Size | Field | Dials 149 / 116 / 103 |
|---|---|---|---|
| 0 | u32 | face number, equals the dial `name` (and the id the watch reports) | 0x95 / 0x74 / 0x67 |
| 4 | u32 | body length = file length - 24 | 207709 / 260397 / 378744 |
| 8 | u32 | CRC-32 (zlib, IEEE) of the body, bytes 24..end | matches on all three |
| 12 | u16 | width | 466 |
| 14 | u16 | height | 466 |
| 16 | 8 | `00 01 FF 03 nn FF FF FF`, nn varies (0x16/0x15/0x18), likely the element count | |

Body starts with 16-byte element records (`id:u16, ?:u16, offset:u32, x,y,w,h ...`). The SDK sends the whole file verbatim; the header is enough for an app to reject a damaged or wrong-size file before sending. The app does NOT send op=1 after install; whether the watch auto-activates is [unk].

**Delete**: `-> 01 E3 AB 05 0A <id:4> <ver:5> 02`, `<- 01 E3 AB 05 ...`. Only faces with `type & 4`.

### 5c.5 Custom image face

Source: `v3ui/activity/dial/watchtype/UTEActsCustomPresenter.java:237-290`, `CustomDialInfoActivity.java:341-343,397,425-457`, `utefor/utethrow.java:476-504,544-555`, `com/yc/nadalsdk/watchface/open/WatchFaceUtil.java:76-89,200-210`.

Flow:

1. `getWatchFaceParams` -> W*H (fallback "540*540").
2. App crops the image to exactly W*H. Corners rounded: radius W/2 if dial type 0, else 40. Transparent corners become black because alpha is dropped in step 5 [inf].
3. Save as PNG, or use the default background from the local dial package if none. The dial zip is only for preview and is never sent [obs].
4. `setImageWatchFace`: positionIndex=1, count=0, style=0, transferNum=0, list=[{0,"bgimg"}] (worked example in 5c.2).
5. `uploadImageWatchFace(file, index=0)`: T=2 per 5c.3.

There is no thumbnail, and no apply follows. Whether a customizable face must already be installed is [unk]. The SDK does no resizing: the image must already be the target size [obs].

Encoding:

```
pixel = ((R >> 3) << 11) + ((G >> 2) << 5) + (B >> 3)     // alpha ignored
bytes = pixel & 0xFF, pixel >> 8                          // little-endian
order = row-major, top-left first; raw size = W*H*2
```

Compression: `LZ4Factory.fastCompressor().compress(raw)` = LZ4 **block** format: no frame header, no size prefix, no checksum. Any valid block should decode [inf]. Watch side decoder limits are [unk]. Vendor output from `net/jpountz/lz4/LZ4Compressor.java:24-31`, `utenew/utenew.java:20-26`.

CRC: `uteDataCrc32` = standard CRC-32 (init 0xFFFFFFFF, reflected, poly 0xEDB88320, final NOT; table starts 0, 0x77073096), computed over the compressed block only; zlib `crc32` is equivalent.

64-byte header (prepended to the compressed block, not compressed):

| Offset | Size | Value |
|---|---|---|
| 0 | 4 | `FF FF FF FF` |
| 4 | 4 | CRC-32, little-endian |
| 8 | 1 | `FF` |
| 9 | 1 | image index |
| 10 | 20 | name ASCII of that index from the last `setImageWatchFace`, zero-padded, max 20 |
| 30 | 1 | name length |
| 31 | 13 | `FF` x 13 |
| 44 | 4 | `FF FF FF FF` |
| 48 | 2 | width LE |
| 50 | 2 | height LE |
| 52 | 4 | `00 02 00 00` (byte 53 likely image type 2=bitmap [inf]) |
| 56 | 4 | compressed length LE |
| 60 | 4 | `02 01 00 00` meaning [unk] |

All header integers here are little-endian, unlike the rest of the protocol. [obs `:483-502`, fallback verified for 44..63]

Worked header: index 0, "bgimg", W=H=466, compressed 0x00012345, CRC 0xAABBCCDD:
```
FF FF FF FF DD CC BB AA FF 00 62 67 69 6D 67 00 00 00 00 00
00 00 00 00 00 00 00 00 00 00 05 FF FF FF FF FF FF FF FF FF
FF FF FF FF FF FF FF FF D2 01 D2 01 00 02 00 00 45 23 01 00
02 01 00 00
```

#### downloadImageWatchFace (`01 E4 AA 02`)
Dir: app->watch. Source: `utefor/utethrow.java:419-431,957-1011,622-636`. Not called by the app for S7.
Request: short, `01 E4 AA 02 01 <index>`.
Response stream (head 0x01E4, flag 0xAA02): `<idx:u16 BE> <payload>`; idx 0 replaces buffer, others append. End: `01 E4 AA 02 FD FD <xor>` (xor unchecked). First packet satisfies the latch; `onCompleted()` on the end packet.
Content: 64-byte header + LZ4 block. Decode with width @48, height @50, compressed length @56 (total = that + 64), decompressed size W*H*2, then RGB565 LE -> pixels (R,B << 3, G << 2, alpha 0xFF).

### 5c.6 Firmware OTA for S7 (Actions OTA)

**GATT** [obs `ActsOtaUtil.java:34-36`]: service `e49a25f8-f69a-11e8-8eb2-f2801f1b9fd1`; write `e49a25e0-f69a-11e8-8eb2-f2801f1b9fd1` (write-without-response, `BluzDeviceBle.java:453`); notify `e49a28e1-f69a-11e8-8eb2-f2801f1b9fd1` (CCCD 0x0100). The existing GATT link is reused; no reconnect, no `01 xx` pre-command.

**Firmware source** (logic only; `WatchHttpAPI.java:626-634,82`, `WatchOTAActivity.java:664-790`):
`GET https://api.watch.qcy.com/public/getFirmwareVersion?flagId=<flageid>&modelId=<vendorId>&type=2&currentVersion=<fw>&versionName=<deviceName>&lang=<lang>`. From `data`: `firmwareUrl`, `currentVersion`, `remarks`. Download is validated only by `Content-Length == file size`.

**Frame** (`OTAManager.java:210-250`): all multibyte values little-endian.
```
<service=0x09> <cmd:u8> 0x80 <bodyLen:u16 LE> <body>
TLV in body: <type:u8> <len:u16 LE> <value>
```
Write side: each frame is queued and cut into writes of at most `phoneMtu` bytes, one at a time, gated on the write-complete callback; no inter-frame delay (`DataBuffer.java:37-97`).
Read side: notifications form one byte stream. The parser reads a byte; anything but 0x09 is discarded; so frames can span notifications and be resynced (`OTAManager.java:374-379`, `DataBuffer.java:145-176`). Vendor parsing of lengths uses signed bytes, so a length low byte >= 0x80 would break it (`OTAManager.java:328`); parse unsigned.

**Firmware file** (`OTAManager.java:252-303`):

| File start | Version for TLV 1 | VRAM for TLV 3 |
|---|---|---|
| `AOTA` (case-insensitive) | 32 raw bytes at offset 64 | 16 zero bytes |
| other | 4 bytes at offset 12 | 16 bytes at offset 56 |

The file is served by absolute offsets as requested; never parsed further.

**Sequence**

| Step | Dir | Bytes | Notes |
|---|---|---|---|
| 1 | - | Enable CCCD on e49a28e1 | wait 1000 ms, then 1500 ms |
| 2 | -> | 0x0901 check status | 20 s timeout starts |
| 3 | <- | 0x0901 reply | err==100000 -> prepared; wait 1000 ms |
| 4 | -> | `09 02 80 00 00` | 20 s timeout starts |
| 5 | <- | 0x0902 parameters | timer cancelled |
| 6 | -> | `09 09 80 04 00 01 01 00 01` | app ready |
| 7 | <- | 0x0903 data request | repeated until done |
| 8 | -> | 0x090B (or 0x0904) frames | one per requested unit |
| 9 | <- | 0x0905 status | log only |
| 10 | <- | 0x0906 result | |
| 11 | -> | `09 06 80 00 00` | |
| 12 | - | Disable CCCD after 200 ms | |

0x0901 request (`OTAManager.java:169-178`), AOTA case, body 0x43 bytes:
```
09 01 80 43 00
01 20 00 <version:32>
02 02 00 00 00
03 10 00 <vram:16>
04 01 00 00          // OTA mode 0
09 01 00 01          // feature: CRC supported by app
```
Non-AOTA: `01 04 00 <version:4>`, body 0x27.

0x0901 reply body (`:387-443`): `7F 04 00 <err:u32 LE>` then TLVs. Body min 7, first byte must be 0x7F.

| TLV | Field |
|---|---|
| 4 | batteryThreshold u8 |
| 5 | versionName |
| 6 | boardName |
| 7 | hardwareRev |
| 8 | versionCode u32 LE |
| 9 | feature u8; bit0 = CRC data frames |

Success err = 100000 = `A0 86 01 00`. Any other: `onError(err)`, end.

0x0902 reply body (`:445-464`), min 24 bytes, parsed positionally; TLV type values are [unk]:

| Offset | Field |
|---|---|
| 3 | waitTimeout u16 LE (TLV len 2; unused) |
| 8 | restartTimeout u16 LE (unused) |
| 13 | otaUnit u16 LE, unit size in bytes |
| 18 | interval u16 LE (unused) |
| 23 | ackEnable u8 |

0x0903 request body (`:465-558`), min 14:

| Offset | Field |
|---|---|
| 3 | offset u32 LE |
| 10 | size u32 LE |
| 15 | bitmapLen u16 LE (TLV len field at 14..16) |
| 17 | bitmap; bit 0 = unit needs sending, bit 1 = already received |

If body length <= 17, no data is sent [obs].

Unit `k` covers `offset + k*otaUnit`, length `min(otaUnit, size - k*otaUnit)`; `k >= ceil(size/otaUnit)` is skipped.

Data frames, `seq = position in the send list % 256` (not `k`):
```
CRC mode (feature bit0):  09 0B 80 <len:u16 LE = n+5> <seq> <crc32:u32 LE> <data:n>
Plain:                    09 04 80 <len:u16 LE = n+1> <seq> <data:n>
```
crc32 is `java.util.zip.CRC32` of `data` alone.

Bitmap decoding quirks (`BitmapUtils.java`, fallback verified):
- Vendor loops `count = floor(size/unit)+1` bits for each bitmap byte, tests bit `index % count` on the sign-extended byte, and returns an array of fixed length `count`. Equivalent to LSB-first only for a 1-byte bitmap.
- Unused trailing array entries are 0, so the vendor re-sends unit 0 for sparse retransmit requests. Harmless, do not copy.
- A multi-byte all-zero bitmap would overflow the vendor array and kill the OTA thread, so S7 firmware presumably sends 1 byte, i.e. at most 8 units per request [inf]. Multi-byte layout is [unk]. Recommended: bit `k` = `bitmap[k>>3] >> (k&7)`.

ackEnable=1: the vendor echo `09 03 80 <len> <body>` allocates `n+5` bytes then copies to offset 6, which throws and stops the OTA thread [obs `:479-490`; fallback line for arraycopy]. A working S7 therefore presumably reports ackEnable=0 [inf]. If non-zero, intended echo is unknown [unk].

0x0905 (`:560-566`): offset 3 pkgValidSize u32 LE, offset 10 receivedSize u32 LE; log only.
0x0906 (`:567-584`): offset 3 u8: 1 = valid, else `onError(1)`. Reply always `09 06 80 00 00`.
0x0907 (`:606-616`): `7F 04 00 <err:u32 LE>`; err != 100000 -> error.
0x097D (`:586-604`): audio data, ignored.

Failure handling: 20 s handshake timeout, 0x0901/0x0907 error, invalid package, or BT off -> release and report. No app-driven OTA resume or retry; `cancelOTA` just stops sending (no cancel frame) [obs `ActsOtaUtil.java:200-205`]. Watch controls progress through offsets. Progress = `(offset + size) / fileLength`; >= 99.9 % shows 100 %.
During OTA set a flag and stop background sync (`UTEWatchManager.isOTAing`).

### 5c.7 SDK OTA commands, head 0x01C8 (not used on S7)

The SDK has no firmware byte path on this head; these look like a companion/download negotiation. [inf]

#### cancelUpgrade (`01 C8 AB 01`)
Dir: app->watch. Source: `utefor/uteclass.java:139-145,196-205`.
Request: short, `01 C8 AB 01 01 00`.
Response: 0xAB01, byte 5 == 0 -> 100000, else 400.

#### prepareUpgrade (`01 C8 AB 03`)
Dir: app->watch. Source: `utefor/uteclass.java:155-166,206-211,94-108`.
Request: short, `01 C8 AB 03 <len:u8> <version ASCII>`. Only `version` from `UpgradeConfig` is sent.
Response: 0xAB03, byte 5: 0 -> 100000; 1 -> 109002 battery low; 2 -> -803 version low; 3 -> -802 temperature high; 4 -> -1; other -> 100000.

#### notifyNewVersion (`01 C8 AB 04`)
Dir: app->watch. Source: `utefor/uteclass.java:264-274,248-256,212-220`.
Request: fragmented head 0x01C8 flag 0xAB04. TLV: `01 <len> <versionNumber ASCII>`, `02 04 <size:u32 BE>`, `03 04 <checkTime:u32 BE>`, `04 01 <detected 0/1>`.
Response: `01 C8 AB 04 FD xx`.

#### setDownloadConfirmResponse (`01 C8 AB 05`)
Dir: app->watch. Source: `utefor/uteclass.java:147-153,221-226`.
Request: short, `01 C8 AB 05 02 <networkConfirm 0/1> <appUpgradeStatus:u8>`.
Response: any 0xAB05 frame.

#### queryJlOtaStatus (`01 C8 AA 01`)
Dir: app->watch. Source: `utefor/uteclass.java:311-319,174-195,110-126`.
Request: short, `01 C8 AA 01`.
Response: fragmented, flag 0xAA01. TLV start 1, 1/1: 1 otaState; 2 version ASCII.

#### Download confirm request (`01 C8 AC 01`)
Dir: watch->app. Source: `utefor/uteclass.java:227-235`. Byte 5 == 1 -> networkConfirm. NotifyType 2321.

#### JL second mode (`01 C8 AC 02`)
Dir: watch->app. Source: `utefor/uteclass.java:236-244`. Byte 5 == 1 -> success. NotifyType 607.

#### getPackageHeader (local, no BLE)
Source: `utefor/uteclass.java:128-137,276-309`. Reads text lines until one contains `AT338V`; `versionName` = 12 chars after `<ute_version>`. Other PackageHeader fields are unset. The Actions flow does not use it.

### 5c.8 GPS and ephemeris (head 0x01E9)

`UTEWatchManager` uses only the GPS-enable notify and `setGpsParams`. Ephemeris and coordinates are SDK-only for S7 (no handler for 7937). [obs `UTEWatchManager.java:680-690,2141-2175`]

#### setGpsParams (`01 E9 AB 01`)
Dir: app->watch. Source: `utefor/utecase.java:346-356,314-344,196-204`.
Request: fragmented head 0x01E9 flag 0xAB01. For each config, TLV 1/1, all BE:

| Type | Len | Field | App scaling |
|---|---|---|---|
| 01 | 1 | speed | m/s*10 (`calculateSpeed`) |
| 02 | 2 | distance since last | m*10 |
| 03 | 2 | altitude | m, two's complement |
| 04 | 4 | totalDistance | m*10 |
| 05 | 4 | startTime | unix s |
| 06 | 4 | endTime | unix s |
| 07 | 4 | gpsLatitude | deg*1e7, signed |
| 08 | 4 | gpsLongitude | deg*1e7, signed |
| 09 | 4 | gcj02Latitude | deg*1e7, signed |
| 0A | 4 | gcj02Longitude | deg*1e7, signed |
| 0B | 2 | bearing | deg*10 |
| 0C | 2 | accuracy | m*100 |

Out-of-range values overflow the `%02X/%04X` format and misalign the stream in the vendor app (e.g. negative bearing, speed > 255); clamp them.
Response: `01 E9 AB 01 FD xx`.

#### sendGpsCoordinates (`01 E9 AB 02`)
Dir: app->watch. Source: `utefor/utecase.java:147-156,205-209`.
Request: short, `01 E9 AB 02 0C <ts:u32 BE> <lat:i32 BE> <lon:i32 BE>`; lat/lon deg*1e7.
Response: any 0xAB02 frame.

#### setEphemerisStatus (`01 E9 AB 03`)
Dir: app->watch. Source: `utefor/utecase.java:503-509,210-214`.
Request: short, `01 E9 AB 03 01 <status:u8>`; enum [unk].
Response: any 0xAB03 frame.

#### getEphemerisParams (`01 E9 AA 01`)
Dir: app->watch. Source: `utefor/utecase.java:137-145,119-135,276-297`.
Request: short, `01 E9 AA 01`.
Response: fragmented, flag 0xAA01. TLV start 0, 1/1: 1 interval; 2 version; 3 URL list (ASCII, `;` separated).

#### uploadEphemeris (`01 E9 AB 04`)
Dir: app->watch. Source: `utefor/utecase.java:162-178,368-464,466-501,236-268`, timer `utenew/utedo.java:19`.
No start/ready handshake: section 0 is sent immediately.
Payload:
```
<nameBlockLen:u16 BE>
{ <nameLen:u8> <name ASCII without extension> <fileLen:u32 BE> }...
<totalLen:u32 BE>
<file1><file2>...
```
Sections: `01 E9 AB 04 <section:u16 BE> <MTU-6 bytes>`; same pacing as 5c.3 (window 4096 B, 5 s fail-open, 20 ms every 10 sections, 500 ms before end).
End: `01 E9 AB 04 FD FD <xor>`, xor over all bytes of all sections sent including 6-byte headers. Includes resent sections.
Status: `01 E9 AC 04 ?? <state>`:

| State | Meaning |
|---|---|
| 1 | complete |
| 2 | ignored |
| 3 | cancelled, `onFail(3)` |
| 4 | CRC failed, stop, `onFail(4)` |
| 5 | too large, `onFail(5)` |
| 6 | rewind, bytes 6..7 section BE |
| 7 | continue |

Example payload for one 100-byte file `gps1.bin`: `00 09 04 67 70 73 31 00 00 00 64 00 00 00 64 <100 bytes>`.

#### GPS notifications
Dir: watch->app. Source: `utefor/utecase.java:217-228`.

| Flag | Field (byte 5) | NotifyType |
|---|---|---|
| 0xAC01 | ==1: GPS enable (app starts location updates and `setGpsParams`) | 6146 |
| 0xAC02 | network param | 6150 |
| 0xAC03 | ephemeris required, operatorType | 7937 |

### 5c.9 Log download and FileService

`FileService.Callback`: `onProgress(sent, total)`, `onCompleted()`, `onFail(code, throwable)`. `FileService.MultiCallback`: `onFound(names)`, `onStart(name) -> File`, `onProgress(name, sent, total)`, `onCompleted(name)`, `onFail(code, throwable)`. [obs `com/yc/nadalsdk/listener/FileService.java`]. For watch faces, progress units are sections.

#### downloadRuntimeBetaLogFile (`01 D1 AA 04`)
Dir: app->watch. Source: `utefor/utelong.java:72-86,111-184`.
Request: short, `01 D1 AA 04`.
Response stream, head 0x01D1 flag 0xAA04:

| idx | Layout |
|---|---|
| 0 | `<idx:u16 BE=0> <total:u32 BE> <data>` |
| n | `<idx:u16 BE> <data>` |
| 0xFDFD | `FD FD <xor>` end (unchecked) |

Vendor stores data as uppercase hex in a text file with a line break every 320 chars. Failure: 701 "no data".

#### Device event report (`01 D1 AC 01`)
Dir: watch->app. Source: `utefor/utelong.java:115-127`.
`01 D1 AC 01 <n> <eventType> [eventInfo]`; n=1 type only, n=2 both. NotifyType 2571.

## 5d. App-side usage of the S7 protocol

This section documents what the vendor app actually sends, when, and with which values. Byte layouts are in the per-command sections. Public names are `UteBleConnection` methods.

Path aliases used in citations (all relative to SRC):

| Alias | Path |
|---|---|
| UWM | com/qcymall/earphonesetup/v3ui/mamager/watchmodel/UTEWatchManager.java |
| QWM | com/qcymall/earphonesetup/v3ui/mamager/QCYWatchManager.java |
| UDT | com/qcymall/earphonesetup/v3ui/mamager/watchmodel/ute2/UTE2DataTool.java |
| UWU | com/qcymall/earphonesetup/v3ui/mamager/watchmodel/ute2/UTE2WatchUtils.java |
| SST | com/qcymall/earphonesetup/v3ui/bean/SyncStartTime.java |
| QWB | com/qcymall/earphonesetup/v3ui/bean/QCYWatchBean.java |
| WSM | com/qcymall/earphonesetup/v3ui/mamager/WatchSettingInfoManager.java |
| S7/ | com/qcymall/earphonesetup/v3ui/activity/schedule/s7/ |

### 5d.0 Things the code does that a reimplementation should know first

All [obs] unless marked.

- **Most settings are not pushed at connect.** Units, hour format, language, DND, HR alerts, SpO2 switch and temperature unit (except via weather) are only written when the user changes them. The watch is treated as the source of truth for those. `sendUnitAndHourFormatToBLE` is a no-op on this backend (UWM:1520).
- **`setMotionGoal` ignores its arguments.** `sendTodayTargetCommand(type, value, switch)` always sends the full config from the bean, and connect calls it 3 times, so 3 identical writes (UWM:1493, QWM:6386).
- **`setTimeClock` is sent twice per connect:** once from status 142 and once directly after (UWM:178-180, QWM:1984).
- **Fitness sync is debounced.** `syncRateData`, `syncAllStepData`, `syncOxygenData` all call the same `readDataListStepHeartOxygen`, which refuses if the last run was under 30 s ago (UDT:149). So one connect does one `syncFitnessHistoryData`, using the `rateWatch` start time.
- **The S7 alarm UI talks straight to the connection**, bypassing the command queue (S7/AddEditS7AlarmVM.java:87).
- **App message-type numbers disagree with the SDK's `MessageType` constants** (see 5d.9). The app sends its own numbers unchanged.
- **Unbind sends nothing to the watch.** `unbindWatch()` is only `runNextCMD()` (UWM:870). See 5d.14.
- **Quirks you should not copy:** volume-down only refreshes watch volume during OTA (5d.10); GPS `speed` formula is wrong (5d.13); `getSportDateBean(WorkoutData)` multiplies a millisecond value by 1000 (5d.16); workout sync event calls the fitness sync (07-events, 1807).

### 5d.1 Backend capability flags

`UTEWatchManager` overrides that steer the sequence (UWM:246-393). Model check: `(modelId & 0xF000) == 0xB000` selects this manager (UWM:463); S7 itself is `modelId == 47860` (QWM:6187).

| Flag | Value | | Flag | Value |
|---|---|---|---|---|
| isSupportBT30Agreement | true | | isSupportReadWatchInfo | false |
| isSupportAccountIdBind | true | | isSupportReadRateSetting | false |
| isSupportCallReminder | true | | isSupportReadSitSetting | false |
| isSupportContacts | true | | isSupportReadTimeSystem | false |
| isSupportSOSContacts | true | | isSupportReadOxygenSetting | true |
| isSupportCustomizeSMSReply | true | | isSupportReadBreatheSetting | false |
| isSupportMultipleSports | true | | isSupportBandQuickSwitchSetting | false |
| isSupportMoodPressure | true | | isSupportBandFindPhoneFunction | false |
| isSupportMoodPressureSetting | true | | isSupportBloodPressureFunction | false |
| isSupportMoodpressureFatigue | false | | isSupportBreathRate | false |
| isSupportNewParameterSettingsFunction | true | | isSupport110SportsModes | false |
| isSupportAlertMinHeart | true | | isSupportOxygen | true |
| isSupportMusicControl | true | | isSupportQuaryLanuage | true |

S7-specific UI gates: SpO2 and mood have an on/off switch but no manual test and no time window (QWM:6239-6263); `nonSupportMood()` is true, so stress is the only real metric (QWM:6269).

### 5d.2 Command queue model

`QCYWatchManager.runCmd` appends to a FIFO (`cmdRunnableList`), and runs one item at a time on the handler (QWM:2630-2655, 2533-2583).

- The queue only starts once `isTimeSynced` is true, which status 6 sets (QWM:2651, 1554). Status 20 resets it (QWM:2138).
- Handler msg 1 runs the head and arms a 10 s watchdog (msg 2). The watchdog clears `isSyncing` and advances (QWM:2533-2547).
- `nextCMD` (`lambda$onStatusResult$13`) does nothing while `isSyncing()` is true. `isSyncing()` self-expires after 10 s (QWM:516, 2702-2714).
- A disconnect (status 19) clears the queue (QWM:2132). `runCmd` drops items when not connected (QWM:2646).
- The SDK call itself blocks on its response or timeout. So the app is strictly one-request-at-a-time, apart from direct calls that skip the queue.

### 5d.3 Connect sequence

**Client init** (once, UWM:824-838): `UteBleClient.initialize`, `setSupportUserIdPair(true)`, `setConnectStateListener`, `setDeviceNotifyListener`. Then `connect(mac)` (UWM:887).

State listener: 0 disconnected, 1 connecting, 2 connected (UWM:160-193). When state 2 arrives is SDK-internal, see 04-handshake.

**Direct phase on state 2**, in this exact order:

| # | Call | Values | Source |
|---|---|---|---|
| - | status 20 | loads SyncStartTime for mac, creates it if missing, registers SMS receiver | UWM:178, QWM:2135-2151 |
| - | status 142 | promotes `unBindWatch` to current device if pairing | UWM:179, QWM:1971-1979 |
| 1 | `setTimeClock` | see 5d.5 | QWM:1984 -> UWM:1598 |
| 2 | `setSmsReplyEnable(true)` | only if SP `quick_reply` is true | UWM:1599-1600 |
| - | HTTP only | dial list, menstrual data from server; no BLE | QWM:1989-1990 |
| 3 | `setTimeClock` | second time | UWM:180 |
| 4 | `setSmsReplyEnable(true)` | second time, same condition | UWM:1600 |
| - | status 6 | fills the queue below, sets `isTimeSynced` | UWM:181, QWM:1548 |
| 5 | `queryScreenOnDuration` | result stored as offScreenTime (seconds) | UWM:185 |
| 6 | `sendFindPhoneSwitchStatus(b)` | SP `SPKEY_FINDPHONE_SWITCH`, default **true** | UWM:191, 2208 |

**Queued phase**, built in status 6 (QWM:1554-1709). Items run in this order. No-op items are listed because they still occupy a slot.

| # | Call | Values | Source |
|---|---|---|---|
| Q1 | `queryDeviceCurrentLanguage` | negative result clamped to 0; stored as deviceLanguage. After OTA success instead `setLanguage(deviceLanguage)` | QWM:1567-1572, UWM:1236-1245 |
| async | `setFutureWeather`, `setTemperatureUnit`, `setTodayWeather` | queued whenever weather is available. Cache under 30 min is used, else network | QWM:1573, 5d.8 |
| Q2 | `queryDeviceBt3State` | see 5d.12 | QWM:1583, UWM:1526 |
| Q3 | `queryDeviceDoNotDisturb` | see 5d.7 | QWM:1606, UWM:1258 |
| Q4 | `setUserPhysicalInfo` | see 5d.6 | QWM:1624, 3854 |
| Q5 | `setAutoStress`, `setAutoMoodEnable`, `setAutoMoodInterval` | enable=moodPressureOpen, interval=moodPressureInterval (default 60) | QWM:1627, UWM:1075-1081 |
| - | setMoodPressureTimePeriod | no-op | UWM:1086 |
| Q6 | `setContinuousHeartRate(b)` | b=autoRateCheck | QWM:1633, UWM:1027 |
| Q7 | `setActivityRemind` | see 5d.7 | QWM:1641, UWM:1057 |
| - | sendUnitAndHourFormatToBLE | no-op | UWM:1520 |
| Q8 | `getBatteryInfo` | `percents` stored | QWM:2417, UWM:1309 |
| Q9-11 | `setMotionGoal` x3 | identical, see 5d.7 | QWM:6386, UWM:1498 |
| - | readStandbyDial | no-op | UWM:1868 |
| Q12 | `queryContinuousBloodOxygen` | stored as oxygenOpen; no write at connect | QWM:1668, UWM:1672 |
| Q13 | `queryAutoStress` | stored as moodPressureOpen | QWM:1678, UWM:2198 |
| - | setBreatheAutomaticTest/TimePeriod, setLostSwitch | no-ops | UWM:1096, 1101, 1299 |
| Q14 | `getMotionSummaryData` | today totals, see 5d.15 | QWM:1159, UWM:2044 |
| Q15 | `syncFitnessHistoryData(start, now)` | first of rate/step/oxygen | QWM:1160, UDT:680 |
| - | step sync, oxygen sync | debounced away, see 5d.15 | QWM:1161, 1168 |
| Q16 | `syncSleepHistoryData(start, now)` | | QWM:1162, UDT:609 |
| Q17 | `syncStressHistoryData(start, now)` | | QWM:1171, UDT:842 |
| Q18 | `syncWorkoutHistoryData(start, now)` | | QWM:1177, UDT:861 |
| - | sendEndCallToBle | no-op | UWM:892 |

[inf] A minimal client needs: `setTimeClock`, battery, then history sync. Everything else in the list is either state refresh or user-config replay.

**Reconnect policy:** on status 19, reconnect after 30 s, at most twice; counter resets on a successful connect (QWM:2128-2131). Classic-BT profile connect also triggers a reconnect attempt (QWM:1240-1295).

### 5d.4 First-time pairing

| Step | Who | What | Source |
|---|---|---|---|
| 1 | App | `connect(mac)`, new device held in `unBindWatch` | QWM:826-827 |
| 2 | Watch | `DEVICE_PAIRED_STATE_NOTIFY` (604) with `pairedState==1` | UWM:511-516 |
| 3 | App | status 141 -> `setHonorAccount`, `currentHuid = String.valueOf(userId)` | QWM:1959-1966, UWM:1555-1560 |
| 4 | Watch | disconnects (restart) for models 47860, 36081, 36082 | QWM:6223 |
| 5 | App | on disconnect event 1001, rebind after 8000 ms | activity/bind/PairReadyActivity.java:162-163 |
| 6 | App | state 2 -> status 142 -> EventBus 1024 -> pairing complete | QWM:1987, PairReadyActivity.java:174-185 |

`pairedState != 1` -> status 146: pairing failed, user tapped cancel on the watch (UWM:520, QWM:2020-2023).

[inf] Step 4 is inferred from the method name `isUserIDRestartDevice` plus the 8 s rebind. [obs] the app only needs a decimal string here; any stable numeric string should work. [unk] whether the watch rejects a different id later; `uteelse` handles account judgment, see 04-handshake.

### 5d.5 Time

`syncBLETime` (UWM:1586-1603):

| Field | Value |
|---|---|
| timeSeconds | `now_ms / 1000` (int, UTC epoch) |
| timeZone | `tzOffsetSeconds / 3600` signed integer hours, truncated toward zero (UWU:267) |
| minuteOffset | `(tzOffsetSeconds % 3600) / 60`, signed (UWU:272) |

Offset is the current one including DST. Example UTC+5:30: timeZone=5, minuteOffset=30. UTC-3:30: timeZone=-3, minuteOffset=-30.

Also called from `updateDateTime`, which first wipes all `SyncStartTime` rows (QWM:5380).

### 5d.6 User profile

`setUserPhysicalInfo`. The args are computed in `lambda$sendStepLenAndWeightToBLE$78` (QWM:3866-3910), then UWM:1466-1481 uses only four of them.

| Field | Rule | Default / clamp |
|---|---|---|
| gender | 1 = male, 2 = female. Male unless server gender string is exactly `"2"` | null -> male |
| age | `age` field is a date-like integer. If `>100`: `currentYear - first4Digits` | null, 0, or `<=100` -> **20**; computed 0 -> 20 |
| height | cm. If unit==2 (inch): `round(h*0.0254*100)` | clamp 67..240 (verified in fallback) |
| weight | kg rounded. If unit==2 (lb): `w*0.4535924` | null -> 50; `<10` -> 10; `>255` -> **300** [obs] |

The other args (offTime, goals, HR alerts, unit flags) are ignored on this backend.

### 5d.7 Settings writes

Each runs when the user changes the value unless 5d.3 lists it. All are skipped during OTA (`isOTAing`).

**Units.** `setLengthUnits(n)`: app deviceUnit 1 metric -> n=0; deviceUnit 2 imperial -> n=1 (UWM:1199, SettingUnitListActivity.java:33; DeviceLanguageUtil getUnitStringRes). Bean default 1.

**Temperature.** `setTemperatureUnit(n)`: 0 Celsius, 1 Fahrenheit, passed straight through (UWM:1205, SettingUnitListActivity.java:34). Server key `fahrenheit`.

**Hour format.** `setTimeDisplay` (UWM:1214-1217):

| App deviceHourType | Meaning | timeFormat | dateFormat |
|---|---|---|---|
| 1 (default) | 24 h | 2 (TIME_HOUR_24) | 1 (DATE_YYYY_MM_DD), always |
| 2 | 12 h | 1 (TIME_HOUR_12) | 1, always |

**Language.** `setLanguage(n)`, n is the raw value from `queryDeviceSupportLanguage`; the UI lists those, dropping negatives (UTEWatchSettingInfoManager.java:195-206). No mapping happens on write (UWM:1227). See 5d.17.

**Screen-on duration.** `setScreenOnDuration(s)` seconds. S7 UI offers exactly 5, 10, 15 (WSM:174). Bean default 5 (QWB:673). `queryScreenOnDurationList` exists on UWM but no caller was found [obs].

**Raise to wake.** `setScreenAutoLight(b)` (UWM:1294).

**DND.** `setDoNotDisturb` (UWM:1276-1285):

| Field | Value |
|---|---|
| allDayEnable | false, always |
| timingEnable | switch |
| fromTimeHour / Minute | `start / 60`, `start % 60` |
| toTimeHour / Minute | `end / 60`, `end % 60` |
| closeVibration | true, always |
| closeMessageRemind | true, always |

Read path (UWM:1263-1267): allDayEnable -> disturbFirmwareOpen; timingEnable -> disturbOpen; times to minutes. UI shows all-day as 00:00-23:59 (SettingSecondActivity.java:214-216; the inlined constant is 1439 [inf]). SDK bean defaults: 22:00-08:00, not sent unless user saves.

**Sedentary.** `setActivityRemind` (UWM:1057-1065):

| Field | Value |
|---|---|
| enable | switch |
| fromTimeHour/Minute, toTimeHour/Minute | minutes-of-day split by 60 |
| remindInterval | minutes; **S7 UI only offers 60** (SettingSecondActivity.java:190-198) |
| cyclePeriod | 127 (0x7F), always |

At connect the server value is replayed unchanged, so an unset interval goes out as 0 [inf]. Start/end clamp to 0..1440 (QWB:1093-1110).

**Drink reminder.** Not present for this backend. No drink call exists in UWM or the S7 UI; the `drink` hits are only in other watch families' schedule code [obs].

**Goals.** `setMotionGoal` (UWM:1498-1505):

| Field | Value |
|---|---|
| motionType | 1 |
| goalType | 1 |
| goalStep | stepTask; default 8000 if `<=0` (QWB:686) |
| goalCalorie | calTask, unscaled; default 300 if `<=0` (QWB:1205) |
| goalDistance | `(int)(distanceTarget * 1000)`; distanceTarget default 1.0 if `<=0` (QWB:696) |
| goalDuration | 3600, always |

Server-parse defaults are different: stepTask 10000, calTask 2000, distanceTarget 10.0 (QWB:1040-1046). [inf] distanceTarget is km, so goalDistance is metres. Imperial input is converted before saving (activity/step_count/WatchTodayTargetActivity.java:175).

**HR alerts.** `setHighestRemind`, `setLowestRemind`, both `RemindConfig{enable, warningLimit}`.

| User action | Calls | Source |
|---|---|---|
| Master switch | `setHighestRemind(z, maxHeart)` then `setLowestRemind(z, minHeart)` | UWM:1826-1829 |
| Change max | `setHighestRemind(true, v)` | UWM:1859 |
| Change min | `setLowestRemind(true, v)` | UWM:1846 |

Fallback when bean is null: 160 max, 60 min. Changing a value force-enables that side even if the master switch is off [obs]. `setWatch24HourRate` -> `setContinuousHeartRate(b)` (UWM:1027).

**SpO2 switch.** `setContinuousBloodOxygen(b)`; the interval arg is not sent (UWM:1037). Time-window calls are no-ops (UWM:1042, 1047).

**Stress/mood switch.** `setAutoStress({enable, interval})`, `setAutoMoodEnable(enable)`, `setAutoMoodInterval({interval})` in that order, same interval (UWM:1075-1081). UI choices: 10, 30, 60, 120, 180, 240, 360, 480 minutes (SettingSecondActivity.java:224; constant is 480 [inf]). Note `setAutoStress` returns a response that the app logs but does not check.

**Find watch.** `setFindWearCmd(1)` (UWM:1189). **Find-phone enable.** `sendFindPhoneSwitchStatus(b)` (UWM:2208).

**Camera.** `setShakeMode(b)` -> `sendCameraPermission(b)`, then for true: `setCameraStatus(1)`, `setCameraStatus(0)`; for false: `setCameraStatus(2)` (UWM:1352-1357). Runs on camera screen enter/exit.

**Menstrual.** `setMenstrualCycleData` then `setMenstrualNotifyAbility` (UWM:1775-1801):

| Field | Value |
|---|---|
| historyCycleSize, futureCycleSize | 1, 1 |
| modifyTime | local-midnight epoch of start date `yyyyMMdd` |
| manualMenstrualDays, manualCycleDays | duration, cycle |
| list[0].menstrualStartTime | start epoch |
| list[0].menstrualEndTime | `start + (duration-1)*86400` |
| list[0].easyToPregnantStartTime | first ovulation-type day (`type==1`), or start if none |
| list[0].easyToPregnantEndTime | that + `count*86400` |
| list[0].cycleDays, isManual | cycle, true |
| notify ability | `[MenstrualNotify(1, z), MenstrualNotify(2, z)]` |

**No S7 implementation (no-ops):** `setWatchPassword`, `readWatchPassword`, `setStandbyDial`, `setLostSwitch`, `requestRateSetting`, `sendRateTestCommand`, `sendBloodPressureTestCommand`, `startOxygenTest`, `startBreatheTest`, `startTestMoodPressureFatigue`, `activeMoodAlgorithm`, `sendQQWeChatVibrationCommand`, `deleteAllMoodPressureData`, `deleteWatchLocalDBData`, `deleteCustomizeSMS`, `queryRateAllInfo`, `getDailyGoal`.

- **Password:** none on the S7 backend, read and set are empty methods (UWM:412, 428).
- **Menu / card ordering:** none. `getMainMenu`, `setMenuPage`, quick-switch queries only call `runNextCMD()` (UWM:1811-1818, 1510, 1571).
- **Schedule:** none. The schedule row is hidden for S7 (`tvSchedule` GONE, WatchSetting2Fragment.java:236-241). S7 only has alarms.

### 5d.8 Weather

Trigger points: connect (cache allowed), and `WEATHER_DATA_REQUIRED` (3844, forces network fetch). Cache rule: under 30 min since last UI sync reuse cached data, and push to the watch if `syncWatch` or more than 5 min since last push (com/qcymall/utils/gps/WeatherManager.java:68-87).

Order on the wire: `setFutureWeather`, `setTemperatureUnit`, `setTodayWeather` (UWM:1372-1373, UWU:157).

**App code -> SDK phenomenon** (`getUTE2WeatherCode`, UWU:32-134). Input is an icon-code string [inf: QWeather/HeWeather icon set]. Non-numeric input is treated as 101.

| App code | SDK | | App code | SDK |
|---|---|---|---|---|
| 100, 150 | 0 | | 501 | 18 |
| 101-103, 151-153 | 1 | | 313 | 19 |
| 104 | 2 | | 507, 508 | 20 |
| 300, 301, 350, 351 | 3 | | 314 | 21 |
| 302, 303 | 4 | | 315 | 22 |
| 304 | 5 | | 316 | 23 |
| 305 | 7 | | 317 | 24 |
| 306 | 8 | | 318 | 25 |
| 307 | 9 | | 408 | 26 |
| 310 | 10 | | 409 | 27 |
| 311 | 11 | | 410 | 28 |
| 312 | 12 | | 504 | 29 |
| 457 | 13 | | 503 | 30 |
| 400 | 14 | | 502 | 53 |
| 401 | 15 | | anything else | 99 |
| 402 | 16 | | | |
| 403 | 17 | | | |

SDK code 31 is unreachable: the 507/508 test at UWU:130 sits after the earlier one at UWU:97. The app never emits 6. [unk] the human meaning of each SDK code; [inf] 0 sunny, 1 cloudy, 2 overcast, from the QWeather input codes.

**`setTodayWeather`** (`TodayWeatherConfig`, UWU:138-213):

| Field | Value | Fallback |
|---|---|---|
| unit | 1 if celsiusFahrenheitValue==1, else 0 | 0 |
| pm25 | `int(nowWeather.pm25)` | 5 if null or bad (fallback verified) |
| cityName | nowWeather.cityName | |
| aqi | `int(nowWeather.aqi)` | 200 if null or bad |
| hum | `int(nowWeather.humidity)` | 50 if bad |
| currentTemperature | nowWeather.temp | |
| highest, lowest | weather[0].tempMax, tempMin | unset if list empty |
| phenomenon | mapped nowWeather.icon | |
| publishTime | `obsTimeLong / 1000` (seconds) | |

Temperatures are passed as received, with no C/F conversion in the app [obs]. [unk] whether the app's server returns F when unit is F, so convert on your side if your source is Celsius and check against the temperature section.

**`setFutureWeather`** (`FutureWeatherConfig`, UWU:217-249), despite the "7 day" name it is 24 hours plus 6 days:

| List | Count | Entry |
|---|---|---|
| hourWeatherList | 24 | i=0..23: timestamp = today with hour set to i, **keeping current minute/second**; phenomenon and temperature = **current** values for all 24 |
| dayWeatherList | 6 | i=1..6: timestamp = `now + i*86400`; phenomenon = mapped `iconDay`; highest/lowest = tempMax/tempMin of weather[i] |
| weatherUpdateTimeStamp | 1 | now, seconds |

`weather` must have at least 7 entries (index 0 is today). Fewer throws and the entire future call is silently skipped (UWU:240-247). The hourly list is a flat fill, not a forecast. A real hourly forecast should work the same [inf].

### 5d.9 Notifications

`sendNoticeToBle(title, content, type, pkg)` (UWM:849-866). `type==0` is treated as a call; anything else as a message.

`MessageInfo`: `type`, `title`, `sourcePackage`, `content`, `vibrate=true`. `appName`, `contact`, `phoneNumber`, `id` are left unset, so those TLVs are absent (encoder at utefor/utevoid.java:249-302).

Source of `type`: `appType` from res/raw/notification_apps.json, looked up by package (NotificationCollectorService.java:105-128). `sendTextToBle` with negative type maps to 4 (UWM:842).

| appType | Package | Name | | appType | Package | Name |
|---|---|---|---|---|---|---|
| 1 | com.tencent.mobileqq | QQ | | 14 | com.viber.voip | Viber |
| 2 | com.tencent.mm | WeChat | | 15 | com.kakao.talk | KakaoTalk |
| 3 | (SMS receiver) | SMS | | 16 | com.vkontakte.android | VKontakte |
| 4 | any user-added app | Other | | 17 | com.snapchat.android | Snapchat |
| 5 | com.facebook.katana | Facebook | | 19 | com.google.android.gm | Gmail |
| 6 | com.twitter.android | Twitter | | 21 | com.tumblr | Tumblr |
| 7 | com.whatsapp | WhatsApp | | 22 | com.pinterest | Pinterest |
| 8 | com.skype.raider | Skype | | 23 | com.google.android.youtube | YouTube |
| 11 | jp.naver.line.android | Line | | 24 | org.telegram.messenger | Telegram |
| 12 | com.linkedin.android | LinkedIn | | 27 | com.zing.zalo | Zalo |
| 13 | com.instagram.android | Instagram | | 28 | com.imo.android.imoim | Imo |

Rules from NotificationCollectorService.java:105-128:

- Sent only if title and content are both non-empty and the app's `isNotify` is on. Emoji are stripped (except S9).
- Packages with no DB row fall back to a `default.other` row. Nothing saves such a row (it is in-memory only in SettingNotificationActivity.java:78-79), so those notifications are dropped [obs]. If it did exist its appType would be 0, routing to `notifyIncomingCall`. Apps the user adds are saved with appType 4 (SettingNotificationOtherActivity.java:80).
- appType 3 is excluded here to avoid duplicates; SMS comes from the SMS broadcast receiver with `type=3`, `pkg=""`, title = contact name or number (QWM:1341).

**Conflict.** The SDK's `MessageType` says 2=SMS, 3=WeChat, 11=QQ, 26=WhatsApp, and so on (com/yc/nadalsdk/constants/MessageType.java), but the app writes its own numbers unchanged into TLV `AB08` (utefor/utevoid.java:297). [unk] which numbering the firmware uses for icons. `sourcePackage` (TLV `AB06`) is also sent, and may drive the icon. Copy the app's numbers plus the package name to match observed vendor behaviour.

Encoder limits: the UCS-2 hex of title and content is limited to 488 hex chars (122 characters). Longer text is cut to 476 hex chars (119 characters) plus `...` (utefor/utevoid.java:274, 294).

`sendNoticeRemRemoved` is not implemented; dismissals are not forwarded.

### 5d.10 Music

`setMusicAppPlayInfo` (`MusicAppPlayInfo`, UWM:978-1017):

| Field | Value |
|---|---|
| songName | last media content, only if known |
| singerName | last media artist, only if known |
| playState | 3 playing, 2 paused |
| currentVolume, maxVolume | Android stream volume, current and max |

Sent on: track change, play state change, `MUSIC_APP_STATUS` from watch, and volume changes. Replies to the watch are in 07-events.

Volume-down bug (confirmed in bytecode): for control=6 the refresh runs only when `isOTAing` is true, opposite to control=5 (UWM:722, 728). A reimplementation should refresh in both.

### 5d.11 Calls, quick reply, contacts

**Incoming call flow** (QWM `MyPhoneStateListener`, ~QWM:4670-4716):

| Phone state | Action |
|---|---|
| RINGING, call notify on | store number via `sendPhoneNumber`, then after `max(1000, call_timeout)` ms (1000 if the option is off): `notifyIncomingCall(name, number)` |
| OFFHOOK | cancel the pending message; `notifyHangup()` |
| IDLE | cancel the pending message; `notifyHangup()` |

`name` = contact name, else number, else the literal `来电` if no number; emoji filtered. `number` is `""` if unavailable (UWM:852-855). `notifyMissedCall` is never called [obs]. `notifyHangup` is used for both answered and ended.

**Quick reply.**

| Action | Call | Source |
|---|---|---|
| Toggle | `setSmsReplyEnable(z)`; SP `quick_reply` saved | activity/settings2/sms/SMSQuickReplyActivity.java:83-84, UWM:1713 |
| Save list | `syncSmsReplyContent(first 5 strings, listener)` | UWM:1725-1730 |
| Empty/null list | nothing sent | UWM:1720, 1729 |
| Every connect | `setSmsReplyEnable(true)` if SP on | UWM:1600 |

Listener state 2 or 3 advances the queue (UWM:1734). [unk] exact meaning of 2 vs 3; [inf] success vs failure. Max 5 entries is enforced by the app. Reject handling is in 07-events (1026).

**Contacts.** `syncContactsInfoToDevice(list, listener)` (UWM:1126-1149):

| Field | Value |
|---|---|
| name, phone | from selection |
| pinYin, note | null from this UI (`ContactsInfo(name, phone)` constructor) |
| checked | false |

Limit: `contactsMaxNum` from server, default **50** (QWB:1509, SelectContactsActivity.java:133-135). Delete all = same call with an empty list (UWM:1157). Whole-list replace, no incremental update. Listener state 2 or 3 ends it.

**Emergency contact.** `syncSosCallInfo([{name, phone}])`. Max **1**: only `list[0]` is used, and `onQuerySosContactsCount(1)` is hard-coded (UWM:1162-1178). Empty list sends nothing, so the app cannot clear SOS on the watch (UWM:1171, EmergentContactsVM.java:199-200).

### 5d.12 BT3 (classic Bluetooth)

`queryDeviceBt3State` returns name, address, `deviceBtSwitch`, paired, connected (UWM:1526-1536).

`onDeviceBt3State` (QWM:5656-5708):

| Condition | Action |
|---|---|
| switch != 1 | only posts connect status to UI |
| switch == 1, address in bonded list | connect HFP + A2DP profiles |
| switch == 1, not bonded | classic scan 30 s x 6, `createBond` on matching address |
| switch == 1 | saves address under `SP_BLE_ADDRESS+mac` for later unpair |

`openDeviceBt3(z)` (UWM:1540-1546), from the Telephone screen toggle: always `setNotificationConfig({notificationEnable:true, incomingEnable:true})` first, then `openDeviceBt3(z)`. Note that enable config is sent even when z is false.

### 5d.13 Workouts started from the app, and GPS

**Start/stop.** `setDeviceOperator` (UWM:1377-1423):

| Field | Start | Stop |
|---|---|---|
| operatorType | 1 | 4 |
| sportType | 1 | 1 |
| workoutType | app sport id (5d.18) | same |
| operationTime | now, seconds | now |
| startTime | start epoch | same start epoch |
| forbidPause | true | true |
| distance / calorie / duration | one set per goal type (below) | unset |

Goal type (SportManager): 1 -> distance=goal.distance; 2 -> calorie=goal.calories*1000; 3 -> duration=goal.duration. Before start the app calls `getDeviceOperatorState`; `monitorState==0` means free (UWM:2104-2110).

**Pause/resume** (UWM:1432-1441): operatorType 2 if switchStatus==22, else 3; only `operatorType` and `startTime` are set.

GPS sports are ids 1, 2, 8, 35, 36 (SportUtil.java:29). They start location updates when the app starts them, or when watch sends `GPS_DEVICE_PARAM` enable.

**GPS params.** `setGpsParams([one entry])` per Android GPS fix, min 1000 ms (SportGPSManager.java:135, UWM:2141-2179):

| Field | Value |
|---|---|
| speed | `(int)(totalDistanceM * 10 / secondsSinceLastFix)`, 0 if either is `<=0` |
| distance | `(int)(segmentMetres * 10)`; 0 on first fix |
| totalDistance | `(int)(totalMetres * 10)` |
| startTime, endTime | previous fix time, now (seconds) |
| gpsLatitude, gpsLongitude | raw doubles |
| gcj02Latitude, gcj02Longitude | same values: `converterQLatLng` is an identity function here (com/qcymall/utils/gps/GpsUtilsKt.java:10) |
| altitude | `(int)` metres |
| bearing, accuracy | from fix |

Bug: `speed` divides cumulative distance by the last interval, so it grows through the workout. [inf] intended units are 0.1 m/s; send `segment*10/dt`. Distance uses a spherical formula in SportExtKt.java:69.

**Live relay** is in 07-events (5905).

### 5d.14 Alarms (S7 UI)

Direct calls, no queue. `getAlarmList()` on screen open (S7/AlarmS7Activity.java:215); `setAlarmList(fullList)` for every change. It is always a whole-list rewrite.

`Alarm` fields:

| Field | Add | Edit | Limit |
|---|---|---|---|
| index | `list.size() + 1` | unchanged | 1-based |
| name | label text | label text | max 6 by `String.length()`; longer rejected with a toast (S7/AddEditS7AlarmActivity.java:283) |
| hour | wheel | wheel | 0-23 |
| minute | wheel | wheel | 0-59 |
| cycle | bitmask | bitmask | see below |
| enable | true | unchanged | toggled by list switch |
| cycleList | unused | unused | |

Defaults on add: current time, cycle=0 (S7/AddEditS7AlarmActivity.java:203-222). The label field's displayed text is what is saved; it is `""` unless the user typed one [inf from `getRightText`].

`cycle` bits (com/yc/nadalsdk/constants/WeekCycle.java, DialogAffairPopup.java:90-114):

| Bit | Value | Day |
|---|---|---|
| 0 | 0x01 | Sunday |
| 1 | 0x02 | Monday |
| 2 | 0x04 | Tuesday |
| 3 | 0x08 | Wednesday |
| 4 | 0x10 | Thursday |
| 5 | 0x20 | Friday |
| 6 | 0x40 | Saturday |

Special values: 0 once, 62 (0x3E) Mon-Fri, 127 (0x7F) every day. Selecting "once" clears the others.

Gotchas:

- Deleting removes the entry and rewrites the list **without renumbering** (S7/AlarmS7Activity.java:172-185, 242-255). A later add can then produce a duplicate index: from indexes 2,3 a new alarm gets 3 [obs]. A reimplementation should use `max(index)+1` or renumber.
- The app imposes no maximum count. [unk] firmware limit; check the alarm section.
- Enable toggle sends `adapter.getData()`, which is the same list contents (S7/AlarmS7ListAdapter.java).

### 5d.15 Incremental sync

**SyncStartTime** is a local DB row per mac (SST). `*Watch` columns are device-sync cursors, format `yyyyMMddHHmm`, local time. `*Service` columns track server upload and are irrelevant here.

`updateWatchTime(t)` stores `now - 60 s` (SST:47-49, 55-83).

| Completion signal | Cursor updated | Source |
|---|---|---|
| status 82 | rateWatch | QWM:1447 |
| status 2 | stepWatch | QWM:1363 |
| status 124 | oxygenWatch | QWM:1856 |
| status 5 | sleepWatch | QWM:1506 |
| result 88 | sportWatch | QWM:5532 |
| onMoodPressureSyncSuccess | moodPressureWatch | QWM:5829 |

Statuses 82, 2, 124 fire together after a fitness sync, regardless of `isSuccess` (UDT:818-822, 881-887). So **a failed sync still advances the cursors** [obs]. Same for sleep (UDT:641), workout (UDT:870) and stress (UDT:847). A reimplementation should advance only on success.

The row is created at connect if missing, deleted on unbind and on `updateDateTime` (QWM:461, 5381).

**Range computation** (UDT:600-609, 653-680, 827-842, 853-861). All are `(startSec, endSec)` int epoch.

| Type | Input cursor | start | end |
|---|---|---|---|
| Fitness | rateWatch (first caller) | `cursor - 3600` | now |
| Sleep | sleepWatch with last 4 chars replaced by `0000` (QWM:933-945) | `cursor - 3600`, so 23:00 the day before | now |
| Stress | moodPressureWatch | `cursor - 3600` | now |
| Workout | sportWatch | `cursor - 3600` | now |

Empty or unparsable cursor: `start = now - 604800` (7 days). `end` for all is current time.

Triggers:

| Trigger | Action | Source |
|---|---|---|
| Connect | full sync | QWM:1703 |
| Pull-to-refresh | `syncAllWatchData` | fragment/WatchStatusFragment.java:306 |
| Device main screen | `syncTodayData` only | v2ui/fragment/DeviceMainFragment.java:418 |
| `FITNESS_DATA_UPDATE` | fitness sync | 07-events |
| Watch-started workout ended | workout sync after 1 s | QWM:5501 |
| App workout finished | workout sync after 3000 ms on S7, 1000 ms otherwise | activity/sport/SportFinishActivity.java:198 |

**Today totals.** `getMotionSummaryData` (UWM:2044-2092):

- `heartRate.rate`, and time = `(timestamp - localMidnightSec) / 60` minutes.
- steps = sum `motionDetail.step`.
- distance km = `sum(motionDetail.distance) / 1000`, so raw is metres.
- calories = `sum(motionDetail.calorie)`, unscaled.

### 5d.16 Result conversion

**Steps** (`checkStepData`, UDT:182-357). Each `FitnessStepData`: `calendar` (`yyyyMMdd`), `step`, `distance` int, `calories` float, `startTime` sec.

- Stored as: distance*100, calories*1000. Later divided by 100000 and 1000. So raw distance is metres and raw calories kcal [inf], output km and kcal.
- De-duplicated against saved rows with `time_stamp > today-of-cursor midnight`.
- Hour bucket: `((ts - dayMidnight) / 3600) * 60 + 60` integer division, i.e. the end-of-hour in minutes (60, 120, ...).
- Only days present in the new batch are re-aggregated. Per-day row: total steps, calories, distance. Walk and run fields are filled with the same totals. Duration is always 0 because it is never set from the source.

**Heart rate** (UDT:690-809). Thinning before saving; a sample is kept if **any** of: at least 500 s since the last kept sample, or it equals the group's max, or its min (verified in fallback; the Java rendering shows `< 500`, which is wrong).

- Value = `rate`, replaced by `heartRateMax`/`heartRateMin` when flagged.
- Time fields are `next.calendar`, `next.time`.
- On save, keep only `0 < rate < 254` (UDT:378). [inf] 254/255 are invalid markers.

**SpO2** (OxygenDataBean.java:61-68): calendar, time, startDate = `calendarTime` reformatted to `yyyyMMddHHmm00`, value = `oxygenValue`.

**Stress** (UDT:414-421): `MoodPressBean(calendar, time, mood=0, pressure=pressureValue, fatigue=0, ...)`. Only pressure is real.

**Sleep** (`handleMessage` 3 and `checkSleepData`, UDT:609-638, 495-580). Uses only `startTime` and `sleepType` per record.

| SDK sleepType | Meaning | Intermediate node | QCY colorIndex |
|---|---|---|---|
| 1 | deep | 5 | 0 |
| 2 | light | 4 | 1 |
| 3 | wake | 2 | 2 |
| 4 | REM | 3 | 3 |
| 7 | session start | 1 (enter) | - |
| 8 | session end | 6 (quit) | - |
| other | ignored shape | 0 | -1 |

Records are de-duplicated, then walked newest to oldest, in the order the SDK delivered (assumed ascending):

1. Node 8: opens a session. Calendar = **wake-up** date. End time = that minute.
2. Stage node: segment runs from this node's timestamp to the **next record's** timestamp. Adds to awake/rem/light/deep seconds; each wake segment increments awakeCount.
3. Node 7: closes the session. Begin time set. `totalMinutes = (quitTs - enterTs - awakeSeconds) / 60`. Stage totals become minutes.
4. If total `< 180` min: saved as a nap (`SleepSnoozeDataBean`) with stages dropped. Else saved as main sleep.

`SleepData.isSnooze` from the SDK is ignored; the 180 minute rule decides. All times are minute-of-day in local time. Sample records in `testSleepData` (UDT:452) show real shape, e.g.:

```
{"calendar":"20240524","calendarTime":"2024-05-24 00:28","startTime":1716481740,"endTime":1716481740,"sleepTime":0,"sleepType":7,"time":28,"isSnooze":false}
{"calendar":"20240524","calendarTime":"2024-05-24 00:34","startTime":1716482040,"endTime":1716483180,"sleepTime":19,"sleepType":1,"time":34,"isSnooze":false}
{"calendar":"20240524","calendarTime":"2024-05-24 08:36","startTime":1716510960,"endTime":1716510960,"sleepTime":0,"sleepType":8,"time":516,"isSnooze":false}
```

So types 7 and 8 are zero-length markers, `sleepTime` is minutes, `time` is minute-of-day [inf from sample].

**Workout history** (`getSportDateBean(WorkoutData)`, UDT:906-963):

| Bean | Source | Scaling |
|---|---|---|
| bleSportsDistance | distance | /1000 to 2 digits; raw metres [inf] |
| bleSportsCalories | calories | `(int)` |
| bleAverageRate, MaxRate, MinRate | heart, maxHeart, minHeart | none |
| bleAveragePace | pace | none |
| bleStepCount, bleSportsCount | step, count | none |
| currentSportsModes | sportsType | none (5d.18) |
| startDateTime, endDateTime | strings, used as dedupe key | |
| time | duration | if `<=0`: end-start, which is **milliseconds** (bug) |
| bleAllRate | recordDetailDataList JSON | `toHexString(hr)` concatenated, skipping 0 |
| bleAllPace | same | int array of pace, skipping 0 |

Bug: `jCurrentTimeMillis` is already ms from `parse().getTime()` and is then fed to `new Date(1000 * ...)` (UDT:910, 920). The result (`calendar` variable) is unused, so harmless.

**Workout finish report** (`getSportDateBean(RecordSummaryReport)`, UDT:965-1028), used only for app-started workouts: distance/1000, calorie raw, startTime/endTime in seconds, step copied to both step and count, calendar = today, HR and pace from live samples.

### 5d.17 Language table

97 entries from `UTE2LanguageType`. The value is what `setLanguage` sends and `queryDeviceCurrentLanguage` returns. UNIT_METRIC=0, UNIT_IMPERIAL=1 are in the same class.

| Value | Hex | Name | Phone locale | Note |
|---|---|---|---|---|
| 0 | 0x00 | SYSTEM |  |  |
| 1 | 0x01 | CN | zh_CN |  |
| 2 | 0x02 | EN | en |  |
| 3 | 0x03 | KO | ko |  |
| 4 | 0x04 | JA | ja |  |
| 5 | 0x05 | DE | de |  |
| 6 | 0x06 | ES | es |  |
| 7 | 0x07 | FR | fr |  |
| 8 | 0x08 | IT | it |  |
| 9 | 0x09 | PT | pt |  |
| 10 | 0x0A | AR | ar |  |
| 12 | 0x0C | HI | hi |  |
| 13 | 0x0D | PL | pl |  |
| 14 | 0x0E | RU |  |  |
| 15 | 0x0F | NL | nl |  |
| 16 | 0x10 | TR | tr |  |
| 17 | 0x11 | BN |  |  |
| 18 | 0x12 | UR | uk |  |
| 19 | 0x13 | IN | in |  |
| 20 | 0x14 | PA | pa |  |
| 21 | 0x15 | TH | th |  |
| 22 | 0x16 | CS | cs |  |
| 23 | 0x17 | HK |  |  |
| 24 | 0x18 | IW | iw |  |
| 25 | 0x19 | SK | sk |  |
| 26 | 0x1A | HU | hu |  |
| 27 | 0x1B | RO | ro |  |
| 28 | 0x1C | BE | be |  |
| 29 | 0x1D | SQ | sq |  |
| 30 | 0x1E | DZ | dz |  |
| 31 | 0x1F | AM | am |  |
| 32 | 0x20 | AZ | az |  |
| 33 | 0x21 | GA | ga |  |
| 34 | 0x22 | OC | oc |  |
| 35 | 0x23 | OR | or |  |
| 36 | 0x24 | OM | om |  |
| 37 | 0x25 | EU | eu |  |
| 38 | 0x26 | BG | bg |  |
| 39 | 0x27 | BS | bs |  |
| 40 | 0x28 | FA | fa |  |
| 41 | 0x29 | FIL | fil |  |
| 42 | 0x2A | KM | km |  |
| 43 | 0x2B | GU | gu |  |
| 44 | 0x2C | KK | kk |  |
| 45 | 0x2D | HT | ht |  |
| 46 | 0x2E | HA | ha |  |
| 48 | 0x30 | CA | ca |  |
| 49 | 0x31 | KN | kn |  |
| 50 | 0x32 | XH | xh |  |
| 51 | 0x33 | HR | hr |  |
| 52 | 0x34 | QU | qu |  |
| 53 | 0x35 | KU | ku |  |
| 55 | 0x37 | LB | lb |  |
| 56 | 0x38 | RW | rw |  |
| 57 | 0x39 | DA | da |  |
| 59 | 0x3B | RM | rm |  |
| 60 | 0x3C | MG | mg |  |
| 61 | 0x3D | MR | mr |  |
| 63 | 0x3F | ML | ml |  |
| 64 | 0x40 | MS | ms |  |
| 65 | 0x41 | MK | mk |  |
| 66 | 0x42 | MAI | mai |  |
| 67 | 0x43 | GV | gv |  |
| 68 | 0x44 | MY | my |  |
| 69 | 0x45 | NAP | nap |  |
| 70 | 0x46 | NE | ne |  |
| 71 | 0x47 | NO | no |  |
| 72 | 0x48 | PS | ps |  |
| 73 | 0x49 | NY | ny |  |
| 74 | 0x4A | SV | sv |  |
| 75 | 0x4B | SR | sr |  |
| 76 | 0x4C | SI | si |  |
| 77 | 0x4D | SL | sl |  |
| 78 | 0x4E | SW | sw |  |
| 79 | 0x4F | CEB | ceb |  |
| 80 | 0x50 | SO | so |  |
| 81 | 0x51 | SM | sm |  |
| 82 | 0x52 | TL | tl |  |
| 83 | 0x53 | TG | tg |  |
| 84 | 0x54 | TE | te |  |
| 85 | 0x55 | TA | ta |  |
| 86 | 0x56 | TI | ti |  |
| 87 | 0x57 | TK | tk |  |
| 88 | 0x58 | UK | uk |  |
| 89 | 0x59 | UZ | uz |  |
| 90 | 0x5A | EL | el |  |
| 91 | 0x5B | SD | sd |  |
| 93 | 0x5D | SYR | syr |  |
| 94 | 0x5E | IG | ig |  |
| 95 | 0x5F | ILO | ilo |  |
| 96 | 0x60 | ID | id |  |
| 97 | 0x61 | YO | yo |  |
| 98 | 0x62 | FI | fi |  |
| 99 | 0x63 | VI | vi |  |
| 100 | 0x64 | ZU | zu |  |
| 101 | 0x65 | MN | mn |  |
| 102 | 0x66 | ES_BR | es_BR | SDK LanguageType has 103 |

Only in SDK `LanguageType`: LA=54, ES_419=102, ES_UY=104, ES_US=105, ES_PH=106, ES_AR=107, RU_BY=108, LV_LV=109, IT_LT=110, ET_EE=111, EN_NZ=112.
Locale constants with no band value: LA="la", NB="nb", ZH_HK="zh_HK", ZH_MO="zh_MO", ZH_TW="zh_TW". `PHONE_LOCALE_UR` is `"uk"` in the source, which looks like a typo (UTE2LanguageType.java:192).

The app does not auto-map phone locale to band language in the UTE path. `UTE2LanguageType` is not referenced outside its own file, and `ute2QCYLanguage` has no callers [obs]. It would map 1-10, 13-16, 19, 21-24, 40, 41, 64, 74, 90, 99 to themselves and anything else to -1 (UTEWatchSettingInfoManager.java:42-111).

### 5d.18 Workout type table

223 entries from `UTE2WorkoutType`. Used for `workoutType` in `setDeviceOperator`, in reports and history. Notes: 193 is defined twice (FITNESS_VIDEO_GAMES, TEAM_SPORT). Several ids are near-duplicates by name (for example 58 and 138, 27 and 166). 141, 207-210 and 4 are swim types, which report pull count instead of steps (UWM:640).

Status codes used by reports: see WorkoutOperator: 0 none, 1 start, 2 pause, 3 continue, 4 finish, 5 started, 6 paused, 7 not started.

| Value | Hex | Name |
|---|---|---|
| 1 | 0x01 | RUNNING |
| 2 | 0x02 | RIDING |
| 3 | 0x03 | JUMP_ROPE |
| 4 | 0x04 | SWIMMING |
| 5 | 0x05 | BADMINTON |
| 6 | 0x06 | TABLE_TENNIS |
| 7 | 0x07 | TENNIS |
| 8 | 0x08 | CLIMBING |
| 9 | 0x09 | WALKING |
| 10 | 0x0A | BASKETBALL |
| 11 | 0x0B | FOOTBALL |
| 12 | 0x0C | BASEBALL |
| 13 | 0x0D | VOLLEYBALL |
| 14 | 0x0E | CRICKET |
| 15 | 0x0F | RUGBY |
| 16 | 0x10 | HOCKEY |
| 17 | 0x11 | DANCE |
| 18 | 0x12 | SPINNING |
| 19 | 0x13 | YOGA |
| 20 | 0x14 | SIT_UP |
| 21 | 0x15 | TREADMILL |
| 22 | 0x16 | GYMNASTICS |
| 23 | 0x17 | BOATING |
| 24 | 0x18 | JUMPING_JACK |
| 25 | 0x19 | FREE_TRAINING |
| 26 | 0x1A | INDOOR_WALK |
| 27 | 0x1B | INDDOR_RUN |
| 28 | 0x1C | STRANGTH_TRAINING |
| 29 | 0x1D | STEP_TRAINING |
| 30 | 0x1E | HORSE_RIDING |
| 31 | 0x1F | ELLIPTICAL_TRAINER |
| 32 | 0x20 | TAI_CHI |
| 33 | 0x21 | SHUTTLECOCK |
| 34 | 0x22 | BOXXING |
| 35 | 0x23 | OUTDOOR_WALK |
| 36 | 0x24 | TRAIL_RUNNING |
| 37 | 0x25 | SKIING |
| 38 | 0x26 | ICE_HOCKEY |
| 39 | 0x27 | TAEKWONDO |
| 40 | 0x28 | VO2MAX_TEST |
| 41 | 0x29 | ROWING_MACHING |
| 42 | 0x2A | AIR_WALKER |
| 43 | 0x2B | HIKING |
| 44 | 0x2C | ATHLETICS |
| 45 | 0x2D | WAIST_TRAINING |
| 46 | 0x2E | KARATE |
| 47 | 0x2F | COOLDOWN |
| 48 | 0x30 | CROSS_TRAINING |
| 49 | 0x31 | PILATES |
| 50 | 0x32 | CROSS_FIT |
| 51 | 0x33 | FUNCTIONAL_TRAINING |
| 52 | 0x34 | PHYSICAL_TRAINING |
| 53 | 0x35 | ARCHERY |
| 54 | 0x36 | FLEXIBILITY |
| 55 | 0x37 | MIXED_CARDIO |
| 56 | 0x38 | LATIN_DANCE |
| 57 | 0x39 | STREET_DANCE |
| 58 | 0x3A | KICKBOXING |
| 59 | 0x3B | BARRE |
| 60 | 0x3C | AUSTRALIAN_FOOTBALL |
| 61 | 0x3D | MARTIAL_ARTS |
| 62 | 0x3E | STAIRS |
| 63 | 0x3F | HANDBALL |
| 64 | 0x40 | BOWLING |
| 65 | 0x41 | RACQUETBALL |
| 66 | 0x42 | CURLING |
| 67 | 0x43 | HUNTING |
| 68 | 0x44 | SNOWBOARTING |
| 69 | 0x45 | PLAY |
| 70 | 0x46 | AMERICAN_FOOTBALL |
| 71 | 0x47 | HAND_CYCLING |
| 72 | 0x48 | FISHING |
| 73 | 0x49 | DISC_SPORTS |
| 74 | 0x4A | RUGBY2 |
| 75 | 0x4B | GOLF |
| 76 | 0x4C | FOLK_DANCE |
| 77 | 0x4D | DOWNHILL_SKIING |
| 78 | 0x4E | SNOW_SPORTS |
| 79 | 0x4F | MIND_BODY |
| 80 | 0x50 | CORE_TRAINING |
| 81 | 0x51 | SKATING |
| 82 | 0x52 | FITNESS_GAMING |
| 83 | 0x53 | AEROBICK |
| 84 | 0x54 | GROUP_TRAINING |
| 85 | 0x55 | KENDO |
| 86 | 0x56 | LACROSSE |
| 87 | 0x57 | ROLLING |
| 88 | 0x58 | WRESTLING |
| 89 | 0x59 | FENCING |
| 90 | 0x5A | SOFTBALL |
| 91 | 0x5B | SINGLE_BAR |
| 92 | 0x5C | PARALLEL_BARS |
| 93 | 0x5D | ROLLER_SKATING |
| 94 | 0x5E | HULA_HOOP |
| 95 | 0x5F | DARTS |
| 96 | 0x60 | PICKLEBALL |
| 97 | 0x61 | HIIT |
| 98 | 0x62 | SHOOTING |
| 99 | 0x63 | JUDO |
| 100 | 0x64 | TRAMPOLINE |
| 101 | 0x65 | SKATEBOARDING |
| 102 | 0x66 | HOVERBOARD |
| 103 | 0x67 | BLADING |
| 104 | 0x68 | PARKOUR |
| 105 | 0x69 | DIVING |
| 106 | 0x6A | SURFING |
| 107 | 0x6B | SNORKELING |
| 108 | 0x6C | PULL_UP |
| 109 | 0x6D | PUSH_UP |
| 110 | 0x6E | PLANKING |
| 111 | 0x6F | ROCK_CLIMBING |
| 112 | 0x70 | HIGHT_JUMP |
| 113 | 0x71 | BUNGEE_JUMPING |
| 114 | 0x72 | LONG_JUMPING |
| 115 | 0x73 | MARATHON |
| 116 | 0x74 | FLEXIBILITY_TRAINING |
| 117 | 0x75 | SIDEPLANK |
| 118 | 0x76 | BEACH_FOOTBALL |
| 119 | 0x77 | BEACH_VOLLEYBALL |
| 120 | 0x78 | BELLY_DANCE |
| 121 | 0x79 | BIATHLON |
| 122 | 0x7A | BILLIARDS |
| 123 | 0x7B | BMX_BIKE |
| 124 | 0x7C | CROSS_COUNTRY_SKIING |
| 125 | 0x7D | TUG_OF_WAR |
| 126 | 0x7E | DODGE_BALL |
| 127 | 0x7F | DRAGON_BOAT |
| 128 | 0x80 | DRIFTING |
| 129 | 0x81 | ENDURANCE_RUN |
| 130 | 0x82 | FAT_BURN_RUN |
| 131 | 0x83 | FLY_A_KITE |
| 132 | 0x84 | GATE_BALL |
| 133 | 0x85 | GOLF_DRIVING_RANGE_MODE |
| 134 | 0x86 | INDOOR_BIKE |
| 135 | 0x87 | JAZZ |
| 136 | 0x88 | JET_FOOTBALL |
| 137 | 0x89 | KAYAKING |
| 138 | 0x8A | KICK_BOXING |
| 139 | 0x8B | MOTOR_BOAT |
| 140 | 0x8C | OBSTACLE |
| 141 | 0x8D | OPEN_WATER_SWIMMING |
| 142 | 0x8E | ORIENTEERING |
| 143 | 0x8F | PADDLE_BOARD_SURFING |
| 144 | 0x90 | PARACHUTE |
| 145 | 0x91 | RACING_BOAT |
| 146 | 0x92 | RACING_CAR |
| 147 | 0x93 | SAILBOAT |
| 148 | 0x94 | SNOW_CAR |
| 149 | 0x95 | SQUARE_DANCE |
| 150 | 0x96 | SWING |
| 151 | 0x97 | TRIATHLON |
| 152 | 0x98 | FITNESS |
| 153 | 0x99 | KETTLEBELL_TRAINING |
| 154 | 0x9A | MIXED_MARTIAL_ARTS |
| 155 | 0x9B | WEIGHTLIFTING |
| 156 | 0x9C | TRACK_AND_FIELD |
| 157 | 0x9D | SOCIAL_DANCE |
| 158 | 0x9E | TAP_DANCING |
| 159 | 0x9F | EQUESTRIAN_SPORTS |
| 160 | 0xA0 | WATER_BALLOON |
| 161 | 0xA1 | POLO |
| 162 | 0xA2 | POCKET_STICK_BALL |
| 163 | 0xA3 | SCOOTER |
| 164 | 0xA4 | PARAGLIDER |
| 165 | 0xA5 | BATTLE_GAME |
| 166 | 0xA6 | INDOOR_RUNNING |
| 167 | 0xA7 | GENERAL_EXERCISE |
| 168 | 0xA8 | YOGA_CAT_STYLE |
| 169 | 0xA9 | YOGA_COW_STYLE |
| 170 | 0xAA | YOGA_COBRA_POSE |
| 171 | 0xAB | YOGA_HERO_1 |
| 172 | 0xAC | YOGA_HERO_2 |
| 173 | 0xAD | YOGA_HERO_3 |
| 174 | 0xAE | YOGA_ROLLER |
| 175 | 0xAF | MIXED_FITNESS |
| 176 | 0xB0 | BOXING_AEROBICS |
| 177 | 0xB1 | CYCLIC_TRAINING |
| 178 | 0xB2 | AEROBIC_TRAINING |
| 179 | 0xB3 | CALLISTHENICS |
| 180 | 0xB4 | P90X |
| 181 | 0xB5 | STAIR_CLIMBING_MACHINE |
| 182 | 0xB6 | BALLET |
| 183 | 0xB7 | HANDWHEEL |
| 184 | 0xB8 | MIND_BODY_EXERCISE |
| 185 | 0xB9 | SOFTNESS_EXERCISES |
| 186 | 0xBA | MIXED_AEROBIC |
| 187 | 0xBB | TRADITION_STRENGTH_TRAINING |
| 188 | 0xBC | LADDER_TRAINING |
| 189 | 0xBD | GENERAL_DANCE |
| 190 | 0xBE | ZUMBA_DANCE |
| 191 | 0xBF | GENERAL_LEISURE_SPORTS |
| 193 | 0xC1 | FITNESS_VIDEO_GAMES |
| 193 | 0xC1 | TEAM_SPORT |
| 194 | 0xC2 | GENERAL_BALL_GAMES |
| 195 | 0xC3 | GOLF_BALL |
| 196 | 0xC4 | AMERICAN_SQUASH |
| 197 | 0xC5 | ENGLISH_RUGBY |
| 198 | 0xC6 | GENERAL_WATER_ACTIVITIES |
| 199 | 0xC7 | CANOE |
| 200 | 0xC8 | JET_SKI |
| 201 | 0xC9 | GROUND_WATER |
| 202 | 0xCA | PARAGLIDER_SURFING |
| 203 | 0xCB | SURFING_AND_WATER_SKIING |
| 204 | 0xCC | WINDSURFING |
| 205 | 0xCD | UNDERWATER_FITNESS |
| 206 | 0xCE | WATER_SPORTS |
| 207 | 0xCF | FREESTYLE_SWIMMING |
| 208 | 0xD0 | BREAST_STROKE |
| 209 | 0xD1 | BACKSTROKE |
| 210 | 0xD2 | BUTTERFLY_STROKE |
| 211 | 0xD3 | GENERAL_ICE_SPORTS |
| 212 | 0xD4 | SLED |
| 213 | 0xD5 | SNOWSHOE_HIKING |
| 214 | 0xD6 | GENERAL_EXTREME_SPORTS |
| 215 | 0xD7 | TAKE_ELEVATOR |
| 216 | 0xD8 | TAKE_ESCALATOR |
| 217 | 0xD9 | GARDENING |
| 218 | 0xDA | DOING_HOUSEHOLD |
| 219 | 0xDB | IN_THE_CAR |
| 220 | 0xDC | MEDITATION |
| 221 | 0xDD | STATIC |
| 222 | 0xDE | TILT |
| 223 | 0xDF | WHEELCHAIR_MOBILITY |

### 5d.19 Unbind, reset, reboot

| Flow | BLE traffic | Other | Source |
|---|---|---|---|
| Unbind | **None except disconnect.** `unbindWatch` no-op, then `disconnect()` | Server unbind, classic-BT unpair of `SP_BLE_ADDRESS`, deletes SyncStartTime and local data | QWM:425-474, WSM:292-313, UWM:870-880 |
| Factory reset | `resetFactory(0)` after user confirms, skipped during OTA | Watch answers with `DEVICE_RESET_NOTIFY`; app reconnects after 10 s | WSM:246, UWM:1702, 739-750 |
| Reboot | **None.** No reboot call exists in UWM | | [obs] |
| Clear local | `clear()` disconnect only | | QWM:488-508 |

[inf] After app-side unbind the watch stays bound to the old user id until factory reset or a new id. [unk] whether a different id is accepted; test this before relying on it.

### 5d.20 Other direct users of the connection

Out of scope here but they exist: `UTEActsCustomPresenter` uses custom watch-face calls (`setImageWatchFace...`, `uploadImageWatchFace...`, `getWatchFaceParams`), `ActsOtaUtil` uses `setOnGattCallbackListener`. Standard faces: `getWatchFaceParams`, `getWatchFaceInfo(0)`, `applyWatchFace({operate:2})` to delete when 2 or more user faces (`type & 4`) are installed, then `uploadWatchFace` (UWM:1896-2030).

## 6a. Fitness, sleep and history sync (heads 0x01C1-0x01C6)

Handler class: `utefor/utebyte.java`. Dispatcher routing [obs] `utedo/utebyte.java:81-93`:

| Head | Handler method | Role |
|---|---|---|
| 0x01C1, 0x01C2, 0x01C3 | `utechar(byte[])` | Goal / user info ack, today's summary reply |
| 0x01C4 | `utetry(byte[])` | Reminders, phone state, pace zones, notifications |
| 0x01C5 | `utebyte(byte[])` | Index / count replies, `AC AC` data-ready notification |
| 0x01C6 | `utecase(byte[])` | Frame data, sci-sleep data, `AC 01` live-minute notification |

Flag constants: 43521=0xAA01, 43522=0xAA02, 43523=0xAA03, 43524=0xAA04, 43690=0xAAAA, 43777..43782=0xAB01..0xAB06, 43947=0xABAB, 44033=0xAC01, 44034=0xAC02, 44035=0xAC03, 44204=0xACAC, 65021=0xFDFD. All fallback-checked where flow mattered.

Method decompile notes:
- JADX shows `if (i6 % 8 == 0) { ...add }` in `utefor(byte[])` (`utebyte.java:1058`, `:1067`, `:1206`). That is inverted. The bytecode skips multiples of 8 [obs, fallback `if-nez r11 → test; else goto L10d`]. Both decoders behave identically.
- JADX renders `SleepUtils.sleepHandleMerge` with a merge path missing. Section 6a.7 is taken from the fallback, not the Java.

### 6a.1 Timestamps

- All protocol timestamps are u32 big-endian Unix epoch seconds (UTC) [inf]. The SDK converts with `new Date(t*1000)` and the phone's default zone (`utebyte.java:793`, `:867-868`). The embedded test vector confirms it: `startTime=1716481740` is 2024-05-23T16:29:00Z and is rendered `2024-05-24 00:29` under UTC+8 (`ute2/UTE2DataTool.java:452`, source `com/qcymall/earphonesetup/v3ui/mamager/watchmodel/ute2/`).
- The phone sets the clock with `01 A2 AB 01 06 <epoch:u32> <tz byte> <minute byte>` (`utefor/uteshort.java:60-64`; the transport section owns details). It sends true `System.currentTimeMillis()/1000` (`UTEWatchManager.java:1591-1598`). No frame in this section carries a timezone or offset field [obs].
- `start`/`end` request fields are the same epoch base, with `int` `currentTimeMillis/1000` for `end` [obs].
- Frame fetch must repeat the exact `start`/`end` used in the index query. SDK log text: "this startTime and endTime use the timestamps passed in 7.10" (`utebyte.java:581`; 7.12 at `:1327`, 7.31 at `:1389`) [obs].
- Local-day logic (calendar strings, the 20:00 sleep boundary, minute-of-day) is computed on the phone, in the phone's zone at decode time, never by the watch [obs].

### 6a.2 `syncFitnessHistoryData(start, end)` sequence

Source: `utebyte.java:1360-1386`; `utedo/utefor.java:1016`. Returns steps, heart rate and SpO2.

```
1. app->watch  01 C5 AA <01|04> 08 <start:u32> <end:u32>                 (index query, 13 bytes, short)
2. watch->app  01 C5 AA <01|04> <len:u8> <N: len bytes BE>
3. for i = 0 .. N-1:
     app->watch  01 C6 AA 01 0A <start:u32> <end:u32> <i:u16>            (15 bytes, short)
     watch->app  01 C6 AA 01 <idx:u8> <payload chunk>                    (idx 0,1,2..)
     watch->app  01 C6 AA 01 FD <xor:u8>                                 (terminator)
     decode assembled payload (6a.5), expand to records (6a.6)
4. done; no closing command
```

End condition: the loop `for i3 = 0; i3 < lastIndex` (`:1373`). `lastIndex` is thus a frame COUNT with fetch indices `0..N-1` [obs]. The bean name suggests otherwise; do not fetch index N.

Failure behaviour [obs]:
- Index query times out: empty data, result 408.
- `N=0`: empty data, result success.
- A frame times out or fails to parse: that frame is skipped silently and the loop continues (`:1375`).
- Final result is `uteelse` from the LAST frame only (`:1385`). If only the last frame failed, the whole Response is a failure and the vendor app discards everything (`UTE2DataTool.java:681`). A frame failing mid-loop leaves the Response a success with a gap. A TS implementation should retry per frame and only advance the watermark when all frames arrive.

Each frame wait is `(pending+1)+2` s, or `+9` s when phone MTU <=20 (`CountDownLatchUtil.java` `myWait`, `setDelayTime`). Timer starts at the request, so the whole frame must arrive inside it [obs].

Gate on step 1 byte 3 [obs] `utebyte.java:618-622`:

| `DeviceModeJX.isHasFunction_2(0x20000)` (`IS_SUPPORT_HEALTH_DATA_EXPANSION`, function list 2 bit 17) | Byte 3 sent |
|---|---|
| true | `04` |
| false | `01` |

- Reply handling treats `AA 01` and `AA 04` identically (`utebyte.java:243-244`). Step 3 always uses flag `AA 01` regardless [obs]. So only the index query changes.
- What 0xAA04 selects on the watch, and whether WA23S7A sets the bit: [unk]. Read function list 2 at runtime and branch; never hardcode.

Worked example, one frame, UTC+8, 2024-05-24 local day:

```
-> 01 C5 AA 01 08 66 4F 68 00 66 50 B9 80
<- 01 C5 AA 01 01 01                       len=1, N=1
-> 01 C6 AA 01 0A 66 4F 68 00 66 50 B9 80 00 00
<- 01 C6 AA 01 00 00 00 66 4F 68 00 02 08 F7 09 0A 01 00 08 55 48 4E 61 4D 02 09 01 05
<- 01 C6 AA 01 FD AA
```

(Hand-built illustration, computed from the decoder, not a capture.)

### 6a.3 `syncSleepHistoryData(start, end)` sequence

Source: `utebyte.java:570-578`, `:766-779`, `:372-431`. There is NO index query: one request streams the whole range [obs].

```
1. app->watch  01 C6 AA 04 08 <start:u32> <end:u32>                      (13 bytes, short)
2. watch->app  01 C6 AA 04 00 00 <total:u16> <records...>                (seq=0)
3. watch->app  01 C6 AA 04 <seq:u16> <records...>                        (seq=1,2..)
4. watch->app  01 C6 AA 04 FD FD <xor:u8>                                (terminator)
5. decode (6a.5.5), then session pipeline (6a.7)
```

This head/flag uses a **2-byte** packet sequence at bytes 4-5, unlike every other fragmented reply, and the terminator is `FD FD` [obs] `utebyte.java:373-374`. Chunks start at byte 6.

Assembly: on `seq=0` the buffer is reset to bytes 6..end, so `total` stays in the buffer at offset 0; later packets append bytes 6..end. `seq` continuity is not checked [obs].

`total` is only used as the denominator of a progress callback against a count of data bytes excluding itself (`r = len-8`, then `+= len-6`, `:397`, `:409`, `:412`). So it is the record-byte count [inf], not the record count.

No data: `p` stays null on the terminator, `onFail(701)` is raised and mapped to success with an empty list (`:188-195`, `:425`) [obs]. Whether the watch actually sends a lone `FD FD` when empty: [unk]. Timeout with nothing received gives 408 [obs]. The latch covers the entire download with the same 3 s+ budget, so large transfers over a slow link can report 408 even though data keeps arriving [obs].

Worked example (records taken from the embedded vector):

```
-> 01 C6 AA 04 08 66 4F 60 BC 66 4F E0 F0
<- 01 C6 AA 04 00 00 00 1C 66 4F 6E CC 00 00 07 66 4F 6E CC 00 01 02 66 4F 6F 08 00 04 02 66 4F 6F F8 00 13 01
<- 01 C6 AA 04 FD FD 95
```

Records: START at 1716481740; light 1 min; light 4 min; deep 19 min. Hand-built illustration.

### 6a.4 Incremental logic

The SDK has none: it requests exactly the range given and keeps no state [obs]. The vendor app does the following:

| Item | Fitness (msg 15) | Sleep (msg 3) |
|---|---|---|
| Stored watermark | `SyncStartTime.stepWatch`, local `yyyyMMddHHmm` | `SyncStartTime.sleepWatch`, same format |
| Passed to tool | watermark as is (`QCYWatchManager.java:916`) | date part + `0000`, i.e. local midnight (`:941`) |
| `start` | parsed watermark minus 3600 s (`UTE2DataTool.java:666`) | parsed minus 3600 s (`:606`), i.e. 23:00 previous day |
| `end` | now | now |
| On parse failure | now minus 604800 s (7 days) | same |
| First-run default | now minus 10 days (`SyncStartTime.java:52`) | same |
| After success | `updateWatchTime(1)` sets now minus 60 s | `updateWatchTime(2)` sets now minus 60 s |

- Debounce: fitness sync refused if the last started under 30 s ago (`UTE2DataTool.java:149`).
- Ranges overlap on purpose, so the app dedupes. Day totals are rebuilt from per-minute records stored since that day's local midnight (`:684-685`). A TS app must key minute records by absolute time (`frameStart + offset*60`) and upsert.
- `FitnessUpdateNotify` drives extra syncs (6a.9).

Steps, heart rate and SpO2 all come from one call: the app calls `syncFitnessHistoryData` from `syncRateData`, `syncAllStepData` and `syncOxygenData` alike (`UTEWatchManager.java:906`, `:917`, `:942`).

Stress is **not** here: `syncStressHistoryData` is `utechar.utefor(i,i2)` (`utedo/utefor.java:1036`), head 0x01E1, see that section. The only stress-like field in this file is feature 18 `emotionStatus`, which the sync path discards.

### 6a.5 Binary frame formats

Reassembled payload = concatenation of bytes 5..end of each `head flag idx ...` packet (`utebyte.java:296-309`). `idx==0` replaces the buffer, any other idx appends, `0xFD` terminates and triggers the decode.

- Terminator byte 5 is read and discarded: **the SDK does not verify the XOR** (`:311`, `:340`, `:364`, `:415`) [obs]. Assume the transport rule for coverage [inf]; verify it for logging, do not hard-fail on it until it is confirmed on hardware.
- `idx` is one byte, so a chunk numbered 0xFD would be mistaken for a terminator [inf]; the SDK has no defence.
- All multi-byte integers below are big-endian except bitmaps [obs].

#### 6a.5.1 MotionFrame payload (`uteint(byte[])`, `:1528`, fallback `L13-L2ed`)

Header:

| Offset | Size | Field |
|---|---|---|
| 0 | u16 | frame index |
| 2 | u32 | frame `startTime` (epoch) |
| 6 | ... | items until end of payload |

Item:

| Offset | Size | Field |
|---|---|---|
| 0 | u16 | `offset`, minutes from `startTime`. Values >1440 are logged as an error but still used [obs] |
| 2 | 1-8 | feature bitmap |
| ... | ... | values, in ascending feature number, no padding |

Next item starts straight after the last value; there is no item length, so a width error desyncs the frame [obs].

Bitmap [obs]:
- Little-endian bytes, 8 bits each. **Bit 7 of each byte is a continuation flag**: if byte is >=0x80 another bitmap byte follows.
- Feature number `n` lives in byte `(n-1)/8`, bit `(n-1)%8`.
- Numbers divisible by 8 are never features (skipped: fallback `L138-L15a`). So valid numbers are 1-7, 9-15, 17-23, 25-31, 33-39, ...
- Limit: 8 bytes. Byte 4's continuation enables the second word (bytes 5-8, features 33-64). Bytes 1-4 and 5-8 are each assembled as LE u32.
- Bit 7 of byte 8 is ignored; no 9th byte is read.

Feature values [obs] (`:1647-1734`):

| n | Bytes | Field | Notes |
|---|---|---|---|
| 1 | u8 | `step` | steps in this minute |
| 2 | u8 | `calorie` | kcal [inf, app ×1000 then /1000 for kcal, `UTE2DataTool.java:197`] |
| 3 | u16 | `distance` | metres [inf, app ×100 to cm, then /100000 km]. >1000 logged as error, kept |
| 4 | u8 | `restingHeartRate` | bpm |
| 5 | u8 | `heartRateMax` | bpm |
| 6 | u8 | `heartRateMin` | bpm |
| 7 | u8 | `dynamicHeartRate` | bpm |
| 9 | u8 | `bloodOxygen` | % |
| 10 | u8 | `restingHeartRateV2` | bpm [inf] |
| 11 | u16 | `height` | unit [unk]; unused by sync |
| 12 | u8 | `heartRateAvg` | bpm |
| 13 | u8 | `restingHeartRateV3` | bpm [inf] |
| 14, 15 | u16 | logged only | meaning [unk] |
| 17 | u8+u8 | `systolicPressure`, `diastolicPressure` | byte order sys then dia. Unit mmHg [inf] |
| 18 | u16 | `emotionStatus` | meaning [unk]; unused by sync |
| any other | u16 | logged only | SDK assumes width 2 via `default`. True width [unk] |

Cases 8 and 16 in the switch are dead code, since the skip above never produces them [obs].

Parse failure: an out-of-range read throws, is caught at `:316`, result stays 408, the latch still fires, frame lost [obs].

Worked item, from the example in 6a.2 (payload `00 00 66 4F 68 00 | 02 08 F7 09 0A 01 00 08 55 48 4E 61 4D | 02 09 01 05`):

| Bytes | Meaning |
|---|---|
| `00 00` | index 0 |
| `66 4F 68 00` | start 1716480000 |
| `02 08` | offset 520 → start+31200 s, 08:40 in UTC+8 |
| `F7` | bits 0,1,2,4,5,6 → features 1,2,3,5,6,7; bit 7 continues |
| `09` | bits 0,3 → features 9, 12; no continuation |
| `0A` / `01` | step 10 / calorie 1 |
| `00 08` | distance 8 m |
| `55` `48` `4E` | max 85, min 72, dynamic 78 |
| `61` `4D` | SpO2 97, average 77 |
| `02 09` `01` `05` | next item: offset 521, feature 1, step 5 |

#### 6a.5.2 Live minute (`utefor(byte[])`, `:989`): see 6a.9.

#### 6a.5.3 StatusFrame payload (`uteif(byte[])`, `:1449`)

| Offset | Size | Field |
|---|---|---|
| 0 | u16 | index |
| 2+7k | u8 | `status` (enum [unk]) |
| 3+7k | u32 | `startTime` |
| 7+7k | u16 | `duration` (unit [unk]; minutes [inf] by analogy with 6a.5.4) |

No `endTime` is derived [obs].

#### 6a.5.4 StateFrame payload (`utedo(byte[])`, `:745`)

Same layout: u16 `frameIndex`, then 7-byte items `motionType:u8, startTime:u32, minutes:u16`. SDK derives `endTime = startTime + minutes*60` [obs].

`motionType` values probably follow `MotionTypes` (0 unknown, 1 walk, 2 running, 3 climb, 4 ride, 5 stand, 6 light sleep, 7 deep sleep, 8 awake, 9 swim) [inf, `constants/MotionTypes.java`].

#### 6a.5.5 Sleep records (`utedo(File, byte[])`, `:693`)

| Offset | Size | Field |
|---|---|---|
| 0 | u16 | `total` (see 6a.3) |
| 2+7k | u32 | record start (epoch) |
| 6+7k | u16 | duration, minutes |
| 8+7k | u8 | sleep type |

Note the order differs from status/state items: type is LAST. SDK derives `end = start + minutes*60`; `sleepTotalTime` = sum of all minutes; `startTime` = first record start; `endTime` = last record end.

Record count must be `(len-2)/7`; a non-multiple throws uncaught in the SDK, so guard in TS [obs].

Sleep type values (`bean/SciSleepData.java:7-14`) [obs]:

| Value | Name | Handling |
|---|---|---|
| 1 | DEEP | stage |
| 2 | LIGHT | stage |
| 3 | AWAKE | stage; also generated by the pipeline to fill gaps |
| 4 | REM | stage |
| 5 | SNOOZE | constant only; no special handling in SDK; vendor app maps it to value 0 and it is then ignored as a stage |
| 6 | SNORE | same as 5 |
| 7 | START | session start marker, duration 0 expected |
| 8 | END | session end marker, duration 0 expected |

Vendor app map (`UTE2DataTool.java:618-630`): 1→deep, 2→light, 3→wake, 4→rem, 7→enter, 8→quit, others→0.

`.bin` side effect: `:731-741` writes `00 00 <total:2> 00 07 00 02` + 40 zero bytes + records to `sciSleepData.bin`. That 48-byte header is local to the phone, not on the wire, and can be skipped [obs].

### 6a.6 Bean-side computation: frame to fitness records

`utebyte.utedo(MotionFrame, ...)`, `:781-851`. For each item, `t = frame.startTime + offset*60`, `end = t+60` [obs].

| Output | Emitted when | Fields |
|---|---|---|
| FitnessOxygenData | `bloodOxygen != 0` | value, `time=offset` |
| FitnessStepData | `calorie != 0` OR `distance != 0` OR `step != 0` | start `t`, end `t+60`, calories, step, distance, `time=offset` |
| FitnessHeartRateData | `heartRateAvg != 0` | start `t`, `rate = dynamic != 0 ? dynamic : resting`, plus max, min, resting, dynamic, avg, V2, V3 |

- A minute with HR samples but `heartRateAvg==0` is dropped [obs].
- `calendar` is local `yyyyMMdd` of `t`; `calendarTime` is `yyyy-MM-dd HH:mm`. `time` is the raw offset, equal to minute-of-day only if the frame starts at local midnight [inf]. Never use it as minute-of-day; derive from `t`.
- Frames appear day-based given the 1440 sanity check [inf]. Whether items outside `start..end` are clipped by the watch: [unk]. Filter and upsert on the phone.
- BP, `emotionStatus`, `height` are dropped by sync, reachable only via `getMotionFrame`.

### 6a.7 Sleep session computation

Pipeline order (`utebyte.java:853-902`; `utils/open/SleepUtils.java`): integrity → split and merge → finalise → daily assignment. Run on all records as one list. `tod(t)` = local seconds since midnight, truncated to the minute (`utils/open/SleepUtils.java:145`). All constants are seconds of day: 72000 = 20:00, 79200 = 22:00, 21600 = 06:00, 28800 = 08:00.

The TS below was replayed in Python against the 29-row test vector in `UTE2DataTool.java:452`, covering a main night and a nap, and reproduced it exactly, including `calendar`, `isSnooze` and `time`. That vector is already processed output, so this confirms the marker, finalise and daily steps; the 20:00 split and most gap branches were not exercised, so those rest on reading the fallback [obs].

**Step 1, integrity** (`SleepUtils.utedo(List)`), split on markers:

```ts
seg = []; out = [];
const flush = () => {
  if (seg.length > 1) {
    const f = seg[0];
    if (f.type !== 7) seg.unshift({type:7, start:f.start, end:f.start, mins:0});
    if (seg.at(-1).type !== 8) seg.push({type:8, start:f.start, end:f.start, mins:0}); // uses FIRST record's start
    if (seg.length > 2) out.push(...seg);
  }
};
for (const r of records) {
  seg.push(r);
  if (r.type === 7)      { flush(); seg = [r]; }
  else if (r.type === 8) { flush(); seg = []; }
}
flush();
```

Consequences [obs]: an empty `[7,8]` pair is dropped. A lone trailing record is dropped. An unterminated run gets a synthetic END stamped at the session's start, not its end. When a START arrives mid-run, `seg` already contains it, so that START is the last element, is kept in the closed segment, and a synthetic END follows it. These are vendor quirks; reproducing them matters only if you need parity with vendor totals.

**Step 2, split at 20:00.** Runs only if the list has more than 1 record. A record with `tod(start) < 72000 && tod(end) > 72000` is replaced by 4 [obs]:

```
d = 72000 - tod(start)
A: same type, start, end=start+d, mins = floor(d/60)
END marker at A.end (mins 0)
START marker at A.end (mins 0)
B: same type, start+d .. original end, mins = original.mins - A.mins
```

**Step 3, group and merge.** Cut the list into groups, each ending at a type 8. Then fold adjacent groups [obs, fallback L109-L1c3]. `prev` is the previous group, not the accumulated session:

```ts
let cur = [...groups[0]], prev = groups[0], sessions = [];
for (const next of groups.slice(1)) {
  const ps = tod(prev.start), pe = tod(prev.end), ns = tod(next.start);
  const gap = next.start - prev.end;
  let merge;
  if (ns === 72000) merge = false;
  else if (gap === 0) merge = true;
  else if (gap > 21600 || next.end - prev.start > 72000) merge = false;
  else if (pe < 21600 && ns < 21600) merge = true;
  else if (gap < 7200 && ps >= 79200 && pe < 28800) merge = true;
  else if (gap < 1800 && ps >= 28800 && pe < 79200) merge = true;
  else merge = gap < ((pe >= 28800 && pe < 79200) ? 1800 : 7200);
  if (merge) cur.push(...next); else { sessions.push(cur); cur = [...next]; }
  prev = next;
}
if (cur.length) sessions.push(cur);
```

`group.start` is first element's start, `group.end` is last element's end.

**Step 4, finalise each session** (`SleepUtils.utefor`). If sum of `mins` < 180, return unchanged, inner markers included. Otherwise [obs]:
1. Walk records; where `prev.end != next.start`, insert a type 3 AWAKE record over the gap, `mins = floor(gap/60)`.
2. Remove all type 7 and 8.
3. Prepend START at first start; append END at last end.

**Step 5, daily assignment** (`utebyte.java:862-898`). For each record in order:
- `t = start`, minus 1 for type 7. This only changes the display fields of START rows (the vector shows `00:28` for a 00:29 start); `startTime` itself and the `calendar` choice are unaffected.
- `time` = local minute-of-day of `t`; `calendarTime` = local `yyyy-MM-dd HH:mm` of `t`.
- Add to buffer. On type 7, clear buffer and keep only it.
- On type 8 (buffer non-empty): total = sum `sleepTime`; `isSnooze = total < 180`; `calendar` = local date of the END record, plus one day when END is after 20:00 (hour > 20, or hour 20 with minute > 0). Emit all buffered rows with that `calendar`.

So a session belongs to the date it ENDS, with the sleep day rolling at 20:00 [obs]. Only complete `[7 ... 8]` runs are emitted.

Vendor app totals (`UTE2DataTool.java:495-580`), not SDK [obs]:
- Each stage lasts until the next row's start.
- `sleepTotalTime` = (END − START − awake seconds)/60.
- Light, REM, deep, awake sums are seconds/60; awake count is the number of awake rows.
- `sleepTotalTime < 180` is stored as a nap (`snoozes`).

### 6a.8 Commands

#### getMotionFrameIndex (`01 C5 AA 01` / `01 C5 AA 04`)
Dir: app->watch. Source: `utefor/utebyte.java:609`.
Request: `01 C5 AA <01|04> 08 <start:u32> <end:u32>`, short. Byte 3 gated, see 6a.2.
Response: `01 C5 AA <01|04> <len> <value>`. Success on either flag, no 0xFD. Value = length-prefixed BE (`uteelse`, `:929`): `len` 0→0, 1, 2, 3, otherwise 4 bytes read. `value` is the frame count [obs from loop].

#### getStatusFrameCount (`01 C5 AA 02`)
Dir: app->watch. Source: `utebyte.java:665`.
Request: `01 C5 AA 02 08 <start:u32> <end:u32>`, short.
Response: `01 C5 AA 02 <len> <count>` (`:251`). Same length-prefixed value.

#### getStateFrameIndex (`01 C5 AA 03`)
Dir: app->watch. Source: `utebyte.java:654`.
Request: `01 C5 AA 03 09 <start:u32> <end:u32> <frameType:u8>`, short. `frameType` values [unk]; no caller in the app.
Response: `01 C5 AA 03 <len> <frameCount>` (`:258`).

#### getMotionFrame (`01 C6 AA 01`)
Dir: app->watch. Source: `utebyte.java:580`.
Request: `01 C6 AA 01 0A <start:u32> <end:u32> <index:u16>`, short.
Response: fragmented, `01 C6 AA 01 <idx:u8> ...`, terminator `01 C6 AA 01 FD <xor>`. Success when the terminator arrives and decode succeeds. Format 6a.5.1.

#### getStatusFrame (`01 C6 AA 02`)
Dir: app->watch. Source: `utebyte.java:1326`.
Request: `01 C6 AA 02 0A <start:u32> <end:u32> <index:u16>`, short.
Response: fragmented, same scheme with flag `AA 02`. Format 6a.5.3. Unused by the app; `index` range `0..count-1` [inf].

#### getStateFrame (`01 C6 AA 03`)
Dir: app->watch. Source: `utebyte.java:1388`.
Request: `01 C6 AA 03 0A <start:u32> <end:u32> <index:u16>`, short.
Response: fragmented, flag `AA 03`. Format 6a.5.4. Unused by the app; `index` range `0..frameCount-1` [inf].

#### downloadSciSleepFile (`01 C6 AA 04`)
Dir: app->watch. Source: `utebyte.java:766`; public `syncSleepHistoryData` wraps it. See 6a.3. Note: the `len` byte is 08 here, not 0A: no index field.

#### getMotionSummaryData (`01 C3 AA AA`)
Dir: app->watch. Source: `utebyte.java:1316`.
Request: `01 C3 AA AA`, short. Today's totals.
Response: fragmented, `01 C3 AA AA <idx:u8> ...`, terminator `01 C3 AA AA FD <xor>` (`:443-464`).

Assembled payload is TLV with `type:u16 len:u8` (offset 0), `value` BE when `len` is 1-4, otherwise 0 (`uteif/utedo.java`) [obs]:

| Type | Meaning |
|---|---|
| 0xAA01 | `calorieSum` |
| 0xAA02 | latest heart rate, bpm |
| 0xAA03 | latest heart rate timestamp, epoch |
| 0xAA04 | detail: type 8, awake |
| 0xAA05 | detail: type 3, climb |
| 0xAA06 | detail: type 7, deep sleep |
| 0xAA07 | detail: type 6, light sleep |
| 0xAA08 | detail: type 4, ride |
| 0xAA09 | detail: type 2, running |
| 0xAA0A | detail: type 5, stand |
| 0xAA0B | detail: type 9, swim |
| 0xAA0C | detail: type 1, walk |
| 0xAA0D | detail: type 0, unknown |

Each detail value is a nested TLV, `type:u8 len:u8` (`:1337`): 1 `calorie`, 2 `distance`, 3 `elevation`, 4 `sleepTime`, 5 `step`. Others are ignored.

The app sums `step`, `distance` (metres, /1000 km) and `calorie` (kcal) across ALL details (`UTEWatchManager.java:2073-2078`) [obs]. Unit of `sleepTime` and `elevation` [unk].

#### setMotionGoal (`01 C1 AB AB`)
Dir: app->watch. Source: `utebyte.java:1399`, `:904`.
Request: fragmented(head=0x01C1, flag=0xABAB). Data, TLV `type:u16 len:u8`:

```
AB 01 01 <motionType:u8>
AB 02 01 <goalType:u8>
AB 03 02 <goalStep:u16>
AB 04 02 <goalCalorie:u16>
AB 05 02 <goalDistance:u16>
AB 06 02 <goalDuration:u16>
```

`goalType`: 1 day, 2 week, 3 workout. App sends `motionType=1`, `goalType=1`, distance as km×1000 (metres), duration 3600 (`UTEWatchManager.java:1499-1504`). Built via `%04X`, so a value above 0xFFFF emits extra hex digits and shifts all later bytes [obs]. Clamp to 16 bits.

Response: `01 C1 AB AB FD <x>`; success on `byte[4]==0xFD`, trailing byte ignored (`:466-473`) [obs].

Example, step 8000, 300 kcal, 5000 m, 3600 s:
```
-> 01 C1 AB AB 00 AB 01 01 01 AB 02 01 01 AB 03 02 1F 40 AB 04 02 01 2C AB 05 02 13 88 AB 06 02 0E 10
-> 01 C1 AB AB FD 30
<- 01 C1 AB AB FD xx
```

#### setUserPhysicalInfo (`01 C2 AB AB`)
Dir: app->watch. Source: `utebyte.java:1416`, `:915`.
Request: fragmented(head=0x01C2, flag=0xABAB). Data:

```
AB 01 01 <age:u8>
AB 02 04 <year:u16> <month:u8> <day:u8>
AB 03 01 <gender:u8>        1 male, 2 female
AB 04 01 <height:u8>        cm [inf]
AB 05 01 <vo2max:u8>
AB 06 04 <vo2maxTime:u32>
AB 07 01 <runStepLength:u8>
AB 08 01 <walkStepLength:u8>
AB 09 01 <weight:u8>        kg [inf]
```

The app sets only gender, age, height, weight; the rest go out as zero (`UTEWatchManager.java:1471-1480`) [obs]. Same `%02X` overflow risk: values must be 0-255.

Response: `01 C2 AB AB FD <x>`, as setMotionGoal.

#### getActivityRemind (`01 C4 AA 01`)
Dir: app->watch. Source: `utebyte.java:561`, decoder `:1922`.
Request: `01 C4 AA 01`, short.
Response: `01 C4 AA 01 <len> <enable> <interval:u16> <fromH> <fromM> <toH> <toM> <cycle>`. Fields are read only when `len` reaches their end: `>=1` enable (`==1`), `>=3` interval, `>=4` fromH, `>=5` fromM, `>=6` toH, `>=7` toM, `>=8` cycle. No 0xFD [obs].

#### setActivityRemind (`01 C4 AB 01`)
Dir: app->watch. Source: `utebyte.java:591`.
Request: `01 C4 AB 01 08 01 <interval:u16> <fromH> <fromM> <toH> <toM> <cycle>`, short.
- **Byte 5 is hardcoded 01**: `getEnable()` is called and its result dropped. The fallback bytecode confirms it [obs]. The SDK cannot disable this reminder. Byte 5 = 00 for disable: [inf] from the reply format; untested.
- `interval` minutes [inf]. The app passes minute-of-day split into hours and minutes.
- `cycle` bitmask: Sun 0x01, Mon 0x02, Tue 0x04, Wed 0x08, Thu 0x10, Fri 0x20, Sat 0x40, everyday 0x7F, once 0x80. App always sends 0x7F.

Response: `01 C4 AB 01 ...`; any such packet is success [obs]. Example, 60 min, 09:00-22:00: `01 C4 AB 01 08 01 00 3C 09 00 16 00 7F`.

#### setSciSleep (`01 C4 AB 02`)
Dir: app->watch. Source: `utebyte.java:1432`; `utedo/utefor.java:925`.
Request: `01 C4 AB 02 01 <0|1>`, short. Response: `01 C4 AB 02 ...`.

#### setContinuousBloodOxygen (`01 C4 AB 03`)
Dir: app->watch. Source: `utebyte.java:676`; `utedo/utefor.java:735`.
Request: `01 C4 AB 03 01 <0|1>`, short. Response: `01 C4 AB 03 ...`. The query side (`queryContinuousBloodOxygen`) is in `utefor/utechar.java`, not here.

#### queryBloodOxygenLowestRemind (`01 C4 AA 03`)
Dir: app->watch. Source: `utebyte.java:1955`.
Request: `01 C4 AA 03`, short.
Response: `01 C4 AA 03 <len> <enable> <limit>`; `len>=1` enable (`==1`), `len>=2` limit (`:2031-2038`).

#### setBloodOxygenLowestRemind (`01 C4 AB 04`)
Dir: app->watch. Source: `utebyte.java:600`.
Request: `01 C4 AB 04 02 01 <limit:u8>`, short. Limit constants 75, 80, 85, 90 (%). Byte 5 hardcoded 01, same defect as setActivityRemind [obs, fallback]. Response: `01 C4 AB 04 ...`.

#### setPaceZoneConfig (`01 C4 AB 05`)
Dir: app->watch. Source: `utebyte.java:638`.
Request: `01 C4 AB 05 0C <easy:u16> <marathon:u16> <lacticAcid:u16> <anaerobic:u16> <highIntensity:u16> <upperHighIntensity:u16>`, short (17 bytes). Each field is `value/2`, integer division [obs]; pace unit [unk]. Response: `01 C4 AB 05 ...`. No app caller.

#### setPhoneState (`01 C4 AB 06`)
Dir: app->watch. Source: `utebyte.java:646`.
Request: `01 C4 AB 06 01 <state:u8>`, short. 0 unlocked, 1 locked. Response: `01 C4 AB 06 ...`. No app caller.

Ack rule for all `C4 ABxx`: flag match alone gives success. Any trailing status byte is ignored and its meaning is [unk] (`:1973-2002`).

### 6a.9 Watch-initiated notifications

There is no subscribe step in this class. All arrive on the normal notify channel [obs].

#### Fitness data ready (`01 C5 AC AC`)
Dir: watch->app. Source: `utebyte.java:236-240`. Format: `01 C5 AC AC <len> <type>`, value length-prefixed. Notify 1807.

Type constants (`bean/FitnessUpdateNotify.java`): 1 motion summary, 2 motion real time, 4 sci sleep, 8 workout, 16 fall asleep. Values are powers of 2; whether they combine as a mask is [unk]. The app tests equality.

App reaction (`UTEWatchManager.java:547-575`): type 1 runs a fitness sync from `stepWatch`; type 8 runs a fitness sync from `sportWatch` (not a workout sync); other types do nothing [obs].

#### Motion current minute (`01 C6 AC 01`)
Dir: watch->app. Source: `utebyte.java:276-293`, decoder `:989`. Fragmented: `01 C6 AC 01 <idx:u8> ...`, then `01 C6 AC 01 FD <xor>`. Notify 611. The app ignores it.

| Offset | Size | Field |
|---|---|---|
| 0 | u8 | not read by SDK, meaning [unk] |
| 1 | u32 | timestamp (epoch) |
| 5 | 1-8 | feature bitmap, same rules as 6a.5.1 |
| ... | ... | values, same table as 6a.5.1 |

One item only; no offset field, trailing bytes ignored [obs]. Example payload (steps 10, calorie 2, distance 8 m): `00 66 4F E1 E0 07 0A 02 00 08`.

#### Activity remind changed (`01 C4 AC 01`)
Dir: watch->app. Source: `utebyte.java:2005`. Same layout as the getActivityRemind response. Notify 610.

#### Continuous blood oxygen changed (`01 C4 AC 02`)
Dir: watch->app. Source: `utebyte.java:2010`. Format `01 C4 AC 02 <len> <value>`; `value==1` means on. Notify 614.

#### Blood oxygen lowest remind changed (`01 C4 AC 03`)
Dir: watch->app. Source: `utebyte.java:2013`. Format `01 C4 AC 03 <len> <enable> <limit>`, same `len` gating. Notify 615.

Note the flag numbering is not aligned across this family [obs]: lowest remind is query `AA 03`, set `AB 04`, notify `AC 03`; continuous is set `AB 03`, notify `AC 02`; `AB 02` is setSciSleep.

### 6a.10 Unknowns

- [unk] Meaning of flag 0xAA04 on the motion index query, and whether WA23S7A sets function list 2 bit 17.
- [unk] Byte 0 of the `C6 AC 01` payload.
- [unk] True widths of features 19+ (SDK assumes 2 bytes), and meaning of 14 and 15.
- [unk] Units or semantics of `height`, `emotionStatus`, StatusFrame `status`/`duration`, `frameType`, pace values, summary `elevation`/`sleepTime`.
- [unk] XOR coverage of the `FD`/`FD FD` terminators on replies (SDK never checks).
- [unk] Whether reminder disable works with byte 5 = 00.
- [unk] Trailing bytes of `ABxx` acks and the byte after `FD` on `ABAB` acks.
- [unk] Whether `AC AC` type is a mask.
- [unk] Watch reply when a sleep range is empty; whether frames are clipped to `start..end`.

## 6b. Workouts (heads `0x01E5`, `0x01E8`, `0x01EC`)

Handler class `utefor/utedouble.java`. Dispatch: `0x01E5` -> `utenew(byte[])` (:1729), `0x01E8` -> `utetry(byte[])` (:1839), `0x01EC` -> `utebyte(byte[])` (:231) (`utedo/utebyte.java:118-140`). [obs]
No method in this file is gated by `DeviceModeJX.isHasFunction_*` or any function-list bit. [obs]
`getWorkoutBloodOxygen`, `getWorkoutSectionData` and `getWorkoutSectionDetail` have no wire command: they return `Response(701)` immediately (`utedo/utefor.java:349-366`). There is no `0xAA05`/`0xAA06` handler. [obs]
There is no delete/clear-records command in this file. [obs]
LZ4 (`utenew/utenew.java`) is NOT used by this class, and GPS tracks are not compressed on this path. [obs: `utedouble.java` has no reference to `utenew.utenew`]

### Summary table

| Public name | Packet | Framing | Completion |
|---|---|---|---|
| getDeviceOperatorState | `01 E5 AA AA` | short | `01 E5 AA AA FD xor` |
| setDeviceOperator | head 0x01E5 flag 0xABAB, 63 bytes | fragmented | `01 E5 AB AB FD xor` |
| DeviceOperatorReport (notify 5890) | `01 E5 AC AC idx ...` | watch->app | `01 E5 AC AC FD xor` |
| getRecordList | `01 E8 AA 01 08 <start:u32> <end:u32>` | short | `01 E8 AA 01 FD FD xor` |
| getRecordSummary | `01 E8 AA 02 02 <id:u16>` | short | `01 E8 AA 02 FD FD xor` |
| getRecordDetail | `01 E8 AA 03 05 <id:u16> <page:u16> <newAlg:u8>` | short | `01 E8 AA 03 FD FD xor` |
| getWorkoutPace | `01 E8 AA 04 03 <id:u16> <paceIndex:u8>` | short | `01 E8 AA 04 FD FD xor` |
| getWorkoutAbility | `01 E8 AA 07` | short | any `01 E8 AA 07 ..` |
| downloadRecordGpsFile | `01 E8 AA 09 00 02 <id:u16>` | short | `01 E8 AA 09 FD FD xor` |
| setWorkoutRealTimeData | head 0x01E8 flag 0xAB01, 122 bytes | fragmented | `01 E8 AB 01 FD xor` |
| setIsOpenWorkoutOperatorReport | `01 E8 AB 02 01 <0/1>` | short | any `01 E8 AB 02 ..` |
| setWorkoutAbility | `01 E8 AB 03 02 <ability> <0/1>` | short | any `01 E8 AB 03 ..` |
| RecordSummaryReport (notify 5897) | `01 E8 AC 01 idx ...` | watch->app | `01 E8 AC 01 FD xor` |
| WorkoutRealTimeDataReport (notify 5905) | `01 E8 AC 02 idx ...` | watch->app | `01 E8 AC 02 FD xor` |
| queryWorkOutManageInfo | `01 EC AA AA` | short | `01 EC AA AA FD xor` |
| setWorkOutManageInfo | head 0x01EC flag 0xABAB | fragmented | `01 EC AB AB FD xor` or `01 EC AB 04 FD xor` |
| WorkOutManageInfo report (notify 5898) | `01 EC AC AC idx ...` or `01 EC AC 04 idx ...` | watch->app | same flag, `FD xor` |

### Common rules

**Two response framings exist in this class. Do not mix them up.** [obs]

| Variant | Used by | Data packet | Final packet | Payload starts |
|---|---|---|---|---|
| 1-byte index | `01 E5 AA AA`, `01 E5 AC AC`, `01 EC AA AA`, `01 EC AC AC`, `01 EC AC 04`, `01 E8 AC 01`, `01 E8 AC 02` | head flag idx(u8) data | head flag `FD` xor | byte 5 |
| 2-byte index | `01 E8 AA 01`, `AA 02`, `AA 03`, `AA 04`, `AA 09` | head flag idx(u16 BE) data | head flag `FD FD` xor | byte 6 |

- Index 0 replaces the buffer; any other index appends. There is no ordering or gap check. [obs: `utedouble.java:1846-1860`]
- The final `xor` byte is read and discarded on the receive side, never compared. [obs: `:1861`, `:1749`] (A strict client may verify it; whether the watch's xor uses the transport rule is [inf] from the established transport facts.)
- 0xFD in a 1-byte index and 0xFDFD in a 2-byte index mean "end" [obs], so data chunks cannot use those index values. [inf]
- Success = final packet received. Sets result 100000. Otherwise 408 timeout. [obs]
- Default timeout: `dt + n` seconds, where n is the number of waits in progress including this one (>= 1) and dt is 2, or 9 when MTU <= 20 (`CountDownLatchUtil.java` `myWait`, `setDelayTime`). GPS uses a fixed absolute 60 s (`myWaitGps`), not an inactivity timer. [obs]
- The SDK's send queue is held ("do not release") while `01E8AA01/02/03` data packets, `01E8AC01/02` and `01E5ACAC` arrive (`uteint/utefor.java:114`). `01E8AA04`, `01E8AA09` and all `01EC..` are not in that list. Safest behaviour: keep one request outstanding per sync step. [inf]

**TLV decoding** (`uteif/utedo.java`). Called as `(start, tagLen, lenLen, buf)`: repeated `[tag BE][len][value]`. The numeric `packetValue` is computed from `value` by length: [obs]

| len | packetValue |
|---|---|
| 1 | u8 |
| 2 | u16 BE (unsigned, so a negative int16 appears as 65xxx) |
| 3 | u24 BE (unsigned) |
| 4 | i32 BE (SIGNED; Java int) |
| 0 or >=5 | 0 (raw bytes retained in `packetData` but unused for scalar fields) |

Unknown tags are skipped. A truncated TLV throws in Java (no bounds check). Implement the length-driven decode above rather than a fixed length per tag: tag lengths are decided by the watch and the code contains no per-tag length. [obs]

**Epoch.** Every time field (request start/end, record start/end, GPS header, detail page start, `AB06`, `AB09`) is Unix seconds in UTC, as a Java int. [obs for the app: `System.currentTimeMillis()/1000` at `UTE2DataTool.java:855`, `UTEWatchManager.java` `setMultipleSportsModes`; decoded with `new Date(sec*1000)` in `CalendarUtils.java:27-31`, formatted in the phone's local zone.] The watch clock is set with the same Unix seconds plus a separate zone (`setTimeClock`, `UTEWatchManager.java:1591-1598`), so the watch is not storing local-time-as-epoch. [inf]

---

### Workout records

#### getRecordList (`01 E8 AA 01`)
Dir: app->watch. Source: `utefor/utedouble.java:662`; response `:1845`, parse `:473`.
Request (short, 13 bytes):
`01 E8 AA 01 08 <startTime:u32 BE> <endTime:u32 BE>`
`08` = byte count of the arguments. [inf]

Response: 2-byte-index framing, flag `AA 01`, reassembled buffer:

| Offset | Size | Field |
|---|---|---|
| 0 | u16 BE | count |
| 2+8n | u16 BE | id: record id, used in all later requests |
| 4+8n | u16 BE | index: number of detail pages (`getRecordDetail` page < index) [obs: loop at `:744`] |
| 6+8n | u8 | paceIndex: [inf] number of pace pages |
| 7+8n | u8 | sectionIndex: [inf] number of section pages (no wire command exists) |
| 8+8n | u8 | bloodOxygen: [inf] number of blood oxygen pages (no wire command exists) |
| 9+8n | u8 | number: [unk] |

- Items are parsed until the buffer ends, not by `count`. A length that is not `2 + 8k` throws in Java. [obs]
- Empty buffer (final packet only) gives count 0, still success. [obs]
- There is no paging in the request. All matches come in one fragmented response. [obs]
- Whether `start`/`end` match on record start, end or overlap: [unk].

Example: start `0x65000000`, end `0x65010000`
```
TX 01 E8 AA 01 08 65 00 00 00 65 01 00 00
RX 01 E8 AA 01 00 00 | 00 01 | 00 07 00 03 01 00 00 02
RX 01 E8 AA 01 FD FD <xor>
=> count=1, id=7, index=3 detail pages, paceIndex=1, sectionIndex=0, bloodOxygen=0, number=2
```

#### getRecordSummary (`01 E8 AA 02`)
Dir: app->watch. Source: `utefor/utedouble.java:500`; response `:1869`, parse `:1314`.
Request (short, 7 bytes): `01 E8 AA 02 02 <id:u16 BE>`

Response: 2-byte-index framing, flag `AA 02`; buffer = TLV `(0, tagLen=1, lenLen=1)`. `RecordSummary` tags:

| Tag dec | Hex | Field | Tag dec | Hex | Field |
|---|---|---|---|---|---|
| 1 | 01 | id | 42 | 2A | runScore |
| 2 | 02 | status | 43 | 2B | moveScore |
| 3 | 03 | startTime | 44 | 2C | jumpScore |
| 4 | 04 | endTime | 45 | 2D | totalScore |
| 5 | 05 | calorie | 46 | 2E | maxAccelerationScore |
| 6 | 06 | distance | 47 | 2F | lowerExtremityStrengthScore |
| 7 | 07 | step | 48 | 30 | highestBloodOxygen |
| 8 | 08 | totalTime | 49 | 31 | lowestBloodOxygen |
| 9 | 09 | speed | 50 | 32 | golfSwingCount |
| 10 | 0A | totalRiseHeight | 51 | 33 | golfAvgBackSwingTime |
| 11 | 0B | hrAbsMinPeak | 52 | 34 | golfAvgDownSwingTime |
| 12 | 0C | hrAbsMaxPeak | 53 | 35 | golfAvgSwingSpeed |
| 13 | 0D | sportsLoad | 54 | 36 | golfMaxSwingSpeed |
| 14 | 0E | sportsEffect | 55 | 37 | golfTempo |
| 15 | 0F | epoc | 56 | 38 | skiMaxSlopeDegree |
| 16 | 10 | maxMet | 57 | 39 | skiMaxSlopePercent |
| 17 | 11 | recoveryTime | 58 | 3A | skiTotalTime |
| 18 | 12 | sportsTime | 59 | 3B | skiTotalDistance |
| 19 | 13 | type (sport id, see Enums) | 60 | 3C | temperature |
| 20 | 14 | swimType | 61 | 3D | weather |
| 21 | 15 | swimPullTimes | 62 | 3E | circleNumber |
| 22 | 16 | swimPullRate | 63 | 3F | maxCadence |
| 23 | 17 | swimPoolLength | 64 | 40 | avgCadence |
| 24 | 18 | tripTimes | 65 | 41 | targetPercent |
| 25 | 19 | swimAverageSwolf | 66 | 42 | targetPercentType |
| 26 | 1A | totalDropHeight | 67 | 43 | longestStreak |
| 27 | 1B | highestAltitude | 68 | 44 | tripped |
| 28 | 1C | lowestAltitude | 69 | 45 | algType |
| 29 | 1D | swolfBaseKilometer | 70 | 46 | fatConsumption |
| 30 | 1E | swolfBaseMile | 71 | 47 | fatPercentage |
| 31 | 1F | anaerobicSportsEffect | 72 | 48 | fatWeight |
| 32 | 20 | halfMarathonTime | 73 | 49 | fitnessAge |
| 33 | 21 | totalMarathonTime | 74 | 4A | not handled |
| 34 | 22 | recordFlag | 75 | 4B | avgPace |
| 35 | 23 | heartRateType | 76 | 4C | stepFrequency |
| 36 | 24 | courseId (`String.valueOf(packetValue)`; decimal of the scalar, "0" if len >= 5) | 77 | 4D | avgStride |
| 37 | 25 | activeTime | 78 | 4E | pullTime |
| 38 | 26 | jumpTimes | 79 | 4F | freeTime |
| 39 | 27 | jumpHeight | 80 | 50 | floorsUp |
| 40 | 28 | maxJumpTime | 81 | 51 | floorsDown |
| 41 | 29 | maxRunSpeed | | | |

Units [inf, from the app]: distance in metres (`/1000` = km, `UTE2DataTool.java:937`); calorie in kcal (used directly, `:936`); totalTime in seconds (`:944-945`, compared against end-start); avgPace in s/km. All others: [unk]. `status`, `recordFlag`, `heartRateType`, `algType`, `targetPercentType`, `weather`: enum values [unk]. `RecordSummary.motionRelationList`/`WorkoutDetail` has no parser on this path. [obs]

#### getRecordDetail (`01 E8 AA 03`)
Dir: app->watch. Source: `utefor/utedouble.java:636`; response `:1893`, parse `:1206` (verified in fallback).
Request (short, 10 bytes): `01 E8 AA 03 05 <id:u16 BE> <page:u16 BE> <newAlgorithm:u8>`
`newAlgorithm` is 1 or 0. Sync always sends 0 (`:748`). `newAlgorithm` semantics: [unk], [inf] related to `WorkoutAbility.ABILITY_NEW_CADENCE_ALGORITHM`.

Response: 2-byte-index framing, flag `AA 03`. Buffer:

| Offset | Size | Field |
|---|---|---|
| 0 | u16 BE | id |
| 2 | u16 BE | page index |
| 4 | u8 | interval between samples ([inf] seconds) |
| 5 | u32 BE | startTime (Unix seconds) |
| 9 | ... | samples until end of buffer |

Sample: variable length, self-describing by a bitmask.

```
b0 = buf[p]
if b0 >= 0x80: mask = b0 | (buf[p+1] << 8)    ; mask is LITTLE-endian, 2 bytes, bit7 = "second mask byte follows"
else:          mask = b0                      ; 1 byte
```
Then the present fields follow immediately, in ascending bit order:

| Bit | Field | Encoding |
|---|---|---|
| 0 | speed | u8 |
| 1 | calorie | u8 |
| 2 | stepFrequency | u8 |
| 3 | heartRate | u8 (bpm [inf]) |
| 4 | elevation | i16 BE, see quirk |
| 5 | trashFrequency | u8 |
| 6 | swimEfficiency | u8 |
| 7 | (continuation flag, no field) | none |
| 8 | jumpSpeed | u8 |
| 9 | fatBurnRate | u8 |
| 10 | sugarBurnRate | u8 |
| 11 | unnamed | 1 byte skipped |
| 12 | pace | u16 BE ([inf] s/km) |
| 13-15 | ignored; consume no bytes | [unk] |

Quirk [obs]: SDK elevation = `buf[q+1] | (buf[q] << 8)` with both bytes sign-extended, so low bytes >= 0x80 yield a wrong value (`:1265`). Intended value is i16 BE. [inf]
`RecordDetail.RunningPosture` is never filled. [obs]

Sample timestamp as computed by the SDK (`:759-781`):
`t = page.startTime + page.interval * k`, where `k` starts at 1 and is cumulative across all pages of the record. Whether `page.startTime` is the record's start on every page (which makes this correct) or the page's own start (which would double-count): [unk]. Compare against tag 3 of the summary and use page 2's header when a real capture exists.

Example, mask `0x88 0x10` = 0x1088 = bits 3, 7, 12: heart rate then pace:
`88 10 | 5A | 01 2C` => heartRate=90, pace=300.
Mask `0x09` = bits 0, 3: `09 | 1E | 5A` => speed=30, heartRate=90.

#### getWorkoutPace (`01 E8 AA 04`)
Dir: app->watch. Source: `utefor/utedouble.java:692`; response `:1917`, parse `:1122` (verified in fallback). Not called by the vendor app or the sync.
Request (short, 8 bytes): `01 E8 AA 04 03 <recordId:u16 BE> <paceIndex:u8>`

Response: 2-byte-index framing, flag `AA 04`. Buffer:

| Offset | Size | Field |
|---|---|---|
| 0 | u16 BE | recordId |
| 2 | u8 | paceIndex |
| 3+7n | u8 | distance |
| 4+7n | u8 | unit: 0 km, 1 mile (`PACE_UNIT_*`) |
| 5+7n | u8 | pace |
| 6+7n | u16 BE | pointIndex |
| 8+7n | u16 BE | distanceTail |

SDK BUG [obs]: the last two fields are read from the un-offset buffer (`bArr[i3+3]` instead of `bArr2[i3+3]`), so SDK pointIndex is the entry's bytes 0-1 and distanceTail is bytes 2-3. The table above is the evidently intended layout. [inf] Units of distance/pace and the meaning of distanceTail: [unk]. A pace in a u8 cannot hold s/km above 255: [unk].

---

### GPS track

#### downloadRecordGpsFile (`01 E8 AA 09`)
Dir: app->watch. Source: `utefor/utedouble.java:720`; response `:1951`, parse `:1055`.
Request (short, 8 bytes): `01 E8 AA 09 00 02 <id:u16 BE>`
Note the 2-byte argument length `00 02`, unlike the other E8 requests. [obs]

Response: 2-byte-index framing, flag `AA 09`. Data packets `01 E8 AA 09 <idx:u16> <data>`, end `01 E8 AA 09 FD FD <xor>`. Wait: 60 s absolute.

Reassembled buffer, **uncompressed**:

| Offset | Size | Field |
|---|---|---|
| 0 | u32 BE | startTime |
| 4 | u32 BE | endTime |
| 8 | u32 BE | fileSize = bytes following this header; total = fileSize + 12 [obs: `:1966`] |
| 12 | ... | TLV `(12, tagLen=1, lenLen=1)` |

The first packet (idx 0) must carry the entire 12-byte header: it is read at packet bytes 14..17. [obs]

TLV tags (one point = a run of tags terminated by tag 13):

| Tag | Field | Notes |
|---|---|---|
| 1 | speed | units [unk] |
| 2 | distance | [unk] |
| 3 | altitude | [unk] |
| 4 | totalDistance | [unk] |
| 5 | startTime | Unix seconds [inf]; SDK uses this for `GPSData.startTime` |
| 6 | endTime | [inf] |
| 7 | gpsLatitude | i32 degrees x 1e7 (WGS84 [inf]); `/ 1.0E7` [obs `:810`] |
| 8 | gpsLongitude | i32 degrees x 1e7 [obs `:811`] |
| 9 | gcj02Latitude | scale [inf] 1e7; unused by SDK |
| 10 | gcj02Longitude | scale [inf] 1e7; unused by SDK |
| 11 | bearing | [unk] scale |
| 12 | accuracy | [unk] scale |
| 13 | timeStamp | **Closes the point**: item appended, new item started [obs `:1109-1112`]. Offset in seconds |

`timeStamp` semantics [obs `:912`, `:981`]: the SDK's local-file writer accumulates it: `t = t + timeStamp`, starting from the header startTime. So it is a per-point delta, not an offset from start. [inf: the writer's accumulation is the only consumer of the field.] Tags omitted in a point stay 0 for that point. Trailing tags after the last tag 13 are dropped. [obs]

Failure modes [obs]: reassembled buffer <= 4 bytes gives result 701 ("no data"). A record without a track is therefore probably just `FD FD xor`. [inf] The xor is not checked and fileSize is not used as a completeness check, only for progress.

Local file `recordGpsFile.bin` (`:858`) is written by the SDK from the parsed data for its own consumer. It is **not a wire format** and a replacement app does not need it. For reference: 32-byte header (u64 LE `(n+1)*15`, u16 LE 5, u16 LE 63, u16 LE 1), 30-byte first point (time u32 LE at 1, lon f64 LE at 5, lat f64 LE at 13), then 15-byte deltas (ts u16 LE, bearing i16 LE, lon metres f32 LE, lat metres f32 LE, speed delta i8, accuracy delta i8, 0). [obs]

#### getRecordGpsInfo
No packet. Returns the last parsed `RecordGpsInfo` from memory (`utedouble.java:1051`). Stale if the last download failed. [obs]

---

### Sync sequence (`syncWorkoutHistoryData(startTime, endTime)`)

Source: `utefor/utedouble.java:512`. Strictly sequential: each step blocks on its completion packet.

1. TX `01 E8 AA 01 08 <start> <end>`; wait `01 E8 AA 01 FD FD xor`.
2. If failed or `count == 0`: stop, return. Otherwise for each item in list order:
3. TX `01 E8 AA 02 02 <id>`; wait `01 E8 AA 02 FD FD xor`.
4. If summary succeeded and `type` in {1 running, 2 riding, 9 walking, 35 outdoor walk}: TX `01 E8 AA 09 00 02 <id>`; wait up to 60 s for `01 E8 AA 09 FD FD xor`. (`SportUtil.isGpsSport`, `SportUtil.java`.) Swim/jump-rope/rowing branching affects only derived fields. Note the app's own GPS list differs: {1, 2, 8, 35, 36} (`isGPSSportUTEActions`), so SDK sync never fetches tracks for 8 (climbing) and 36 (trail running). A replacement app could try those. [inf]
5. For `page = 0 .. index-1`: TX `01 E8 AA 03 05 <id> <page> 00`; wait `01 E8 AA 03 FD FD xor`. A failed page is skipped, not retried. Step 5 runs even if the summary failed.
6. Next item.

End condition: list exhausted. There is no "sync finished" packet and no ack to the watch. [obs] Pace pages are not fetched. The return code is whatever the last step left in the shared result field, so a failed middle step can still report success. [obs]

SDK derivations (not wire) [obs]: avg heart rate = mean of non-zero sample heart rates; max/min from tags 12/11; `pace` = tag 75; `verSpeed` = tag 9.

Incremental logic (vendor app, `UTE2DataTool.java:853-861`, `QCYWatchManager.java:5517-5533`, `SyncStartTime.java`): [obs]
- Watermark: per-watch string `sportWatch`, `yyyyMMddHHmm` in local time.
- `end = now`; `start = watermark - 3600 s`. If empty or unparsable: `start = now - 604800 s` (7 days).
- After sync (result code 88): `sportWatch = now - 60 s` regardless of what was found. Upload to server is separate.
- Duplicates caused by the 1-hour overlap are removed by primary key `startDateTime` (formatted record start, `getSportDateBean`, `UTE2DataTool.java:928`).
- Records stay on the watch; nothing marks them as synced. [obs] Record id stability and range after wrap or reboot: [unk]. Use record `startTime` as your key, as the vendor does. [inf]

---

### Workout state and control

#### getDeviceOperatorState (`01 E5 AA AA`)
Dir: app->watch. Source: `utefor/utedouble.java:490`; response `:1733`, parse `:443`.
Request (short): `01 E5 AA AA`
Response: 1-byte-index framing, flag `AA AA`. Buffer = TLV `(0, tagLen=2, lenLen=1)`:

| Tag | Field | Values |
|---|---|---|
| `AB 01` | monitorState | 0 idle, 1 occupied |
| `AB 02` | operatorType | see Enums |
| `AB 03` | sportType | 1 workout, 2 run plan |
| `AB 04` | startDate | [inf] Unix seconds or plan date, [unk] |
| `AB 05` | workoutType | sport id |

App: only allows a new phone-started workout when monitorState == 0 (`UTEWatchManager.java:2104-2110`). [obs]

#### setDeviceOperator (`01 E5 AB AB`)
Dir: app->watch. Source: `utefor/utedouble.java:617`; ack `:1781`.
Fragmented(head=0x01E5, flag=0xABAB). 63-byte payload, always all fields:

| Tag | Len | Value | Field |
|---|---|---|---|
| `AB 02` | 01 | u8 | operatorType |
| `AB 03` | 01 | u8 | sportType: 1 workout, 2 run plan, 3 indoor run demo, 4 run-course linkage |
| `AB 04` | 04 | u32 BE | planStartDate |
| `AB 05` | 01 | u8 | workoutType (sport id) |
| `AB 06` | 04 | u32 BE | operationTime, Unix seconds |
| `AB 07` | 0F | `01 03 <distance:u24 BE> 02 03 <calorie:u24 BE> 03 03 <duration:u24 BE>` | goals |
| `AB 08` | 01 | u8 | version: 1 = new linkage |
| `AB 09` | 04 | u32 BE | startTime, Unix seconds |
| `AB 0A` | 01 | u8 | runCourseVersion: 1 = supports run course |
| `AB 0B` | 01 | u8 | forbidPause: 0/1 |

`monitorState` in `DeviceOperatorConfig` is not sent. Values are formatted with `%02X/%06X/%08X`, so an out-of-range value widens the hex and corrupts the frame: clamp in your encoder. [obs]
Goal units [inf]: distance metres (`km*1000`, `SportManager.java:109`), calorie small calories (`kcal*1000`, `UTEWatchManager.java` `setMultipleSportsModes`), duration [unk].

Ack: `01 E5 AB AB FD <xor>`; xor is logged only. Other `AB AB` packets are ignored. [obs]

Vendor usage (`UTEWatchManager.java`): [obs]
- Start: operatorType 1, sportType 1, workoutType=id, operationTime=now, optional single goal by type, startTime=now, forbidPause=1.
- Stop: operatorType 4, same fields, no goals, startTime = original start.
- Pause / resume: operatorType 2 / 3, startTime = original start; every other field 0 (including sportType and workoutType).

Example, start outdoor run (type 1), T=`0x6731C000`, goal 5000 m, version 0, MTU 20 (15-byte chunks):
```
01 E5 AB AB 00 AB 02 01 01 AB 03 01 01 AB 04 04 00 00 00 00
01 E5 AB AB 01 AB 05 01 01 AB 06 04 67 31 C0 00 AB 07 0F 01
01 E5 AB AB 02 03 00 13 88 02 03 00 00 00 03 03 00 00 00 AB
01 E5 AB AB 03 08 01 00 AB 09 04 67 31 C0 00 AB 0A 01 00 AB
01 E5 AB AB 04 0B 01 01
01 E5 AB AB FD 72
```

#### DeviceOperatorReport (`01 E5 AC AC`)
Dir: watch->app. Source: `utefor/utedouble.java:1757`, parse `:1142`. Notify type 5890 `WORKOUT_OPERATOR_REPORT`.
1-byte-index framing, flag `AC AC`. Buffer = TLV `(0, tagLen=2, lenLen=1)`:

| Tag | Field |
|---|---|
| `AB 02` | operatorType |
| `AB 03` | sportType |
| `AB 04` | runPlanStartDate |
| `AB 05` | workoutType |
| `AB 06` | operationTime |

No reply is sent. Buffer cleared after dispatch. [obs]

#### setIsOpenWorkoutOperatorReport (`01 E8 AB 02`)
Dir: app->watch. Source: `utefor/utedouble.java:703` (facade `uteif/utefor.java:733`); ack `:2027`.
Request (short, 6 bytes): `01 E8 AB 02 01 <enable: 00|01>`
Response: any packet with flag `AB 02` is success; contents unread. [obs] The vendor app never calls it. [obs: no caller in `com/qcymall`] Whether reports depend on it: [unk]. The vendor app receives 5890 without enabling it. [inf]

#### getWorkoutAbility (`01 E8 AA 07`)
Dir: app->watch. Source: `utefor/utedouble.java:1567`; response `:1941`.
Request (short, 4 bytes): `01 E8 AA 07`
Response: single packet, `01 E8 AA 07 <b4> <ability:u8>`; `b4` unread ([inf] length). Bitmask:

| Bit value | Constant |
|---|---|
| 1 | ABILITY_NEW_TREADMILL_LINKAGE |
| 2 | ABILITY_NEW_CADENCE_ALGORITHM |
| 4 | ABILITY_SUPPORT_ELLIPTICAL_ROWING |
| 8 | ABILITY_SUPPORT_EXTRA_DATA |
| 16 | ABILITY_SUPPORT_SPORT_TYPE |

Bitmask interpretation [inf] from values 1, 2, 4, 8, 16.

#### setWorkoutAbility (`01 E8 AB 03`)
Dir: app->watch. Source: `utefor/utedouble.java:674`; ack `:2032`.
Request (short, 7 bytes): `01 E8 AB 03 02 <ability:u8> <enable: 00|01>`
ability: 1 `SUPPORT_HEART_RATE_CONFIDENCE`, 2 `SUPPORT_CONVERT_TO_FREE_TRAINING`.
Response: any packet with flag `AB 03` is success. [obs]

---

### Realtime data

#### setWorkoutRealTimeData (`01 E8 AB 01`)
Dir: app->watch. Source: `utefor/utedouble.java:1183`, encoder `:1012`; ack `:2018`.
Fragmented(head=0x01E8, flag=0xAB01). Always 33 TLVs, 122 bytes, `[tag:u8][len:u8][value BE]`, in this order:

| Tag | Len | Field | Tag | Len | Field |
|---|---|---|---|---|---|
| 01 | 4 | workoutDuration | 13 | 1 | runCourseLeftType (0 distance, 1 time) |
| 02 | 4 | distance | 14 | 2 | runCourseContent |
| 03 | 4 | calorie | 15 | 1 | stepCadence |
| 04 | 1 | speed | 16 | 2 | steps |
| 05 | 2 | pace | 17 | 2 | speedNew |
| 06 | 1 | realTimeHeartRate | 18 | 2 | avgSpeedNew |
| 07 | 1 | avgSpeed | 19 | 1 | linkageCadence |
| 08 | 2 | avgPace | 1A | 1 | linkagePulpFrequency |
| 09 | 2 | totalRise | 1B | 1 | linkageSlurry |
| 0A | 2 | totalDescend | 1C | 1 | linkagePower |
| 0B | 2 | altitude | 1D | 1 | linkageResistanceLevel |
| 0C | 1 | aerobicEffect | 1E | 1 | linkageResistanceRange |
| 0D | 1 | anaerobicEffect | 1F | 1 | fatBurnRate |
| 0E | 1 | benefitIndex | 20 | 1 | fatGlycogen |
| 0F | 1 | operator | 21 | 1 | fatPercent |
| 10 | 2 | runCourseNumber | **22** | **1 declared, 4 written** | fatCalorie |
| 11 | 2 | runCourseActionCount | | | |

- Tag 0x12 is not sent; `runCourseActionId` (String) is dropped. [obs]
- SDK BUG [obs `:1046`]: tag 0x22 emits `22 01` followed by 4 value bytes (`"2201"` + `%08X`). It is the last TLV, so frame length is still 122. A byte-exact clone must keep the malformed tag; how the watch parses it is [unk].
- Same overflow caveat as `setDeviceOperator`.

Ack: `01 E8 AB 01 FD <xor>`. [obs]

Vendor usage (`UTEWatchManager.java:627-675`) [obs]: sent in reply to **every** 5905 report, echoing it back with: duration, calorie, distance copied unchanged (same units as the report); `pace = avgPace = report.avgPace`; `speed = speedNew = avgSpeed = avgSpeedNew = trunc(10000 / report.avgPace)`, which implies 0.1 m/s units with avgPace in s/km [inf]; heart rate, totalRise, totalDescend; `altitude = totalAltitude`; aerobic/anaerobic; `benefitIndex = performanceCondition`; `operator = operatorType`; stepCadence, steps; plus `linkageSlurry = fatBurnRate`, `linkagePower = fatCalorie`, `linkageResistanceLevel = fatPercent`, `linkageResistanceRange = fatCalorie` (vendor reuse of slots, not a clear semantic). Whether the watch needs this echo: [unk].

#### WorkoutRealTimeDataReport (`01 E8 AC 02`)
Dir: watch->app. Source: `utefor/utedouble.java:2058`, parse `:316`. Notify type 5905 `WORKOUT_REAL_TIME_DATE_REPORT`.
1-byte-index framing, flag `AC 02`. Buffer = TLV `(0, 1, 1)`:

| Tag | Hex | Field | Tag | Hex | Field |
|---|---|---|---|---|---|
| 1 | 01 | duration | 20 | 14 | jumpRopeFrequency |
| 2 | 02 | heartRate | 21 | 15 | fatBurnRate |
| 3 | 03 | heartRateZone | 22 | 16 | fatGlycogen |
| 4 | 04 | step | 23 | 17 | fatPercent |
| 5 | 05 | cadence | 24 | 18 | fatCalorie |
| 6 | 06 | pace | 25 | 19 | totalDescend |
| 7 | 07 | distance | 26 | 1A | stride |
| 8 | 08 | calorie | 27 | 1B | tripTimes |
| 9 | 09 | totalRise | 28 | 1C | swimPullTimes |
| 10 | 0A | totalAltitude | 29 | 1D | swimPullRate |
| 11 | 0B | aerobicEffect | 30 | 1E | swimType |
| 12 | 0C | anaerobicEffect | 31 | 1F | swimSwolf |
| 13 | 0D | performanceCondition | 32 | 20 | pullTime |
| 14 | 0E | timeInfo | 33 | 21 | freeTime |
| 15 | 0F | avgPace | 34 | 22 | tripped |
| 16 | 10 | operatorType | 35 | 23 | maxRopeCombo |
| 17 | 11 | recoveryTime | 36 | 24 | currRopeCombo |
| 18 | 12 | oxygenUptake | 37 | 25 | floorsUp |
| 19 | 13 | eteType | 38 | 26 | floorsDown |

Units [inf, `UTEWatchManager.java:636-637`]: **calorie in small calories** (`*0.001` = kcal), **distance in 0.1 m** (`*1e-4` = km). These differ from the record summary (kcal, metres). avgPace [inf] s/km. Bean constants `HEART_RATE_ZONE_MAX=1`, `HEART_RATE_ZONE_RESERVE=2`; whether they apply to the value of tag 3: [unk]. `timeInfo`, `eteType`: [unk].

Empty buffer is ignored. Buffer cleared after dispatch. No reply at protocol level. [obs]

Example: duration 3600, heart rate 90:
```
RX 01 E8 AC 02 00 01 04 00 00 0E 10 02 01 5A
RX 01 E8 AC 02 FD 05     (xor per transport rule)
```

#### RecordSummaryReport (`01 E8 AC 01`)
Dir: watch->app. Source: `utefor/utedouble.java:2037`, parse `:1576`. Notify type 5897 `WORKOUT_SUMMARY_REPORT`. Sent when a workout finishes. [inf]
1-byte-index framing, flag `AC 01`. Buffer = TLV `(0, 1, 1)`. Same numbering as `RecordSummary` for tags 1-28, 67-73, 75-81; other tags ignored. Field names that differ:

| Tag | Report field | Summary field |
|---|---|---|
| 1 | recordId | id |
| 10 | climb | totalRiseHeight |
| 13 | loadPeak | sportsLoad |
| 14 | trainingEffect | sportsEffect |
| 15 | oxygenConsumption | epoc |
| 16 | oxygenUptake | maxMet |
| 18 | duration | sportsTime |
| 19 | workoutType | type |
| 68 | trippedCount | tripped |

Vendor app stores it only for phone-started workouts (`isSportByAPP`). Units there: calorie kcal, distance metres (`UTE2DataTool.java:984-985`). [obs]

---

### Sports list management

#### queryWorkOutManageInfo (`01 EC AA AA`)
Dir: app->watch. Source: `utefor/utedouble.java:1792`; response `:237`, parse `:1802`.
Request (short): `01 EC AA AA`
Response: 1-byte-index framing, flag `AA AA`. Buffer = TLV `(0, tagLen=2, lenLen=1)`:

| Tag | Field | Value |
|---|---|---|
| `AA 01` | maxCount | scalar |
| `AA 02` | minCount | scalar |
| `AA 03` | supportsSportsList | `<b0> <id:u8>...`; b0 skipped ([inf] count) |
| `AA 04` | addedSportsList | `<b0> <id:u8>...`; b0 skipped ([inf] count) |

Ids are `SPORT_TYPE_*`. [inf]

#### setWorkOutManageInfo (`01 EC AB AB`)
Dir: app->watch. Source: `utefor/utedouble.java:1172`, encoder `:995`; ack `:260`.
Fragmented(head=0x01EC, flag=0xABAB). Payload: `AB 04 <n+1:u8> <n:u8> <id:u8>*n`. If the list is null/empty the payload is the single byte `00`. Only `addedSportsList` is sent. [obs]
Ack: `01 EC AB AB FD <xor>` or `01 EC AB 04 FD <xor>`; both signal success. [obs]
Example, list [1, 35] at any MTU:
```
01 EC AB AB 00 AB 04 03 02 01 23
01 EC AB AB FD 61
```

#### WorkOutManageInfo report (`01 EC AC AC`, `01 EC AC 04`)
Dir: watch->app. Source: `utefor/utedouble.java:291` and `:270`. Notify type 5898 `WORKOUT_MANAGE_DATE_REPORT`. 1-byte-index framing.
- Flag `AC AC`: TLV `(0, 2, 1)`, parse `:194`. Tags `AC 01` maxCount, `AC 02` minCount, `AC 03` supportsSportsList, `AC 04` addedSportsList; list values as in the query.
- Flag `AC 04`: parse `:1195`. Buffer `<b0> <b1> <id:u8>...`; first two bytes skipped ([inf] length and count); only addedSportsList is set.

Shared buffer; index 0 resets it. [obs]

---

### Enums

**operatorType** (`bean/WorkoutType.java`; meaning cross-checked by `UTEWatchManager.updateSportStatus:768`): [obs]

| Value | Constant | App treats as |
|---|---|---|
| 0 | WORKOUT_NO | closed |
| 1 | WORKOUT_START | running |
| 2 | WORKOUT_PAUSE | paused |
| 3 | WORKOUT_CONTINUE | resumed |
| 4 | WORKOUT_FINISH | closed |
| 5 | WORKOUT_STARTED | running |
| 6 | WORKOUT_PAUSED | paused |
| 7 | WORKOUT_NO_STARTED | closed |

**swimType**: 1 breaststroke, 2 freestyle, 3 butterfly, 4 backstroke, 5 medley (`SportUtil.java`, `WorkoutSectionDetail.java`). `SportUtil.convertSwimType` swaps 1<->2 and 3<->4 and has no caller, so whether the watch's numbering needs it: [unk].

**Sport id** (`type`, `workoutType`; u8; `bean/WorkoutType.java`, identical in `UTE2WorkoutType.java`). Decimal:

1 running, 2 riding, 3 jump rope, 4 swimming, 5 badminton, 6 table tennis, 7 tennis, 8 climbing, 9 walking, 10 basketball, 11 football, 12 baseball, 13 volleyball, 14 cricket, 15 rugby, 16 hockey, 17 dance, 18 spinning, 19 yoga, 20 sit-up, 21 treadmill, 22 gymnastics, 23 boating, 24 jumping jack, 25 free training, 26 indoor walk, 27 indoor run, 28 strength training, 29 step training, 30 horse riding, 31 elliptical trainer, 32 tai chi, 33 shuttlecock, 34 boxing, 35 outdoor walk, 36 trail running, 37 skiing, 38 ice hockey, 39 taekwondo, 40 VO2max test, 41 rowing machine, 42 air walker, 43 hiking, 44 athletics, 45 waist training, 46 karate, 47 cooldown, 48 cross training, 49 pilates, 50 cross fit, 51 functional training, 52 physical training, 53 archery, 54 flexibility, 55 mixed cardio, 56 latin dance, 57 street dance, 58 kickboxing, 59 barre, 60 australian football, 61 martial arts, 62 stairs, 63 handball, 64 bowling, 65 racquetball, 66 curling, 67 hunting, 68 snowboarding, 69 play, 70 american football, 71 hand cycling, 72 fishing, 73 disc sports, 74 rugby2, 75 golf, 76 folk dance, 77 downhill skiing, 78 snow sports, 79 mind body, 80 core training, 81 skating, 82 fitness gaming, 83 aerobics, 84 group training, 85 kendo, 86 lacrosse, 87 rolling, 88 wrestling, 89 fencing, 90 softball, 91 single bar, 92 parallel bars, 93 roller skating, 94 hula hoop, 95 darts, 96 pickleball, 97 HIIT, 98 shooting, 99 judo, 100 trampoline, 101 skateboarding, 102 hoverboard, 103 blading, 104 parkour, 105 diving, 106 surfing, 107 snorkeling, 108 pull-up, 109 push-up, 110 planking, 111 rock climbing, 112 high jump, 113 bungee jumping, 114 long jumping, 115 marathon, 116 flexibility training, 117 side plank, 118 beach football, 119 beach volleyball, 120 belly dance, 121 biathlon, 122 billiards, 123 BMX bike, 124 cross-country skiing, 125 tug of war, 126 dodge ball, 127 dragon boat, 128 drifting, 129 endurance run, 130 fat burn run, 131 fly a kite, 132 gate ball, 133 golf driving range, 134 indoor bike, 135 jazz, 136 jet football, 137 kayaking, 138 kick boxing, 139 motor boat, 140 obstacle, 141 open water swimming, 142 orienteering, 143 paddle board surfing, 144 parachute, 145 racing boat, 146 racing car, 147 sailboat, 148 snow car, 149 square dance, 150 swing, 151 triathlon, 152 fitness, 153 kettlebell training, 154 mixed martial arts, 155 weightlifting, 156 track and field, 157 social dance, 158 tap dancing, 159 equestrian sports, 160 water balloon, 161 polo, 162 pocket stick ball, 163 scooter, 164 paraglider, 165 battle game, 166 indoor running, 167 general exercise, 168 yoga cat, 169 yoga cow, 170 yoga cobra, 171 yoga hero 1, 172 yoga hero 2, 173 yoga hero 3, 174 yoga roller, 175 mixed fitness, 176 boxing aerobics, 177 cyclic training, 178 aerobic training, 179 callisthenics, 180 P90X, 181 stair climbing machine, 182 ballet, 183 handwheel, 184 mind body exercise, 185 softness exercises, 186 mixed aerobic, 187 traditional strength training, 188 ladder training, 189 general dance, 190 zumba, 191 general leisure sports, 192 team sport, 193 fitness video games, 194 general ball games, 195 golf ball, 196 american squash, 197 english rugby, 198 general water activities, 199 canoe, 200 jet ski, 201 ground water, 202 paraglider surfing, 203 surfing and water skiing, 204 windsurfing, 205 underwater fitness, 206 water sports, 207 freestyle swimming, 208 breast stroke, 209 backstroke, 210 butterfly stroke, 211 general ice sports, 212 sled, 213 snowshoe hiking, 214 general extreme sports, 215 take elevator, 216 take escalator, 217 gardening, 218 doing household, 219 in the car, 220 meditation, 221 static, 222 tilt, 223 wheelchair mobility.

Notify type ids: 5890 operator report, 5897 summary report, 5898 manage info report, 5905 realtime report (`constants/NotifyType.java:96-99`). These are SDK-internal, not on the wire. [obs]

### Unknowns

- Record list filter semantics on the watch (start, end, overlap). [unk]
- `Record.number`; `paceIndex`/`sectionIndex`/`bloodOxygen` exact meaning. [unk/inf]
- `status`, `recordFlag`, `heartRateType`, `algType`, `targetPercentType`, `weather` enums. [unk]
- `newAlgorithm` semantics. [unk]
- Detail page `startTime`: record start vs page start; bits 13-15 of the sample mask; field at bit 11. [unk]
- GPS units: speed, distance, altitude, bearing, accuracy. [unk]
- Pace entry units, `distanceTail`. [unk]
- Watch behaviour on malformed realtime tag 0x22, and whether the realtime echo is required. [unk]
- Payload of `01 E8 AB 02` and `01 E8 AB 03` acks; whether `setIsOpenWorkoutOperatorReport` gates reports. [unk]
- Goal `duration` unit, `AB 04` date format. [unk]

## 7. Device events (NotifyType)

Dir: watch->app. The SDK parses packets by head and flag, wraps them as `Notify(type, data)`, and calls `DeviceNotifyListener.onNotify`. `errorCode` stays 100000 (com/yc/nadalsdk/bean/Notify.java). The app's listener is `UTEWatchManager.AnonymousClass1` (com/qcymall/earphonesetup/v3ui/mamager/watchmodel/UTEWatchManager.java:467-765, "UWM" below). "QWM" is com/qcymall/earphonesetup/v3ui/mamager/QCYWatchManager.java.

Totals: 95 constants, 54 emitted by this SDK build, 41 never emitted [obs: every `new Notify(` site in utefor/ was enumerated; there are none in uteif/ or utedo/].

Heads below come from the dispatcher (utedo/utebyte.java:44-149) and the flag test in each handler. Byte offsets are packet offsets, with byte4 as length unless stated. Payload layouts for fragmented events are in the owning command sections.

The whole listener body is wrapped in `catch (Exception)`, so a bad payload is dropped silently (UWM:756).

### 7.1 Emitted events

| Constant | Hex | Dec | Head | Flag | Payload | App handling | Reply / follow-up | Source |
|---|---|---|---|---|---|---|---|---|
| DEVICE_BATTERY_REPORT | 0x0108 | 264 | 0x01A4 | 0xAC01 | BatteryInfo (TLV): percents, status, otherPercents, lastChargedTime, lastFullChargedTime, lastChargedDurationTime | Log only. App reads battery by polling getBatteryInfo. | none | `utefor/uteint.java:154` |
| CAMERA_CONTROL | 0x0129 | 297 | 0x01A5 | 0xAC01 | CameraControl: instruction (byte5). 1 open, 2 photograph, 3 close | 1: ignored. 2: status 60, takes a photo. 3: status 180, closes camera UI. | none | `utefor/utenew.java:429` |
| CHECK_APP_PERMISSION | 0x0138 | 312 | 0x01A5 | 0xAC03 | AppPermissionSet: permissionResultList. byte4 = 1 or 2 entries from byte5, byte6 | Log only. | SDK offers sendPermissionResultList; app never calls it | `utefor/utenew.java:449, 457` |
| SCREEN_AUTO_LIGHT | 0x0143 | 323 | 0x01A5 | 0xAC04 | ScreenAutoLightSwitch: switchState (byte5), switchType=1 fixed | Saves handBrightScreenSwitchOpen = (switchState==1). | none | `utefor/utenew.java:464` |
| FIND_WEAR_STATE | 0x0145 | 325 | 0x01A5 | 0xAC05 | FindWearState: findWearState (byte5). 0 close, 1 open, 2 device closed | Log only. | none | `utefor/utenew.java:472` |
| DEVICE_PAIRED_STATE_NOTIFY | 0x025C | 604 | 0x01E7 | 0xAC02 | DevicePairedState: pairedState (byte5). 0 disconnect, 1 connected | 1: status 141, sends user id. Other: status 146, pairing cancelled. | setHonorAccount({currentHuid:String(userId)}) when state==1 | `utefor/uteelse.java:155` |
| TIME_FOLLOWS_APP_SWITCH | 0x025D | 605 | 0x01A5 | 0xAC06 | TimeFollowsAppSwitch: switchState (byte5) | Log only. | none | `utefor/utenew.java:477` |
| LANGUAGE_FOLLOWS_APP_SWITCH | 0x025E | 606 | 0x01A5 | 0xAC07 | LanguageFollowsAppSwitch: switchState (byte5) | Log only. | none | `utefor/utenew.java:481` |
| JL_OTA_SECOND_MODE | 0x025F | 607 | 0x01C8 | 0xAC02 | JLOtaSecondModeNotify: isSuccess (byte5==1) | Unhandled here. | none | `utefor/uteclass.java:242` |
| MOTION_SENSING_GAME_NOTIFY | 0x0260 | 608 | 0x01EE | 0xAC01 | MotionSensingGameInfo, fragmented; ends with idx 0xFD | Unhandled. | none | `utefor/utebreak.java:94` |
| CHAT_GPT_STATUS_NOTIFY | 0x0261 | 609 | 0x01EF | 0xAC01 | ChatGptStatus: status (byte5) | Unhandled. | none | `utefor/utefor.java:90` |
| ACTIVITY_REMIND_NOTIFY | 0x0262 | 610 | 0x01C4 | 0xAC01 | ActivityRemind: enable, fromTimeHour, fromTimeMinute, toTimeHour, toTimeMinute, remindInterval, cyclePeriod | Unhandled. | none | `utefor/utebyte.java:2008` |
| MOTION_CURRENT_MINUTE_NOTIFY | 0x0263 | 611 | 0x01C6 | 0xAC01 | MotionCurrentMinute, fragmented: timesStamp, step, calorie, distance, height, heartRateAvg/Max/Min, dynamicHeartRate, restingHeartRate(V2,V3), bloodOxygen, systolicPressure, diastolicPressure, emotionStatus | Unhandled. | none | `utefor/utebyte.java:280` |
| DEVICE_SET_LANGUAGE_NOTIFY | 0x0264 | 612 | 0x01A5 | 0xAC08 | Integer language (parsed by utenew.uteif) | Unhandled. | none | `utefor/utenew.java:485` |
| DEVICE_SCREEN_ON_DURATION_NOTIFY | 0x0265 | 613 | 0x01A5 | 0xAC09 | Integer seconds (parsed by utenew.uteif) [inf units] | Unhandled. | none | `utefor/utenew.java:489` |
| CONTINUOUS_BLOOD_OXYGEN_NOTIFY | 0x0266 | 614 | 0x01C4 | 0xAC02 | Boolean enable | Unhandled. | none | `utefor/utebyte.java:2011` |
| BLOOD_OXYGEN_LOWEST_REMIND_NOTIFY | 0x0267 | 615 | 0x01C4 | 0xAC03 | BloodOxygenRemind: enable (byte5), limit (byte6); byte4 is length | Unhandled. | none | `utefor/utebyte.java:2023` |
| HEART_RATE_HIGHEST_REMIND_NOTIFY | 0x0268 | 616 | 0x01E1 | 0xAC05 | RemindConfig(enable=byte5==1, warningLimit=byte6) | Unhandled. | none | `utefor/utechar.java:776` |
| HEART_RATE_LOWEST_REMIND_NOTIFY | 0x0269 | 617 | 0x01E1 | 0xAC06 | RemindConfig(enable=byte5==1, warningLimit=byte6) | Unhandled. | none | `utefor/utechar.java:783` |
| HEART_RATE_INTERVAL_NOTIFY | 0x026A | 618 | 0x01E1 | 0xAC07 | Integer interval | Unhandled. | none | `utefor/utechar.java:790` |
| OXYGEN_INTERVAL_NOTIFY | 0x026B | 619 | 0x01E1 | 0xAC08 | Integer interval | Unhandled. | none | `utefor/utechar.java:797` |
| STRESS_INTERVAL_NOTIFY | 0x026C | 620 | 0x01E1 | 0xAC09 | Integer interval | Unhandled. | none | `utefor/utechar.java:804` |
| MOOD_INTERVAL_NOTIFY | 0x026D | 621 | 0x01E1 | 0xAC0A | Integer interval | Unhandled. | none | `utefor/utechar.java:811` |
| AUTO_BP_INTERVAL_NOTIFY | 0x026E | 622 | 0x01E1 | 0xAC0B | AutoBpIntervalInfo: interval | Unhandled. | none | `utefor/utechar.java:818` |
| CONTINUOUS_HEART_RATE_NOTIFY | 0x026F | 623 | 0x01E1 | 0xAC0C | ContinuousHeartRate: enable | Unhandled. | none | `utefor/utechar.java:825` |
| AUTO_STRESS_SWITCH_NOTIFY | 0x0270 | 624 | 0x01E1 | 0xAC0D | AutoStress: enable | Unhandled. | none | `utefor/utechar.java:832` |
| AUTO_MOOD_SWITCH_NOTIFY | 0x0271 | 625 | 0x01E1 | 0xAC0E | AutoMood: enable | Unhandled. | none | `utefor/utechar.java:839` |
| AUTO_BP_SWITCH_NOTIFY | 0x0272 | 626 | 0x01E1 | 0xAC0F | AutoBp: enable | Unhandled. | none | `utefor/utechar.java:846` |
| DO_NOT_DISTURB_NOTIFY | 0x0273 | 627 | 0x01EA | 0xAC01 | DoNotDisturbInfo (needs byte4>=8): allDayEnable(5), timingEnable(6), fromTimeHour(7), fromTimeMinute(8), toTimeHour(9), toTimeMinute(10), closeVibration(11), closeMessageRemind(12) | Unhandled. | none | `utefor/utetry.java:86` |
| INCOMING_CALL_OPERATION | 0x0401 | 1025 | 0x01C0 | 0xAC03 | HangupOperation: type (byte5). 1 hang up, 2 mute | type==1: status 59, ends the phone call if call notifications are on. type 2: ignored. | none | `utefor/uteif.java:361` |
| INCOMING_CALL_REJECT | 0x0402 | 1026 | 0x01C0 | 0xACAC fragmented; also 0xAC01 number only, 0xAC02 content only | RejectMessage: number, content | Sends the SMS and ends the call: SmsManager to number with content, then endCall. Empty number: no SMS, still ends the call. | none over BLE | `utefor/uteif.java:279, 348, 358` |
| FITNESS_DATA_UPDATE | 0x070F | 1807 | 0x01C5 | 0xACAC | FitnessUpdateNotify: type. 1 motion summary, 2 motion real time, 4 sci sleep, 8 workout, 16 fall asleep | type 1: syncAllStepData(stepWatch). type 8: syncAllStepData(sportWatch), which is the fitness sync, not the workout sync. Others ignored. Needs SyncStartTime row. 30 s debounce applies. | syncFitnessHistoryData | `utefor/utebyte.java:239` |
| OTA_CONFIRM_DOWNLOAD | 0x0911 | 2321 | 0x01C8 | 0xAC01 | DownloadConfig: networkConfirm (byte5==1), appUpgradeStatus | Unhandled here. | none | `utefor/uteclass.java:233` |
| DEVICE_EVENT_REPORT | 0x0A0B | 2571 | 0x01D1 | 0xAC01 | LogFeedback: eventType (byte5), eventInfo (byte6); byte4 is length | Log only. | none | `utefor/utelong.java:126` |
| FIND_MY_PHONE | 0x0B01 | 2817 | 0x01A5 | 0xAC02 | FindMyPhoneNotify: ringRequired (byte5==1) | true: status 62, ring + vibrate + notification, auto stop after 30 s. false: status 184, stop. | none (phoneRingStatus is a no-op on this backend) | `utefor/utenew.java:435` |
| ATMOS_PRESSURE_REQUIRED | 0x0F03 | 3843 | 0x01E0 | 0xAC01 | AtmosphereQuery: empty as parsed | Unhandled. | none | `utefor/utewhile.java:259` |
| WEATHER_DATA_REQUIRED | 0x0F04 | 3844 | 0x01E0 | 0xAC02 | WeatherDataQuery: dataType not populated by the parser | Fetch fresh weather, then push it. | setFutureWeather, setTemperatureUnit, setTodayWeather | `utefor/utewhile.java:265` |
| WORKOUT_OPERATOR_REPORT | 0x1702 | 5890 | 0x01E5 | 0xACAC fragmented | DeviceOperatorReport: operatorType, workoutType, sportType, operationTime, runPlanStartDate | updateSportStatus(operatorType, workoutType), see table below. | none; workout sync 1 s after stop if not app-started | `utefor/utedouble.java:1764` |
| WORKOUT_SUMMARY_REPORT | 0x1709 | 5897 | 0x01E8 | 0xAC01 fragmented | RecordSummaryReport: recordId, workoutType, startTime, endTime, duration, distance, calorie, step, avgPace, ... (42 fields) | Only if the app started the workout: convert and save, unless too short by SportUtil.getNoSaveDataFlag. | none | `utefor/utedouble.java:2042` |
| WORKOUT_MANAGE_DATE_REPORT | 0x170A | 5898 | 0x01EC | 0xAC04 or 0xACAC fragmented | WorkOutManageInfo: supportsSportsList, addedSportsList, maxCount, minCount | Unhandled. | none | `utefor/utedouble.java:277, 309` |
| WORKOUT_REAL_TIME_DATE_REPORT | 0x1711 | 5905 | 0x01E8 | 0xAC02 fragmented | WorkoutRealTimeDataReport: duration, calorie, distance, heartRate, step, avgPace, pace, cadence, totalRise, totalDescend, totalAltitude, swimPullTimes, operatorType, ... (38 fields) | Updates UI, then echoes back a WorkoutRealTimeData. See below. | setWorkoutRealTimeData on every report | `utefor/utedouble.java:2067` |
| GPS_DEVICE_PARAM | 0x1802 | 6146 | 0x01E9 | 0xAC01 | GpsDeviceParam: isGpsEnable (byte5==1) | true: start location updates. false: stop. | setGpsParams per fix while enabled | `utefor/utecase.java:219` |
| GPS_NETWORK_PARAM | 0x1806 | 6150 | 0x01E9 | 0xAC02 | GpsNetworkParams: param (byte5) | Unhandled. | none | `utefor/utecase.java:223` |
| HEART_RATE_REPORT | 0x1903 | 6403 | 0x01E1 | 0xAC03 | HeartRateReport: rate, timestamp, heartRateList | Log only. | none | `utefor/utechar.java:765` |
| HEART_RATE_RRI_REPORT | 0x1905 | 6405 | 0x01E1 | 0xAC04 | HeartRateRriReport: timestamp, accState, motionState, intensity, heartRateRriList[interval, sqi] | Unhandled. | none | `utefor/utechar.java:770` |
| ELECTRONIC_CARD_ACTIVATION | 0x1A03 | 6659 | 0x01A2 | 0xAC01 | ElectronicCardActivation: operation (byte5) | Unhandled. | none | `utefor/uteshort.java:119` |
| EPHEMERIS_REQUIRED | 0x1F01 | 7937 | 0x01E9 | 0xAC03 | EphemerisRequired: operatorType (byte5) | Unhandled. The S7 flow here does not push ephemeris. | none | `utefor/utecase.java:227` |
| MUSIC_APP_STATUS | 0x2501 | 9473 | 0x01E2 | 0xAC03 | MusicAppStatus: status (byte5). See note: also TLV path at utefor/utecatch.java:109 | Skipped during OTA. Otherwise replies, then sends now-playing. | setMusicAppStatus(100000) = `01 E2 AB 06 01 01`, then setMusicAppPlayInfo | `utefor/utecatch.java:163` |
| MUSIC_DEVICE_CONTROL | 0x2503 | 9475 | 0x01E2 | 0xAC01 | MusicDeviceControl: control (byte5), volume (byte6 if byte4==2). 1 play, 2 pause, 3 prev, 4 next, 5 vol up, 6 vol down, 100 none | Replies first, then performs the media action. | setResponseMusicControl = `01 E2 AB 07 01 01`; setMusicAppPlayInfo after volume change | `utefor/utecatch.java:158, 120` |
| GET_WATCH_FACE_DEVICE_REPORT | 0x2705 | 9989 | 0x01E3 | 0xAC01 | WatchFaceReport (parsed at utefor/utethrow.java:567) | Log only. | none | `utefor/utethrow.java:904` |
| FILE_UPLOAD_REQUIRED | 0x2801 | 10241 | 0x01E4 | 0xAC01 | SingleFileRequired (watchface/bean): index + request fields | Not in app switch; SDK watch-face transfer consumes it through UteListenerManager [inf]. | see file transfer section | `utefor/utethrow.java:966` |
| GET_APP_MENSTRUAL_MODIFY_TIME | 0x3202 | 12802 | 0x01E6 | 0xAC01 | MenstrualModifyTime: modifyTime not populated by the parser | Unhandled. | none | `utefor/utethis.java:129` |
| GET_MENSTRUAL_CYCLE_DATA | 0x3203 | 12803 | 0x01E6 | 0xAC02 | MenstrualCycleData: historyCycleSize, futureCycleSize from bytes 5, 6 | Unhandled. | none | `utefor/utethis.java:143` |
| DEVICE_RESET_NOTIFY | 0x3C04 | 15364 | 0x01E7 | 0xAC01 | DeviceResetNotify: resetResult = (byte5==0) | If true: posts EVENL_WATCH_RESTART and reconnects after 10000 ms. | none | `utefor/uteelse.java:147` |

### 7.2 Events that require action

If you only implement a few, implement these. Everything else can be logged.

| Priority | Event | What to do |
|---|---|---|
| Required for pairing | DEVICE_PAIRED_STATE_NOTIFY | On state 1 send `setHonorAccount`. Expect a restart disconnect; reconnect after about 8 s (05d, 5d.4) |
| Required by protocol [inf] | MUSIC_DEVICE_CONTROL | Always send `01 E2 AB 07 01 01` first |
| Required by protocol [inf] | MUSIC_APP_STATUS | Send `01 E2 AB 06 01 <s>`, then now-playing info |
| Feature | WEATHER_DATA_REQUIRED | Push weather |
| Feature | GPS_DEVICE_PARAM | Start or stop `setGpsParams` |
| Feature | WORKOUT_REAL_TIME_DATE_REPORT | Echo `setWorkoutRealTimeData` |
| Feature | FITNESS_DATA_UPDATE | Trigger an incremental sync |
| Feature | INCOMING_CALL_REJECT, INCOMING_CALL_OPERATION | Reject call, send SMS |
| Feature | FIND_MY_PHONE | Ring |

`s` for music status (utefor/utecatch.java:77-89):

| App argument | Meaning | Byte s |
|---|---|---|
| 100000 | success | 0x01 |
| 136001 | permission denied | 0x02 |
| 136002 | no music playing | 0x03 |
| other | | 0x01 |

The vendor app always sends 100000 (UWM:700). `setResponseMusicControl` has a fixed payload (utefor/utecatch.java:196). Both wait on a latch, so they are request/response from the SDK's point of view.

### 7.3 Workout state mapping

`DeviceOperatorReport.operatorType` to app sport state (`updateSportStatus`, UWM:768-803):

| operatorType | WorkoutOperator constant | App state | Effect |
|---|---|---|---|
| 0 | WORKOUT_NO | 0 stopped | Stop location updates if GPS sport |
| 1 | WORKOUT_START | 1 running | |
| 2 | WORKOUT_PAUSE | 2 paused | |
| 3 | WORKOUT_CONTINUE | 3 resumed | |
| 4 | WORKOUT_FINISH | 0 stopped | As 0 |
| 5 | WORKOUT_STARTED | 1 running | |
| 6 | WORKOUT_PAUSED | 2 paused | |
| 7 | WORKOUT_NO_STARTED | 0 stopped | As 0 |
| other | | 4 | |

On state 0, if the workout was not app-started, `syncWorkoutHistoryData` is queued 1 s later (QWM:5497-5503). The GPS stop check uses `isGPSSportUTEActions(lastSportType)`: 1, 2, 8, 35, 36. Note `lastSportType` is only set when the app starts a workout, so for watch-started ones it can be stale [obs].

### 7.4 WORKOUT_REAL_TIME_DATE_REPORT handling

The app does this on every report, not only for app-started workouts (UWM:627-677).

**UI conversion** (`QSportsDataInfo`):

| UI field | Source | Scaling |
|---|---|---|
| bleRateReal | heartRate | none |
| bleSportsCalories | calorie | `(int)(v * 0.001)`, so raw is cal [inf] |
| bleSportsDistance | distance | `v * 0.0001` to 2 digits, so raw is 0.1 m, output km [inf] |
| bleStepCount | step | none |
| bleAveragePace | avgPace | none |
| bleSportsCount | swimPullTimes for sport 141, 207-210, 4; else step | none |
| duration | duration | none |

**Echo** `setWorkoutRealTimeData`:

| Sent field | Source |
|---|---|
| workoutDuration | duration |
| calorie | calorie |
| distance | distance |
| avgPace, pace | avgPace (both) |
| speed, speedNew, avgSpeed, avgSpeedNew | `(int)(10000 / avgPace)`, 0 if avgPace is 0 (com/qcymall/utils/SportExtKt.java:42) |
| realTimeHeartRate | heartRate |
| totalRise, totalDescend | same names |
| altitude | totalAltitude |
| aerobicEffect, anaerobicEffect | same names |
| benefitIndex | performanceCondition |
| operator | operatorType |
| stepCadence | cadence |
| steps | step |
| linkageSlurry | fatBurnRate |
| linkagePower | fatCalorie |
| linkageResistanceLevel | fatPercent |
| linkageResistanceRange | fatCalorie |

[inf] The odd `linkage*` assignments suggest field reuse, and the echo is a linked-sport display refresh. [unk] whether the watch needs the echo at all when it owns the workout.

### 7.5 Music control actions

For `MUSIC_DEVICE_CONTROL`, after the reply (UWM:706-732):

| control | App action |
|---|---|
| 1 | start music |
| 2 | pause music |
| 3 | previous |
| 4 | next |
| 5 | system volume up; refresh watch if not OTA |
| 6 | system volume down; refresh watch only if OTA (bug, confirmed in bytecode) |

`volume` from byte6 is not used by the app.

### 7.6 Connection state

Not a `Notify`, delivered via `BleConnectStateListener.onConnecteStateChange` (UWM:160):

| State | Meaning | Handling |
|---|---|---|
| 0 | disconnected | status 19: clear queue, schedule reconnect |
| 1 | connecting | log |
| 2 | connected | connect sequence, see 5d.3 |

### 7.7 Constants never emitted

These exist in `NotifyType` but no parser in this SDK build creates them. Their features (eSIM, sockets, HTTP proxy, wear engine, voice) are inherited from a larger SDK. A client can safely ignore them.

| Constant | Hex | Dec |
|---|---|---|
| HANDSET_INFO_NOTIFY | 0x0110 | 272 |
| QUERY_SUPPORT_CAPABILITY | 0x0197 | 407 |
| CONTACT_SYNC_TYPE | 0x0305 | 773 |
| PHONE_STATE_REQUEST | 0x072A | 1834 |
| DEVICE_CHECK_UPGRADE_REQUEST | 0x090F | 2319 |
| OTA_GET_DOWNLOAD_NETWORK | 0x0910 | 2320 |
| MODEM_LOG_REPORT | 0x0A11 | 2577 |
| FILE_MANAGER_REQUIRED | 0x1C01 | 7169 |
| ESIM_AUTHENTICATION | 0x1D02 | 7426 |
| ESIM_CONFIRM_RESULT | 0x1D04 | 7428 |
| ESIM_ADD_PROFILE_RESULT | 0x1D05 | 7429 |
| ESIM_DELETE_PROFILE_NOTIFY | 0x1D09 | 7433 |
| GET_SYNERGY_NOTIFY_FEATURE | 0x2102 | 8450 |
| ECG_ATRIAL_SINGLE_DATA_NOTIFY | 0x2305 | 8965 |
| MUSIC_DEVICE_FILE_INFO | 0x2509 | 9481 |
| GET_ONE_TOUCH_ABILITY | 0x270C | 9996 |
| APP_OPERATION_PROGRESS | 0x2A02 | 10754 |
| DEVICE_FILE_NOTIFY | 0x2C07 | 11271 |
| VOICE_OPERATOR_NOTIFY | 0x3101 | 12545 |
| VOICE_CONTENT_NOTIFY | 0x3102 | 12546 |
| GET_MENSTRUAL_REQUEST_FRAME | 0x3206 | 12806 |
| GET_MENSTRUAL_REPORT_FRAME_DATA | 0x3207 | 12807 |
| GET_MENSTRUAL_REPORT_FRAME_NUM | 0x3208 | 12808 |
| WEAR_ENGINE_P2P_MESSAGE | 0x3401 | 13313 |
| WEAR_ENGINE_MESSAGE_NOTIFY | 0x3502 | 13570 |
| WEAR_ENGINE_NOTIFY_TEMPLATE | 0x3503 | 13571 |
| SOCKET_CONNECT | 0x3701 | 14081 |
| SOCKET_SEND_DATA | 0x3702 | 14082 |
| SOCKET_RECEIVE_DATA | 0x3703 | 14083 |
| SOCKET_CLOSE_CONNECT | 0x3704 | 14084 |
| PHONE_NET_STATUS | 0x3705 | 14085 |
| HTTP_REQUEST | 0x3801 | 14337 |
| HTTP_CONFIRM_AND_RE_TRANS | 0x3802 | 14338 |
| HTTP_REQUEST_CANCEL | 0x3803 | 14339 |
| WEB_SOCKET_CONNECT | 0x3901 | 14593 |
| WEB_SOCKET_SEND | 0x3902 | 14594 |
| WEB_SOCKET_DATA_CONFIRM | 0x3904 | 14596 |
| WEB_SOCKET_CLOSE | 0x3905 | 14597 |
| APP_ICON_LIST_CONFIG | 0xD104 | 53508 |
| APP_ICON_CONFIG | 0xD105 | 53509 |
| GET_PRIVATE_KEY | 0xD201 | 53761 |

## 8. S7 capability matrix (modelId 47860 = 0xBAF4)

Aliases: `QWM` = `com/qcymall/earphonesetup/v3ui/mamager/QCYWatchManager.java`, `UWM` = `com/qcymall/earphonesetup/v3ui/mamager/watchmodel/UTEWatchManager.java`, `WMI` = `.../watchmodel/WatchManagerInterface.java`, `v3ui/` = `com/qcymall/earphonesetup/v3ui/`.

**Key fact: every app-level gate for S7 is a compile-time constant or a modelId comparison.** No app gate reads a function-list bit. `DeviceModeJX.isHasFunction_N` is used only inside the SDK (8.5). The watch's reported lists therefore do not change what the vendor app offers on S7, except where listed in 8.4. All values below are [obs] unless marked. They assume `curWatchBean.modelId == 47860` and `watchManagerInterface` is `UTEWatchManager`.

"False" here means the vendor app does not offer the feature. It does not prove the firmware lacks it.

### 8.1 Model predicates

| Gate | Value | Source |
|---|---|---|
| `isS7()` | **true**: `modelId == 47860` | `QWM:6187` |
| `isS7S11()` | **true** | `QWM:6215` |
| `isUserIDRestartDevice(bean)` | **true** | `QWM:6223` |
| `isS1`,`S2`,`S3`,`S4`,`S5`,`S6`,`S8`,`S9`,`S11`,`S12`,`S15` | false | `QWM:6120-6214` |
| `isEAWatch()` | false | `QWM:6150` |
| `getWatchType()` | `0xB000` (45056) | `QWM:6154` |
| `WatchUitls.isUTEActsWatch()` | true | `v3ui/utils/WatchUitls.java:357` |

### 8.2 QCYWatchManager gates

| Capability | S7 | Computed as | Source |
|---|---|---|---|
| `isSupportHeartRateSwitch` | **true** | Constant | `QWM:297` |
| `isSupportHeartRateTime` | false | Constant | `QWM:301` |
| `isSupportHeartRateAlert` | **true** | `isS7` in list | `QWM:6231` |
| `isSupportHeartRateMin` | **true** | `isSupportAlertMinHeart` | `QWM:6235` |
| `isSupportAlertMinHeart` | **true** | `UWM:262` | `QWM:6041` |
| `isSupportHeartSportWarn` | false | Not overridden, `WMI:117` default | `QWM:6441` |
| `isSportHeartRateAnalysisMins` | false | Not overridden, `WMI:89` default | `QWM:6488` |
| `isHuaweiHeartRateStatus` | **true** | `UWM:247` | `QWM:6418` |
| `isUpdateSportHeartRateList` | **true** | `UWM:387` | `QWM:6426` |
| `isSupportOxygenFunction` | **true** | `UWM:337` | `QWM:5098` |
| `isSupportOxygenTest` | false | `!(false \|\| isS7 \|\| isS9)`: **no on-demand SpO2 test** | `QWM:6239` |
| `isSupportOxygenSwitch` | **true** | Function true and `isS7` | `QWM:6243` |
| `isSupportOxygenTime` | false | Only UTEPed, S3, S5, S11 | `QWM:6250` |
| `isSupportMoodPressure` | **true** | `UWM:307` | `QWM:5103` |
| `isSupportMoodPressureTest` | false | `!(isS7 \|\| isS9)`: **no on-demand stress test** | `QWM:6257` |
| `isSupportMoodPressureSwitch` | **true** | `isS7` in list | `QWM:6261` |
| `isSupportMoodPressureTime` | false | S7 not in list | `QWM:6265` |
| `nonSupportMood` | **true** (no mood) | `isS7` in list | `QWM:6269` |
| `isSupportBreathe` | false | `UWM:1664`. Note: calling it also runs `runNextCMD` | `QWM:5133` |
| `isSupportBreatheSwitch`, `...SwitchTime` | false | `isSupportBreathe` | `QWM:6273,6277` |
| `isSupportBreathRate` | false | `UWM:287` | `QWM:1110` |
| `isSupportBloodPressureFunction` | false | `UWM:282` | `QWM:5089` |
| `isSupportSitTimeFunction` | **true** | `UWM:382` | `QWM:5108` |
| `isSupportBandFindPhoneFunction` | false | `UWM:272`. Only hides a row in legacy `WatchSettingMoreActivity:113`; find-phone is still sent (`UWM:191`) | `QWM:5113` |
| `isSupportContacts` | **true** | `UWM:297` | `QWM:5118` |
| `isSupportSOSContacts` | **true** | `UWM:377` | `QWM:5123` |
| `isSupportCustomizeSMSReply` | **true** | `UWM:302` | `QWM:5128` |
| `isSupportBT3` | **true** | `UWM:267` | `QWM:363` |
| `isSupportCallReminder` | **true** | `UWM:292` | `QWM:371` |
| `isSupportUpToStandard` | false | `isS4 \|\| isS12` | `QWM:6070` |
| `isSupportTodayWeatherForecast` | false | `isS3 \|\| isS5` | `QWM:6281` |
| `getLcdFullType` | `1` | `UWM:237` | `QWM:6074` |
| `isSupportOffScreenTime` (field) | false | Set only by `onDataResult(118)`; UWM never calls `onDataResult` | `QWM:183,5444` |
| `getSportSwitchStatus` | Runtime | `isS7` branch: `getDeviceOperatorState()`, `monitorState == 0 ? 0 : -1` | `QWM:5192`, `UWM:2103` |
| `checkFaceSpaceCount` | Runtime | `getWatchFaceInfo(0)`; true if fewer than 2 faces with `type & 4`; true on query failure | `QWM:2676`, `UWM:1922` |
| `isConnected` | Runtime | `WMI:365` default (`curWatchBean.isBleConnected`) | `QWM:6510` |

### 8.3 UTEWatchManager gates not surfaced above

| Gate | S7 | Effect | Source |
|---|---|---|---|
| `isSupportAccountIdBind` | **true** | Status 20 does not finish bind; status 142 does (`QWM:2153`) | `UWM:257` |
| `isSupportBT30Agreement` | **true** | Query BT3 at connect; `removeBond` on unbind | `UWM:267` |
| `isSupport110SportsModes` | false | `queryBandSupSports` shows a toast (`QWM:5078`) | `UWM:252` |
| `isSupportBandQuickSwitchSetting` | false | Connect uses `getDonDisturbInfo` (`QWM:1592`) | `UWM:277` |
| `isSupportMoodPressureSetting` | **true** | Connect reads setting rather than writing it | `UWM:312` |
| `isSupportMoodpressureFatigue` | false | Skipped at connect | `UWM:317` |
| `isSupportMultipleSports` | **true** | Sport sync and control enabled (`QWM:1019,1083,3743,3799`) | `UWM:322` |
| `isSupportMusicControl` | **true** | `QWM:2749,2783` | `UWM:327` |
| `isSupportNewParameterSettingsFunction` | **true** | Raise-to-wake, screen time, HR alert etc. use dedicated commands, not `syncSetting2Watch` (`QWM:3220,3265,5969,5995,6021`) | `UWM:332` |
| `isSupportQuaryLanuage` | **true** | `getWatchLanguage` queries watch (`QWM:3178`) | `UWM:342` |
| `isSupportReadOxygenSetting` | **true** | Connect reads SpO2 setting | `UWM:352` |
| `isSupportReadBreatheSetting` | false | Connect writes breathe setting | `UWM:347` |
| `isSupportReadRateSetting` | false | Connect writes `setWatch24HourRate` | `UWM:357` |
| `isSupportReadSitSetting` | false | Connect writes sedentary reminder | `UWM:362` |
| `isSupportReadTimeSystem` | false | Connect writes unit and hour format | `UWM:367` |
| `isSupportReadWatchInfo` | false | Connect runs `syncSetting2Watch(true)` | `UWM:372` |

Practical reading of the `isSupportRead*` rows: for sedentary, 24 h heart rate, time format, and breathe, the app does not read back from the watch. It treats its own stored values as the source of truth and pushes them on every connect.

### 8.4 Settings list and values read from the watch

`UTEWatchSettingInfoManager.getSupportSettingList` (`v3ui/mamager/watchmodel/UTEWatchSettingInfoManager.java:140-192`), in order, unconditional: raise to wake (switch), do not disturb, screen-on time, device language, units, time system, reset, unbind.

Runtime lists from the watch:

| Value | Source |
|---|---|
| Supported languages | `queryDeviceSupportLanguage` (`UWM:1872`), negatives dropped (`UTEWatchSettingInfoManager.java:195`) |
| UTE to QCY language map | Identity for 1..10, 13..16, 19, 21..24, 40, 41, 64, 74, 90, 99; else -1 (`UTEWatchSettingInfoManager.java:42`) |

`queryScreenOnDurationList` exists (`UWM:1879`), but S7's UI uses a hard-coded list (8.6).

### 8.5 DeviceModeJX

`com/yc/nadalsdk/ble/open/DeviceModeJX.java`. `isHasFunction_N(mask)` is `(listN & mask) == mask`, using lists 1..13 from reads of 35F1 and 34F1 (section 2.5). List 7 has only 16 bits; others have 24.

The constants do not name a list, and they are inlined at call sites. Three values are shared by two constants, so the list decides the meaning.

| Constant | Mask | Bit | List | Call site, effect |
|---|---|---|---|---|
| `IS_SUPPORT_HID_SERVICE` | `0x4000` | 14 | 2 [inf] | `utefor/uteconst.java:78`: off removes commands 41, 42 from a local supported-command list |
| `IS_SUPPORT_HEALTH_DATA_EXPANSION` | `0x20000` | 17 | 2 [inf] | `utefor/utebyte.java:618`: `01 C5 AA 04` if set, else `01 C5 AA 01` |
| `IS_PLATFORM_JLAC701` | `0x4000` | 14 | 7 [inf] | `utefor/utethrow.java:589`: watch-face record 18 bytes if set, else 10. `utenew/uteint.java:68`: platform code 3 |
| `IS_PLATFORM_JXATS3085L` | `0x8000` | 15 | 7 [inf] | `utenew/uteint.java:70`: platform code 2 |
| `IS_PLATFORM_JXATS3085S` | `0x10000` | 16 | 13 [inf] | `utenew/uteint.java:73`: platform code 4, else 0 |
| `IS_SUPPORT_EPHEMERIS_SERVICE` | `0x100` | 8 | 1 [inf] | No `DeviceModeJX` call site. Matches `EPHEMERIS` position below |
| `IS_SUPPORT_WORLD_CLOCK` | `0x8000` | 15 | 2 [inf] | No call site |
| `IS_SUPPORT_LANGUAGE_PACK` | `0x10000` | 16 | 2 [inf] | No call site |
| `IS_SUPPORT_BLOOD_PRESSURE` | `0x40000` | 18 | 2 [inf] | No call site |
| `IS_SUPPORT_EMOTIONAL` | `0x80000` | 19 | 2 [inf] | No call site |
| `IS_SUPPORT_SM_GAME` | `0x100000` | 20 | 2 [inf] | No call site |
| `IS_SUPPORT_CHAT_GPT` | `0x200000` | 21 | 2 [inf] | No call site |
| `IS_SUPPORT_TWO_WAY_SETTINGS` | `0x400000` | 22 | 2 [inf] | No call site |

List assignment rests on: call sites where one exists (the N is observed, the constant name is matched by value), and for the rest on bits 14..22 forming a contiguous run in list 2 right after the service table ends at bit 13. Their actual S7 values are [unk] without a device. Lists 3..6 and 8..12 are read but have no reader in `com.yc.nadalsdk` or the SDK packages [obs]: their bits are [unk]. `com/yc/pedometer/utils/GetFunctionList.java` is the classic SDK, out of scope.

Note that `WatchFaceUtil.java:123-124` evaluates the platform bits and discards the result.

**Service table.** `querySupportService` (`utefor/utefloat.java:72-88`, list at `:~100`, names in `com/yc/nadalsdk/constants/ServiceIds.java`) gives a named meaning to lists 1 and 2. Position `n` (1-based) maps to list 1 bit `n-1` for n <= 24, otherwise list 2 bit `n-25`. The app never calls `querySupportService` [obs], so these do not affect the matrix. They are the best runtime capability source for a replacement app.

| List 1 bit | Service (ID) | List 1 bit | Service (ID) |
|---|---|---|---|
| 0 | ACCOUNT (26) | 12 | FITNESS (7) |
| 1 | ALARM (8) | 13 | FONT (12) |
| 2 | APPLICATION (42) | 14 | HEART_RATE (25) |
| 3 | CALL (4) | 15 | HONOR_ACCOUNT (60) |
| 4 | COMMON_FILE (44) | 16 | HTTP_PROXY (56) |
| 5 | CONTACT_PERSON (3) | 17 | LOCATION (24) |
| 6 | DEVICE_MANAGE (1) | 18 | LOST (11) |
| 7 | ECG (35) | 19 | MAINTENANCE (10) |
| 8 | EPHEMERIS (31) | 20 | MENSTRUAL (50) |
| 9 | ESIM (29) | 21 | MID_WARE (33) |
| 10 | FILE_MANAGER (28) | 22 | MUSIC (37) |
| 11 | FILE_UPLOAD (40) | 23 | NOTIFICATION (2) |

| List 2 bit | Service (ID) | List 2 bit | Service (ID) |
|---|---|---|---|
| 0 | OTA (9) | 7 | THIRD_PARTY_APPLICATION_SERVICE (210) |
| 1 | P2P (52) | 8 | VOICE_ASSISTANT (49) |
| 2 | PHD_KIT (48) | 9 | WATCH_FACE (39) |
| 3 | SLEEP_APNEA (45) | 10 | WEAR_ENGINE_MESSAGE (53) |
| 4 | SOCKET_NETWORK (55) | 11 | WEATHER (15) |
| 5 | STRESS (32) | 12 | WEB_SOCKET_PROXY (57) |
| 6 | SYNERGY (209) | 13 | WORKOUT (23) |

### 8.6 Gates keyed on S7 in UI code

| Behaviour on S7 | Source |
|---|---|
| Alarms use the S7-specific `AlarmS7Activity` (package `v3ui/activity/schedule/s7/`) | `v3ui/fragment/setting2/WatchSetting2Fragment.java:118` |
| Settings page: alarm row and find-watch switch shown, take-photo row shown; schedule hidden | `v3ui/fragment/setting2/WatchSetting2Fragment.java:236-243` |
| Screen-on time choices are `{5, 10, 15}` s (others `{5,10,15,20,30}`) | `v3ui/mamager/WatchSettingInfoManager.java:174` |
| Sedentary interval fixed at `{60}` min and not editable | `v3ui/activity/SettingSecondActivity.java:92,156,190-199` |
| Last sport sync after finish is delayed 3000 ms (1000 ms otherwise) | `v3ui/activity/sport/SportFinishActivity.java:198` |
| More-settings `onResume` also calls `getDonDisturbInfo` and `queryScreenTime`, refreshes after 2 s | `v3ui/activity/settings2/moresetting/WatchSettingMoreActivity2.java:115` |
| Custom dial: text colour/layout panel hidden | `v3ui/activity/dial/CustomDialInfoActivity.java:248,354` |
| Sport state read from the watch | `QWM:5193` |

Gates keyed on the `0xB000` family, which is S7 only in this build (section 1.2):

| Behaviour | Source |
|---|---|
| Custom dial uses `UTEActsCustomPresenter` | `v3ui/activity/dial/CustomDialInfoActivity.java:88` |
| OTA uses `ActWatchOTAPresenter` | `v3ui/activity/WatchOTAActivity.java:191` |
| Temperature unit sent by `setTemperatureUnit`, not settings sync | `v3ui/activity/SettingUnitListActivity.java:125` |
| Sport finishes syncing on the first type-complete event | `QWM:5522-5526` |
| Sport display rules: `showDistance`, `showSteps`, `showCount` (types 3, 41, 141), `showPace`, `isGPSSport` | `v3ui/utils/SportUtil.java:198,218,234,256,345` |
| `exerciseTimeBasedOnWatch`, `doNotDisturbMode2` both true | `v3ui/utils/WatchUitls.java:339-347` |

## 9. Open questions and risks

### 9.1 Facts that need a device first

These block or endanger a first working build. Capture an Android HCI snoop log (`btsnoop_hci.log`) of the vendor app pairing and syncing with the watch: that one capture resolves most of this list.

| # | Question | Status | Why it matters | Current assumption |
|---|---|---|---|---|
| 1 | Does the watch ack every fragment of a fragmented write? | [inf] sections 3.5, 5a | The transmit loop depends on it | Wait for a notification or 3 s after each fragment, as the SDK does |
| 2 | Message type numbering in `AB08`: the vendor app passes its own `appType`, which conflicts with SDK `MessageType` (vendor 1=QQ, SDK 1=incoming call) | [unk] section 5a | Notifications may show the wrong icon or behave as the wrong type | Follow the vendor app, since that is what shipped against this firmware |
| 3 | What happens on `ACCOUNT_DIFFERENT`, and whether the watch accepts a different user ID. Unbinding sends no BLE command, so the watch keeps the vendor app's ID | [inf] restart, [unk] data wipe | First bind from the new app hits this path | Treat a disconnect after step 5b as expected, reconnect after 8 s |
| 4 | Whether the pairing prompt appears on reconnects to a paired watch | [inf] section 1 | Reconnect UX | No prompt; `AC 02` state 1 arrives anyway |
| 5 | Actual S7 function-list values (35F1, 34F1) | [unk] | Parsing depends on these bits: `isHasFunction_7(0x4000)` selects 18-byte or 10-byte watch-face records (`utefor/utethrow.java:589`) | Log both reads on first connect, and resolve each branch from the logged values |
| 6 | Properties of 34F1 (with or without response) | [unk] | The wrong write type can fail silently | Read properties at runtime |
| 7 | Advert bytes 2 and 4..9 | [unk] | MAC recovery on iOS, where the address is not exposed | Do not rely on them until observed |
| 8 | QR URL prefix and key | [unk] section 1 | QR binding | Bind by scan instead |

### 9.2 High-consequence operations

**Firmware OTA is the riskiest feature here.** S7 uses the Actions `OTAManager` on service `e49a25f8-…` with its own `09 xx` frames, not `01 C8` and not AE00. The analysis assumes S7 sends 1-byte bitmaps and `ackEnable=0`, on the reasoning that the vendor code would crash otherwise. That is unverified, and `0x0902` TLV type bytes and multi-byte `0x0903` bitmap layout are [unk]. A wrong implementation could leave the watch unusable, so do not ship OTA until it has been checked against a capture of a real vendor update.

Watch face install has lower but real risk: LZ4 decoder limits on the watch, image header bytes 60-63, and whether install auto-activates are all [unk].

### 9.3 SDK defects, documented rather than fixed

These are recorded in the relevant sections. Decide per case whether to copy them. The firmware has only ever seen the buggy values.

- Stress interval goes through `%02X` truncation: 360 is sent as 22 (5b).
- HR zone tag 04 sends the wrong field (5b).
- `AC03` rate byte is read as signed (5b).
- Pace parser offset, realtime tag 0x22 length mismatch, elevation sign extension (6b).
- Inbound XOR is never verified by the SDK, so whether the watch's XOR follows the transport rule is [inf]. Log mismatches, do not reject.
- Fragment index collides with `FD` at 253 packets (sections 3.3, 5b).
- A reminder enable byte is hardcoded to `01`, so disabling through byte 5=00 is [unk] (6a).

### 9.4 Remaining unknowns by area

- **Common:** ack payload bytes after the flag, across all set commands.
- **Settings (5a):** other `AA01` convention bytes, `getSupportMessageType` results, `AB02` type, battery `otherPercents`, time-field units, `deviceVersionType` text, `resetFactory` values other than 0, `setWeightUnit` values, `getFutureWeatherSupport` values, atmosphere decimal scale, music `AC03` status, `notifyDeviceUpdateMenstrualDataBle` argument, JL size units, motion units, runtime log format.
- **Health (5b):** `AC04` RRI layout, `AB01` vs `AB02` device difference, `AB09`/`AB0A` type enums, HR zone units and range checks, stress `baseStartTime` local vs UTC, behaviour past 253 stress packets, synthetic header bytes `03 40`.
- **Files (5c):** first byte of the `0xAA0B` payload, `supportFileType`, `reportType` and `setEphemerisStatus` enums, whether a customizable face is a prerequisite, `ackEnable=1` echo format.
- **App usage (5d, 7):** SDK weather phenomenon meanings, whether server temperatures are converted for Fahrenheit, firmware alarm count limit, SMS and contact listener states 2 vs 3 (success or failure is inferred).
- **Fitness (6a):** `0xAA04` meaning and S7 bit 17, `C6 AC01` byte 0, widths of features 19+, meaning of 14/15, units of height, `emotionStatus`, status/duration, `frameType`, pace, summary elevation and `sleepTime`, terminator XOR coverage, `ACAC` mask, empty-sleep reply, frame clipping. The sleep pipeline replays correctly against the app's test vector, but that vector is processed output, so the 20:00 split and most gap branches are untested.
- **Workouts (6b):** record-list filter semantics, `Record.number`, enums (status, `recordFlag`, `heartRateType`, `algType`, `targetPercentType`, weather), `newAlgorithm`, detail page `startTime`, sample mask bits 11 and 13-15, GPS and pace units, `distanceTail`, watch handling of tag 0x22, whether the realtime echo is required, `AB02`/`AB03` ack payload, whether report enable gates reports, goal duration unit, `AB04` date, `timeInfo`, `eteType`, `swimType` numbering, record ID stability.
- **Capabilities (8):** meanings of list 3..6 and 8..12 bits; DeviceModeJX list assignment for constants without call sites is [inf].

### 9.5 Not implemented by S7 or excluded

- The S7 backend has **no** password, menu/card ordering, schedule, drink reminder or reboot command (5d). Asking for them means there is nothing to send.
- Unbind sends **no** BLE command; it only disconnects. Factory reset is `resetFactory(0)`.
- `requestDevicePairBt3` exists in the SDK but the app never calls it (4.4).
- Head `0x01EF` (ChatGPT) is handled by the SDK (`utefor/utefor.java`), but no code under `com/qcymall` uses it, so it is not documented.
- Stub commands return local error 701 and put nothing on the air: `getWorkoutBloodOxygen`, `getWorkoutSectionData`, `getWorkoutSectionDetail`, `setFitnessAgeConfig`.


STATUS: COMPLETE
