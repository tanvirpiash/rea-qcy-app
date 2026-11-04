/**
 * Identifiers for the QCY Buds ANC (0x8072, JieLi) protocol.
 * Section numbers refer to docs/re/buds-protocol.md. Panel resolutions are in docs/work/buds-layer.md.
 */

export const BUDS_MODEL_ID = 0x8072;
export const BUDS_EXPECTED_FIRMWARE = "2.0.5";

export const COMPANY_ID_QCY = 0x521c;
/** Second vendor filter. Requires a 47 7E prefix, so 0x8072 can never pass it (section 1.1). */
export const COMPANY_ID_QCY_ALT = 0x522c;
export const COMPANY_ID_JL = 0x05d6;

export const BUDS_SERVICE_UUID = "0000a002-0000-1000-8000-00805f9b34fb";
export const BUDS_WRITE_UUID = "00000001-0000-1000-8000-00805f9b34fb";
export const BUDS_NOTIFY_UUID = "00000002-0000-1000-8000-00805f9b34fb";

export const RCSP_MAX_BODY = 530;

export const STATUS_OK = 0;
export const STATUS_BUSY = 3;

export const STATUS_NAMES: Record<number, string> = {
  0: "ok",
  1: "fail",
  2: "unknown command",
  3: "busy",
  4: "no resource",
  5: "crc error",
  6: "all-data crc error",
  7: "parameter error",
  8: "response over limit",
};

export const OP = {
  Data: 0x01,
  GetTargetInfo: 0x03,
  ResetAuthFlag: 0x06,
  GetSysInfo: 0x07,
  SetSysInfo: 0x08,
  SysInfoUpdate: 0x09,
  /** `FunctionCmd`: params `[function][cmd][extend...]`. */
  Function: 0x0e,
  /** `Command.CMD_SEARCH_DEVICE`, a plain RCSP command, not inside 0xFF. */
  SearchDevice: 0x19,
  SetAdvInfo: 0xc0,
  GetAdvInfo: 0xc1,
  AdvNotify: 0xc2,
  AdvDeviceRequest: 0xc4,
  QcyCustom: 0xff,
} as const;

/**
 * `RcspConstant` RING_* and SEARCH_TYPE_* (com/jieli/jl_rcsp).
 * UNVERIFIED: vendor app never sends this for 0x8072.
 */
export const SEARCH_TYPE_DEVICE = 1;
export const RING_OP = { stop: 0, ring: 1 } as const;
export const RING_WAY = { both: 0, left: 1, right: 2 } as const;
export type RingWay = keyof typeof RING_WAY;
export const RING_PLAYER_DEVICE = 1;
export const RING_DEFAULT_SECONDS = 60;

/**
 * `AttrAndFunCode` FUNCTION_BT_CMD_ID3_DATA_PUSH_SWITCH under function 0 (BT), as built by
 * `CommandBuilder.buildID3DataPushSwitch`. With music playing the buds otherwise push the track
 * position (op 0x09, attr 8) about once a second, 2003 of them in the 2026-11-04 log, and nothing
 * reads them. UNVERIFIED: the vendor app never sends it for 0x8072.
 */
export const ID3_PUSH_SWITCH = Uint8Array.of(0x00, 0x04);

/** ADV attribute numbers (section 5.3). */
export const ADV_ATTR = {
  ConnectedTime: 7,
  InEar: 8,
} as const;

/** Read selector of the QCY layer: `FE 01 id`. */
export const QCY_READ = 0xfe;

/** QCY command IDs carried in opcode 0xFF (section 6). */
export const QCY = {
  ResetDefault: 0x01,
  ClearPairing: 0x02,
  FactoryReset: 0x03,
  GameMode: 0x09,
  SleepMode: 0x10,
  PowerManager: 0x14,
  Balance: 0x16,
  Anc: 0x17,
  PairName: 0x18,
  ToneVolume: 0x1d,
  Standby: 0x1f,
  MultiEq: 0x20,
  MultiEq2: 0x22,
  DualDevice: 0x24,
  KeyFunction: 0x2b,
  Battery: 0x2f,
  Version: 0x30,
  EnvAdaptation: 0x32,
  // UNVERIFIED: 0x4D and 0x4F are from the spec, but layout 113, the only route to them in the
  // vendor UI, is absent from panel-32882. Firmware 2.0.5 may answer status 2.
  PhoneInfo: 0x4d,
  PhoneStatus: 0x4f,
} as const;

/**
 * Key events (section 5.9). Events 1..6 are the panel's rows. The rest come from the spec.
 * Firmware 2.0.5's key table (`FE 01 2B`) also returns 7..10, so quad and long have a slot there:
 * long press reads 07 (gaming) left and 0B (ANC) right. UNVERIFIED: whether it accepts writes to
 * them, and whether it detects four taps at all. The in-call events 21..30 are not in its table.
 */
