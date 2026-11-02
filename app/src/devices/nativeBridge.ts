/** What DeviceManager uses from qcy-native, as an interface so it can be faked in tests. */

import type {
  ClassicDevice,
  CreateBondResult,
  DeviceStatus,
  HiddenCallResult,
  MediaCommand,
  MediaSession,
  NotificationFilter,
  ProfileCallResult,
  QcyEvents,
  VolumeState,
  BondState,
  AdapterState,
} from "../../modules/qcy-native/types";

export interface NativeBridge {
  foregroundService: {
    start(status: DeviceStatus): Promise<void>;
    stop(): Promise<void>;
    isRunning(): boolean;
    setStatus(status: DeviceStatus): Promise<void>;
    getStatus(): DeviceStatus | null;
    setBoundDevice(address: string | null): Promise<void>;
    setAutoStartEnabled(enabled: boolean): Promise<void>;
    holdWakeLock(durationMs: number): Promise<void>;
    setPeriodicWake(intervalMs: number | null): Promise<void>;
    releaseWakeLock(): Promise<void>;
  };
  budsReady: {
    configure(config: {
      enabled: boolean;
      address: string | null;
      classicMac: string | null;
    }): Promise<void>;
    setLinkUp(up: boolean): void;
  };
  notifications: { setFilter(filter: NotificationFilter): Promise<void> };
  calls: { end(): Promise<boolean>; answer(): Promise<void> };
  sms: { send(number: string, text: string): Promise<void> };
  media: {
    getSession(): MediaSession | null;
    isPlaying(): boolean;
    command(command: MediaCommand): Promise<void>;
    getVolume(): VolumeState;
    setVolume(volume: number): Promise<void>;
  };
  classicBluetooth: {
    getAdapterState(): AdapterState;
    getBondedDevices(): Promise<ClassicDevice[]>;
    getBondState(address: string): Promise<BondState>;
    createBond(address: string): Promise<CreateBondResult>;
    removeBond(address: string): Promise<HiddenCallResult>;
    connectProfiles(address: string): Promise<ProfileCallResult>;
  };
  findPhone: {
    start(timeoutMs?: number): Promise<void>;
    stop(): Promise<void>;
  };
  addListener<K extends keyof QcyEvents>(event: K, listener: QcyEvents[K]): { remove(): void };
}
