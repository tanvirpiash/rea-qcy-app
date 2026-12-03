# QCY Buds ANC protocol spec (product 32882 / 0x8072, JieLi)

Target: QCY Buds ANC, vendor/model ID 32882 = 0x8072, firmware V2.0.5, classic MAC 84:AC:60:DA:8D:2C.
Derived from static analysis of QCY app 4.0.7 (build 717). No device was available, so nothing here has been tested on real hardware.

Evidence labels:

- **[O] Observed**: read directly from code or binary.
- **[I] Inferred**: reasoned from observed code, not proven.
- **[U] Unknown**: cannot be determined from the APK.

Citations are relative to `src/sources/` of the jadx output (durable copy: `.re-work/src/`). `QCM` = `com/qcymall/earphonesetup/manager/QCYConnectManager.java`. `JLD` = `com/qcymall/earphonesetup/manager/JLDeviceImpl.java`. Line numbers refer to the jadx output.

## 0. Summary

- Control runs over **BLE GATT**, not classic SPP. Audio is ordinary A2DP/HFP handled by Android. Kotlin is only needed for classic bonding/profile connect and optional SPP OTA.
- **The vendor app performs no device authentication on the control channel for this device.** `JLDeviceImpl` extends `jl_bt_rcsp.BtRcspOpImpl`, and that SDK contains no auth code. Auth exists only in the OTA SDK, and only one OTA path turns it on. See section 4.
- The auth algorithm is nevertheless fully recovered (Bluetooth E1 / SAFER+ with a static key), in case it is needed.
- `isNewJLDevice` is true, so nearly all features use QCY payloads carried in JL opcode **0xFF**. A few still use JL native opcodes (in-ear switch, legacy EQ, device time, legacy ANC).
- Which features the UI shows comes from a server JSON that is not in the APK. See section 7.

## 1. Discovery

### 1.1 Scan filters [O]

`manager/BleScanManager.java:301-309` registers three manufacturer-data filters, with scan mode balanced (`setScanMode(1)`, line 341):

| Company ID | Hex | Filter |
|---|---|---|
| 21020 | 0x521C | `BuildConfig.CompanyID`, any data |
| 21036 | 0x522C | data must start `47 7E` (mask FF FF) |
| 1494 | 0x05D6 | `BluetoothConstant.JL_VID`, any data |

**This device uses 0x521C.** [I] The 0x522C filter requires a first-two-bytes model of 0x477E, and the model ID is the first two advert bytes, so 0x8072 cannot pass it. 0x05D6 is only meaningful for the DFU advert below.

Callback order matters (lines 153-187): the JL_VID data is checked first. If it exists with length >= 12, the record is treated as DFU-or-ignored and processing stops. Otherwise data for 21020 is read, falling back to 21036, and must be >= 20 bytes.

### 1.2 Normal advert layout [O]

`model/Devicebind.java:558-591` (`refreshInfoFromAVData`). Offsets are into the manufacturer data, excluding the 2-byte company ID. Records shorter than 24 bytes are zero-padded for MAC parsing only.

| Offset | Meaning |
|---|---|
| 0-1 | Model ID, big-endian: `(b[0]<<8) + b[1]`. Expect `80 72` |
| 3 | Colour index: `(b[3] & 0x0E) >> 1` |
| 5 | Left: bit 7 charging, bits 0-6 percent |
| 6 | Right: same encoding |
| 7 | Box: same encoding |
| 11-16 | Classic MAC (ordering below) |
| 18-23 | Other MAC, same ordering. All zero means "same as classic MAC" |
| 2, 4, 8-10, 17 | Not parsed by the app [U] |

MAC ordering: printed `b[12]:b[11]:b[13]:b[16]:b[15]:b[14]`, and other MAC `b[19]:b[18]:b[20]:b[23]:b[22]:b[21]`. This is the BD_ADDR split NAP (LE) / UAP / LAP (LE). [I]

For 84:AC:60:DA:8D:2C the bytes at offsets 11-16 should be `AC 84 60 2C 8D DA`.

Battery rules:

- Left/right charging is forced false if percent is 0 or > 100.
- Percent outside 1..100 means "that bud not available". `setLeftBattery` keeps the last good value for about 2 s before accepting it (`Devicebind.java:653-663`).
- `isNoBattery()` = both buds out of range (line 1175). The status fragment skips adopting the BLE MAC in that case (`v2ui/fragment/DeviceStatusFragment.java:773-790`).

Identity: `Devicebind.equals` compares classic/other MACs, not the BLE address (lines 888-903). The BLE address may differ from the classic MAC, so always take it from the scan result. It is not stated in the APK whether it is random/rotating. [U]

### 1.3 DFU advert [O]

`BleScanManager.java:153-170`, company 0x05D6, length >= 12:

| Offset | Meaning |
|---|---|
| 0-4 | ASCII `ATOLJ` (41 54 4F 4C 4A) |
| 5 | Not parsed |
| 6-11 | Original BLE MAC, reversed: printed `b[11]:b[10]:b[9]:b[8]:b[7]:b[6]` |

The app looks up that MAC in its device list, then posts event 1041 with the scan address as the DFU address. **Nothing in `com/qcymall` subscribes to event 1041, and nothing starts `JLDFUOTAActivity`**, so for earbuds this path appears dead in this build. [I] The watch branch (event 1040) is out of scope.

### 1.4 Popup behaviour [O]

There is no advert-driven popup window. `BluetoothDisplayService` reacts when a classic connection appears, gated by `isWindowPop`, `MyApplication.isShowWindow` and `noPopDevice` (`activity/BluetoothDisplayService.java:405-435`). Scan event 24 feeds `ScanQCYEarphoneFragment` (matches `vendorID` against the product list, lines 460-490) and `DeviceStatusFragment` (adopts the BLE MAC, then `BTManager.updateBLEDevice`).

For our app: scan, match model 0x8072, show the cached battery values.

## 2. Transport

### 2.1 Decision [O]

Control = BLE GATT. `JLD:93-95`, used unconditionally for every JL device:

| Role | UUID |
|---|---|
| Service | `0000A002-0000-1000-8000-00805f9b34fb` |
| Write | `00000001-0000-1000-8000-00805f9b34fb` |
| Notify | `00000002-0000-1000-8000-00805f9b34fb` |
| CCCD | `00002902-0000-1000-8000-00805f9b34fb` |

These are **not** the stock JieLi AE00/AE01/AE02 UUIDs. Those appear only in `ota/jlcommon/JLSDKOTAManager.java:55-57` (OTA type 9).

Writes use the default with-response type: `BleConnectWorker.writeCharacteristic` (line 383) does not change write type, unlike the separate NoRsp method (line 462).

Other GATT UUIDs: the shared client also looks up service `0000A001-...` and subscribes to its notify characteristics if present (`qcylibrary/QCYHeadsetClient.java:137, 254-266`). That is the non-JL path. Whether this device exposes A001 is [U]; control does not depend on it. Note `setVoiceName` always writes to A001 (see 5.9).

SPP: `00001101-0000-1000-8000-00805F9B34FB`, used only by the OTA fallback (`manager/BluetoothSPPManager.java`, default UUID `SPP_CLI_UUID_2093`).

### 2.2 Connect sequence [O]

From `QCYHeadsetClient.connectDevice` (lines 229-293), `QCM:1650-1751`, `JLD:136-286`, and `BtRcspOpImpl.handleDeviceConnectedEvent` (lines 413-425):

