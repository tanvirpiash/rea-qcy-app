# Buds control centre (task F)

Scope: `app/src/app/buds/**`, `app/src/features/buds/**`. Status: DONE in code, not run on a phone or the buds. Verified: typecheck and lint clean for these paths, `bun test` 839 pass, `bunx expo export --platform android` bundles. No screen has been seen rendered.

Routes: `/buds` (hub: hero, ANC, tiles only), `/buds/sound`, `/buds/eq` (custom editor, opened from Sound), `/buds/touch`, `/buds/modes`, `/buds/find`, `/buds/power`, `/buds/device`. Today uses `TodayBudsCard` from `@/features/buds`: a self-contained full-width card shown whenever buds are bound. It is the only other ANC control and uses the same `setAnc` path.

## How it works

- `useBuds()`: bound device, phase, snapshot, and `view`. `view` (`panelView.ts`) is the only thing that decides which rows exist; `__tests__/panelView.test.ts` pins it against the real capture.
- `tileStatus.ts`: which hub tiles show and their status line, pure and tested. An empty status means unknown, and the tile then says what it holds instead of guessing: modes never read "All off" before the buds have reported. Device always shows, because it holds things that do not come from the panel.
- Presets have one home: the chips are on `/buds/sound`, and `/buds/eq` no longer repeats them. It edits whatever curve is selected, and drags turn it into Custom.
- `controls.ts`: every change goes through `ControlEngine` (`controlEngine.ts`). Value shown at once; per key one send at a time, newest value only. Timeout: silent, read the state, keep the choice if the read fails too, one toast on the second timeout in a row. Refusal (status): revert, haptic, toast. Disconnect clears pending. A device-side change wins.
- EQ applies live, at most every 250 ms, latest curve only. Saved curves are in `prefs.ts` (SQLite-backed zustand). Custom gains are whole dB, as the vendor's. Preset curves are the summed response at the 10 bands, for display and as the start of an edit.
- Find device, opcode 0x19, never optimistic: the countdown only starts after the device accepted. Leaving the screen sends stop.

## Findings

- Buds firmware lookup probed 2026-11-02 with the guest token: `data: null` for 2.0.5, and equally for 2.0.4, 2.0.0, 1.0.0, 2.0.6 and 9.9.9. Null proves nothing, so it is "unknown". The vendor reads null as "no update"; we do not. `cloud/budsFirmware.ts`: "up to date" needs a named release no newer than ours. A newer version needs `state` "1" or no state. The vendor only checks `state`. No real non-null response has been seen, so that branch is tested on made-up data.
- EQ blocks `toast_exitgamemode` / `toast_close_anc` are QCC / HQ3710 only: not applied here.
- Panel text deliberately not shown: balance `info` (copy of the ANC text), find `info` (promises a map), rename/timing `msg` ("upgrade the APP"), type 3 latitude/longitude.

## Foundation and protocol edits (additive, coordinator allowed `protocols/buds`)

- `cloud/budsFirmware.ts` new. `cloud/queries.ts`: `BudsFirmwareStatus`, `budsFirmwareQuery` returns the watch builder's `FirmwareVerdict`; `latest` is now empty when the server named nothing.
- `DeviceManager.updateBudsDetails({ name, colorIndex })` new; `findDevice` added to the snapshot events; `recordLocation("buds")` call REMOVED by owner decision (the watch call stays).
- `protocols/buds`: `OP.SearchDevice`, `RING_*`, `searchDevice*Params`, `parseSearchDeviceNotice`, `BudsClient.startFindDevice/stopFindDevice`, `findDevice` event and snapshot field, `BudsFindDeviceRefusedError`, `TargetInfo.supportsFindDevice` and `expandFunctionRaw`. Attr 19 is logged at connect: `target attr 19 <hex>, find device <flag>`.

## Checklist against panel-32882

| Panel row | Where | State |
|---|---|---|
| 1 keys, left/right single/double/triple | `/buds/touch`, summary on the hub tile | Done. Audio editable from the panel lists. Calls tab read-only: panel `voice` is fixed, and gives a label only on double touch |
| 2 EQ, 10 band, sys_eq x6 | `/buds/sound` chips and preview, `/buds/eq` editor | Done |
| 9 ANC modes, 5 scenes, levels, env adaptation | hub, modes also on the Today card | Done. Levels labelled 1..3, direction unverified |
| 3 find | `/buds/find` | Done as ring. No location anywhere |
| 8 balance | `/buds/sound` | Done, needs both buds |
| 101 rename | `/buds/device` sheet | Done, needs both buds, 32 UTF-8 bytes |
| 103 beep volume | `/buds/sound` sheet | Done |
| 102 timing power-off | `/buds/power` sheet | Done: 15/30/60/90, custom 1..240, off, power off now |
| 1000 disconnect and power off | `/buds/power` sheet | Done |
| 1001 tone switch | Nowhere | Removed by the owner: the app is English only and the buds stay on English (JL00). The parser drops the row, 0x19 is neither read nor written |
| 4 sleeping, gaming, dual device | `/buds/modes` tiles | Done. Sleeping and dual ask first, using the panel `msg` |
| 4 firmware | `/buds/device` | Status text only, no install action |
| 4 reset default, delete pairing, reset to factory | `/buds/device` | Done with confirm sheets. Factory reset is in the panel, so it is here too |

Beyond the panel, all on `/buds/device`: wake battery notification, paired phones (hidden on failure, read-only, because actions are unverified and the spec and code disagree on their numbering), classic pairing help, device info with colour picker, remove from app.

Not built, by design: timbre, sound market, popup themes, fit test, AI ANC, head gestures, LED, spatial, hearing health (no panel row).

## Check on hardware

1. Connect and read the wire log for `target attr 19`. If the flag is false the Find screen says unsupported and sends nothing.
2. Ring at low risk: buds out of ears. Opcode 0x19 is UNVERIFIED, the vendor never sends it for 0x8072. The result byte meaning (0 = ok) is inferred. Device-sent 0x19 is not acked, in line with `ACK_DEVICE_COMMANDS` off, and `op 0` is read as "ring stopped", also inferred.
3. If firmware does not answer QCY sets, each `set*` times out after about 8 s. Controls stay correct but reads lag; a live EQ drag would apply about one curve per 8 s.
4. `eq` events call `updateSettings`, which fires the settings subscribers (watch reconcile, notification filter) up to 4 times a second during a drag. Both no-op on no change, but watch for it.
5. Client panel: `BudsClient` always uses the bundled panel, the UI uses the server's. They match today. A server panel with new EQ preset ids would fail `applyEqPreset` with a RangeError, shown as a refusal.
