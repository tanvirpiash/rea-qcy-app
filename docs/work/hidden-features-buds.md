# Hidden buds features (QCY Buds ANC, 0x8072, firmware 2.0.5)

Research only, 2026-11-04. Nothing here is implemented or built. Sources: wire logs in `debug-log/` (three sessions, about 20,000 buds frames), the JL SDK in `.re-work/src/sources/com/jieli/`, the vendor app in `.re-work/src/sources/com/qcymall/`, `docs/re/buds-protocol.md`, and the real panel `docs/re/captured/panel-32882.json`. Line refs are relative to `.re-work/src/sources/` unless they start with `app/`, `docs/` or `debug-log/`.

Excluded, as the owner decided: OTA, location for find, tone/language switch, AI ANC, Discover. Already in the app and working: find by sound (0x19, per-bud), live environmental adaptation level (0x32 pushes), ANC, EQ, the rest of panel 32882.

## Summary

| # | Feature | User value | Confidence firmware supports it | Risk | In app? |
|---|---|---|---|---|---|
| 1 | Long-press key customisation (L/R) | Remap the long press. Today it is fixed: left = gaming mode, right = ANC switch | **High**: the firmware's own key table returns events 9 and 10 | Low (reversible write, same 0x2B command already used) | No: the protocol knows events 9/10, the UI shows only the panel's rows 1..6 |
| 2 | Quad-tap key customisation (L/R) | One more gesture to assign | **Medium-high**: events 7 and 8 are in the key table (value 0) | Low | No |
| 3 | JL ADV info read (in-ear setting, key table, work mode, batteries with charge bits) on the buds' own "sync device info" request | Lets the app react to whatever the buds flag as changed. The buds sent this request 64 times; we only ack it | **Medium**: op 0xC4/4 is a firmware request to re-read 0xC1. 0xC1 itself has never been sent | None (read) | Partly: `readInEar()` exists, nothing calls it; no handling of request op 4 |
| 4 | In-ear (wear) detection on/off | Auto pause and resume when a bud comes out | **Low-medium**, unverified hardware sensor. Vendor writes it via ADV attr 8 even on new JL devices; panel has no row | Low (ADV write, reversible) | Protocol only (`setInEar`/`readInEar`), no UI |
| 5 | Call-mode key table (events 0x41..0x4A) | Separate touch actions during calls | **Low**: the table exists in firmware, meaning of the 0x80 value unknown | Medium (write semantics unknown) | No |
| 6 | Transparency strength | Transparency level slider instead of one fixed level | **Low-medium**: Transparency is `03 01 04`, value 4 looks like a level; no lower values seen | Low (ANC write, reversible) | No |
| 7 | Call status from the buds (public sys-info attr 15) | e.g. a "In a call" chip on the buds card, hold ANC changes during a call | **High** it is pushed (24 frames) | None (already received) | Received and ignored |
| 8 | JL public sys info read (op 0x07 function 0xFF) | Device volume and other public attrs, if any | **Low**: function mask says BT only | None (read) | No |
| 9 | Extra device facts on the Device screen (chip, BLE MAC, dual-bank, protocol) | Nerd info, zero cost | **Certain**: all in the GetTargetInfo reply we already parse | None | Parsed (`jl.ts` `TargetInfo`), not shown |
| 10 | Unused QCY ids (wear config, LED, spatial, head gestures, hearing health, fit test, AEQ, game config, music/focus mode, take photo) | Whatever answers | **Low**: none are in the panel, the target info gives no hint, and 0x20/0x4D/0x54-0x56 stayed silent | None for `FE 01 id` reads | No |

Best candidates: 1, 2, 3 (as a probe that may unlock 4), then 9 and 7 as free polish.

## Backbone: GetTargetInfo decoded with the JL parser

Reply seen on every connect (`debug-log/qcy-wire-2026-11-04T05-03-56-394Z.log.txt:873`, identical in all logs except the EDR status byte):