1. GATT connect. Vendor settings: 3 connect retries, 10 s timeout, service discovery timeout 20 s with 3 retries.
2. Request MTU **512** (`BleChangeMTURequest.java:30`). Store `max(mtu - 3, 20)`.
3. Unsubscribe then subscribe to notify 0x0002 on A002.
4. Send GetTargetInfo mask 0xFFFFFFFF (retry up to 3 times, 500 ms apart, if status = 3 busy).
5. Send device time (ADV attr 7, section 5.3).
6. After 1000 ms, read custom 0x44 (max EQ count).
7. On connected, the UI reads battery, EQ, key functions, version, panel-listed commands (20 ms gaps), then balance (`v2ui/fragment/DeviceInfoFragment.java:732, 790-840`; 60 ms gaps between groups).

In the vendor code MTU is requested after the connected state is signalled, racing with step 4. [I] Do MTU first, then subscribe, then send, because that is strictly safer.

Polling: `checkCanNotify()` is true for 0x8072 (not in its exclusion list, `Devicebind.java`), so battery is polled every 30 s, not every 5 s, and the 5 s ANC poll does not run (`DeviceInfoFragment.java:895-915`). Battery still needs polling.

### 2.3 Writing and fragmentation [O/I]

`JLD.sendDataToDevice` (lines 335-359) queues frames and writes **one whole frame per GATT write**, sending the next after the write callback. There is no app-level fragmentation on the control path. Frames larger than MTU-3 rely on Android's long write. [I] Our app should request MTU 512 and serialise writes the same way. If negotiated MTU is small, a 10-band EQ frame (up to 83 bytes) may exceed it; whether firmware accepts prepared writes is [U].

Inbound frames may span notifications, so buffer them (section 3.4). The OTA path does chunk, see section 8.

### 2.4 Classic bond and A2DP/HFP [O]

BLE and classic are independent links. The advert's classic/other MAC is what ties them together.

`v2ui/activity/V2ConnectEarphoneActivity.java:275-300, 394-404` and `manager/BTManager.java`, `utils/ClassicBtUtil.java:107-135`:

1. Discover classic device matching classic MAC or other MAC.
2. If `bondState == BOND_NONE (10)`: reflectively call `createBond(int)` with **1 = TRANSPORT_BREDR**.
3. On `BOND_BONDED (12)`: if not connected, reflectively call `BluetoothHeadset.connect(device)` then `BluetoothA2dp.connect(device)`.
4. Start BLE connect independently using the scan address.

`connect` on the profile proxies is hidden API and may fail on modern Android. [I] Fall back to opening system Bluetooth settings, which is what the vendor's tip screen effectively asks for (`ShowConnectBluetoothTipActivity`).

## 3. JL RCSP framing

### 3.1 Frame layout [O]

`jl_bt_rcsp/tool/ParseHelper.java:173-227, 322-389`:

```
FE DC BA | flag | opcode | lenHi lenLo | body (len bytes) | EF
```

- `flag`: bit 7 = 1 command, 0 response. Bit 6 = 1 expects response. Other bits 0.
- `len`: big-endian body length.
- Command body: `sn, [xmOpcode if opcode==0x01], params`.
- Response body: `status, sn, [xmOpcode if opcode==0x01], payload`.

Total length = len + 8.

`sn` wraps 0..255, incremented per command (`util/BluetoothUtil.java:29-37`). Responses are matched on opcode **and** sn (`tool/data/NewDataHandler.java` `findSendDataInfo`).

Status: 0 ok, 1 fail, 2 unknown cmd, 3 busy, 4 no resource, 5 CRC, 6 all-data CRC, 7 parameter error, 8 response over limit (`constant/StateCode.java`).

### 3.2 Multi-byte values

RCSP framing, target-info masks and JL-native attributes are **big-endian**. QCY payloads inside opcode 0xFF are **little-endian** where they hold 16-bit values. Both are exact per the sections below.

### 3.3 Timing [O]

Vendor uses a 2000 ms response timeout with up to 3 resends (`NewDataHandler.CmdTimeOut`), resending with the same sn. Max communication MTU default 530; attr 13 of target info can change it. A frame is refused if larger than that + 8.

### 3.4 Parser requirements [O]

Scan for `FE DC BA`, need 4 header bytes, require `len <= 530`, require `EF` at offset `7+len`; otherwise advance. Keep partial data for the next notification. Frames with len 0 carry no sn.

### 3.5 Device-initiated commands [O]

Device frames with bit 7 = 1 are delivered as commands. The vendor app does **not** answer them on the control path, even with bit 6 set (`BtRcspOpImpl.handleCommand` sends nothing; `JLD:151-163` only parses). Copy that behaviour. Whether firmware expects an ack is [U].

### 3.6 Worked example [O]

Read battery, sn = 0x05, QCY payload `FE 01 2F`:

```
FE DC BA C0 FF 00 04 05 FE 01 2F EF
```

Expected reply shape for 50% L charging, 60% R, 70% box (values illustrative):

```
FE DC BA 00 FF 00 07 00 05 2F 03 B2 3C 46 EF
```

## 4. Device authentication

### 4.1 Finding: not used on the control path [O]

- `grep` of `com/jieli/jl_bt_rcsp` for auth finds only a target-info string field (`authKey`, attr 11). There is no `RcspAuth` there.
- `handleDeviceConnectedEvent` goes straight to GetTargetInfo (`BtRcspOpImpl.java:413-425`).
- `com/jieli/jl_rcsp/impl/RcspAuth` is used by the bundled watch test tool, not by `JLDeviceImpl`.
- `com/jieli/jl_bt_ota/impl/RcspAuth` is used by `BluetoothOTAManager`, with `setUseAuthDevice(false)` in `OTAManager.java:57` and `JLOTASPPManager.java:44`, and `true` only in `JLSDKOTAManager.java:99` (OTA type 9, AE00 service).

**Recommendation:** do not authenticate on connect. Send GetTargetInfo first. Only if it times out on every retry, try the sequence below once and retry. [I] Sending raw auth bytes to firmware that does not expect them has unknown effect [U], so do not send them speculatively.

### 4.2 Sequence when used [O]

`jl_rcsp/impl/RcspAuth.java` (same logic in `jl_bt_ota/impl/RcspAuth.java`). All auth messages are **raw writes with no RCSP framing**, except the first. While auth is pending, inbound notifications go to the auth handler, not the frame parser (`BluetoothOTAManager.java:602-618`).

1. Send framed `FE DC BA C0 06 00 02 00 01 EF` (reset auth flag).
2. Wait 500 ms.
3. App challenge: send `00 || R`, R = 16 random bytes.
4. Device replies 17 bytes `01 || E1(R)`. Compare with own computation. Mismatch = fail (40980).
5. Send `02 70 61 73 73` (`0x02` + ASCII `pass`).
6. Device challenge: device sends `00 || R2`.
7. Reply `01 || E1(R2)`.
8. Device sends `02 70 61 73 73`. Auth complete.

Valid incoming messages are 17 bytes starting 00/01, or the 5-byte OK. Timeout 3000 ms per step, step 3 retried up to 2 times.

Note: `jl_bt_ota` `Command.java` names opcode 0x06 `CMD_DISCONNECT_CLASSIC_BLUETOOTH`, while the auth code uses it as a reset. Same bytes, two names. [O]

### 4.3 Algorithm [O]

Function = standard **Bluetooth E1 (SAFER+ based), full 16-byte output** (SRES 4 bytes + ACO 12 bytes), not truncated. Disassembled from `libjl_auth.so` `function_E1test` (0x10cc) and JNI `getEncryptedAuthData` (0x1f44).

Constants, from `.data` at 0xA3E0 / 0xA3F0, identical in `libjl_ota_auth.so`:

```
KEY  = 06 77 5F 87 91 8D D4 23 00 5D F1 D8 CF 0C 14 2B
ADDR = 11 22 33 33 22 11
```

