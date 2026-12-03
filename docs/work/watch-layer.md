# Watch protocol layer: working notes

Status: **done, static only.** Nothing here has run against a watch.
Code: `app/src/protocols/watch/`, public API in `index.ts`.

Checks at finish: `bun test src/protocols/watch` 302 pass, 0 fail. `bun run typecheck` and
`bun run lint` report nothing under `src/protocols/watch`.

## Layout

| File | Role |
|---|---|
| `constants.ts` | UUIDs, timing, every `UNVERIFIED_*` constant |
| `framing.ts` | Fragmenting, reassembly table (1 and 2 byte index), gate filter |
| `transport.ts` | Stop-and-wait, dedupe, request queue, WireLog |
| `command.ts`, `commands/*` | Typed encoders and decoders, one `Command<T>` per wire command |
| `events.ts` | 54 NotifyType decoders, `TypedEmitter` |
| `sync.ts` | Cursors, ranges, fitness, sleep, stress, workout sync |
| `files.ts` | ACK-paced writes, contacts, quick replies, file upload |
| `ota.ts` | Version parsing and check only, flashing throws |
| `client.ts` | `WatchClient` lifecycle and one method per command |

## Remaining

- First hardware run: capture the `unknown:` WireLog notes, then settle the constants below.
- `docs/PROGRESS.md` not updated: this worker was scoped to `app/src/protocols/watch/` and this file.
- App-layer work: daily rollups and hour buckets (`local-data.md` section 4) belong to the db layer,
  `sync.ts` returns raw records keyed by absolute time.

## Unverified constants (`constants.ts`)

Flip these after a hardware run.

| Constant | Default | Question |
|---|---|---|
| `UNVERIFIED_ACK_EVERY_FRAGMENT` | true | Does the watch ack each fragment (9.1 item 1)? If not, each fragment stalls 3 s |
| `UNVERIFIED_PREFER_WRITE_WITH_RESPONSE` | true | 34F1 write type if it advertises both (9.1 item 6) |
| `UNVERIFIED_DEDUPE_RESETS_ON_REQUEST` | true | Deviation from the SDK, see below |
| `UNVERIFIED_ACCOUNT_CHANGE_RESTARTS_WATCH` | true | Status 1 or a disconnect after the ID means restart (9.1 item 3) |
| `UNVERIFIED_USER_ID_DIGITS_ONLY` | true | Are non-digit IDs accepted? |
| `UNVERIFIED_HEALTH_EXPANSION` | list 2, 0x20000 | Selects motion index `AA04`; meaning unknown |
| `UNVERIFIED_FACE_RECORD_18` | list 7, 0x4000 | Selects 18-byte face records (9.1 item 5) |
| `UNVERIFIED_REJECT_BAD_INBOUND_XOR` | false | Does inbound XOR follow the send rule? |
| `UNVERIFIED_ACTIVITY_REMIND_SENDS_ENABLE` | true | SDK hardcodes 01, so disable is untested |
| `UNVERIFIED_SPO2_REMIND_SENDS_ENABLE` | true | Same defect |
| `UNVERIFIED_HR_ZONE_TAG4_IS_ANAEROBIC_RATE` | false | SDK sends anaerobicAdvance in tag 04; kept |
| `UNVERIFIED_REALTIME_TAG22_KEEPS_BAD_LENGTH` | true | Malformed tag kept, the firmware has only seen that |
| `UNVERIFIED_UNKNOWN_FEATURE_BYTES` | 2 | Width of motion features 19+ |
| `UNVERIFIED_SYNC_GPS_FOR_APP_SPORTS` | true | Also fetch GPS for sports 8 and 36 |
| `UNVERIFIED_ALARM_QUERY_HAS_SLOT_PREFIX` | false | Alarm query value layout |
| `UNVERIFIED_DETAIL_START_IS_RECORD_START` | true | Detail page startTime meaning |
| `VENDOR_MESSAGE_TYPE` (values) | vendor numbers | AB08 numbering (9.1 item 2) |

## Deliberate departures from the SDK

- Dedupe state clears when a request starts. Otherwise a repeated set inside 500 ms has its
  identical ack dropped and times out. The filter itself matches spec 3.5.
- Cursors advance only on complete syncs, frames are retried 3 times (spec 5d.15, 6a.2).
- Stress interval clamps to 255; the SDK truncates 360 to 22 (spec 5b).
- Weight over 255 clamps to 255; the vendor sends 300, which overflows the byte.
- Contacts with an empty phone are filtered first, so the SDK's lost-segment bug cannot happen.
- Response timers extend on each packet of the same head (spec 5b recommends this).
- Upload: a rewind seeks immediately and the final result has a timeout (spec 5c.3).

## Left out

| Item | Why |
|---|---|
| Firmware flashing (`09 xx` frames) | Instruction: throws `OtaNotImplementedError`. Nothing writes to the OTA service |
| `01 C8` family | Not used on S7 (5c.0). Only the two notify events decode |
| `requestDevicePairBt3` | Never called by the app |
| `sendDataToJlDevice`, AE01 | Not needed on S7. AE02 is subscribed and logged only |
| Electronic card commands | Not used by the vendor app. The notify event decodes |
| `motionSensingGameEnable` | No S7 caller. The game event decodes |
| `downloadImageWatchFace` | Not called on S7 |
| `uploadEphemeris`, `setEphemerisStatus`, `getEphemerisParams` | S7 flow never pushes ephemeris. Payload encoder exists for the worked example |
| Stress synthetic file (5b) | Local SDK format, never on the wire. The decode half of that example is tested |
| HEART_RATE_RRI layout | Unknown. The event carries raw bytes |
| Delete all contacts | No wire form: the SDK returns 701 for an empty list and sends nothing |
| Password, menu, schedule, drink, reboot | S7 has no such command |

## Spec problems found

- 6a.1 says the clock is set with `01 A2 AB 01`. Decompiled `uteshort.java` and 5a.1 show
  `01 A3 01 04`; `01 A2 AB 01` is activateElectronicCard. Implemented per 5a.1.
- 2.1 and 5c.1 disagree on the Android default write type if 34F1 advertises both properties.
- Every hex example with an XOR checks out, including inbound terminators `AA`, `95`, `D1`, `05`.

## Note on `bun run format`

The script runs `oxfmt src`, not just this folder, and with no config it uses double quotes. Running
it reformatted `src/ble/types.ts` and `src/lib/bytes.ts`. Both were restored byte for byte (verified:
formatting the restored originals reproduced what the run had written). Use
`bunx oxfmt src/protocols/watch` here, or add a shared oxfmt config.