```
FE DC BA 00 03 00 7C 00 00 | 02 00 20 | 05 01 00 00 00 01 | 09 02 84 AC 60 DA 8D 2C 8E 01 |
07 04 00 00 00 01 00 00 | 03 05 20 05 | 02 06 0A | 03 07 1B 34 | 04 08 01 00 01 | 04 09 00 00 00 |
05 0A 1C 52 80 72 | 11 0B "hE9yfseX6UdK7rFh" | 15 0C "jl_sdk_ac697_publish" | 05 0D 01 10 02 1C |
08 11 00 84 AC 60 C8 EF 9D | 02 12 00 | 03 13 06 00 | 05 15 00 00 00 00
```

Layout `[len][type][len-1 bytes]`, parsed by `com/jieli/jl_rcsp/tool/datahandles/ParseHelper.java:428-662`. Attribute names from `com/jieli/jl_rcsp/constant/AttrAndFunCode.java:24-47`.

| Attr | Bytes | Decoded | Meaning for us |
|---|---|---|---|
| 0 protocol | `20` | V_2.0 | |
| 1 power-up sys info | `00 00 00 01` | quantity 0, volume 0, maxVol 0, volume sync = 1 | Device volume follows the phone (AVRCP absolute volume). Nothing to add |
| 2 EDR | `84 AC 60 DA 8D 2C 8E 01` | classic MAC 84:AC:60:DA:8D:2C, profile 0x8E, status 1 (0 on some connects) | Classic link state |
| 4 function info | `00 00 00 01 00 00` | function mask 0x00000001 = BT only, current function 0, no USB/SD/offline | **No music player, no RTC (alarm), no FM, no AUX, no light (LED via JL)** |
| 5 firmware | `20 05` | V_2.0.0.5 | Matches 0x30 |
| 6 SDK type | `0A` | 10 = `JL_CHIP_FLAG_MANIFEST_EARPHONE` (`constant/JLChipFlag.java`) | Newer JL earphone SDK |
| 7 uboot | `1B 34` | uboot 1.11.3.4 | |
| 8 backup | `01 00 01` | dual bank yes, no bootloader needed, single-backup way 1 | OTA only, excluded |
| 9 OTA flags | `00 00 00` | no mandatory upgrade, no request, expand mode 0 | |
| 10 vid/pid | `1C 52 80 72` | uid 0x1C52 (QCY 0x521C byte-swapped), pid 0x8072 | |
| 11 auth key, 12 project | strings | project `jl_sdk_ac697_publish` | Chip AC697N |
| 13 MTU | `01 10 02 1C` | receive 272, communication 540 | |
| 17 BLE | `00 84 AC 60 C8 EF 9D` | not BLE-only, BLE MAC 84:AC:60:C8:EF:9D | |
| 18 peripherals | `00` | no emitter | |
| 19 expand function | `06 00` | see below | |
| 21 file transfer | `00 00 00 00` | no CRC16 package, no file-by-name, no contacts | No file features |

Attr 19, `com/jieli/jl_rcsp/model/response/ExpandFunc.java:68-90`:

| Bit | Flag | Value |
|---|---|---|
| byte0 b0 | MD5 | 0 |
| byte0 b1 | **game mode** | **1** (in app, QCY 0x09) |
| byte0 b2 | **search device** | **1** (in app, op 0x19) |
| byte0 b3 | sound card | 0 |
| byte0 b4 | ban EQ | 0 (EQ allowed) |
| byte0 b5 | external flash transfer | 0 |
| byte0 b6 | JL-native ANC (voice modes, sys-info attrs 13/14) | 0: ANC is QCY 0x17 only |
| byte0 b7 | read error msg | 0 |
| byte1 b0 | hearing assist | 0 |
| byte1 b1 | JL adaptive ANC | 0 (Adaptive scene is QCY 0x17 `01 05 00`) |
| byte1 b2 | device configure (op 0xD9) | 0 |

Conclusion: the JL-native feature flags offer nothing beyond what the app already uses. No sound card, no hearing assist, no JL ANC, no file system, no alarm, no LED, no local music. Hidden features therefore have to come from the QCY 0xFF layer, the ADV layer (0xC0/0xC1, not covered by target-info flags), and data the buds already push.

## 1. Long-press key customisation

**What:** let the owner pick the function for left and right long press, from the same list as taps (play/pause, previous, next, assistant, volume up/down, gaming, ANC switch, none).