`setLinkKey` (0x1ea4) can replace KEY with a 16-byte value, but no caller in the app does so. JNI input is 17 bytes, `R = input[1..16]`; the leading byte is ignored and not length-checked. Output `01 || E1(KEY, R, ADDR)`.

`getRandomAuthData` uses unseeded `rand()`. Use a real RNG.

### 4.4 TypeScript reference [O]

Validated in Node. Output identical to a separate Python implementation, which matched an interpreter running the shipped AArch64 instructions on 200/200 random inputs (half with the JL key/address). The bias formula was checked against every byte of the table in the binary.

```ts
const E = new Uint8Array(256), L = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 256; i++) { E[i] = x === 256 ? 0 : x; L[E[i]] = i; x = (x * 45) % 257; } }
const bias = (r: number, j: number) => E[E[(17 * r + j + 1) & 255]]; // r = 2..17
const isA = (i: number) => (0x9999 >> i) & 1;

function keySchedule(key: Uint8Array): Uint8Array[] {
  const k = [...key, key.reduce((a, b) => a ^ b, 0)];
  const ks = [Uint8Array.from(key)];
  for (let r = 1; r <= 16; r++) {
    for (let i = 0; i < 17; i++) k[i] = ((k[i] << 3) | (k[i] >> 5)) & 255;
    const rk = new Uint8Array(16);
    for (let j = 0; j < 16; j++) rk[j] = (k[(r + j) % 17] + bias(r + 1, j)) & 255;
    ks.push(rk);
  }
  return ks;
}

const PERM = [8, 11, 12, 15, 2, 1, 6, 5, 10, 9, 14, 13, 0, 7, 4, 3];
function pht(s: ArrayLike<number>): Uint8Array {
  for (let n = 0; ; n++) {
    const o = new Uint8Array(16);
    for (let i = 0; i < 16; i += 2) {
      o[i] = (2 * s[i] + s[i + 1]) & 255;
      o[i + 1] = (s[i] + s[i + 1]) & 255;
    }
    if (n === 3) return o;
    s = PERM.map((p) => o[p]);
  }
}

function saferPlus(input: Uint8Array, ks: Uint8Array[], prime: boolean): Uint8Array {
  let s = Uint8Array.from(input);
  const orig = Uint8Array.from(input);
  for (let r = 0; r < 8; r++) {
    if (prime && r === 2) s = s.map((b, i) => (isA(i) ? b ^ orig[i] : (b + orig[i]) & 255));
    const a = ks[2 * r], b = ks[2 * r + 1];
    s = s.map((x, i) => (isA(i) ? E[x ^ a[i]] : L[(x + a[i]) & 255]));
    s = s.map((x, i) => (isA(i) ? (x + b[i]) & 255 : x ^ b[i]));
    s = pht(s);
  }
  return s.map((x, i) => (isA(i) ? x ^ ks[16][i] : (x + ks[16][i]) & 255));
}

const OFFSET = [233, 229, 223, 193, 179, 167, 149, 131];
export function e1(key: Uint8Array, rand: Uint8Array, addr: Uint8Array): Uint8Array {
  const a = saferPlus(rand, keySchedule(key), false);
  const st = a.map((x, i) => ((x ^ rand[i]) + addr[i % 6]) & 255);
  const k2 = key.map((x, i) => {
    const o = OFFSET[i % 8];
    const xor = i < 8 ? (i & 1) === 1 : (i & 1) === 0;
    return xor ? x ^ o : (x + o) & 255;
  });
  return saferPlus(st, keySchedule(k2), true);
}
```

### 4.5 Test vectors [O]

With KEY and ADDR above:

| R | E1 output |
|---|---|
| `00000000000000000000000000000000` | `9e43df377b3a46ce751634667e215de5` |
| `000102030405060708090a0b0c0d0e0f` | `e5807e887bde07630b4d0e715b3e8991` |
| `a1b2c3d4e5f60718293a4b5c6d7e8f90` | `321c08dc5fcbf77c80e6f1d83ed03688` |
| `ffffffffffffffffffffffffffffffff` | `924603eee2dca10ebc4849ad5644faf7` |

All-zero key, rand, addr gives `056c0fe648afcdd4bd40fef76693b113`. That agrees with my recollection of the Bluetooth Core spec sample (SRES `056c0fe6`). The spec was not consulted directly, so treat this as supporting evidence only. The shipped-code comparison is the real check.


## 5. Opcodes and attributes

All commands below are sent with flag `C0` (`CommandWithParamAndResponse`, `model/base/CommandWithParamAndResponse.java:13`). Frames show `SN` for the sequence byte.

### 5.1 Opcode table [O]

| Op | Name | Direction | Used for this device |
|---|---|---|---|
| 0x01 | Data | both | Not used by earbud control |
| 0x03 | GetTargetInfo | app to dev | Yes, on connect |
| 0x06 | Reset auth flag | app to dev | Only in auth |
| 0x07 | GetSysInfo | app to dev | Legacy EQ read |
| 0x08 | SetSysInfo | app to dev | Legacy EQ write |
| 0x09 | SysInfo update | dev to app | EQ, volume, mode, music updates |
| 0x0B | NotifyCommunicationWay | app to dev | OTA channel switch |
| 0x0E | Function | app to dev | Builders exist, no earbud caller |
| 0xC0 | Set ADV info | app to dev | In-ear switch, time, legacy ANC |
| 0xC1 | Get ADV info | app to dev | In-ear read, legacy ANC read |
| 0xC2 | ADV notify | dev to app | Battery/product info |
| 0xC3 | Enable ADV notify | app to dev | `[op]`, 1 open 0 close. No earbud caller found |
| 0xC4 | Device requests op | dev to app | See 5.11 |
| 0xC5 | ADV system op | app to dev | Replaced by custom on this device |
| 0xD1 | Set comm MTU | both | OTA |
| 0xD4 / 0xD5 | MD5 / low-latency | app to dev | OTA / unused |
| 0xE1-0xE8 | OTA | both | Section 8 |
| 0xF0 | RCSP custom | | Unused |
| 0xFF | Extra custom | both | QCY layer, section 6 |

### 5.2 GetTargetInfo (0x03) [O]

Request params: 4-byte big-endian mask + platform byte 0. Vendor uses mask FFFFFFFF.

```
FE DC BA C0 03 00 06 SN FF FF FF FF 00 EF
```

Reply payload is a sequence of `[len][type][len-1 data bytes]`, `len` counting the type byte (`ParseHelper.java:415-624`). A zero or oversize `len` stops parsing.

| Type | Data |
|---|---|
| 0 | Protocol version: high nibble . low nibble |
| 1 | `[battery][volume][maxVol][flags]`, flags bit 0 = volume sync. Parser reads byte 3 when length >= 3, so guard it |
| 2 | EDR address 6 bytes in display order, then optional `[profile][status]` |
| 3 | `[platform]` then licence string (only if length > 8) |
| 4 | Function mask (4 BE) + current function |
| 5 | Firmware version code (2 BE). Name = four nibbles `V_a.b.c.d` |
| 6 | SDK type |
| 7 | Uboot version: 2 bytes, or a string |
| 8 | `[doubleBackup=1][needBootLoader=1][singleBackupOtaWay]` |
| 9 | `[mandatoryUpgrade][requestOta]` |
| 10 | vid (2 BE), pid (2 BE), optional uid (2 BE) |
| 11 | Auth key string |
| 12 | Project code string |
| 13 | send MTU (2 BE), optional recv MTU (2 BE) |
| 16 | Name string (deprecated) |
| 17 | `[bleOnly=1]`, optional BLE address 6 bytes |
| 19 | Bit 0 MD5 support, bit 1 game mode |

