# Watch wire log analysis, 2026-11-03

First hardware capture of the QCY Active GT (S7) against our app.
Log: `debug-log/qcy-wire-2026-11-03T05-03-23-393Z.log.txt` (10147 lines; watch: 2463 tx, 2565 rx,
191 events). `Lnnnn` below are line numbers in that file. Only `watch` lines were analysed.
Analysis only: no code was changed.

Sessions:

| # | Connect | Ready | End |
|---|---|---|---|
| 1 | 15:00:36 (bind, L131) | 15:00:57 (L208), after account-different restart | 18:51:42 disconnect (L7074) |
| 2 | 00:52:57 (L7076) | 00:53:12 (L7142) | 04:22:23 disconnect (L9754) |
| 3 | 04:22:32 (L9755) | 04:22:39 (L9819) | 04:47:34 disconnect (L10142), log ends 05:03 |

Headline: the transport, framing, handshake and fitness pipeline all work on hardware. Steps are
retrieved and parse correctly. No heart rate, SpO2, stress or sleep data exists because those
monitors are off on the watch (and we wrote them off). Workouts are never requested. The main
defects are traffic volume (music pushes, syncs), one XOR false positive, and a second GATT client
on the phone talking to the watch.

## 1. Bind and handshake

Matches spec 4.2 byte for byte, and settles the restart question.

| Line | Dir | Bytes | Meaning |
|---|---|---|---|
| L153 | event | 34F1 `[read,writeNoResponse]` | 34F1 advertises **no** write-with-response. We used no-response; every write worked |
| L188 | tx | `01 E7 AB 02 01 01` | requestDevicePairing |
| L189 | rx | `01 E7 AB 02 01 01` | ack, byte 5 = 1 |
| L191 | rx | `01 E7 AC 02 01 01` | confirmed (38 ms later: no user prompt seen, watch was already paired to the phone) |
| L192 | tx | `01 E7 AB 01 08 39 31 36 34 31 34 38 32` | setHonorAccount "91641482" |
| L193 | rx | `01 E7 AB 01 01 01` | **ACCOUNT_DIFFERENT** (vendor account was stored) |
| L196 | rx | `01 E7 AC 01 01 00` | DEVICE_RESET_NOTIFY, byte 5 = 0 = reset success, 3.1 s after the ID |
| L197..200 | event | restarting, connecting | link dropped, reconnect after 8 s |
| L202..207 | tx/rx | same pairing, then `01 E7 AB 01 01 02` | **ACCOUNT_NO (2)**, not ACCOUNT_SAME |
| L208 | event | ready | 15:00:57, 21 s after first connect |
| L7141, L9818 | rx | `01 E7 AB 01 01 00` | reconnects: ACCOUNT_SAME, no restart |

Findings:

- Spec 4.2 says the post-restart pass "should match (status 0)". **Contradicted**: it is status 2.
  The restart wipes the stored account, and the first `C3` summary after it is all zeros (L263), so
  it very likely wipes health history too. The bind UI should warn that binding resets the watch.
  Our code treats any non-1 status as success, so behaviour is right.
- `E7 AC 01` arrives before the drop and is the restart signal. We wait for the link-down instead
  (`client.ts` `establish`); fine, but `E7 AC 01 .. 00` could be used to skip the 15 s wait.
- Reconnect handshake costs ~1 s (L7136 to L7142), no prompt. Good.
- Function lists (L157..169): list1 `0x100000`, list2 `0x020001`, list7 `0x008000`, list8
  `0x000020`. Health expansion true (AA04), platform JXATS3085L, services MENSTRUAL OTA.
  phoneMtu 244 from 34F1 (`00 F4`), negotiated MTU 247, effective max packet 244.

## 2. Inventory

Counts are packets. Latency = tx to first rx with the same 4-byte prefix (median / max).

### App to watch

