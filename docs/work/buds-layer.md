# Buds protocol layer: working notes

Scope: `app/src/protocols/buds/`. Sources: `docs/re/buds-protocol.md`, the real panel capture `docs/re/captured/panel-32882.json`, vendor code in `.re-work/src/sources/`. Nothing here has run on hardware.

Status: DONE, pending a first hardware run. `bun test src/protocols/buds` 246 pass. typecheck and lint are clean for this folder.

## Panel questions resolved

Resolved by reading the capture against vendor code. Citations are relative to `com/qcymall/earphonesetup/` unless noted.

**EQ format.** Parametric, 7-byte bands, cmd 0x22. The panel has non-empty `freq` and `q`, so `SysEQSeted.isSupportMultiEQ` is true, and non-empty `iitType` selects `setEQWtihQFG2` (`QCM:580-584`). Legacy EQ (op 07/08) is not used on this device; its builders exist only as spec vectors.

- Preset: `22 LL id mg(LE) {f g q type}*`. `id` 1..6, band counts vary (6 to 8), `mastergain` -6 becomes -600, `type` 2 from the preset's `iitType`.
- Custom: same cmd, 10 bands at the panel's `freq`/`q`, saveIndex 255 if no EQ was ever sent, else 128 (`QCM:518-521`).
- Custom band type is **255, not the panel's 2**: `QCM:495` tests `getEqType().size() <= iMin` and both are 10, so the vendor always takes the 255 branch. Looks like a vendor bug, but it is what goes on the air, so we copy it. The preset path (`QCM:486`) uses `size() <= i5` and does send 2.
- `mindb: 8` is a magnitude. `CustomEQLayout:233-235` clamps to `±maxdb`, so the range is -8..+8.
- Custom master gain: exact port of `getMaxGain` (`QCM:387-421`), replacing the spec's simplification. Base gain is the last preset's master gain (-6 after a preset), default -10.

**ANC cmd IDs.** Layout 9, composite `(mode<<16)|(sub<<8)|value`:

| Row | startcmdid | Bytes (mode sub value) |
|---|---|---|
| Noise canceling parent | 65792..131071, default 65794 | default `01 01 02` |
| Adaptive | 66816 | `01 05 00` |
| Noisy | 65792..65794 | `01 01 00..02` |
| Commuting | 66048..66050 | `01 02 00..02` |
| Indoor | 66304..66306 | `01 03 00..02` |
| Anti-wind noise | 66560 | `01 04 00` |
| Transparency | 196868 | `03 01 04` |
| Normal | 131072 | `02 00 00` |

So mode 1 = ANC, 2 = off, 3 = transparency are now backed by the panel, not inferred (open question 4). Level inside a scene = `value`, set as `scene.start + level` (`AncSubItemPagerItemView:198`). The parent has viewtype 1 (scene pager), the others viewtype 3 (plain mode). Layouts 11 and 12 are absent, so ADV attr 11 is never used (open question 5). The direction of the level (is 2 stronger than 0?) is not stated anywhere.

**`setNoiseMode` `> 255` branch.** Every composite in the panel is above 255, so every row goes through `setANCSenseMode` = cmd 0x17. The `0x030100 -> (3,2,0)` send special case cannot fire from this panel because Transparency is 196868 (`03 01 04`). It stays implemented both ways. The receive side `(3,x=2,...) -> 196864` matches no panel range, so our resolver falls back to mode-byte matching and shows Transparency, where the vendor UI highlights nothing.

**Environmental adaptation.** The Noise canceling mode has `envAdaptation` (labels `"", Weak, Medium, Strong, ""`), so cmd 0x32 is live. Write `32 01 0|1` (`EQInfoFragment:810`), read value is an index into the labels, `> 0` means on (`EQInfoFragment:1580-1582`). Distinct from the Adaptive scene.

**OTA path.** `manufacturers: 2` selects `JLOTAPresenter`: SPP first, falling back to BLE A002, no auth. So E1 auth is not needed for OTA on this device either (only type 9 uses it). OTA remains unimplemented by instruction.

**`character` fields on JL.** None of them select a GATT characteristic. All control traffic goes through `FE DC BA` frames on A002/0001.

