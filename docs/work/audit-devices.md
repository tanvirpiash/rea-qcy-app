# Device layer audit: stuck states

Scope: `app/src/ble`, `app/src/protocols/watch`, `app/src/protocols/buds`, `app/src/devices`. Static only: nothing here ran on a phone, and no build was made. Tests came first, with these exceptions: #19 (the MTU test went in with its fix, so it was never seen failing), #27 (no test), and the `PlxLink` tests for #4, #5, #24, #25, #26, where the whole file wedged before the fix, so no individual failure was recorded. The fuzz in #16 and "an edit that lands after unbind" in #30 passed before their fixes and are regression guards. Tests: `ble/__tests__/ble.test.ts` (describe "PlxLink when the stack misbehaves"), `protocols/watch/__tests__/stuck.test.ts`, `protocols/buds/__tests__/stuck.test.ts`, `devices/__tests__/DeviceManager.test.ts` ("state that must not stick", "supervisor edge cases").

Design added: one helper, `src/lib/deadline.ts` (`withDeadline`, outside the audit folders, new file). `PlxLink` puts it on every native call, so every `GattLink` promise settles and the protocol queues can hold across an await. Both clients got `dispose()`, which is final: one last "disconnected", then silent and off the shared link. Both got `abandonSession()` for a dead link with no drop event.

## Confirmed and fixed