**Evidence:**
- Key read on every connect, `debug-log/qcy-wire-2026-11-04T05-03-56-394Z.log.txt:883`:
  `FF 00 2C 00 04 2B 28 | 01 00 02 00 03 00 04 00 05 00 06 00 07 00 08 00 09 07 0A 0B | 41 80 42 80 43 80 44 80 45 80 46 80 47 80 48 80 49 80 4A 0B`
  20 `[event][function]` pairs. Event 9 (left long) = 7 gaming, event 10 (right long) = 0x0B ANC switching. These are live, non-zero assignments, so the firmware does handle long-press events through this table.
- The panel schema supports `long_press` on each side (`com/qcymall/earphonesetup/manager/controlpan/ControlpanelJSONManager.java:1255-1257, 1341-1343`, eventIDs 9/10 per `docs/re/ui-inventory.md` 2.2). `panel-32882.json` lists only `single_click`, `double_click`, `three_click`, so the vendor never shows it.
- Vendor writes events with `2B 02 event fn` for any event (`com/qcymall/earphonesetup/manager/JLDeviceImpl.java:489-503`, `setBtnClickFunction`).

**Wire:** `FE DC BA C0 FF 00 05 SN 2B 02 09 FN EF` (left), `... 2B 02 0A FN EF` (right). Read back with `FE 01 2B`.

**Risk:** low, reversible. Restore = `2B 02 09 07` and `2B 02 0A 0B`. Caveats: the firmware may reserve a very long hold (power off, pairing) separately, which is normal for JL and unaffected. Whether every function value is valid for long press is unverified; a refused value would show up as the read-back not changing.

**In app:** `KEY_EVENT.leftLong/rightLong` exist in `app/src/protocols/buds/constants.ts`, `encodeKeyFunction` takes any event, `decodeKeyFunctions` already stores events 9/10. `BudsTouchScreen` builds rows only from the panel. Adding two rows with the panel's function list is all it needs. Note that today the app silently leaves long press as gaming / ANC, which the owner may not even know.

**Confidence:** high that the setting is read and acted on. Write acceptance is unverified until tried.

## 2. Quad-tap customisation

**What:** a fourth gesture (four taps) per bud.

**Evidence:** events 7 and 8 are in the same key-table reply with function 0. Spec 5.9 lists 7/8 as quad. No panel field exists for quad in the type 1 schema (only single/double/three/long), so even QCY's panels can't expose it; layout 10/14 (`eventID` lists) could.

**Wire:** `2B 02 07 FN` / `2B 02 08 FN`.

**Risk:** low. Confidence: medium-high that the slot exists; whether the touch firmware actually detects four taps is unverified (the slot may be a generic SDK table). Easy to test: assign volume up to quad, tap four times.

**Side note on 1..6 = 0:** single/double/triple are all 0 although the panel's defaults say double = play/pause and triple = assistant. No 0x2B write appears in any log. Either the owner set them in the vendor app earlier, or 0 means "firmware default" on this device rather than "none". Worth one check: does a double tap play/pause right now? If yes, 0 = default, and the UI should show "Default" rather than "Not work" for 0.

## 3. ADV info read on the buds' "sync device info" request

**What:** the buds keep asking the app to re-read their ADV settings. Answer by reading them, then surface whatever is there (in-ear setting, key table, batteries with charge bits, work mode).

**Evidence:**
- 64 device commands `FE DC BA C0 C4 00 02 SN 04 EF` across the logs, plus 9 with op 2 (time sync). Op 4 = `RcspConstant.ADV_REQUEST_OP_SYNC_DEVICE_INFO` (`com/jieli/jl_rcsp/constant/RcspConstant.java:11`). They arrive at odd moments, often next to battery or env-adaptation pushes (e.g. 11-04 log 14:40:46, 03:56:19).
- Vendor ignores ops above 2 (`com/jieli/jl_bt_rcsp/impl/BtRcspOpImpl.java:478-490`: op 0 re-reads ADV with mask -1, 1 reboot, 2 time).
- `app/src/protocols/buds/client.ts:756-765` acks and only handles `syncTime`.
- 0xC0 (SetAdvInfo, attr 7 time) is answered `00 C0 00 03 00 SN 00` on every connect, so the ADV command set is alive on this firmware. 0xC1 has never been sent.
- Vendor legacy path reads everything with mask -1 and maps key, in-ear, sleep, work mode, name, noise mode (`JLDeviceImpl.java:1131-1190`). The `jl_bt_rcsp` parser knows attrs 0..12 (`com/jieli/jl_bt_rcsp/tool/ParseHelper.java`, cases 0..12).