If `mandatoryUpgrade == 1`, the device expects OTA. The vendor just raises a callback.

JL vid/pid here are separate from the 0x8072 advert model ID. [I]

### 5.3 ADV attributes (0xC0 / 0xC1) [O]

Set body: one LTV `[len][attr][value]`, `len = value + 1` (`ParseDataUtil.packLTVPacket`). Reply payload: `[result]`, 0 ok, 1 in game mode, 2 name too long, 3 LED failed (`StateCode.java`).

Get params: 4-byte BE mask, bit N = attr N. Reply: LTV sequence (`ParseHelper.java:640-730`).

| Attr | Mask | Value |
|---|---|---|
| 0 | 0x0001 | Battery L, R, box: bit 7 charging, low 7 percent |
| 1 | 0x0002 | Name |
| 2 | 0x0004 | Key settings: triples `[key][action][function]` |
| 3 | 0x0008 | LED: pairs `[scene][effect]` |
| 4 | 0x0010 | Mic channel |
| 5 | 0x0020 | Work mode (2 = game, legacy) |
| 6 | 0x0040 | vid, uid, pid (2 BE each) |
| 7 | set only | Connected time: unix seconds, 4 BE |
| 8 | 0x0100 | In-ear: 1 on, 2 off |
| 9 | 0x0200 | Language string |
| 10 | 0x0400 | Sleep mode (legacy) |
| 11 | 0x0800 | Noise mode, 5.6 |
| 12 | 0x1000 | Balance (legacy) |

Examples:

```
Time  1700000000:  FE DC BA C0 C0 00 07 SN 05 07 65 53 F1 00 EF
In-ear on:         FE DC BA C0 C0 00 04 SN 02 08 01 EF
In-ear off:        FE DC BA C0 C0 00 04 SN 02 08 02 EF
In-ear read:       FE DC BA C0 C1 00 05 SN 00 00 01 00 EF
```

In-ear uses this JL-native path **even on new JL devices** (`JLD:715-727, 1029-1049`, `v2ui/view/SingleSwitchItemView.java:150`, type 201). State is on when the value == 1.

The time is sent on every connect (`BtRcspOpImpl.java:398-425`), and again on device request. The app's other `sendTime` is a no-op for JL because `sendBleData` ignores that UUID (`QCM:1335-1375`).

### 5.4 Battery [O]

Read `FE 01 2F`, reply/notify `2F 03 L R B`. Bit 7 charging, low 7 bits percent (`JLD:999-1003`, `BatteryDataBean`). Same encoding as adverts. Requires reply length >= 5. No `isNewJLDevice` path uses ADV for this.

### 5.5 Firmware version [O]

Read `FE 01 30`, reply `30 03 a b c` gives `a.b.c` (`JLD:903-908`, `VersionDataBean`). Used for OTA and panel requests, so expect `2.0.5`. Target-info attr 5 is an alternative, in `V_a.b.c.d` form.

### 5.6 ANC [O]

**Primary: custom 0x17** `17 03 mode sub value`.

```
FE DC BA C0 FF 00 06 SN 17 03 MM SS VV EF
```

Read `FE 01 17`. Reply/notify `17 03 mode sub value` (`ANCSettingDataBean`). Vendor ignores notifications arriving within 1000 ms of its own set, and de-duplicates (`JLD:914-927`).

The panel encodes these as a composite int `(mode<<16)|(sub<<8)|value` (`Devicebind.java:327-340`).

Important: `setNoiseMode(int)` for JL **only sends if the value > 255**, and sends nothing for plain small IDs (`QCM:1462-1483`). A panel for this device must therefore use composite IDs for it to work.

Special case both ways: composite `0x030100` is sent as `(3, 2, 0)`, and received `(3, 2, x)` is shown as `0x030100` = 196864 (`QCM:1472-1475, 1999`). [I] This is a voice-pass-through variant.

Mode meanings:

| Mode | Meaning | Evidence |
|---|---|---|
| 1 | ANC | [I] `RemoteViewManager.java:232-243` defaults, `NOISEMODE_ANC=1` |
| 2 | Off / normal | [I] `isANCModel` false for 0, 2, 255. Constant is named `NOISEMODE_HUWAI` ("outdoor") |
| 3 | Transparency | [I] Same defaults, `NOISEMODE_JIANTING=3` ("monitor") |

`sub` and `value` ranges come from the panel (`startcmdid`, `endcmdid`, `defaultcmd`, `voicecmdid`, `progress`). Percent-style UI with `setNoiseLevelPercent(mac, mode, sub, pct, ...)` uses `sub = (mode == 2 ? 0 : 1)` (`QCM:1458-1460`).

Throttle: minimum 500 ms between ANC sets (`QCM:146-155`).

Single-bud guard for gated features: `checkCanTWSANCSet` needs both buds 1..100 (`QCM:157-163`).

**Legacy: ADV attr 11.** `ItemViewANCPercent` and `ItemViewANCSencePercent` call `setNoiseLevelPercent(..., i4 = 0)`, which on JL takes the ADV path (`QCM:1392-1450`), not 0x17.

Format (`NoiseMode.java`): `[mode][len][min BE2][max BE2][current BE2]`. Read mask 0x0800, take values, set `current = min + (max-min)*pct/100`, write back. Percent = `(current-min)*100/(max-min)`.

If `z` (mode-only) is true, the app writes `mode, 0, 0,0, 0,0, 0,0`.

Whether attr 11 modes equal the 0x17 modes is [U]. Prefer 0x17 unless the panel shows layout type 11 or 12.

Environment adaptation: `32 01 0|1`, read `FE 01 32`.

Focus mode: `39 01 0|1` (`v2ui/view/ModeSelectItemView.java:59, 69`).

### 5.7 AI ANC [O]

Bean layout: `[status][noiseScene][mode][subScene][noiseValue][touchIndex?]` (`AIANCSettingDataBean`).

| ID | Purpose | Bytes |
|---|---|---|
| 0x54 | Enable | `54 06 s 00 00 00 00 01`, s = 0 enable, 4 disable (`QCM:1543-1557`) |
| 0x54 | Status read | Read `FE 01 54`, 5 or 6 bytes |
| 0x55 | Default table | Read only, 45 bytes = 9 entries of 5 |
| 0x56 | User table | Read as above. Write one entry `56 05 status scene mode sub level` |
| 0x5A | Preview | `5A 04 act mode sub level`, act 1 enter (zeros), 2 apply, 3 exit (zeros) |

All-zero table = no data (`AIANCConfigDataBean`). Status 4 = off, 0 = "connecting"/analysing state (`AIAncStatusActivity.java:196-254`). "Reset" rewrites each 0x55 entry to 0x56 (`AIAncConfigActivity.java:188`).

UI names for status and scene come from panel `actionList`/`sceneList`.

### 5.8 EQ [O]

Choice logic: if the panel's custom EQ JSON has non-empty `freq` and `q` (`SysEQSeted.isSupportMultiEQ`), use parametric, otherwise legacy (`QCM:813-828`).

`Devicebind.isOnly10Freq()` is true for this ID but **has no callers**. The real limit is `singleKVValue = isJLDevice ? 10 : ...` (`QCM:529`): at most 10 bands.

**Parametric set.** Without panel `iitType`, use 0x20 (6-byte bands). With it, use 0x22 (7-byte bands) (`QCM:580-584`).

```
20 LL idx mgLo mgHi { fLo fHi gLo gHi qLo qHi } * n
22 LL idx mgLo mgHi { fLo fHi gLo gHi qLo qHi type } * n
46 / 47: same as 22, left / right ear (JLD:658-713)
```