| Prefix | Command | tx | Reply | Median / max | Verdict |
|---|---|---|---|---|---|
| `A3 01 04` | setTimeClock | 3 | echo | 0.11 / 0.13 s | OK, tz byte `86` = UTC+6 |
| `A3 04 01` | setTimeDisplay | 3 | echo | 0.06 / 0.22 | OK |
| `A4 AA AA` | getDeviceInfo | 3 (+3 foreign) | frag, `FD xx` | 0.09 / 0.28 | OK, XOR ok |
| `A4 AA 16` | getBatteryInfo | 3 | `06 01 01 48 02 01 00` | 0.09 / 0.35 | OK (72 %) |
| `A5 AA 03/06/08/09` | language list, auto light, language, screen time | 4/3/3/3 | data | <0.3 | OK |
| `A5 AB 01/03/04/06/07/08/0A/0B` | settings sets | 1..6 each | bare ack | <0.55 | OK |
| `B0 AB AB` | sendMessage | 112 (56 msgs) | `00` then `FD xx` echo | 0.36 / 0.58 | OK. AB08 types sent: 4 (50), 7 (5), 23 (1) |
| `B2 AB AB` | setNotificationConfig | 2 | per-fragment ack | 0.30 | OK |
| `C0 AB AB` | notifyIncomingCall | 2 | per-fragment ack | 0.54 | OK |
| `C0 AB 05` | notifyHangup | 16 | bare | 0.36 | OK, but sent on every non-ringing call state (see 4.9) |
| `C0 AB 09` | setSmsReplyEnable | 2 | `01 00` | 0.08 | OK |
| `C1 AB AB`, `C2 AB AB` | goal, profile | 6, 8 | per-fragment ack | <0.4 | OK |
| `C3 AA AA` | getMotionSummaryData | 46 | frag | 0.25 / 0.55 | OK, XOR ok |
| `C4 AA 01`, `C4 AB 01/03` | activity remind, cont. SpO2 | 3, 1/3 | data / bare | <0.1 | OK |
| `C5 AA 04` | getMotionFrameIndex (AA04) | 46 | `01 00` or `01 01` | 0.34 / 0.72 | OK: len 1, count 0 or 1 |
| `C6 AA 01` | getMotionFrame | 28 | frag | 0.36 / 0.54 | OK, 28/28 decoded |
| `C6 AA 04` | downloadSciSleepFile | 46 | always `FD FD 00` | 0.34 / 0.38 | empty (no data, not an error) |
| `C7 AA AA` | getAlarmList | 3 | bare `01 C7 AA AA` + `FD 3B` | 0.27 | empty list; XOR false positive (4.1) |
| `E0 AB AB` | setFuture/TodayWeather | 42 (14 msgs) | per-fragment ack | 0.36 / 1.08 | OK |
| `E0 AB 02` | setTemperatureUnit | 9 | bare | **2.19 / 3.15** | slow after a weather write; 1 gate timeout (4.3) |
| `E1 AA 0C/0D/10/11/12/15/16` | health config queries | 3 each | `len value` | <0.55 | OK |
| `E1 AB 02/03/04/0C/0E/0F`, `E1 AB AB` | health config sets | 1 each, 2 | bare / frag ack | <0.1 | OK |
| `E1 AA 02` | stress history | 46 | always `FD 00` | 0.35 / 0.40 | empty (no data) |
| `E2 AB AB` | setMusicPlayInfo | 1300 (650 msgs) | per-fragment ack | 0.36 / 2.8 | OK, but 47 % are duplicates (4.7) |
| `E2 AB 06`, `E2 AB 07` | music status, control replies | 34, 147 | bare | 0.31, 0.33 | OK |
| `E3 AA AA`, `E3 AA 0B` | face params, face list | 6, 6 | frag | <0.36 | OK, 10-byte records |
| `E3 AB 03`, `E4 AB 01` x452, `E3 AB 04` | face upload | 1, 452, 1 | `E3 AC 02` status | 17 s total | **Upload succeeded** (L505..L989), ~6.3 KB/s |
| `E7 AB 02`, `E7 AB 01` | pairing, account | 4, 4 | data | <0.23 | OK |
| `EA AA 01`, `EA AB 01` | DND | 3, 1 | data/bare | <0.1 | OK |
| `EB AA 01`, `EB AB 02` | BT3 state, open BT3 | 6, 1 | frag / bare | 0.26 | OK, XOR ok |

No command was sent without a reply (the only "no reply" is `E3 AB 03`, which answers on `E3 AC 02`
by design). No request timed out, no NAK was seen anywhere. The watch never answered with an error
code.