export const KEY_EVENT = {
  leftSingle: 1,
  rightSingle: 2,
  leftDouble: 3,
  rightDouble: 4,
  leftTriple: 5,
  rightTriple: 6,
  leftQuad: 7,
  rightQuad: 8,
  leftLong: 9,
  rightLong: 10,
  callLeftSingle: 21,
  callRightSingle: 22,
  callLeftDouble: 23,
  callRightDouble: 24,
  callLeftTriple: 25,
  callRightTriple: 26,
  callLeftQuad: 27,
  callRightQuad: 28,
  callLeftLong: 29,
  callRightLong: 30,
} as const;
export type KeyEventName = keyof typeof KEY_EVENT;

/**
 * Key functions (section 5.9). 0x0B follows the capture ("ANC switching"), not the spec's "redial".
 * The panel lists 0..7 and 0x0B.
 * UNVERIFIED: values 8..10 are from the spec and have no panel row.
 */
export const KEY_FUNCTION = {
  none: 0,
  playPause: 1,
  previous: 2,
  next: 3,
  assistant: 4,
  volumeUp: 5,
  volumeDown: 6,
  gaming: 7,
  answer: 8,
  reject: 9,
  hold: 10,
  ancSwitch: 11,
} as const;

/** ANC scene `sub` byte, from the panel's composite IDs. */
export const ANC_SCENE_SUB = {
  noisy: 1,
  commuting: 2,
  indoor: 3,
  antiWind: 4,
  adaptive: 5,
} as const;
export type AncSceneKey = keyof typeof ANC_SCENE_SUB;

/** ANC mode byte, from the panel's composite IDs. */
export const ANC_MODE_BYTE = {
  noiseCanceling: 1,
  normal: 2,
  transparency: 3,
} as const;
export type AncModeKey = keyof typeof ANC_MODE_BYTE;

/**
 * Vendor quirk at QCM:495: the 10-band custom path always takes the 255 branch even though the
 * panel supplies iitType 2. Presets do send 2.
 * UNVERIFIED: the meaning of the filter type byte is unknown (section 10 item 7).
 */
export const CUSTOM_EQ_BAND_TYPE = 255;

/** Used when a preset has no type for a band (QCM:486). */
export const DEFAULT_EQ_BAND_TYPE = 255;

export const EQ_INDEX_CUSTOM_FIRST = 255;
export const EQ_INDEX_CUSTOM = 128;
export const EQ_MAX_BANDS = 10;
export const EQ_DEFAULT_BASE_GAIN_DB = -10;

/** Power manager values (section 5.9). */
export const POWER_OFF_NOW = 0;
export const POWER_OFF_DISABLED = 0xffff;
export const POWER_OFF_MAX_CUSTOM_MINUTES = 240;
export const POWER_OFF_PRESET_MINUTES = [15, 30, 60, 90] as const;

/** `EditPairdnameActivity` default `maxLength` (`SingleButtonItemView`). Applied to UTF-8 bytes. */
export const PAIR_NAME_MAX_LENGTH = 32;

/** Vendor allows at most 3 connected-type entries in the paired phone list (section 5.9). */
export const PHONE_ACTION = {
  connect: 1,
  forget: 2,
  disconnect: 3,
} as const;
export type PhoneActionName = keyof typeof PHONE_ACTION;

/**
 * Frames over MTU-3: the vendor relies on Android long writes on the control path (section 2.3).
 * UNVERIFIED: whether firmware accepts prepared writes is unknown. Chunking matches how the vendor
 * splits writes on this characteristic elsewhere, so the stream parser has seen it: it is the default.
 */
export const CHUNK_OVERSIZE_FRAMES = true;

/**
 * Bit 6 of a device command asks for a response, in the same framing OTA already answers with.
 * Seen on hardware as `C0 C4 .. 09 04`, a request with no reply from us. Staying silent leaves the
 * device waiting on a protocol step, whatever the vendor app did about it.
 * UNVERIFIED: no capture shows the firmware's reaction to an ack. Set false to go back to silence.
 */
export const ACK_DEVICE_COMMANDS = true;

/**
 * Whether a raw 17-byte `00 || R` notification before GetTargetInfo completes means the device
 * demands auth. Section 4.2 only describes this message inside a sequence the app starts.
 * UNVERIFIED: no capture shows firmware sending it unsolicited. This is the best reading of
 * "the device asks for auth".
 */
export const TREAT_UNSOLICITED_CHALLENGE_AS_AUTH_DEMAND = true;

/**
 * Mode 3 with sub 2 is the voice pass-through variant, shown as this composite both ways
 * (section 5.6). UNVERIFIED: Transparency in this panel is 0x030104, so this path should never
 * fire from the UI. Kept for device-initiated reports.
 */
export const ANC_VOICE_PASSTHROUGH_COMPOSITE = 0x030100;