- `LL = n*6+3` or `n*7+3`.
- `mg`: master gain, `(int)(dB*100)`, truncated, LE signed.
- `f`: Hz u16 LE.
- `g`: `round(dB*100)` s16 LE.
- `q`: `round(Q*100)` u16 LE.
- `type`: filter type, default 255. Values come from panel `iitType`; their meanings are [U].

Reply/notify: `20 LL idx mg(2) bands`, `22` likewise (`EQParamListBean`). Requires length > 9. Read both with `FE 01 20` and `FE 01 22`.

`idx` rules (`QCM:518-528`, `model/controlpanel`):

- Panel preset: its `id` (1..n assigned in order if absent).
- Custom saved: `saveIndex` 0 or 255 becomes 255 if no prior EQ state, else 128.
- 240 maps to 255 (`QCM:665`).
- Sound-market EQ: 126.

Gain UI clamps to ±12.70 dB in the string form only (`JLD:641-651`). The transmitted value is not clamped. Clamp yourself to the panel's `maxdb`/`mindb`.

Master gain: the vendor computes peaking biquads at fs 44100 (`Filter.getPeakEQ`, RBJ cookbook) and lowers master gain by peak overshoot relative to `volumelevel` (`QCM:387-421`). It starts from a stored value defaulting to -10.0 dB. A safe simplification: `master = -10 - max(0, sumPeakDb + 0.5 - volumelevel)`. [I]

**Legacy EQ** uses system info (`jl_bt_rcsp/util/CommandBuilder.java:93-113`, `JLD:576-608`):

```
Read:   FE DC BA C0 07 00 06 SN FF 00 00 00 10 EF
Set:    FE DC BA C0 08 00 0F SN FF 0C 04 MM g0..g9 EF
```

- `MM = 0xFF`: custom, g = signed bytes.
- Other `MM`: preset, and all ten g must be `7F`.
- Attr data is always 11 bytes.

Reply: `FF` then LTVs, attr 4 = `[mode][10 gains]`. Same in op 0x09 updates. Mode 1 is shown as flat (`JLD:227-231`).

Panel gains: `eqs` values × 10 stored, `getGainRealArray` divides back (`SysEQSeted.java:209-226, 316-330`). Legacy transmits whole dB. Panel default bands: 31, 62, 125, 250, 500, 1k, 2k, 4k, 8k, 16k, ±8 dB (`res/raw/controlpan_jl.json`; note `mindb` is stored as positive 8).

Other EQ IDs: 0x44 max band count (read only, ignored for JL). 0x45 custom-EQ test `45 01 1|0`. 0x27 `27 01 01` AEQ.

### 5.9 Settings

**Key functions [O].** Set `2B 02 event function` (`JLD:361-503`). Read `FE 01 2B`, reply `2B LL {event function}*`.

| Event | Gesture |
|---|---|
| 1 / 2 | L / R single |
| 3 / 4 | L / R double |
| 5 / 6 | L / R triple |
| 7 / 8 | L / R quad |
| 9 / 10 | L / R long |
| 21-30 | Same order, during calls (`QCYHeadsetClient.java:105-114`) |

For events > 10, the app passes `event & 0xFF` (`QCM:1517`, `JLD:489-491`).

Functions: 0 none, 1 play/pause, 2 previous, 3 next, 4 assistant, 5 vol+, 6 vol-, 7 game, 8 answer, 9 reject, 10 hold, 11 redial (`QCYHeadsetClient.java:83-94`). Panels may add others; legacy ANC-switch is 255.

**Name [O]:** `18 LL utf8`, read `FE 01 18`, reply name is NUL-terminated.

**Balance [O]:** `16 01 v`, 0..100, centre 50. Read `FE 01 16`.

**Game mode [O]:** `09 01 v`, 1 on, **2 off**. Reply on == 1. Read `FE 01 09`. Target-info attr 19 bit 1 also reports it.

Panel variant: type 112 `cmdid` (likely 0x4A, `GAME_CONFIG`): `4A 02 on tipTone`. Reply comes back as hex.

**Sleep [O]:** `10 01 v`, 1 on, 2 off. Read `FE 01 10`.

**Auto power off [O]:** `14 04 tLo tHi 00 00`, minutes. 0 = power off **now**, 0xFFFF = disabled, UI list 15/30/60/90, custom 1..240 (`EarphonePowerManagerActivity.java:28, 56, 140-150`). Reply `14 04 powerLo powerHi curLo curHi`.

**Tone volume [O]:** `1D 02 v 00` (`ToneVolumeManagerActivity.java:80-84`). Reply first byte = value.

**Wear config [O]:** `2C 03 enable music anc`, values from panel `subItem[].cid`. Read `FE 01 2C`. Reply `enable music anc [tone]` (`PeidaiDataBean`). On JL this arrives as a hex result, not a parsed event (`JLD:980-986`). Sensitivity: `48 01 v` (panel `sensitivity.cmdID`, values `items[].cid`).

**Fit test [O]:** start `11 03 01 01 01`, stop `11 03 00 00 00` (`QCM:1377-1390`). Play your own tone during the test (vendor uses `res/raw/compactness.m4a`). Reply `11 03 status L R`, status 0 ready, 2 result. L/R: 3 good, 1 or 2 poor, else failed (`CompactnessActivityEarphone.java:158-190`, `strings.xml:3517-3520`).

**Head gestures [O]:** master `50 01 0|1` (needs both buds). Map `51 02 event function`. Read `FE 01 50`, `FE 01 51` (pairs). Test mode: `52 01 FA` enter, `52 01 FB` exit; while in test, reply `52 ...` value = detected event ID (`HeadActionTestPopup.java:130, 149, 360`).

**Spatial audio [O]:** `5B 01 index` (`cmdid` default 91, `SpaceAudioActivity.java:70`), read `FE 01 5B`. Reply 1 byte, or 2 bytes LE.

**AI pick (panel type 117) [O]:** `<cmdid> 02 on index`, with `<cmdid>` from the panel (no fixed ID). Reply as 16-bit: low = on, high = index.

**Hearing health [O]:** `58 04 lowVolume timeLimit idxLo idxHi`, read `FE 01 58`. Reply `58 04 p0 p1 p2 p3`: p0 low volume, p1 time, index = `p2 | p3<<8` (`JLD:893-894`, `HearHealthActivityActivity.java:125-141, 228, 272`).

**Dual device [O]:** panel `cmdid` toggle (likely 0x24 `MOREDEVICE`) `24 01 0|1`.

- List: read `FE 01 4D`, reply `4D LL count { n status mac6 nameUtf8NUL }*`, where `n` = entry length. Status 2 or 3 connected, 1 disconnected, 4 connecting (UI-side). 3 shows a flag; meaning [U].
- Action: `4D 07 act mac6`. Act 1 connect, 2 forget, 3 disconnect (`PairPhoneConfigActivity.java:572, 604, 621`). Vendor allows max 3 connected-type entries.
- Result: `4F LL mac6 status` (`PhoneStatusBean`). 0 or 2 fail dialog, 6 busy, 7 ignored, 9 other dialog. Exact meanings [U].

**LED [O]:** switch `35 01 0|1`. Effect `36 LL speed bright effect {R G B}*`. Reply same order, delivered as hex on JL.

**Reset [O]:** `01 00` restore settings, `02 00` clear pairing, `03 00` factory reset (`JLD:1220-1243`).

**Voice prompt language.** `setVoiceName` writes `19 LL ascii` to characteristic 0x1001 of service A001, not via JL, for every device (`QCM:1485-1487`). If A001 is absent on this device it does nothing. `readLanuage` returns a value only learned from legacy ADV (`JLD:240-243`), and the new-device `updateSetting` never requests it. Treat as unsupported. [I] Sending `19 LL ascii` over 0xFF is untested. [U]