### Watch-initiated

| Prefix | Count | Meaning / handling |
|---|---|---|
| `C6 AC 01` | 96 msgs | Live minute every 10 to 30 s while worn. Decodes; **no consumer** (4.10) |
| `C5 AC AC 01 03` | 4 | Fitness data ready, type **3** (= 1 \| 2: types are a mask, settles spec 6a.10). Triggers a sync |
| `E2 AC 01` | 147 | Music control. `01 64` (=100, CONTROL_VOLUME_NO) x34; `02 05 vv` / `02 06 vv` volume with target |
| `E2 AC 03 01 01` | 34 | Music app status, always paired with `E2 AC 01 01 64` (music screen opened) |
| `E0 AC 02` | 5 | Weather requested |
| `E3 AC 01`, `E3 AC 02` | 2, 29 | Face report (sent twice 48 ms apart, L987/L988), upload status 02 ready, 07 window, 01 done |
| `A4 AC 01` | 2 | Battery report |
| `A5 AC 01`, `A5 AC 05` | 5, 4 | Camera control, find-wear state |
| `D1 AC 01 04` | 1 (L7664) | Device event, 5 bytes only (4.11) |
| `E7 AB/AC` (no tx) | L1251..L1274 | Foreign client handshake (4.6) |

### The `FD` replies

All per spec, none is an error:

- `01 C6 AA 04 FD FD 00`: 2-byte-index family (spec 6a.3), end marker with no data packets, XOR 0
  over nothing. **Empty sleep range**, not an error. Spec 6a.3 left "lone `FD FD` when empty" as
  [unk]: settled, it is.
- `01 E1 AA 02 FD 00`: same for the stress file (1-byte family). **Empty**.
- `01 C5 AA 04 01 00`: not an FD at all: `[len=1][count=0]`, zero motion frames. `01 01` = one frame.
- `01 xx AB AB FD yy` from the watch: an echo of our own end packet, the ack for a fragmented set.
- `01 C7 AA AA` + `01 C7 AA AA FD 3B`: empty alarm list, see 4.1.

### Is history sync retrieving data?

| Type | Retrieved | Evidence |
|---|---|---|
| Steps / distance / calories | **Yes** | 28 motion frames (e.g. L1555, L10122), 240 minute records decoded with 0 errors by our `decodeMotionFrame` + `frameToRecords` (replayed with bun). C3 summaries decode: 556 to 1841 steps |
| Heart rate | No data | Every frame has HR features 0; `C3` `AA 02`/`AA 03` (latest HR, time) always 0. `E1 AA 10` reply `01 00` = continuous HR off (L217, L7151, L9828), and reconcile wrote `E1 AB 02 01 00` (L1413) |
| SpO2 | No data | `E1 AA 11` = `01 00` off; reconcile wrote `C4 AB 03 01 00` (L1419, L1801) |
| Stress | No data | `E1 AA 12` = off; `E1 AB AB .. AB 07 01 00` (L1421). `E1 AA 02` always empty |
| Sleep | No data | `C6 AA 04` always empty, no `AA06/AA07` detail in any `C3`. Data was likely wiped by the bind restart, and the watch was disconnected 18:51 to 00:52 |
| Workouts | **Never requested** | No `E8` packet in the log: `devices/sync.ts` does not call `syncWorkouts` |

Data path verdict: the parser handles real frames. Frame layout seen: one frame per local day,
`startTime` = local midnight (1793556000 = 2026-11-02 00:00 +06), bitmap `04 FF 07` (features
0..10), offsets in minutes. Each sync re-downloads the whole day's frame; upserting by time keeps
that correct.

## 3. UNVERIFIED constants (`app/src/protocols/watch/constants.ts`)

