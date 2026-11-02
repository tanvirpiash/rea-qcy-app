/**
 * Protocol constants for the QCY Active GT ("S7", model 47860).
 * Source of truth: docs/re/watch-protocol.md. Nothing here has been checked on a watch.
 *
 * Every `UNVERIFIED_*` constant is a guess that one hardware run can settle. They are collected
 * here so a capture can flip them without touching protocol code, and they are listed in
 * docs/work/watch-layer.md.
 */

export const WATCH_COMPANY_ID = 0x521c;
export const WATCH_ADVERT_LENGTH = 10;
export const WATCH_MODEL_ID = 47860;
export const WATCH_BACKEND_MASK = 0xf000;
export const WATCH_BACKEND_UTE = 0xb000;

const base = (short: string) => `0000${short}-0000-1000-8000-00805f9b34fb`;

export const GATT = {
  capabilityService: base("55ff"),
  capabilityChar: base("35f1"),
  notifyA: base("35f2"),
  commandService: base("56ff"),
  commandChar: base("34f1"),
  notifyB: base("34f2"),
  jlService: base("ae00"),
  jlWrite: base("ae01"),
  jlNotify: base("ae02"),
} as const;

export const MTU_REQUEST = 247;
export const DEFAULT_MAX_PACKET = 20;
export const FRAME_END = 0xfd;
/** A message of 254 or more packets makes an index collide with the end marker (spec 3.3). */
export const MAX_FRAGMENT_PACKETS = 253;

/** All timing in one object so tests can shrink it. Values are milliseconds, spec section in comments. */
export interface WatchTiming {
  /** 2.3 step 1: wait after connect before discovery. */
  postConnectDelay: number;
  /** 2.3 step 2. */
  discoveryTimeout: number;
  discoveryRetryDelay: number;
  /** 2.3 step 5: per setup step watchdog, retried once. */
  setupStepTimeout: number;
  /** 2.3 step 4: settle after onMtuChanged. */
  mtuSettle: number;
  /** 3.5: stop-and-wait release wait. */
  gateTimeout: number;
  /** 3.5: a failed write is retried once after this delay. */
  writeRetryDelay: number;
  /** 3.5: identical inbound packets inside this window are dropped. */
  dedupeWindow: number;
  /** 3.5: a lone request waits 1 + 2 = 3 s. */
  requestTimeout: number;
  /** 3.5: the same wait when maxPacket <= 20 (1 + 9). */
  requestTimeoutLowMtu: number;
  /** 6b: downloadRecordGpsFile uses a fixed 60 s. */
  gpsFileTimeout: number;
  /** Replacement for the vendor 30 s bind timer, see 1.6: a longer limit is recommended. */
  watchConfirmTimeout: number;
  /** 4.2: wait for the setHonorAccount status. */
  accountTimeout: number;
  /** 4.2: reconnect delay after the expected restart on ACCOUNT_DIFFERENT. */
  restartReconnectDelay: number;
  /** How long to wait for the restart disconnect after ACCOUNT_DIFFERENT. */
  restartDisconnectTimeout: number;
  /** 5d.3: reconnect policy after an unexpected disconnect. */
  reconnectDelay: number;
  /** 1.7: reconnect after a watch reset event. */
  resetReconnectDelay: number;
  /** 5c.3 upload pacing. */
  uploadReadyTimeout: number;
  uploadWindowTimeout: number;
  uploadPause: number;
  uploadEndDelay: number;
  uploadResultTimeout: number;
  /** No section sent and no result for this long ends the session, longer than the result wait. */
  transferStallTimeout: number;
  /** 6a.4 fitness sync debounce. */
  fitnessDebounce: number;
}

export const DEFAULT_TIMING: WatchTiming = {
  postConnectDelay: 800,
  discoveryTimeout: 8000,
  discoveryRetryDelay: 500,
  setupStepTimeout: 3000,
  mtuSettle: 100,
  gateTimeout: 3000,
  writeRetryDelay: 20,
  dedupeWindow: 500,
  requestTimeout: 3000,
  requestTimeoutLowMtu: 10000,
  gpsFileTimeout: 60000,
  watchConfirmTimeout: 60000,
  accountTimeout: 5000,
  restartReconnectDelay: 8000,
  restartDisconnectTimeout: 15000,
  reconnectDelay: 30000,
  resetReconnectDelay: 10000,
  uploadReadyTimeout: 10000,
  uploadWindowTimeout: 5000,
  uploadPause: 20,
  uploadEndDelay: 500,
  uploadResultTimeout: 60000,
  transferStallTimeout: 90000,
  fitnessDebounce: 30000,
};

export const MAX_DISCOVERY_ATTEMPTS = 3;
export const MAX_AUTO_RECONNECTS = 2;
export const SETUP_STEP_ATTEMPTS = 2;
export const PAIRING_REQUEST_ATTEMPTS = 2;
export const UPLOAD_WINDOW_BYTES = 4096;
export const UPLOAD_PAUSE_EVERY_SECTIONS = 10;

/** Sync cursors, spec 5d.15 and 6a.4. */
export const SYNC_OVERLAP_SECONDS = 3600;
export const SYNC_FIRST_RUN_SECONDS = 864000;
export const SYNC_BAD_CURSOR_SECONDS = 604800;
export const SYNC_CURSOR_BACKOFF_SECONDS = 60;
export const FRAME_FETCH_ATTEMPTS = 3;
export const FRAME_GIVE_UP_AFTER = 3;