**Find earbuds [O]:** the vendor UI is map only (`FindEarbudsItemView.java:68` opens `LocalMapActivity`). `lightFlash` (`05 01 x`) goes only via A001. CORRECTION: a JL ring command does exist in `com/jieli/jl_rcsp`: opcode 0x19, params `[type=1, op, timeoutHi, timeoutLo, way, player]`, op 1 ring / 0 stop, way 0 both / 1 left / 2 right, player 1 device. Support flag: target attr 19 byte 0 bit 2. [I] The vendor never sends it for this device, so firmware support is unknown.

**Touch test [O]:** event 54 comes only from `onTestActionChange`, which JL code never calls. Not functional on JL.

### 5.10 Not available on JL [O]

`setCurrentMusicIndex`, `setFileInfos`, `setAlarmInfo` return early for JL (`QCM:1047-1069`). So local music and alarms cannot be written. Reads (0x3A, 0x3B, 0x3F) would go out but JL has no matching parser. Music/volume controls go through Android media APIs. `setBytesValue(8, ...)` volume exists for SD views only. Volume attr updates are logged, not used.

### 5.11 Device-initiated messages [O]

| Frame | Meaning | Handling |
|---|---|---|
| Op 0xFF | QCY payload | Same parser as replies. Requires `length == [1]+2` |
| Op 0x09 | Sys info: func FF attrs 1 volume, 4 EQ, 6 mode; func 1 music attrs | `RcspDataHandler` |
| Op 0xC2 | 18+ bytes: vid, uid, pid (2 BE each), chip/version, EDR addr 6, action, L, R, box, seq | `parseNotifyADVInfo` |
| Op 0xC4 | `[op]`: 0 re-read ADV (mask -1), 1 needs reboot, 2 sync time | **New JL also skips `updateSetting`** on 196 (`JLD:155-159`), but SDK handling still runs |
| Op 0x0B | Channel switch request | No earbud handling |

### 5.12 Other notes

Reply parse: `[0] id, [1] len`. Reject unless `length == len+2`. Replies arrive with status byte handled at the RCSP level; only status 0 is parsed (`JLD:1022`).

Refresh set after settings change: custom 0x2B, 0x2F, 0x10, 0x09, 0x18 with 10 ms gaps (`JLD:1117-1128`).

## 6. QCY layer

**Decision [O]:** yes. For `isNewJLDevice`, QCY commands are carried in opcode **0xFF** as `[cmdId][len][data]`, using the same `CMDID_*` IDs as the A001 path. `DataAnalyse` framing (`FF` prefix for characteristic 0x1001) is **not** used: note panel strings like `FF03090101` are for that path. Payload for JL excludes that wrapper.

- Write: `id len data...` (`JLD:817-830, 809-815`).
- Read: `FE 01 id` (`JLD:1011-1027`, `CMDID_REQUESTDATA = 0xFE`).
- Timeout 2000 ms.

**Warning on panel `sub_items[].cmd`:** on JL, those strings are sent verbatim as the 0xFF payload (`SingleSwitchItemView.java:165-169`). If the panel supplies the `FF 03 09 01 01` A001-style form, that wrapper would be sent too. Check real panel data. [U]

ID table. "Read" means used with `FE 01 id`. Usage per section 5.

| ID | Constant | Notes |
|---|---|---|
| 0x01-0x03 | RESET_DEFAULT, CLEAR_PAIR, FACTORY_RESET | 5.9 |
| 0x04 | MUSICACTION | `04 01 x`, SD view only. 1 play, 2 pause, 3 prev, 4 next |
| 0x05 | LIGHT | A001 only |
| 0x06 | RUER | In-ear state read via panel `cmdid`; write via ADV 8 |
| 0x07, 0x0C | NOISE, NOISEMODE | Not on JL path |
| 0x08 | VOICE | `08 03 L R 00` |
| 0x09 | DIYANSHI | Game/low latency |
| 0x0A | JIANTING | Monitor, cmdid for type 202 |
| 0x0D | TESTMODE | Unused on JL |
| 0x0F | Time | `SETTING_V2` only |
| 0x10 | SLEEPMODE | |
| 0x11 | COMPACTNESS | |
| 0x12 | LEDMODE | `12 01 1|2` |
| 0x14 | POWERMANAGER | |
| 0x16 | BALANCE | |
| 0x17 | ANCSETTING | |
| 0x18 | PAIRNAME | |
| 0x19 | VOICENAME | See 5.9 |
| 0x1D | TONEVOLUME | |
| 0x1E | TAKEPHOTO | Bool result |
| 0x1F | STANDBY | 1-2 byte LE value |
| 0x20, 0x22, 0x46, 0x47 | MULTIEQ, MULTIEQ2, LEFT, RIGHT | |
| 0x23 | LDAC | Panel-driven |
| 0x24 | MOREDEVICE | |
| 0x27 | AEQ | |
| 0x28, 0x29 | ANC_RESULT, ANC_WEAR | Panel-driven |
| 0x2B | KEYFUN | |
| 0x2C | PEIDAI | |
| 0x2D, 0x5B | SPACE_AUDIO, _MODE | |
| 0x2E | MUSIC_MODE | |
| 0x2F, 0x30 | BATTERY, VERSION | |
| 0x32 | ENV_ADAPTATION | |
| 0x34 | TWS_ENABLE | |
| 0x35, 0x36 | LED_SWITCH, LED_EFFECT | |
| 0x37 | PLAY_MODE | 255 ignored |
| 0x39 | FOCUS_MODE | |
| 0x3D | TONE_PLAY | `3D 01 0|1`, local music |
| 0x43 | AI | |
| 0x44, 0x45 | MAXEQ_COUNT, CUSTOM_EQ_TEST | |
| 0x48 | INEAR_SENSITIVITY | |
| 0x4A | GAME_CONFIG | |
| 0x4D, 0x4F | PHONE_INFO, PHONE_STATUS | |
| 0x50-0x52 | HEAD_ACTION, SENSOR_CONFIG, SENSOR_TEST | |
| 0x54-0x56, 0x5A | AI ANC | |
| 0x58 | HEAR_HEALTH | |

Generic reply rule (`JLD:980-992`): IDs without a dedicated case give a hex string if data > 2 bytes, else a 1- or 2-byte LE integer. Booleans: 1 = on, except where noted as 1/2.

Whether each ID is implemented on this firmware is [U]: unknown IDs should return status 2.

## 7. Feature gating: control panel JSON

### 7.1 Endpoint [O]

`v3ui/mamager/WatchHttpAPI.java:722-727, 158-175`:

```
POST https://api.watch.qcy.com/product/findControlPanels
Content-Type: application/x-www-form-urlencoded
lang: <language code>
country: <country>
sys_: android
app_version: 4.0.7_717

modelId=32882&firmwareVersion=2.0.5
```

`Authorization: Bearer <token>` is added only if the user has a saved token. So the client does not require one, but whether the server does is [U].

Response: `{ "data": { "controlPanel": { "layouts": [...] } } }` (`ControlpanelJSONManager.java:1423-1450`). Language comes from the header, so names are localised.

A second variant exists: `HTTPApi.downOneEarphoneNew` posts the same form to `https://appcontent.qcy.com/product/findControlPanels` (`utils/HTTPApi.java:853-857`).

Product list: `POST https://api.watch.qcy.com/product/findProductList`, empty JSON body (`WatchHttpAPI.java:537`). Top-level keys used: `earphones`, `speaker`, `accessory`, `wactchInfos`. Entries have `vendorID`, `flageID`, `title`, `step`, images.