| Constant | Verdict | Evidence |
|---|---|---|
| `UNVERIFIED_ACK_EVERY_FRAGMENT` (true) | **Confirmed** | Watch echoes `head flag idx` per fragment: `E0 AB AB 00/01/02` at L7640..L7646, then echoes `FD xor` |
| `UNVERIFIED_PREFER_WRITE_WITH_RESPONSE` (true) | **Moot on S7** | 34F1 is `[read,writeNoResponse]` (L151, L153). No-response writes all succeeded. Spec 2.1/5c.1 conflict does not arise |
| `UNVERIFIED_DEDUPE_RESETS_ON_REQUEST` (true) | **Confirmed needed** | 13 identical consecutive acks inside 500 ms with a request between them (e.g. `E2 AB 07` L2850..L2856 at 31..45 ms, `E0 AB 02` L6781, `C0 AB 05` L7807, L10041). SDK behaviour would drop them and stall 3 s each |
| `UNVERIFIED_ACCOUNT_CHANGE_RESTARTS_WATCH` (true) | **Confirmed** | Status 1 (L193), reset notify (L196), drop, reconnect, status 2 (L207) |
| `UNVERIFIED_USER_ID_DIGITS_ONLY` (true) | Unseen | Only a digit ID was sent; accepted |
| `UNVERIFIED_HEALTH_EXPANSION` (list 2, 0x20000) | **Confirmed for S7** | list2 = 0x020001, bit set, AA04 used; replies and frames are valid. AA01 never tried, so what AA04 changes is still unknown |
| `UNVERIFIED_FACE_RECORD_18` (list 7, 0x4000) | **Confirmed 10-byte for S7** | list7 = 0x008000, bit clear; `E3 AA 0B` length 0x46 = 7 x 10 (L462), 0x50 = 8 x 10 after upload (L1000) |
| `UNVERIFIED_REJECT_BAD_INBOUND_XOR` (false) | **Rule confirmed, keep false until 4.1 fixed** | Inbound XOR equals the send rule for every non-empty message: 291 of 291 (A4, A5, C3, C6 AA01, C6 AA04, C6 AC01, E1 AA02, E3, EB). Only the empty `C7` reply differs |
| `UNVERIFIED_ACTIVITY_REMIND_SENDS_ENABLE` (true) | Partly | `C4 AB 01 08 00 ..` (byte 5 = 00) acked (L1429) and read back 00 (L7166). No 01 to 00 transition observed |
| `UNVERIFIED_SPO2_REMIND_SENDS_ENABLE` | Unseen | `C4 AB 04` never sent |
| `UNVERIFIED_HR_ZONE_TAG4_IS_ANAEROBIC_RATE` | Unseen | `E1 AB 08` never sent |
| `UNVERIFIED_REALTIME_TAG22_KEEPS_BAD_LENGTH` | Unseen | No workout traffic |
| `UNVERIFIED_UNKNOWN_FEATURE_BYTES` (2) | Unseen | Bitmap `FF 07`, features 0..10 only |
| `UNVERIFIED_SYNC_GPS_FOR_APP_SPORTS` | Unseen | Workouts never synced |
| `UNVERIFIED_ALARM_QUERY_HAS_SLOT_PREFIX` | Unseen | Alarm list was empty |
| `UNVERIFIED_DETAIL_START_IS_RECORD_START` | Unseen | No workouts |
| `VENDOR_MESSAGE_TYPE` | Unverifiable from wire | Types 4, 7, 23 accepted (`FD` echo). Icons need a look at the watch |

`docs/work/watch-layer.md` is stale on `UNVERIFIED_PREFER_WRITE_WITH_RESPONSE` and the other
confirmed rows; update it from this table.

## 4. Anomalies

### 4.1 `inbound XOR mismatch on 01C7AAAA` (L1040, L1044, L1885): false positive

Reply to `getAlarmList` with no alarms:

```
L1038 rx 01 C7 AA AA          (4 bytes: no index byte, no data)
L1039 rx 01 C7 AA AA FD 3B
```

`3B` = XOR of `01 C7 AA AA FD`, i.e. for an empty list the watch XORs its own end header. Our
`Reassembler.feed` drops the 4-byte packet (`framing.ts:134`, `packet.length < 4 + rule.index`),
the stream is empty, expected XOR 0, mismatch. The check is right for every other frame type (291/291
match); only this "empty" form differs. The list decoded correctly as empty, so nothing broke
beyond the log noise. Fix: treat a bare `head flag` packet on a framed key as an explicit empty
marker and accept `xor == XOR(end packet bytes 0..4)` when no data packet arrived.

### 4.2 `dropped duplicate notification` (L1325): harmless, and foreign

