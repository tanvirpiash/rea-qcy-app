/**
 * Transport contract shared by the watch and buds protocol layers.
 *
 * Protocol code depends only on these interfaces, so it runs under `bun test`
 * with a fake link and never imports react-native-ble-plx.
 */

export interface ScanResult {
  id: string;
  name: string | null;
  rssi: number;
  /** Manufacturer data keyed by company id, without the 2 company id bytes. */
  manufacturerData: Map<number, Uint8Array>;
  serviceUuids: string[];
}

export interface GattCharacteristic {
  serviceUuid: string;
  uuid: string;
  isWritableWithResponse: boolean;
  isWritableWithoutResponse: boolean;
  isNotifiable: boolean;
  isIndicatable: boolean;
  isReadable: boolean;
}

export type LinkState = "disconnected" | "connecting" | "connected" | "disconnecting";
export type Unsubscribe = () => void;

/**
 * One connected GATT peer. UUIDs are lowercase 128-bit strings. Every promise here settles, even
 * if the stack never answers: the protocol layers hold their queues across these awaits.
 */
export interface GattLink {
  readonly deviceId: string;
  readonly state: LinkState;
  readonly mtu: number;
  /**
   * Why the link last went down: the stack's error with its GATT status, or the app asking. Read
   * when the state turns disconnected. Null when it never came up, as the failed connect's own
   * error says why. Optional so test fakes need not carry it.
   */
  readonly dropReason?: string | null;
  connect(options?: { timeoutMs?: number }): Promise<void>;
  disconnect(): Promise<void>;
  requestMtu(mtu: number): Promise<number>;
  discover(): Promise<GattCharacteristic[]>;
  /** Resolves once the CCCD write has completed. */
  subscribe(
    serviceUuid: string,
    characteristicUuid: string,
    onValue: (value: Uint8Array) => void,
  ): Promise<Unsubscribe>;
  read(serviceUuid: string, characteristicUuid: string): Promise<Uint8Array>;
  write(
    serviceUuid: string,
    characteristicUuid: string,
    value: Uint8Array,
    options?: { withResponse?: boolean },
  ): Promise<void>;
  onStateChange(listener: (state: LinkState) => void): Unsubscribe;
}

export interface BleCentral {
  isPoweredOn(): Promise<boolean>;
  startScan(onResult: (result: ScanResult) => void, onError?: (error: Error) => void): void;
  stopScan(): void;
  link(deviceId: string): GattLink;
}

/**
 * Every wire byte passes through here so a first hardware run can be debugged.
 * Clients must call it for all traffic.
 */
export interface WireLog {
  record(entry: {
    at: number;
    device: "watch" | "buds";
    direction: "tx" | "rx" | "event";
    characteristic?: string;
    data?: Uint8Array;
    note?: string;
  }): void;
}

export const nullWireLog: WireLog = { record() {} };