**Wire (probe first, read only):** `FE DC BA C0 C1 00 05 SN FF FF FF FF EF` (all attrs). Smaller: in-ear only `FE DC BA C0 C1 00 05 SN 00 00 01 00 EF`. Reply `00 C1 LL 00 SN {len attr value}*`.

**Risk:** none, it is a read. Confidence that it answers: medium. Value depends on the reply, which decides features 4 and maybe a case battery (attr 0 byte 2; note 0x2F and the advert always report case 0, so the case is probably not smart).

**In app:** `advReadParams`, `parseLtvs` and `readInEar()` exist in `client.ts:1334`. Missing: handling op 4 and a full-mask read.

## 4. In-ear (wear) detection switch

**What:** toggle auto pause on removal.

**Evidence:**
- Vendor writes in-ear through ADV attr 8 even for new JL devices (`JLDeviceImpl.java:715-727`, called from `QCYConnectManager.java:1344, 2232`; panel switch type 201). Spec 5.3: on `02 08 01`, off `02 08 02`, read mask 0x0100.
- No panel row for 32882, and nothing in the logs proves a wear sensor. Weak hint: the spec notes ID3 play status (`80 09 .. 00 02 07 0x`) toggling every few seconds in some periods; that fits auto pause as well as plain pausing.
- Product spec for this model is not in the repo: whether QCY Buds ANC has wear sensors is unverified.

**Wire:** read `C1` mask `00 00 01 00`; set `FE DC BA C0 C0 00 04 SN 02 08 01|02 EF`.

**Risk:** low. Reply byte 0 = 0 ok. If the read returns no attr 8, drop the idea.

**Confidence:** low-medium. Only build after probe 3 returns attr 8.

## 5. Call-mode key table (events 0x41..0x4A)

