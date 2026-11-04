export type ServiceStateEvent = { running: boolean; error: string | null };

export type PostedNotification = {
  package: string;
  /** Either this or `text` may be empty, never both. */
  title: string;
  text: string;
  /** Only sent with an empty title. Null when the app's label cannot be read. */
  appLabel: string | null;
  /** Epoch ms, from StatusBarNotification.postTime. */
  time: number;
  key: string;
};

export type NotificationFilter = {
  /** Master switch, the vendor `notifyMessageSwitch`. */
  enabled: boolean;
  packages: string[];
  /** Forward apps outside `packages`, the vendor `default.other` row. */
  allowOthers?: boolean;
};

export type InstalledApp = { package: string; label: string };

export type CallStateEvent = {
  state: "ringing" | "offhook" | "idle";
  /** Null without READ_CALL_LOG, or for a withheld number. */
  number: string | null;
  /** Null without READ_CONTACTS, or when the number is not a contact. */
  contactName: string | null;
  /** True when the previous state was ringing, so offhook means answered. */
  wasRinging: boolean;
  time: number;
};

export type SmsEvent = {
  number: string;
  contactName: string | null;
  body: string;
  time: number;
};

export type MediaSession = {
  package: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  durationMs: number | null;
  positionMs: number | null;
  playing: boolean;
};

export type MediaChangedEvent = { session: MediaSession | null };

export type MediaCommand = "play" | "pause" | "playPause" | "next" | "previous";

export type VolumeState = { volume: number; max: number };

export type AdapterState = "off" | "turningOn" | "on" | "turningOff" | "unsupported";

export type BondState = "none" | "bonding" | "bonded";

export type ProfileName = "a2dp" | "hfp";

export type ProfileState = "disconnected" | "connecting" | "connected" | "disconnecting";

export type ClassicDevice = {
  address: string;
  name: string | null;
  bondState: BondState;
  type: "classic" | "le" | "dual" | "unknown";
};

export type CreateBondResult = { started: boolean; transport: "bredr" | "auto" };

/**
 * `unavailable` or `denied`: Android blocked the hidden API, so send the user to
 * `classicBluetooth.openSettings()`. Success is only known from `profileConnectionState`.
 */
export type HiddenCallResult = "requested" | "rejected" | "denied" | "unavailable";

export type ProfileCallResult = Record<ProfileName, HiddenCallResult>;

export type ProfileStates = Record<ProfileName, ProfileState>;

export type BondStateEvent = { address: string; state: BondState; previousState: BondState };

export type ProfileStateEvent = {
  profile: ProfileName;
  address: string;
  state: ProfileState;
  previousState: ProfileState;
};

export type FindPhoneStoppedEvent = { reason: "user" | "timeout" | "app" };

/** What app lock keeps natively, readable before anything renders. */
export type StoredAppLock = { enabled: boolean; lockAfter: string | null };

export type QcyEvents = {
  serviceState(event: ServiceStateEvent): void;
  notificationPosted(event: PostedNotification): void;
  callState(event: CallStateEvent): void;
  smsReceived(event: SmsEvent): void;
  mediaChanged(event: MediaChangedEvent): void;
  volumeChanged(event: VolumeState): void;
  bluetoothAdapterState(event: { state: AdapterState }): void;
  bondStateChanged(event: BondStateEvent): void;
  profileConnectionState(event: ProfileStateEvent): void;
  classicDeviceFound(event: ClassicDevice): void;
  classicDiscoveryState(event: { discovering: boolean }): void;
  findPhoneStopped(event: FindPhoneStoppedEvent): void;
  periodicTick(): void;
  /** The phone's clock was set or its time zone changed. Daylight saving sends neither. */
  timeChanged(): void;
  /** The bound buds are advertising with no link up. At most once a minute. */
  budsNearby(): void;
  /** A Bluetooth link came up, classic or LE. Dropped, not queued, when no listener is attached. */
  bluetoothLinkUp(event: { address: string }): void;
};

/** Long-lived work to run while the service is up. Runs in the app's normal JS runtime. */
export type BackgroundHandler = () => void | Promise<void>;