`01 A4 AA 16 ..` twice 57 ms apart (L1323, L1324), with no tx from us since 15:15:30. It is a reply to
the foreign client (4.6). The filter did the right thing.

### 4.3 `gate timeout: no releasing notification, continuing` (L7651)

`L7648 tx 01 E0 AB 02 01 00` (setTemperatureUnit) right after a future-weather write; the ack came
3.15 s later (L7652). Every `E0 AB 02` that follows a weather write takes 2.2 to 3.2 s (L338: 2.4 s,
L6779: 2.9 s, L6861: 2.2 s, L9877: 2.6 s); in isolation it takes 0.1 to 0.3 s (L252, L1410, L2176).
The watch is busy rendering weather. It worked here only because the request timer starts after the
gate; a slower watch would time out. `client.ts:927-931` sends the unit between future and today on
every push.

### 4.4 Every watch event prefixed `unknown:` (L132..L186, L7080.., L9757..)

Not a missing label. `client.ts:503-534` `logRuntimeUnknowns` writes these on purpose: "capture
the `unknown:` WireLog notes" was the brief for this first run (`watch-layer.md`, Remaining). They are
answered now (section 3), so the prefix should become a neutral `gatt:`/`caps:` and the dump should
shrink to the few lines that still matter (34F1 properties, lists, max packet).
The guard `hasLoggedUnknowns` is per client instance, and the dump still appeared on all 3 connects (L132, L7080, L9757), so the client is recreated per session.

### 4.5 Sync cadence

46 syncs (`C3`, `C5`, `C6 AA 04`, `E1 AA 02`, plus `C6 AA 01` when count is 1). In session 1 they ran
at 15:01:01, 15:01:49, 15:02:46, 15:03:40, 15:03:59, 15:05:29, 15:05:58, 15:07:00, 15:10:46...
Triggers, from `DeviceManager.ts`:

| Trigger | Debounce | Seen |
|---|---|---|
| Session up, `onWatchSession` -> `syncNow` | none | L262, L7178, L9847 |
| `onForeground` (`:305`) -> `nudgeAll` + `requestSync` | 30 s (`SYNC_DEBOUNCE_MS`, `:68`) | Buds `phase connecting` 20..60 ms before a sync at L279/L280, L297/L298, L1603/L1604, L9907/L9908: only `onForeground` does both in one tick. So **buds connect attempts do not cause syncs; both come from an app-foreground event** |
| `fitnessDataUpdate` (`C5 AC AC`) | 30 s | L1548 -> L1549, L7818 -> L7819, L10058 -> L10059, L10113 -> L10114 |
| Pull to refresh `pullSync` (`features/watch/session.ts:30`) | **none** | likely the rest of the 15:0x burst (no wire precursor) |
| Periodic alarm `PERIODIC_SYNC_MS` 20 min (`:72`) | | **Never observed**. Connected gaps with no sync: 16:03:17 to 17:23:43 (80 min), 17:48:51 to 18:51:42 (63), 01:14:12 to 02:24:15 (70), 02:28:14 to 03:30:00 (62), 03:30:00 to 04:22 (52). `QcyPeriodicWake.kt:44` uses inexact `setAndAllowWhileIdle`, which Doze defers |

Each sync is cheap (0.3 to 1.6 s, ~10 packets), so the 15:0x burst is waste, not harm. The real
problems are the 30 s foreground debounce, no debounce on pull-to-refresh, and the missing periodic
sync. A sync is also not needed to show today's steps: `C6 AC 01` carries them live (4.10).

### 4.6 A second GATT client is talking to the watch (L1251..L1327)

With no tx from us after 15:15:30, the watch sends:

```
L1251 rx 01 E7 AB 02 01 01      pairing ack
L1252 rx 01 E7 AC 02 01 01      confirmed
L1256 rx 01 E7 AB 01 01 01      ACCOUNT_DIFFERENT
L1265 rx 01 C0 AB 05            hangup ack
L1274 rx 01 E7 AC 01 01 01      reset notify, byte 5 = 1 (reset refused or failed)
L1286.. rx A4 AA 16 x7, A4 AA AA x3, C3 AA AA, C5 AA 04 01 00
```