| # | Sev | Where | Scenario | Status | Test |
|---|---|---|---|---|---|
| 1 | Critical | `watch/client.ts:332` `onLinkState` | Drop during the time sync that follows `ready`. `connecting` was still set, so the drop was ignored: state stayed ready on a closed transport, every command failed, the store said connected and the supervisor's `isUp` blocked all retries. Open up to 3 s after every connect. | Fixed | "a drop during the time sync right after ready" |
| 2 | Critical | `DeviceManager.ts:603` `markConnected`, `:179` `isUp` | First bind: link drops while the row saves. The save then painted `phase: connected` over it, `enable()` saw isUp and did nothing. Connected for ever. `isUp` now asks the client, not the store, and the phase comes from the client. | Fixed | "a drop while the first bind is saving", "isUp asks the client" |
| 3 | High | `watch/client.ts:261`, `buds/client.ts:657` `dispose` | Adapter off, or attempt deadline, during connect. The old client kept running on the shared link object: its failure path called `link.disconnect()` on the replacement's session, its setup could touch the link, and its state events wrote the store. Buds had no dispose at all. | Fixed | "a disposed client" (both) |
| 4 | High | `plxCentral.ts` all ops | No native call had a JS deadline. A hung write kept `exec` before `pending.arm()`, so no timer ever ran and the FIFO queue wedged all later commands, with the store on connected. Same for `RcspSession.transmit`, which arms after the write. | Fixed | "a native call that never settles", "a connect that never settles", "disconnect finishes" |
| 5 | High | `plxCentral.ts:244` `subscribe` | A monitor error after setup was stored and ignored: connected, deaf, for ever. Now ends the link. Our own `remove()` is excluded. | Fixed | "a notify stream that dies", "our own unsubscribe" |
| 6 | High | `watch/transport.ts:291`, `buds/client.ts:588` | Writes failing with no drop event: every command rejected, session stayed ready. Watch: both tries failed. Buds: no retry at all. Now retried once, then the session ends so the supervisor reconnects. The error becomes Disconnected, so sync stops instead of burning retries. | Fixed | "writes that keep failing", "one failed write" |
| 7 | High | `buds/client.ts:468` `runConnect` | Disconnect or drop mid-connect did not stop it. The `.catch` on time sync swallowed a drop, then `setPhase("ready")` fired with no session, so the store showed connected until the next read failed. Could also start the poll timer on a dead client. Now a run token checked after each step. | Fixed | "a drop during the time sync never reports ready", "user disconnect during connect" |
| 8 | Medium | `watch/client.ts` `assertWanted` | Same for the watch: user disconnect during `link.connect` still ran discovery, subscribe and so on. | Fixed | "stops the setup at the next step" |
| 9 | Medium | `watch/transport.ts:145` | Any packet with the waiter's head reset its timer, flag ignored. A lost reply on a head with periodic reports (0x01E9 during a workout) never timed out, and held the queue. Now head and flag. | Fixed | "traffic with the same head and another flag" |
| 10 | Medium | `devices/supervisor.ts:69` `disable` | Did not invalidate the attempt. A late failure after unbind patched the slot to `disconnected` with no device, and `attempting` blocked an immediate re-enable. | Fixed | "disable abandons the attempt", "enable right after disable" |
| 11 | Medium | `DeviceManager.ts:500` `unbind` | A running sync or reconcile could write after `clearCursors`, so a stale cursor or applied config outlived the watch and hid data on the next bind. Unbind now drains them, 5 s cap. | Fixed | "unbind waits for a running sync" |
| 12 | Medium | `DeviceManager.ts:276` | Adapter state came only from events. One lost event left `canTry` false for ever, or a dead session showing connected. Re-read on foreground and `start`. | Fixed | "a lost adapter event", "the adapter going off unnoticed" |
| 13 | Medium | `watch/client.ts:277` `checkAlive`, `DeviceManager.ts:812` | Watch hung or notifications dead, link up: timeouts for ever, no recovery. A sync that times out now probes with a battery read; silence ends the session. One timeout alone proves nothing, because some reads are unanswered on this firmware. | Fixed | "checkAlive ...", "a sync that times out" |
| 14 | Medium | `buds/client.ts` poll | Same for buds: 2 silent battery polls in a row, with no inbound traffic, end the session. | Fixed | "buds that go silent" |
| 15 | Medium | `buds/session.ts:108` | A truncated frame whose header promises up to 530 bytes held all later replies as its body: everything timed out until that many bytes came. Parser resets on a response timeout. | Fixed | "a truncated frame cannot swallow" |
| 16 | Medium | `buds/session.ts:158` | A throw from a device command handler left `feed` mid-loop and lost the frames behind it, and it ran in the native callback. Now per frame. The fuzz found no decoder that throws today, so this is a guard. | Fixed | "a frame that makes a handler throw", fuzz test |
| 17 | Medium | `buds/constants.ts` `ACK_DEVICE_COMMANDS`, now true | Device commands with bit 6 were left unanswered, justified only by the vendor. Now answered `FE DC BA 00 <op> 00 02 00 <sn> EF`. See the C0 section. | Fixed, UNVERIFIED | "a device command that expects a response" |
| 18 | Medium | `buds/client.ts:884` | Copied vendor echo window dropped every device ANC report for 1 s after a set, so an earbud press then stayed wrong on screen, with no ANC polling. Now only values we sent count as echoes. The log shows echoes are byte exact (12 of 12 sets). | Fixed | "a change on the device right after our own set" |
| 19 | Medium | `watch/client.ts:460` | Refused MTU failed the whole connect, for ever, on either of the two passes. It only costs speed; buds already treated it so. Falls back to 20 byte packets. | Fixed | "a watch that refuses it" |
| 20 | Medium | `watch/sync.ts:68` | Cursor ahead of the clock gave an inverted range, a "successful" empty sync, then a cursor move over everything since the last real sync. Now the bad cursor window, also for cursor <= 0. | Fixed | "a cursor from the future" |
| 21 | Medium | `watch/sync.ts:135` | A silent watch cost 9 s per frame for every frame, with `syncing` held. Stops after 3 failed in a row. The cursor stays, so the next sync gets the rest. | Fixed | "a watch that stopped answering" |
| 22 | Medium | `watch/files.ts:179` | A rewind loop had no limit and held the queue. It spun in microtasks with a fast link and hung the test process before the fix. Cap of 64, and a yield on each rewind. | Fixed | "a watch that rewinds for ever" |
| 23 | Medium | `watch/files.ts:240` | Result arriving during the end packet's gate: the wake was lost and the upload sat 60 s holding the queue, then reported success. | Fixed | "a result that beats the end packet's write" |
| 24 | Low | `plxCentral.ts` `disconnect` | A slow cancel finishing after a new connect ran `onDropped` on the new session. Fixed with an epoch. | Fixed | "a slow cancel does not take down" |
| 25 | Low | `plxCentral.ts:259` | CCCD polling could overrun the watch's 3 s step watchdog, so the retry started a second monitor and `AC` events arrived twice (the dedupe exempts them). Budget of 2.5 s. | Fixed | "subscribe stays inside its budget" |
| 26 | Low | `plxCentral.ts:355` | A refused scan start only rejected a voided promise: `scanning` stayed true and `startScan` returned early until stopped. | Fixed | "a scan that fails to start" |
| 28 | High | `watch/transport.ts` `enqueue`, `close` | From the data/UI reviewer. `close` only rejected waiters, so a queue step stuck on anything else kept the queue, and a stuck write kept `writeTail` into the next session. A step now races a close signal and `close` resets the write chain. | Fixed | "frees the queue", "a write that never settles" |
| 29 | Medium | `watch/client.ts` `transfer` | From the data/UI reviewer. Status packets keep extending the upload result wait, and the UI giving up does not stop the transfer. 90 s with no section sent ends the session, which frees the queue. Covers `installWatchFace` and `installImageFace`. | Fixed | "status chatter after the end packet", "a healthy transfer" |
| 30 | Medium | `DeviceManager.ts` `updateBudsDetails` | From the data/UI reviewer. Read, then `INSERT OR REPLACE` of the whole row: lost a concurrent edit, undid a battery or firmware write. Now column updates. `colorIndex` added to `DevicesRepository.update` (`db/repositories/devices.ts`, small change outside scope). | Fixed | "keeps what was written meanwhile", "an edit that lands after unbind" |
| 31 | Low | `DeviceManager.ts` `boot` | From the data/UI reviewer. A throw after subscribing (`getStatus`) made the retry subscribe every listener twice. Guarded. | Fixed | "a failure after subscribing" |
| 27 | Low | `phoneBridge.ts` | Delayed now-playing push had no catch. | Fixed | none, one line |