### 7.2 Lookup order [O]

`requestNewPanelJSON2` (lines 1382-1450):

1. Cached file `files/json/earphone_<...>_<lang>.json`, keyed on `name_modelId`.
2. `localJsonMap` by model. Empty in the jadx output; the anonymous initialiser may not have decompiled. [U]
3. For JL devices, bundled `res/raw/controlpan_jl.json`.
4. Then the network, replacing the panel when changed.

**No bundled data covers 0x8072.** `res/raw/qcy_earphone.json` has 33 products, none matching 32882 or "Buds ANC". `x/assets` has no panel JSON.

Bundled `controlpan_jl.json` is a minimal fallback only: double/triple tap, 10-band EQ, reset, clear pairing.

### 7.3 Schema [O]

Top level: `{ "layouts": [ layout... ] }`, dispatched on `layout.type` (lines ~280-415):

| Layout type | Feature | Key fields |
|---|---|---|
| 1 | Old key config | `left/right.{single,double,three,..}_click.{name,music,list[{name,cmd}],character}` |
| 2 | EQ | `name, maxdb, mindb, basedb, rebootTip, count, freq, q, iitType, soundDB, individuation_eq, sys_eq[{id,name,eqs,img,checkimg,mastergain,volumelevel}], aux_eq` |
| 3 | Find earbuds | `name, info` |
| 4 | Settings list | `items[]`, table below |
| 6 | ANC modes | `name, alertMSG, modes[]` |
| 7 | ANC levels | `name, alertMSG, modes[]` |
| 8 | Balance | `name` |
| 9 | ANC scenes | `name, levelNames, isNoShow, alertMSG, toastMsg, toastTip, toastTip2, modes[{name,img,imgcheck,startcmdid,endcmdid,defaultcmd,voicecmdid,viewtype,describe,progress,items[],touchDisable,valueDescribes,envAdaptation,envName,hidePop,noSpaceTip,ancInvert}]` |
| 10 | Key config | `music.{name,event[{name,left{default,defaultFun,eventID,list[{name,cmd}]},right{...}}]}, sdMode, touchCheck{cmdID,name,info,funcIDs,touchTip}` |
| 11 | ANC percent | `name, modes[{name,img,imgcheck,describe,ancindex,progress}]` |
| 12 | ANC scene percent | As 9 |
| 14 | T-key config | Stored whole |
| 20 | Volume | Flag |
| 21 | Voice type | Stored whole |
| 23 | Game EQ | `sys_eq[]` |
| 101 | More: pair name | |
| 102 | Power manager | `name` |
| 103 | Tone volume | `cmdid, itemName{value:name}` |
| 104 | Wear | `cmdid, subItem[{name,cid}], subTitle, valueTitle, msg, ancMsg, sensitivity{name,cmdID,items[{name,cid}]}` |
| 105 | LED | `effects[{effectIndex,title}]`; reads 53, 54 |
| 106 | Local music | |
| 108 | White noise | |
| 109 | Alarm | No JL write path |
| 110 | Unknown activity | Starts with `deviceMac` |
| 111 | Music mode selector | `cmdid` |
| 112 | Game config | `cmdid` |
| 113 | Dual device | `cmdid` |
| 114 | Head gestures | `cmdid, actions[{keyID,keyName,keyImg,icon,events[{eventID,name,showTitle,helpTip,defaultFun,list[{name,cmd}]}]}]` |
| 115 | AI ANC | `cmdid, name, desc, actionList[{cmd,name}], sceneList[{cmd,name}], configs[{modelID,levelID,sceneID,minLevel,maxLevel,...}]` |
| 116 | Spatial audio | `cmdid, subItem[{index,name,describe,img,imgcheck,previewImg,mp3Url}]` |
| 117 | AI pick | `cmdid, subItem[{index,name}]` |
| 118 | Hearing health | `cmdid, subItem[{index,name}]` |
| 1000 | Generic list | `cmdid, subItem[{key,name}], icon` |
| 1001 | Generic hex list | `cmdid, itemKey[], itemName[]` |

Most other values add `cmdid` to the read-on-connect list `readCmdIndexList`. Layout 9 adds 23, and 50 if `envAdaptation` is present.

Type 4 `items[]` by `type`:

| Item type | UI |
|---|---|
| 1 | Firmware row; `manufacturers` = OTA type |
| 100 | Button with `cmd`, `character`, `msg`, `jump`. Cmd 01 reset, 02 clear pairing |
| 200-299 | Switch: `cmdid`, `sub_items[{boolVal,cmd}]`. 201 in-ear (cmdid 6), 202 monitor (10), 203 sleep/game (16 by default; samples set 9), 204 sleep on JL, 206 game on JL |
| 300-399 | Info. 301 fit test, 302 balance |

JL switch dispatch: 201, 204, 206 go to fixed JL methods; everything else sends `sub_items[].cmd` as the 0xFF payload (`SingleSwitchItemView.java:140-169`).

### 7.4 Best guess for 0x8072 [I]

Nothing below is observed for this device. Only the panel can confirm it.

Likely, from the name and `checkCanNotify`: battery, version, ANC (layout 9 with composite IDs), balance or not, EQ (legacy or parametric), key functions (layout 10), in-ear, game mode, auto-off, pair name, reset, fit test, dual device.

Possible: tone volume, sensitivity, spatial audio, head gestures, AI ANC, hearing health. Implement these behind panel flags.

Unlikely or unavailable: LED, local music, alarm, white noise.

Recommendation: fetch the panel once, commit a copy of it as a fixture, and drive the UI from a static table. A missing feature should fail softly: status 2, or no reply within 2 s.

## 8. Firmware OTA

### 8.1 Firmware lookup [O]

```
POST https://appcontent.qcy.com/earphoneoOta/findEarphoneoOta
Content-Type: application/json; charset=utf-8

{"firmwareVersion":"2.0.5","modelId":32882}
```

`utils/HTTPApi.java:860-873`. Response `data`: `currentVersion`, `remarks`, `firmwareUrl`, `promptMessage`, `promptImg` (`ota/OTAActivity.java:566-567, 795-812`). Version `< 0.0.0.1` skips the check. The file is downloaded then passed to the SDK by path. The container format is not inspected by the app; `parse_fw_info` and `filterFile` have no caller in the OTA flow.

Status upload (`public/forcedFirmwareUpgrade`) is optional.

### 8.2 Path selection [O]

The panel's firmware item `manufacturers` selects a presenter (`ota/OTAActivity.java:245-295`):

| Value | Presenter | Transport | Auth |
|---|---|---|---|
| 2 | `JLOTAPresenter` | SPP, falls back to BLE A002 | No |
| 9 | `JLSDKCommonPresenter` | BLE **AE00/AE01/AE02** | **Yes** |
| 12 | `JLBLEOTAPresenter` | BLE A002 | No |

Value for this device is [U] until the panel is fetched. All other values are non-JL.

Type 2 flow (`JLOTAPresenter.java`): find the bonded connected classic device, open RFCOMM on SPP UUID, send `0x0B [01]` on BLE (`changeSPP`), and after status 0 run the protocol below over SPP. On SPP failure, or a bad status, switch to BLE. On completion or error send `0x0B [00, reconnect]` over SPP, or just disconnect BLE.

During OTA pause all other traffic (`isOTAing`).

BLE chunking: A002 writes frames split to `mtu-3`, each after the previous completes (`OTAManager.java`). AE00 limits chunks to 253 (`JLSDKOTAManager.java:312-318`). Config: timeout 2000 ms, 3 resends; MTU values 20 (A002), 256 (AE00), 512 (SPP).