Android fans notifications out to every GATT client of the device, so we see another app's replies.
It bound with a different account ID, the watch did not restart, and our ID still matched on the next
reconnect (L7141). Most likely the vendor QCY app still installed and auto-connecting (its status-6
queue matches: end call, battery, device info, summary). The other candidate to rule out is a second
instance of our own `DeviceManager` (headless/background JS) that read settings before hydration:
`DeviceManager.ts:609-616` mints a **new random ID** when `watchUserId` is empty, which would produce
exactly this ACCOUNT_DIFFERENT and could wipe the watch. Risks either way: foreign replies can
satisfy our waiters (same head/flag), and `deviceReset` from L1274 ran
`client.on("deviceReset")` (`DeviceManager.ts:642`), which clears the applied config and caused the
full settings re-push at 15:18:17..19 (L1399..L1442) although the reset failed.

### 4.7 Music push storm

650 `setMusicPlayInfo` messages (1300 packets), 462 packets in 16:00..16:10 alone. 306 are identical
to the previous push and less than 1.5 s after it (354 within 10 s). Causes in `devices/phoneBridge.ts`:
`mediaChanged` and `volumeChanged` each push (`:54-55`) with no coalescing or same-payload check;
`onMusicControl` pushes twice (`:189-199`, second after 600 ms); `E2 AC 03` pushes again; and
control 100 (`E2 AC 01 01 64`, CONTROL_VOLUME_NO, sent each time the music screen opens, 34x) is
treated as a command and pushes twice. Volume controls carry the watch's target volume
(`02 05 08`, `02 06 0B`), which we ignore and replace with phone volume +/- 1.

### 4.8 Weather: duplicate pushes, slow unit write

Two `E0 AC 02` 3 s apart (L6747, L6764) produced two full pushes (L6757, L6770, then today twice,
L6782, L6786); `force` bypasses the 5 min guard. See 4.3 for the slow unit write. Section 5 for the
DNS failure.

### 4.9 Other repeats

- `C0 AB 05` notifyHangup sent 16 times; only one incoming call was notified (L473). Every non-ringing
  call state sends it (`phoneBridge.ts:161`), including outgoing calls.
- `E3 AC 01` face report arrives twice 48 ms apart (L987, L988, exempt from dedupe as `AC`), and the
  app re-queried `E3 AA AA` 3x and `E3 AA 0B` 3x back to back (L990..L1007).
- `A5 AA 03` (language list) 4x, `C7 AA AA` twice 3 s apart (L1037, L1041): screen remount refetches.
- `C1 AB AB` goal written 7000 then 5000 within 1.3 s (L1403, L1443).
- `C6 AA 04` sleep always requests from 2026-11-01 06:00 UTC (fixed start `6A E6 D5 60`), by design
  of `computeSyncRange` (`protocols/watch/sync.ts:68-87`). Fine.

### 4.10 Live data unused

`motionCurrentMinute` (`C6 AC 01`, 96 messages) decodes (checked: L1458 gives 51 steps) but nothing
subscribes. `DeviceManager` only listens to `heartRateReport`.

### 4.11 `D1 AC 01 04` (L7664)

5 bytes: `n = 04` with nothing after it. `events.ts:307-316` maps any `n` other than 1 or 2 to
`eventType 0`. On S7 byte 4 is probably the event type itself. Log-only today, low priority.

### 4.12 Disconnects

| When | Preceded by | Reading |
|---|---|---|
| 18:51:42.757 (L7074) | Normal music pushes, last ack 18:51:37.590. Buds dropped 11 ms later (L7075) | Both links down together, then **both** reconnect in the same millisecond 6 h later (00:52:57.928/.942). Adapter off/on or phone-level. Not watch-side |
| 04:22:23.540 (L9754) | Only `C6 AC 01` live minutes; buds already down since 04:18:49 | Reconnected 9 s later with buds attempt in the same ms (L9755/L9756). Same pattern |
| 04:47:34.445 (L10142) | Only `C6 AC 01` live minutes, last at 04:47:00 | **No reconnect attempt** in the remaining 16 min of the log |

None was preceded by a failed write, a timeout or an error. The log records neither the GATT status
of a drop nor adapter state changes, so the cause cannot be proven. The 04:47 case needs either a
supervisor retry or an adapter-off record to explain the silence.