| character | Used by | JL meaning |
|---|---|---|
| 00000001..00000006 | keys | Only yields an event ID via `EarphoneKey.getEventIDFromUUIDV1`: 1 L1, 2 R1, 3 L2, 4 R2, 5 L3, 6 R3. Sent as `2B 02 event fn` |
| 0000000B | EQ | Ignored. `UUID_EQ` is only used on ZR devices (`QCM:639`) |
| 0000000A | reset rows | `QCM:1345-1369`: value 1 -> `01 00`, 2 -> `02 00`, 3 -> `03 00` over 0xFF |
| 00001001 | switches | Ignored on JL. 204/206 use fixed methods; others send `sub_items[].cmd` as the 0xFF payload (`SingleSwitchItemView:140-169`) |

**`sub_items` wrappers.** Sleeping and Gaming both carry `FF0310010x`, and Gaming's is a copy-paste of Sleeping's (id 0x10, not 0x09). Harmless: types 204/206 bypass `sub_items`. We use `10 01 1|2` and `09 01 1|2`. Dual Device (type 200) has clean `240101`/`240100` and those are sent verbatim.

**Key function 0x0B.** Spec says 11 = redial; the panel says "ANC switching". Capture wins. Function lists come from the panel. The panel has only single/double/triple rows (events 1..6). Quad, long and in-call events exist in the typed table per spec section 5.9 but have no panel row.

**Tone switch.** Removed from the app on 2026-11-02, owner decision: `QCY.VoiceName`, its read, write and decoder are gone. Notes kept for the wire facts. The spec called voice language unsupported because `setVoiceName` writes to A001. Layout 1001 takes a different path: `SubStringItemListActivity` -> `setBytesValue(cmdid, hex)` -> JL custom. So `19 04 4A 4C 30 30` ("JL00" English) and `19 04 4A 4C 30 31` ("JL01" Chinese) are encodable. `languages: "zh"` means the vendor only shows this row when the phone locale is Chinese (`ControlpanelJSONManager:451-456`). Read `FE 01 19`, compared to `itemKey`.

**Disconnect and power off.** Layout 1000, cmd 31 = 0x1F. `SubItemListActivity` sends the key as hex: `1F 02 05 00` = 5 minutes, `FF FF` = never. Reply is a 1 or 2 byte LE int.

**Beep volume.** Layout 103, cmd 29 = 0x1D, values 3/5/8 sent as `1D 02 v 00`.

**Timing power-off.** Layout 102, cmd 20 = 0x14, no option list in the panel, so the vendor activity's fixed 15/30/60/90 and custom 1..240 apply. Panel field `repeat: 65000` has no reader in the vendor code.

**Find headset.** No protocol command. The panel text promises sound, but `FindEarbudsItemView.lambda$initView$1` (the speaker button) is an empty method and the row only opens the map. Left out, see below.

**Dual device.** The switch is in the panel (cmd 36 = 0x24), but layout 113 (the only way to reach `PairPhoneConfigActivity`) is not. So 0x4D/0x4F are implemented from the spec but this firmware may not answer them.

**Read-on-connect list** derived from the panel, same order as the vendor: 23, 50, 29, 20, 31, 25, 16, 9, 36. Balance is read after.

## Done

- `advert.ts`: 0x521C parser, batteries, MACs, colour, 0x8072 check, ATOLJ DFU advert, vendor filter order.
- `rcsp.ts`: framing, `FrameParser` reassembly, `fragmentFrame`.
- `session.ts`: sn allocation, opcode + sn correlation, 2000 ms timeout, 3 resends, serialised writes.
- `qcy.ts`, `jl.ts`, `eq.ts`: typed encoders and decoders.
- `panel.ts`: typed panel model, ANC resolver, read list. `panel-32882.json` is a verbatim copy.
- `e1.ts`, `auth.ts`: E1 and the section 4.2 sequence. Run only on demand.
- `firmware.ts`: version compare, lookup request shape and response parser. The flash transfer throws.
- `client.ts`: `BudsClient`.
- `__tests__/`: every spec worked example, E1 vectors, real panel, fake-link connect + ANC + EQ, on-demand auth.

## Remaining

Nothing in code. The next step needs hardware, see "First hardware run".

