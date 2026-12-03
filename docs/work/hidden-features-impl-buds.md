# Hidden buds features: implementation

**REMOVED 2026-11-04 (owner):** in-ear detection (3). On hardware the ADV read returned attrs 0, 1, 5, 6 only, no attr 8, so the buds have no in-ear setting. The hold and quad rows stay (both proven: written, then read back after a restart). Owner's physical test: every action works on both gestures.

2026-11-04. Research: `docs/work/hidden-features-buds.md`. Scope: (1) long-press remap, (2) quad-tap remap, (3) in-ear detection switch plus the buds' 0xC4 sync request. JS only, nothing built, nothing committed, nothing run on the phone.

## Status

DONE, static only. Buds tests 361 pass (`src/protocols/buds`, `src/features/buds`). Whole suite at the time: 1365 pass, 2 fail, both in `src/devices/__tests__/watchConfig.test.ts` (watch agent mid-edit). Typecheck: only `src/devices/watchConfig.ts` errors (watch agent). Lint clean. oxfmt run on buds paths only; `src/features/watch/screens/{Alarms,Health}.tsx` still need formatting (watch agent's files, untouched).

## What was built

### 1 and 2. Touch and hold, quadruple touch (events 9/10, 7/8)

- `features/buds/keyRows.ts` `keyRows(side, panelSide, reported)`: the panel's rows, then Quadruple touch (7 left, 8 right) and Touch and hold (9 left, 10 right). A gesture is added only when the buds' key table (`FE 01 2B`, read at connect) reported its event and the panel has no row for it, so nothing appears that the firmware lacks and a future panel's own row wins. Its choices are every function the panel offers on that bud, deduped, in panel order, so labels match the existing rows exactly.
- Writes use the existing path: `setKeyFunction(event, id)` in `controls.ts` (optimistic, ControlEngine, `readKeyFunctions` reconcile). Wire `2B 02 ev fn`, unchanged.
- `BudsTouchScreen`: Audio shows panel rows plus the added ones; Calls shows the panel rows only, because the added gestures have no known in-call action (the firmware's call table 0x41..0x4A uses 0x80, meaning unknown, research section 5).
- `protocols/buds/panel.ts`: `KeyGesture` gains `quad` and `long`; the parser now also reads a panel `long_press` row (vendor schema has it, `ControlpanelJSONManager.java:1255`), which then replaces the added one.
- Labels (`tileStatus.ts` `keyFunctionName`): a reported value is named as the panel names it (0 = "Not work", shown as No action). A reported value the panel does not list is shown as "Default", never as the panel's default action. Before, an unknown value fell back to the panel's default name, which could claim an action the buds don't do. With nothing reported, the panel default as before.

The 0 oddity: single/double/triple read 0 on these buds, which the panel calls Not work, though the research suspects 0 means firmware default (double tap may still play/pause). The app shows what the panel says (No action). Phone check 1.4 settles it; if double tap still plays/pauses with 0, the owner should decide whether 0 should read "Default" for this model.

### 3. In-ear detection, and the 0xC4 sync request

- `protocols/buds/jl.ts`: `ADV_READ_ALL_MASK` (`FF FF FF FF`), `parseAdvInfo(payload)` returning the LTVs and `inEar`, which is true for 1, false for 2, null for anything else (absent, 0, other). `ADV_REQUEST.syncDeviceInfo = 4`.
- `protocols/buds/client.ts`:
  - `readAdvInfo()`: op 0xC1 with every attribute, no resends (a firmware without it stays silent; no 8 s of resends). Notes `adv info attrs 0, 8, in-ear off` (attribute numbers present) in the wire log; the raw bytes are there too.
  - `refreshAll()` ends with it (after Balance). This read decides presence for the connection: a valid attr 8 sets `inEar`; silence, a refusal, or a reply without a valid attr 8 sets it back to null. Not reset at connect start, so a reconnect does not make the tile flicker; the connect refresh re-proves or hides it within a second or so of `ready`.
  - Op 0xC4 values 0 (re-read ADV) and 4 (sync device info) now trigger `readAdvInfo()`, one at a time (the buds ask in bursts), only while `ready`. A failed sync read keeps the last value; only the refresh read hides it.
  - `readInEar()` (the set's reconcile) uses `parseAdvInfo`: a value other than 1 or 2 throws instead of reading as off. `setInEar()` unchanged on the wire (`C0` `02 08 01|02`).
  - `BudsSnapshot.inEar` / `BudsEvents.inEar` are `boolean | null`; DeviceManager already publishes on `inEar`.
- Home: Modes page (`/buds/modes`), as one more switch tile beside Gaming, Sleep and Dual device. Reason: the vendor panel models in-ear as a switch row (type 201, the same list as these modes), and Modes is the buds centre's page of switch tiles; Device holds info and maintenance. `panelView.ts` `IN_EAR_SWITCH` (itemType 201, cmdId 6, "In-ear detection", Lucide `Ear`) and `modeSwitches(view, inEar)`; a panel's own 201 row would win. It reuses `setSwitch`/`switchValue` (`controls.ts`: cmdId 6 reads `snapshot.inEar`, reconciles with `readInEar`), and `setPanelSwitch` already sends type 201 to `setInEar`.
- Hub: `visibleTiles(view, modes)` takes the Modes list, so the Modes tile also shows if a panel had no switches but in-ear is proven. The Modes tile's status line stays about modes (in-ear is not counted in "N on").
- Offline: like every other buds control, the tile stays visible with the last value, dimmed, until the next connect's read.

## Files

- `app/src/protocols/buds/jl.ts`, `client.ts`, `constants.ts` (KEY_EVENT comment), `panel.ts`
- `app/src/features/buds/keyRows.ts` (new), `tileStatus.ts`, `panelView.ts`, `controls.ts`, `components/SwitchTiles.tsx`, `screens/BudsTouchScreen.tsx`, `screens/BudsModesScreen.tsx`, `screens/BudsHomeScreen.tsx`
- Tests: `protocols/buds/__tests__/{client,jl,panel}.test.ts`, `features/buds/__tests__/keyRows.test.ts` (new), `features/buds/__tests__/tileStatus.test.ts`

No change outside the buds scope was needed.

## Unverified on hardware

- Whether firmware 2.0.5 accepts writes to events 7..10 (a refusal shows as the read-back not changing; the engine then shows the reported value again).
- Whether the touch sensor detects four taps at all (the slot may be generic SDK table).
- Whether 0xC1 is answered at all, and whether its reply has attr 8. If not, no in-ear tile ever shows, which is the intended outcome.
- What in-ear detection does on these buds (auto pause is the usual JL behaviour).

## Phone checks

Wire log on, buds connected, open Buds ANC > Touch controls unless stated.

1. Touch and hold
   1. Touch controls, Audio: each bud shows Touch, Double touch, Triple touch, Quadruple touch, Touch and hold. Left hold reads Gaming mode, right hold ANC switching (log line `FE 01 2B` reply ends `09 07 0A 0B`).
   2. Set left Touch and hold to Volume up. Log: `FE DC BA C0 FF 00 05 SN 2B 02 09 05 EF`, reply status 0. Hold the left bud: volume goes up, gaming mode no longer toggles.
   3. Leave and reopen the screen, or pull to refresh on the hub: it still reads Volume up (`2B` read-back has `09 05`). If it snaps back to Gaming mode, the firmware refused it: note it.
   4. Restore: set it back to Gaming mode (`2B 02 09 07`). Same for right: Volume down (`2B 02 0A 06`), test, restore ANC switching (`2B 02 0A 0B`).
   5. Calls tab: only Touch, Double touch, Triple touch per bud.
2. Quadruple touch
   1. Both show No action (value 0).
   2. Set left Quadruple touch to Volume up: `2B 02 07 05`. Tap the left bud four times quickly: volume goes up. If nothing happens, the touch firmware has no quad detection: tell me and the rows can go.
   3. Check triple touch still does its own action (no interference).
   4. Restore No action: `2B 02 07 00`.
3. The 0 question: with Double touch showing No action, double tap during music. If it plays/pauses, 0 means firmware default on this model, not "none" (decision for the owner on the label).
4. In-ear detection
   1. On connect the log has `FE DC BA C0 C1 00 05 SN FF FF FF FF EF` after the Balance read, then either a reply and the note `adv info attrs ..., in-ear on|off|unknown`, or `adv info read failed: ...`.
   2. If the note says in-ear on or off: Modes shows an In-ear detection tile with the matching state. If unknown or failed: no tile, and Modes looks as before. Either way, send the log: the attrs list answers research finding 3.
   3. If the tile shows, turn it off: log `C0 00 04 SN 02 08 02 EF`, reply payload `00`. Take a bud out while music plays: it should keep playing. Turn it on (`02 08 01`): taking a bud out should pause.
   4. Watch for `C0 C4 .. 04` requests from the buds: each is acked and followed by one `C1 .. FF FF FF FF` read (never a burst of reads), with an `adv info attrs` note.