## 5. Weather push failure (L7190)

`00:53:14 weather push failed: CloudError: Network failure: ... UnknownHostException
api.watch.qcy.com`, 2.2 s after ready. DNS failed, i.e. no network for the app at that moment.

- Retry: `cloud/queryDefaults.ts` retries twice only while `onlineManager.isOnline()`; offline it fails
  at once. `fetchWeather` (`cloud/queries.ts:357`) is an imperative `fetchQuery`, so
  `refetchOnReconnect` never re-runs it.
- Backoff / reschedule: none. `DeviceManager.pushWeather` (`:966-980`) notes the error and returns;
  `lastWeatherPush` stays old, so only the next trigger retries. The next push was 02:38:37 (L7640),
  1 h 45 min later, and only because the watch asked (`E0 AC 02`, L7630).
- Fallback: none. The persisted cache (gcTime 7 days) holds the 18:00 forecast, which was still valid,
  but `fetchQuery` with `staleTime` 0 (force) or 30 min throws instead of returning it.

## 6. Fixes, in priority order

| # | Fix | Where | Evidence | Status |
|---|---|---|---|---|
| 1 | Find and stop the second GATT client. Check whether the vendor QCY app is installed; make `watchUserId` impossible to regenerate while settings are unhydrated (fail instead of minting); ignore `deviceReset` with `success: false` | `devices/DeviceManager.ts:609-616`, `:642` | L1251..L1327, L1399..L1442 | CONFIRMED (foreign traffic); source SUSPECTED |
| 2 | Sync workouts: add `syncWorkouts` + cursor to `syncWatchHistory` | `devices/sync.ts:19-47` | no `01 E8` in 2463 tx | REJECTED: no workout feature at all (owner decision, PROGRESS Decisions) |
| 3 | Health monitors: on first bind (watch was just reset to off) push sensible defaults (continuous HR on, SpO2, stress) instead of adopting the watch's off state; then HR/SpO2/stress history will exist | `devices/watchConfig.ts:110-115`, settings defaults | `E1 AA 10 01 00` L217, write `E1 AB 02 01 00` L1413, HR 0 in all 28 frames | CONFIRMED (product decision) |
| 4 | Periodic sync never fires while connected: use an exact/windowed alarm or WorkManager, and log each tick | `modules/qcy-native/.../QcyPeriodicWake.kt:44`, `DeviceManager.ts:920` | gaps of 52..80 min, section 4.5 | CONFIRMED gap, cause SUSPECTED (Doze) |
| 5 | Music: coalesce now-playing pushes (~250 ms) and skip a payload equal to the last one sent (reset on reconnect and on `E2 AC 03`); treat control 100 as no-op; use the watch's target volume byte | `devices/phoneBridge.ts:54-55`, `:172-199` | 306/650 duplicate pushes, L2079/L2083, L2106/L2110 | CONFIRMED |
| 6 | Empty framed reply: accept bare `head flag` + `FD XOR(header..FD)` as empty, no mismatch log; then `UNVERIFIED_REJECT_BAD_INBOUND_XOR` can go true | `protocols/watch/framing.ts:134`, `:177` | L1038/L1039, 291/291 others match | CONFIRMED |
| 7 | Weather: on failure fall back to cached forecast if still valid, retry when `onlineManager` goes online (and on the next periodic tick); dedupe `E0 AC 02` bursts; send temperature unit only on change, and give `E0 AB 02` a longer timeout after weather | `DeviceManager.ts:966-980`, `cloud/queries.ts:357`, `protocols/watch/client.ts:927-931` | L7190, L7630; L6747/L6764; L7648..L7652 | CONFIRMED |
| 8 | Sync triggers: raise foreground debounce (e.g. 5 min) and debounce pull-to-refresh to the same in-flight sync; feed `C6 AC 01` live minutes into today's steps so the UI needs no sync | `DeviceManager.ts:68`, `:305`, `:846`; `features/watch/session.ts:30` | 9 syncs in 10 min, L262..L490; 96 live minutes unused | CONFIRMED |
| 9 | Log drop reason (GATT status) and adapter on/off in the wire log; explain the missing reconnect after 04:47:34 | `ble` layer, supervisor | L7074, L9754, L10142 | SUSPECTED |
| 10 | Rename `unknown:` notes, keep a short capability line per connect | `protocols/watch/client.ts:503-534` | L132..L186 | CONFIRMED (cosmetic) |
| 11 | `notifyHangup` only after a ringing call we forwarded | `devices/phoneBridge.ts:161` | 16 `C0 AB 05`, 1 call | CONFIRMED |
| 12 | Dedupe face report refetch (one `E3 AA AA`/`E3 AA 0B` per report) | face screen / `watchFaceReport` listener `DeviceManager.ts:646` | L987..L1007 | CONFIRMED |
| 13 | Bind UI: warn that binding resets the watch (status 1 -> restart -> status 2, data gone) | bind flow | L193..L207, zero summary L263 | CONFIRMED |
| 14 | `D1 AC 01`: treat byte 4 as event type when no more bytes follow | `protocols/watch/events.ts:307-316` | L7664 | SUSPECTED |
| 15 | Update `watch-layer.md` and spec 4.2 / 6a.3 / 6a.9 / 6a.10 with the confirmed facts above | docs | section 3 | doc |