## Deviations from the spec

- Auth on GetTargetInfo timeout is **off by default** (`authOnTimeout`). Section 4.1 says to try it once, but the task says no speculative auth and a timeout is not the device asking. Auth runs automatically only on an unsolicited challenge. If the first run times out on GetTargetInfo, retry with `authOnTimeout: true`.
- Master gain is the exact `getMaxGain` port, not the section 5.8 simplification.
- `setAnc*` waits out the 500 ms gap. The vendor drops the call instead.
- ANC notifications inside the 1000 ms echo window are ignored only when device-initiated. The vendor also drops read replies.
- Target-info attr 13 is stored but does not lower the parser limit of 530. Nothing we send approaches it.
- 2-second battery smoothing (`Devicebind.setLeftBattery`) is not here. It is UI state.
- Resets, pairing delete, power off now and the dual-device toggle use no resend and report `acknowledged: false` instead of failing when the link drops, since these commands drop it.

## Left out

Cannot be encoded from the sources:

- CORRECTED 2026-11-02: find device sound exists after all, in `com/jieli/jl_rcsp`, opcode 0x19, now implemented (`startFindDevice`, `stopFindDevice`). See `docs/work/screens-buds.md`. The vendor speaker button is still an empty method, so this is unverified on 0x8072.

By instruction:

- Firmware flash transfer: `startFirmwareUpdate()` always throws `FirmwareUpdateNotImplementedError`.

No panel row for this device, so not implemented (bytes exist in the spec if a later firmware adds them):

- AI ANC, head gestures, LED, spatial audio, AI pick, hearing health, wear config and sensitivity, fit test, game config (0x4A), focus mode, custom EQ test (0x45), AEQ, per-ear EQ (0x46/0x47), local music, alarm, ADV attr 11 noise mode.
- 0x44 max EQ count read: the vendor ignores the value on JL.

## Unverified constants

All marked `// UNVERIFIED:` in code.

| Where | What | Why |
|---|---|---|
| `constants.ts` `CHUNK_OVERSIZE_FRAMES` | Split frames over MTU-3 | Vendor relies on long writes; whether firmware accepts them is unknown. Only matters if MTU 512 is refused |
| `constants.ts` `ACK_DEVICE_COMMANDS` | Off | Vendor never acks device commands on control |
| `constants.ts` `TREAT_UNSOLICITED_CHALLENGE_AS_AUTH_DEMAND` | 17-byte `00 || R` before target info means auth | No capture shows this |
| `constants.ts` `CUSTOM_EQ_BAND_TYPE` | 255 | Vendor quirk, filter type meaning unknown |
| `constants.ts` `ANC_VOICE_PASSTHROUGH_COMPOSITE` | `0x030100` <-> `(3,2,x)` | Not reachable from this panel |
| `constants.ts` `KEY_EVENT` 7..10, 21..30 | Quad, long, in-call | No panel row |
| `constants.ts` `KEY_FUNCTION` 8..10 | Answer, reject, hold | No panel row |
| `constants.ts` `QCY.PhoneInfo`, `QCY.PhoneStatus` | Paired phone list | Layout 113 absent from the panel |
| `client.ts` `setInEar` | In-ear detection | No panel row |
| `panel.ts` `customEqBands` | Send all 10 bands | Vendor slider sends changed bands merged with a local history |

Not constants, but check on hardware:

- ANC level direction: is `value` 2 stronger than 0? The default is level 2 of Noisy.
- Phone status codes (0x4F) are passed through raw.
- That firmware answers QCY sets with an RCSP response. The vendor ignores the outcome, so if it stays silent every `set*` here rejects with a timeout after about 8 s even though it worked.
- 0x20 versus 0x22 read: both are read, last valid one wins, as in the vendor.

## First hardware run

1. `connect()` with a `WireLog` attached. Check the logged GATT table for A002 (open question 2), and look for A001 and AE00.
2. GetTargetInfo reply: attr 8 says single or dual bank. If it times out, use `authOnTimeout: true`.
3. Check `snapshot().unavailableCmdIds` for commands this firmware does not answer.
4. Press the earbud key and watch for `17` notifications to confirm ANC reports.