### 8.3 Protocol [O]

Same framing. `jl_bt_ota/impl/BluetoothOTAManager.java`, `tool/RcspOTA.java`, `model/cmdHandler/OtaCmdHandler.java`.

| Op | Dir | Params | Reply |
|---|---|---|---|
| 0x03 | app to dev | Mask, platform | Attr list, needs attr 8 |
| 0xE1 | app to dev | None | `offset(4 BE) len(2 BE)` |
| 0xE2 | app to dev | File bytes at offset,len | `[flag]`, 0 OK |
| 0xE3 | app to dev | None | `[flag]`, 0 OK |
| 0xE4 | dev to app | None | `[result]`, 1 if not in OTA, else 0 |
| 0xE5 | dev to app | `offset(4 BE) len(2 BE)` | Status 0 + file bytes |
| 0xE6 | app to dev | None | `[result]` |
| 0xE7 | app to dev | `[0]` reboot | |
| 0xE8 | dev to app | `size(4 BE) [progress(4 BE)]` | Status 0, no data |
| 0x0B | app to dev | `[way][reconnect]` | `[flag]` |

Note: 0xE5/0xE8/0xE4 are device commands that **must** be answered, unlike control traffic. Response format: `flag 00`, status, same sn, data.

E2 flag errors: 1 low battery, 2 file info error, 3 same version, 4 TWS not connected, 5 not in box, 6 in progress, 7 dual connection.

Sequence:

1. GetTargetInfo.
2. E1. If offset and len are both 0, E2 param is `[priority]` (0 BLE, 1 SPP). Otherwise read the file block and send it.
3. E2 must return 0.
4. Branch on bank layout (`e()`, line 1091):
   - **Dual bank** (attr 8 first byte 1): E3, then serve E5.
   - Need boot loader: serve E5 directly.
   - Mandatory upgrade flag: E3.
   - **Single bank**: go to reconnect step `k()`. Send `0x0B [way, 1]`, wait up to 6 s, device reboots into loader, reconnect, then GetTargetInfo reports mandatory flag and flow continues at E3. [I] This resume path is inferred from `g()` and `k()`; the reconnect internals were not fully traced.
5. Serve E5 until a request has offset 0 and len 0. Answer it status 0, no data.
6. E6. Result 0: done, send E7, disconnect. 128: boot loader stage finished, go back to E3 (dual) or reconnect (single). Others: 1 check error, 2 fail, 3 key mismatch, 4 file error, 5 type error, 6 length error, 7 flash read, 8 timeout.

Way selection: `singleBackupOtaWay` 1 BLE, 2 SPP; else SDK type >= 2 uses BLE; else priority. Reconnect address = attr 17 (BLE) or attr 2 (EDR) if valid and different, else the current one.

Reconnect after single-bank is where a DFU advert (section 1.3) may appear. The vendor's handling is not fully traceable, and brick risk is highest here. [U] Treat OTA as a later milestone, and test on the second unit first. OTA aborted on the vendor side also sends `0x0B`.

`libjl_ota_auth.so` is needed only for auth (same algorithm as section 4). No native dependency for a TypeScript implementation.

## 9. libnative-peq and audio helpers

**Not needed.** [O] `libnative-peq.so` is `com/airoha/libNativePeq/NativePeq`, the Airoha PEQ path. It is not used for JieLi.

`Filter`/`FrequencyResponse` (`com/qcymall/utils/equtils`) are plain Java and only serve the master gain estimate and the curve display. Filter is RBJ peaking: `w = 2*pi*f/fs`, `alpha = sin(w)/(2Q)`, `A = 10^(dB/40)`, `b = [1+alpha*A, -2cos(w), 1-alpha*A]`, `a = [1+alpha/A, -2cos(w), 1-alpha/A]`.

`libjl_enc.so` (`HashDecryption`) is used by `bluetooth_connect/util/ParseDataUtil` for encrypted JL standard adverts. Not used by the 0x521C path. Not disassembled.

## 10. Open questions

Highest risk first.

1. **[U] Does firmware V2.0.5 accept control without auth?** Vendor code implies yes. First test: send GetTargetInfo and check for a reply.
2. **[U] Does the A002 service exist on this device?** The code assumes it unconditionally. Enumerate services first. If only AE00 is present, the vendor control path could not work either, so revisit this spec.
3. **[U] Panel contents for 0x8072**: decides EQ type, ANC IDs, OTA type, feature set, and whether `sub_items[].cmd` includes `FF` wrappers.
4. **[U] ANC mode 2 meaning and sub/value ranges.** Mapping is [I]. Log `17` replies while pressing the earbud button to confirm.
5. **[U] Attr 11 versus 0x17** on this model.
6. **[U] Long GATT writes for frames larger than MTU-3.**
7. **[U] Filter `type` values** in 7-byte EQ bands.
8. **[U] Unparsed advert bytes** 2, 4, 8-10, 17, and BLE address stability.
9. **[U] Whether device commands with bit 6 set expect an ack** on the control path.
10. **[U] Phone status codes** beyond the UI behaviours in 5.9.
11. **[U] Voice language** on JL; appears unsupported.
12. **[U] Single-bank recovery**, and whether this device is single or dual bank (attr 8).
13. **[I] jadx limits**: `localJsonMap` content may be missing. `QCM:451` and `JLD:615, 670` carry only code-duplication warnings, and no affected logic changes the formats above. Not every one of the 115 failed methods was individually reviewed; those seen in scope were SDK type-inference warnings in `BtRcspOpImpl` and `BluetoothOTAManager` with intact bodies.

Verification status: the E1 implementation is confirmed against shipped code. Frame formats are read from the code, and worked examples were checked by hand. **Nothing has been exercised on hardware.**

## Verified on real hardware (wire log 2026-11-02, firmware 2.0.5)

- Control path: service A002, write 00000001 [writeNoRsp], notify 00000002. No auth. GetTargetInfo answers first time.
- JL SDK name in target info: `jl_sdk_ac697_publish` (AC697 chip). BLE address 84:AC:60:C8:EF:9D, classic 84:AC:60:DA:8D:2C.
- QCY sets ARE answered: `00 FF 00 02 00 <sn>` within ~100 ms, and ANC also echoes `80 FF .. 17 03 ..`. ANC replies take ~600 ms when changing mode.
- 0x2F battery: `03 L R case`, sample `03 64 64 00`. The buds also push it (`80 FF .. 2F ..`).
- Custom EQ 0x22 with 10 bands (`22 49 80 ...`) and 8-band presets accepted.
- 0x19 find: target attr 19 = `06 00` (flag set). `01 01 00 3C 00 01` answered with empty status-0 reply. After exactly about 60 s the device sends `80 19 .. 00 00 00 00`, so the firmware's ring timer runs. Stop also gets the same notice then a reply. The owner reported no audible sound, reason unknown.
- 0x20 (MultiEq) read: no reply, removed from refresh. 0x4D (PhoneInfo) read: no reply, so paired phones are unavailable on this firmware.
- 0x19 QCY tone read: `4A 4C 30 30` (JL00, English). Write not seen in this log yet.
- Device command `C0 C4 .. 09 04`: opcode 0xC4 `AdvDeviceRequest`, sn 9, op 4 (`ADV_REQUEST_OP_SYNC_DEVICE_INFO`, op 3 is reconnect), seen 6 s before the link dropped, likely the buds going into the case. The vendor ignores ops above 2. Now acked, firmware reaction not yet seen, see `docs/work/audit-devices.md`.
- Sys info `80 09 .. 00 02 07 0x` toggles every few seconds in some periods: meaning unknown, ignored.

STATUS: COMPLETE