Test changes to existing cases: "never answered" (2) now expect the ack. The ANC echo test used an unrelated value as the echo and now uses the real one. The sleep range test had a cursor after its own `now`.

## The C0 frame

`FE DC BA C0 C4 00 02 09 04 EF` is opcode 0xC4 (`AdvDeviceRequest`), sn 9, op 4, not "op 4, undocumented" as the spec said (corrected there). JL names op 4 `ADV_REQUEST_OP_SYNC_DEVICE_INFO`, op 3 reconnect. It came with a 0x10 push 14 ms later, and the link dropped 5.9 s after. Not proven either way: that gap also fits a supervision timeout with the buds in the case, and no resend appears in the log. The next wire log settles it. Ops 3 and 4 still do nothing beyond the ack.

## Checked and found fine

- `AuthInbox` (3 s timers), `readQcy` waiters and `ancTail`: all settle on teardown.
- Transport `close` rejects waiters, releases the gate, resets reassembly and dedupe. Sequence numbers and the parser are per session on buds.
- Upload drop mid-transfer: `terminal` rejects, `settled` set, the sender wakes.
- `waitForLinkDown` and the restart wait: bounded, and cancelled by disconnect.
- Bind confirm never pressed: 60 s, then `WatchBindError`. On reconnect it retries with backoff.
- Adapter off/on quickly, double nudges: settle timers are harmless, `attempting` and `canTry` guard them.
- `expectReset` timer: `connect` and `disconnect` cancel it, so it cannot re-handshake a live session.
- Cursors advance only after their rows are saved. `saveDailyTotal` is a replace, so a midnight mislabel heals on the next sync.
- `onWatchSession` runs `syncNow` before `pushWeather` (another reviewer's change, kept). `src/devices/index.ts` uses `storesHydrated`, which replaced `settingsHydrated`.
- `pairClassic`, `removeBond`, wake lock calls: return promptly or are bounded in Kotlin (`PROXY_WAIT_MS`). Weather has the cloud client's timeout.
- `isDeviceConnected` agrees with ble-plx's own connection maps, and a stale true heals on the next failed step.
- `StatusThrottle`, listeners per reconnect, `reconcile` single flight, `watchSaved`.
- Stale store values `findWatch` and `camera`: UI only, cleared by the screen.

## Unverified risks

- Fragment gaps are undetected: `Reassembler` joins what it gets, and the XOR is logged, not enforced. A lost fragment in sleep or stress could decode short and still advance the cursor. Not fixed, because the index and XOR rules are unproven on a watch and rejecting wrongly would break every fragmented reply. No watch traffic has been logged yet. Check with the first watch log, then flip `UNVERIFIED_REJECT_BAD_INBOUND_XOR`.
- ACK of device commands: the firmware's reaction is unknown. Flag is one constant.
- Rewind after the end packet re-sends sections but not the end packet, bounded by the result timeout. Real behaviour unknown.
- Plx deadlines of 15 s to 25 s are guesses above RxAndroidBle's own timeouts. A timed-out call may still hold its native queue until those expire.
- `checkAlive` assumes the watch answers battery reads, which no log has shown yet. If it does not, a sync timeout causes a reconnect, not a wedge.
- Supervisor 120 s deadline can cut a restart pass if the owner is slow on the second confirm. It retries.
- Boot awaits foreground service calls before enabling supervisors. A hung `start` would stop connecting. Left to the native reviewer.

STATUS: COMPLETE