## 7. What was done (2026-11-03, static only, 1362 tests)

| # | Outcome |
|---|---|
| 1 | Cause: the vendor QCY app was running then (owner), since uninstalled. A refused `deviceReset` (`success: false`) no longer clears the applied config. No userId guard needed: the manager is only built after `storesHydrated()`. |
| 2 | Rejected: no workout feature (owner decision). |
| 3 | Decided by owner: bind keeps the watch's own monitor settings. Not doing. |
| 4 | `QcyPeriodicWake` uses `setExactAndAllowWhileIdle` (falls back to inexact if refused), `USE_EXACT_ALARM` added in `plugins/withQcyNative.js`. Each tick writes `periodic tick` to the wire log. NOT COMPILED, needs `expo prebuild` on the next build. |
| 5 | Now playing coalesced (250 ms) and skipped when unchanged for the same client; `musicAppStatus` and control 100 push once, forced. Correction to 4.7: the volume byte is the watch's volume BEFORE the press (`02 05 08` while the phone was at 8, then 9 was set), so +/-1 stays. |
| 6 | `Reassembler.finish` accepts an end XOR equal to its own header's XOR when no data packet came. Reject flag left false. |
| 7 | Weather: one push at a time, forced pushes queue behind the one in flight, watch requests within 60 s of a push skipped, failed push retried when `onlineManager` goes online and on each alarm tick, saved forecast under 3 h used when the server fails, temperature unit sent once per session. |
| 8 | Foreground sync gap 2 min (was 30 s). Pull to refresh unchanged (an explicit request; `syncNow` is already single flight). Live minutes into Today and the ongoing notification: done after owner asked, foreground and background (`devices/liveSteps.ts`), notification capped by its existing 5 s throttle: synced summary + live minutes that started after the summary's minute. A push holds the minute's running count; summary = sum of minute finals (log: 1033 steps / 821 m over a 10 min walk). |
| 9 | Done in depth (owner asked). New wire log lines, both devices: `link down: <BleError, code, gatt <status> <name>, reason>` or `closed by the app` (`GattLink.dropReason`, `ble/describeError.ts`); `connect failed:` with the same detail; `connect attempt: <start, app start, app foreground, bluetooth on, advert, audio link up, link up, alarm, retry N after S s>`; `bluetooth on/off`; `app foreground`; `process start`; `periodic tick`. |
| 10 | The `unknown:` dump replaced by four `caps:` lines per client. |
| 11 | `notifyHangup` only after a ring was forwarded to the watch. |
| 12 | `refreshFaces` coalesced (`lib/coalesce.ts`): overlapping calls share a read, plus one trailing read. |
| 14 | Decoder unchanged (one sample). Logged in depth instead (owner asked): `device event: type, info, raw <bytes> | phone local time | battery | last steps push | heart | music | find watch | app opened` (`devices/eventContext.ts`). The one sample came at 03:01:00.785 UTC, 11 ms after an alarm woke the phone, so the watch may have held it. Also every inbound message no command waited for and no decoder reads now logs `unhandled message <prefix>` (in this log that would have flagged only the vendor app's 21 replies at 15:15). |
