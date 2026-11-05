/** Public API of the watch protocol layer. Pure TS, no React Native imports. */

export {
  isUteBackendModel,
  parseBindQr,
  parseWatchAdvert,
  parseWatchManufacturerData,
  type WatchAdvert,
} from "./advert";
export {
  effectiveMaxPacket,
  type FunctionLists,
  hasFunction,
  NAMED_FUNCTION_BITS,
  parseFunctionLists,
  S7_CAPABILITIES,
  supportedServices,
} from "./capabilities";
export {
  type ClientEventMap,
  type ConnectResult,
  WatchClient,
  type WatchClientOptions,
  type WatchConnectionState,
} from "./client";
export * from "./commands/alarms";
export * from "./faceBin";
export {
  buildImageFacePayload,
  crc32,
  FACE_FILE_HEADER,
  FACE_OPERATE,
  FACE_TYPE,
  type FaceFileCheck,
  type FaceFileHeader,
  type ImageFaceConfig,
  type ImageFaceInfo,
  parseFaceFile,
  rgbaToRgb565,
  type WatchFaceInfo,
  type WatchFaceParams,
} from "./commands/faces";
export {
  GENDER,
  type HeartRateRecord,
  type LiveMinute,
  type MotionDetail,
  type MotionGoal,
  type MotionState,
  type MotionSummary,
  type OxygenRecord,
  type StateFrame,
  type StepRecord,
  type UserProfile,
} from "./commands/fitness";
export {
  type ActivityRemind,
  type HeartRateZones,
  type PaceZones,
  REMIND_CYCLE_EVERYDAY,
  type RemindConfig,
  type StressSample,
  WARNING_TYPE,
  type WarningEvents,
} from "./commands/health";
export {
  buildMenstrualCycle,
  MENSTRUAL_ABILITY,
  MENSTRUAL_CAPABILITY,
  type MenstrualCycle,
  type MenstrualNotify,
} from "./commands/menstrual";
export { MUSIC_STATUS, type MusicPlayInfo, PLAY_STATE } from "./commands/music";
export { type Contact, type MessageConvention, type WatchMessage } from "./commands/notifications";
export {
  type BatteryInfo,
  type Bt3State,
  CAMERA_STATUS,
  DATE_FORMAT,
  type DefaultConfiguration,
  type DeviceInfo,
  type DoNotDisturb,
  FIND_STATE,
  LENGTH_UNIT,
  TIME_FORMAT,
  type TimeClockInfo,
  type TimeClockReading,
  type TwoWaySettings,
  WATCH_LANGUAGE,
  type WorldClock,
  zoneFromOffsetSeconds,
} from "./commands/settings";
export {
  buildSleepRows,
  deviceZoneOffset,
  SLEEP_TYPE,
  type SleepRecord,
  type SleepRow,
  type SleepSession,
  type SleepStage,
  summarizeSleep,
  type ZoneOffset,
} from "./commands/sleep";
export {
  type DayWeather,
  type FutureWeather,
  type HourWeather,
  TEMPERATURE_UNIT,
  type TodayWeather,
  WEATHER_ERROR,
  weatherCodeFromQWeather,
} from "./commands/weather";
export {
  type DeviceOperatorConfig,
  type DeviceOperatorState,
  type GpsFix,
  type GpsPoint,
  type GpsTrack,
  type PaceEntry,
  type RecordDetailPage,
  type RecordSummary,
  type RecordSummaryReport,
  realTimeEcho,
  sportStateOf,
  WORKOUT_OPERATOR,
  type WorkoutManageInfo,
  type WorkoutPace,
  type WorkoutRealTimeData,
  type WorkoutRealTimeReport,
  type WorkoutRecordRef,
  type WorkoutSample,
} from "./commands/workouts";
export {
  DEFAULT_TIMING,
  GATT,
  VENDOR_MESSAGE_TYPE,
  WATCH_COMPANY_ID,
  WATCH_MODEL_ID,
  type WatchTiming,
} from "./constants";
export {
  WatchBindError,
  WatchDisconnectedError,
  WatchFileError,
  WatchParameterError,
  WatchTimeoutError,
} from "./errors";
export {
  type DeviceEvent,
  FITNESS_UPDATE,
  MUSIC_CONTROL,
  NOTIFY_TYPE,
  type WatchEventMap,
  type WatchEventName,
} from "./events";
export {
  checkFirmware,
  compareFirmwareVersions,
  type FirmwareCheck,
  type FirmwareRelease,
  parseFirmwareRelease,
} from "./firmware";
export {
  computeSyncRange,
  type FitnessSyncResult,
  nextCursor,
  type SleepSyncResult,
  type StressSyncResult,
  type SyncCursors,
  type SyncKind,
  type SyncRange,
  type WorkoutRecord,
  type WorkoutSyncResult,
} from "./sync";