**What:** touch actions that apply during calls (the panel's own `info` text promises "Call mode: custom touch function for calling", and `double_click.voice` = "Answer/end call", but no call-mode rows exist).

**Evidence:** the key read returns ten more pairs `41..4A`, mirroring 1..10 with 0x40 added. Values are 0x80 except 0x4A = 0x0B. The A001 path uses events 21..30 for calls (`QCYHeadsetClient.java:105-114`); this firmware's table uses another offset. 0x80 is not in any function list: it may mean "fixed call behaviour" or "follow the music setting".

**Wire:** `2B 02 41 FN` etc. Read is the existing `FE 01 2B`.

**Risk:** medium: the meaning of 0x80 and which functions are legal in a call are unknown, and getting it wrong could break answer/hang-up by touch until restored (`2B 02 4x 80`). Reset to default (0x01) would also restore.

**Confidence:** low for a usable feature. Mention to the owner, don't build first.

## 6. Transparency strength

**What:** transparency level instead of one fixed setting.

**Evidence:** panel Transparency = 196868 = `03 01 04` (mode 3, sub 1, value 4). Button pushes show `80 FF .. 17 03 03 01 04` (5 times). In ANC, `value` is the level inside a scene (0..2). A value of 4 suggests a scale for transparency too; the vendor also knows a voice pass-through variant `(3, 2, x)` (`docs/re/buds-protocol.md` 5.6). No other transparency value has been seen.

**Wire:** `FE DC BA C0 FF 00 06 SN 17 03 03 01 VV EF`, VV 0..4; voice variant `17 03 03 02 00`. Read back with `FE 01 17`.

**Risk:** low, ANC sets are routine and reversible. Confidence: low-medium. Test by ear: set value 0, then 4, and listen. If the read-back returns the written value and the sound changes, it is real.

## 7. Call status pushes

**What:** the buds tell us when a call starts and ends. Possible uses: "In a call" on the buds card; skip ANC or EQ writes during a call; nothing else needed.

**Evidence:** 24 frames `80 09 00 05 SN FF 02 0F 0|1` (function 0xFF = public, attr 15 = `SYS_INFO_ATTR_PHONE_STATUS`, `AttrAndFunCode.java:151`; parsed at `com/jieli/jl_rcsp/tool/RcspDataHandler.java:444-448`; 1 = `DEVICE_PHONE_STATUS_CALLING`, `constant/WatchConstant.java:8`). Each comes with ID3 play status 0 and a `80 19 .. 00 00 00 00` find-device stop: the firmware stops any ringing and pauses for the call. This also explains the "unknown find device notices" in `docs/work/wire-log-2026-11-03.md`.

**Risk:** none. Confidence: high that the data is real. User value: low (the phone already knows), so it is polish at most.

**In app:** `parseSysInfoUpdate` emits it as a `sysInfo` device event, nothing reads it. Also stop logging the paired find notice as unexplained.

## 8. JL public sys info read

**Wire:** `FE DC BA C0 07 00 06 SN FF FF FF FF FF EF` (function 0xFF, all attrs). Read only.

Expected: volume (attr 1), maybe EQ (4), call status (15). Function mask says BT only and attr 19 rules out JL ANC/sound card, so little is expected. Low value, but it costs one frame and would close the question.

## 9. Device screen facts

`BudsDeviceScreen.tsx` shows product ID, model, classic MAC, firmware. GetTargetInfo already gives: BLE MAC 84:AC:60:C8:EF:9D, chip AC697N (`jl_sdk_ac697_publish`), JL protocol V2.0, SDK type "manifest earphone", dual-bank firmware, uboot 1.11.3.4, MTU 540. Zero risk; optional "Technical details" section.

## 10. QCY ids never tried

None of these are in panel 32882 or flagged anywhere for this firmware. The pattern so far: unknown QCY ids get **no reply at all** (0x20, 0x4D, 0x54-0x56), not status 2. So a probe needs a short timeout and no resends.

| Id | Feature | Read probe |
|---|---|---|
| 0x06 | in-ear state (panel `cmdid` for type 201) | `FE 01 06` |
| 0x08 | "VOICE" `08 03 L R 00` (per-bud volume?) | `FE 01 08` |
| 0x11 | fit test | read is harmless; start is a write (`11 03 01 01 01`) |
| 0x12 / 0x35 / 0x36 | LED mode / switch / effect | function mask has no light; expect silence |
| 0x1E | take photo (shutter key) | `FE 01 1E` |
| 0x27 | AEQ | `FE 01 27` |
| 0x2C / 0x48 | wear config / in-ear sensitivity | `FE 01 2C`, `FE 01 48` |
| 0x2D / 0x5B | spatial audio | `FE 01 2D`, `FE 01 5B` |
| 0x2E / 0x39 | music mode / focus mode | `FE 01 2E`, `FE 01 39` |
| 0x34 | TWS enable | `FE 01 34` |
| 0x4A | game config `4A 02 on tipTone` | `FE 01 4A` |
| 0x50 / 0x51 | head gestures | expect silence (no sensor in AC697N buds of this class) |
| 0x58 | hearing health | `FE 01 58` |

Frame: `FE DC BA C0 FF 00 04 SN FE 01 ID EF`. Reads change nothing. Do not probe 0x01-0x03 (resets) or anything near OTA (0xE1-0xE8).

Also noted, not recommended: JL double-connection query (op 0x31, `com/jieli/jl_rcsp/model/command/double_connect/QueryPhoneBtInfoCmd.java`). It could replace the silent QCY 0x4D for the paired-phone list, but nothing advertises it, and its parameter carries the phone's address and a bind flag, so even the "query" is not clearly side-effect free. Low confidence.

## Suggested probe (one debug action, read only)

Run once with buds connected and the wire log on:

1. `FE DC BA C0 C1 00 05 SN FF FF FF FF EF`: ADV info, all attrs (findings 3, 4).
2. `FE DC BA C0 07 00 06 SN FF FF FF FF FF EF`: public sys info (finding 8).
3. `FE DC BA C0 FF 00 04 SN FE 01 ID EF` for each id in the table in section 10, 1.5 s timeout, no resend.

Then, as small reversible writes: set long press left to volume up (`2B 02 09 05`), read back `FE 01 2B`, test, restore `2B 02 09 07`. Same for quad (`2B 02 07 05`, restore `2B 02 07 00`).