// UNVERIFIED: AB08 carries the vendor app numbering below, which conflicts with SDK MessageType
// (spec 5a.11, 9.1 item 2). It is what shipped, and TLV AB06 (package) is sent alongside it.
export const VENDOR_MESSAGE_TYPE = {
  qq: 1,
  wechat: 2,
  sms: 3,
  other: 4,
  facebook: 5,
  twitter: 6,
  whatsapp: 7,
  skype: 8,
  line: 11,
  linkedin: 12,
  instagram: 13,
  viber: 14,
  kakaotalk: 15,
  vkontakte: 16,
  snapchat: 17,
  gmail: 19,
  tumblr: 21,
  pinterest: 22,
  youtube: 23,
  telegram: 24,
  zalo: 27,
  imo: 28,
} as const;

// ---- Unverified readings, one hardware run decides each. ----

// UNVERIFIED: spec 3.5 infers the watch acks every fragment. If it does not, this costs 3 s per
// fragment; set to false to send fragments back to back.
export const UNVERIFIED_ACK_EVERY_FRAGMENT = true;

// UNVERIFIED: spec 2.1 says prefer write-with-response when 34F1 advertises it, 5c.1 says Android
// defaults to no-response when that property is set. They only disagree if 34F1 advertises both.
// Section 2.1 is followed because it gives an explicit TS instruction; the first connect logs it.
export const UNVERIFIED_PREFER_WRITE_WITH_RESPONSE = true;

// UNVERIFIED: the SDK keeps the dedupe state across requests, so a repeated set inside 500 ms has
// its identical ack dropped and times out. Clearing it when a request starts keeps the filter for
// repeats within one exchange and avoids that stall. Set to false for exact SDK behaviour.
export const UNVERIFIED_DEDUPE_RESETS_ON_REQUEST = true;

// UNVERIFIED: the SDK hardcodes byte 5 of setActivityRemind to 01, so it cannot disable. Sending
// the real flag is inferred from the query reply layout (spec 6a.8). False restores the SDK byte.
export const UNVERIFIED_ACTIVITY_REMIND_SENDS_ENABLE = true;

// UNVERIFIED: same defect and same reasoning for setBloodOxygenLowestRemind (spec 6a.8).
export const UNVERIFIED_SPO2_REMIND_SENDS_ENABLE = true;

// UNVERIFIED: tag 04 of setHeartRateZone sends anaerobicAdvance, not anaerobicRate. The firmware
// has only ever seen that (spec 5b, 9.3), so the SDK behaviour is kept. True sends anaerobicRate.
export const UNVERIFIED_HR_ZONE_TAG4_IS_ANAEROBIC_RATE = false;

// UNVERIFIED: tag 0x22 of setWorkoutRealTimeData declares length 1 and writes 4 bytes. Kept
// because the firmware has only ever seen that (spec 6b). False declares length 4.
export const UNVERIFIED_REALTIME_TAG22_KEEPS_BAD_LENGTH = true;

// UNVERIFIED: the ID is only ever digits in the vendor app, so non-digit IDs are refused (4.2).
export const UNVERIFIED_USER_ID_DIGITS_ONLY = true;

// UNVERIFIED: AA04 on the motion index is chosen by function list 2 bit 17 (spec 6a.2). What the
// watch does differently is unknown, and S7's bit is only known at runtime.
export const UNVERIFIED_HEALTH_EXPANSION = { list: 2, mask: 0x20000 } as const;

// UNVERIFIED: the SDK assumes width 2 for features 19 and up (spec 6a.5.1). A wrong width desyncs
// the rest of the frame, which then fails and is refetched.
export const UNVERIFIED_UNKNOWN_FEATURE_BYTES = 2;

// UNVERIFIED: a disconnect after the user ID, or status 1, is read as the S7 restart (spec 1.6,
// 4.2, 9.1 item 3). False fails the bind instead of reconnecting after 8 s.
export const UNVERIFIED_ACCOUNT_CHANGE_RESTARTS_WATCH = true;

// UNVERIFIED: the SDK skips GPS for sports 8 and 36, which the app treats as GPS sports. Spec 6b
// suggests a replacement could try them. False keeps the SDK list.
export const UNVERIFIED_SYNC_GPS_FOR_APP_SPORTS = true;

// UNVERIFIED: 18-byte watch-face records are chosen by function list 7 bit 14 (spec 5c.2).
export const UNVERIFIED_FACE_RECORD_18 = { list: 7, mask: 0x4000 } as const;

// UNVERIFIED: spec 3.5 and 6a.5 assume the watch's end-of-message XOR follows the send rule. The
// SDK never checks it, so a mismatch is logged and never rejected. True would reject.
export const UNVERIFIED_REJECT_BAD_INBOUND_XOR = false;

// UNVERIFIED: spec 5a.13 infers alarm query records carry no slot prefix on values.
export const UNVERIFIED_ALARM_QUERY_HAS_SLOT_PREFIX = false;

// UNVERIFIED: 6b leaves detail page startTime open (record start or page start). The SDK treats it
// as the record start and counts k across pages, which this follows.
export const UNVERIFIED_DETAIL_START_IS_RECORD_START = true;
