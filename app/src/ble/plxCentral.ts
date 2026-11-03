/**
 * react-native-ble-plx implementation of BleCentral and GattLink.
 *
 * Only a type is imported from ble-plx, the manager is passed in, so this file also runs under
 * `bun test`. src/ble/index.ts creates the one real BleManager.
 */

import type {
  BleError,
  BleManager,
  Characteristic,
  Device,
  Subscription,
} from "react-native-ble-plx";

import { DeadlineError, withDeadline } from "../lib/deadline";
import { parseManufacturerData, splitManufacturerValue } from "./advertisement";
import { base64ToBytes, bytesToBase64 } from "./base64";
import { describeBleError } from "./describeError";
import type {
  BleCentral,
  GattCharacteristic,
  GattLink,
  LinkState,
  ScanResult,
  Unsubscribe,
} from "./types";

export type PlxManager = Pick<
  BleManager,
  | "state"
  | "startDeviceScan"
  | "stopDeviceScan"
  | "connectToDevice"
  | "cancelDeviceConnection"
  | "isDeviceConnected"
  | "onDeviceDisconnected"
  | "discoverAllServicesAndCharacteristicsForDevice"
  | "servicesForDevice"
  | "characteristicsForDevice"
  | "requestMTUForDevice"
  | "readCharacteristicForDevice"
  | "writeCharacteristicWithResponseForDevice"
  | "writeCharacteristicWithoutResponseForDevice"
  | "monitorCharacteristicForDevice"
  | "readDescriptorForDevice"
>;

const CCCD = "00002902-0000-1000-8000-00805f9b34fb";
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
/**
 * The stack's own timeouts come first, so these only fire on a call that was never going to
 * settle. Every GattLink promise settles because of them, which is what lets the protocol layers
 * hold a queue across an await. `subscribeMs` stays under the watch's 3 s setup watchdog: going
 * over it would start a second monitor on the same characteristic.
 */
export interface PlxTiming {
  operationMs: number;
  discoveryMs: number;
  /** On top of the connect timeout. */
  connectGraceMs: number;
  cancelMs: number;
  subscribeMs: number;
}
const DEFAULT_PLX_TIMING: PlxTiming = {
  operationMs: 15_000,
  discoveryMs: 25_000,
  connectGraceMs: 5_000,
  cancelMs: 5_000,
  subscribeMs: 2_500,
};
const DEFAULT_MTU = 23;
/** ble-plx subscribes with QUICK_SETUP, so nothing reports the CCCD write. See `subscribe`. */
const CCCD_POLL_ATTEMPTS = 20;
const CCCD_POLL_MS = 50;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const lower = (uuid: string) => uuid.toLowerCase();

function toScanResult(device: Device): ScanResult {
  let manufacturerData = new Map<number, Uint8Array>();
  if (device.rawScanRecord)
    manufacturerData = parseManufacturerData(base64ToBytes(device.rawScanRecord));
  if (manufacturerData.size === 0 && device.manufacturerData) {
    manufacturerData = splitManufacturerValue(base64ToBytes(device.manufacturerData));
  }
  return {
    id: device.id,
    name: device.name ?? device.localName ?? null,
    rssi: device.rssi ?? 0,
    manufacturerData,
    serviceUuids: (device.serviceUUIDs ?? []).map(lower),
  };
}

function toGatt(c: Characteristic): GattCharacteristic {
  return {
    serviceUuid: lower(c.serviceUUID),
    uuid: lower(c.uuid),
    isWritableWithResponse: c.isWritableWithResponse,
    isWritableWithoutResponse: c.isWritableWithoutResponse,
    isNotifiable: c.isNotifiable,
    isIndicatable: c.isIndicatable,
    isReadable: c.isReadable,
  };
}

class PlxLink implements GattLink {
  private stateValue: LinkState = "disconnected";
  private mtuValue = DEFAULT_MTU;
  private dropReasonValue: string | null = null;
  private readonly listeners = new Set<(state: LinkState) => void>();
  private disconnectWatch: Subscription | null = null;
  private readonly monitors = new Set<Subscription>();
  /** Lets a slow connect or disconnect finish without touching what came after it. */
  private epoch = 0;

  constructor(
    private readonly manager: PlxManager,
    readonly deviceId: string,
    private readonly timing: PlxTiming,
  ) {}

  get state(): LinkState {
    return this.stateValue;
  }

  get mtu(): number {
    return this.mtuValue;
  }

  get dropReason(): string | null {
    return this.dropReasonValue;
  }

  private setState(state: LinkState): void {
    if (state === this.stateValue) return;
    this.stateValue = state;
    for (const listener of Array.from(this.listeners)) listener(state);
  }

  private clearMonitors(): void {
    for (const monitor of this.monitors) monitor.remove();
    this.monitors.clear();
  }

  private onDropped = (error?: BleError | null): void => {
    this.drop(error ? describeBleError(error) : "no error from the stack");
  };

  /** The reason is set first: listeners read it when they hear "disconnected". */
  private drop(reason: string): void {
    this.dropReasonValue = reason;
    this.disconnectWatch?.remove();
    this.disconnectWatch = null;
    // The native side already tore these down. Removing them only cancels dead transactions.
    this.clearMonitors();
    this.mtuValue = DEFAULT_MTU;
    this.setState("disconnected");
  }

  async connect(options?: { timeoutMs?: number }): Promise<void> {
    if (this.stateValue === "connected") return;
    const run = ++this.epoch;
    const { operationMs, connectGraceMs } = this.timing;
    const timeout = options?.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.setState("connecting");
    this.dropReasonValue = null;
    try {
      const already = await withDeadline(
        this.manager.isDeviceConnected(this.deviceId),
        operationMs,
        "connection check",
      );
      if (!already) {
        const device = await withDeadline(
          this.manager.connectToDevice(this.deviceId, { autoConnect: false, timeout }),
          timeout + connectGraceMs,
          "connect",
        );
        this.mtuValue = device.mtu || DEFAULT_MTU;
      }
    } catch (error) {
      if (error instanceof DeadlineError) this.cancelNative();
      if (run === this.epoch) this.setState("disconnected");
      throw error;
    }
    if (run !== this.epoch) throw new Error("connect superseded");
    this.disconnectWatch?.remove();
    this.disconnectWatch = this.manager.onDeviceDisconnected(this.deviceId, this.onDropped);
    this.setState("connected");
  }

  private cancelNative(): void {
    this.manager.cancelDeviceConnection(this.deviceId).catch(() => {});
  }

  async disconnect(): Promise<void> {
    if (this.stateValue === "disconnected") return;
    const run = ++this.epoch;
    this.setState("disconnecting");
    try {
      await withDeadline(
        this.manager.cancelDeviceConnection(this.deviceId),
        this.timing.cancelMs,
        "disconnect",
      );
    } catch {
      // Not connected any more, which is the wanted end state.
    }
    if (run === this.epoch) this.drop("closed by the app");
  }

  async requestMtu(mtu: number): Promise<number> {
    const device = await withDeadline(
      this.manager.requestMTUForDevice(this.deviceId, mtu),
      this.timing.operationMs,
      "mtu request",
    );
    this.mtuValue = device.mtu || this.mtuValue;
    return this.mtuValue;
  }

  private async listCharacteristics(): Promise<GattCharacteristic[]> {
    await this.manager.discoverAllServicesAndCharacteristicsForDevice(this.deviceId);
    const services = await this.manager.servicesForDevice(this.deviceId);
    const out: GattCharacteristic[] = [];
    for (const service of services) {
      const characteristics = await this.manager.characteristicsForDevice(
        this.deviceId,
        service.uuid,
      );
      out.push(...characteristics.map(toGatt));
    }
    return out;
  }

  discover(): Promise<GattCharacteristic[]> {
    return withDeadline(this.listCharacteristics(), this.timing.discoveryMs, "discovery");
  }

  /**
   * ble-plx's native monitor promise settles only when monitoring ends, and it uses QUICK_SETUP,
   * so the CCCD write is unobservable. GATT operations are serialised by RxAndroidBle's queue, so
   * a read of the CCCD runs after the write. Poll it until a notify or indicate bit is set; a
   * characteristic with an unreadable CCCD gets a short settle instead.
   *
   * After that a monitor error means the notify stream is gone. Nothing would report it otherwise,
   * and the session would be connected and deaf, so it ends the link.
   */
  async subscribe(
    serviceUuid: string,
    characteristicUuid: string,
    onValue: (value: Uint8Array) => void,
  ): Promise<Unsubscribe> {
    let failure: BleError | null = null;
    let subscribed = false;
    const monitor = this.manager.monitorCharacteristicForDevice(
      this.deviceId,
      serviceUuid,
      characteristicUuid,
      (error, characteristic) => {
        if (error) {
          failure = error;
          if (subscribed && this.monitors.delete(monitor)) void this.disconnect();
          return;
        }
        if (characteristic?.value) onValue(base64ToBytes(characteristic.value));
      },
    );
    this.monitors.add(monitor);
    const giveUpAt = Date.now() + this.timing.subscribeMs;
    try {
      for (let attempt = 0; attempt < CCCD_POLL_ATTEMPTS; attempt++) {
        if (failure) throw failure;
        const budget = giveUpAt - Date.now();
        if (budget <= 0) break;
        let enabled: boolean;
        try {
          const descriptor = await withDeadline(
            this.manager.readDescriptorForDevice(
              this.deviceId,
              serviceUuid,
              characteristicUuid,
              CCCD,
            ),
            budget,
            "CCCD read",
          );
          enabled = descriptor.value ? (base64ToBytes(descriptor.value)[0] ?? 0) !== 0 : false;
        } catch {
          await delay(CCCD_POLL_MS);
          break;
        }
        if (enabled) break;
        await delay(CCCD_POLL_MS);
      }
      if (failure) throw failure;
    } catch (error) {
      monitor.remove();
      this.monitors.delete(monitor);
      throw error;
    }
    subscribed = true;
    return () => {
      if (this.monitors.delete(monitor)) monitor.remove();
    };
  }

  async read(serviceUuid: string, characteristicUuid: string): Promise<Uint8Array> {
    const result = await withDeadline(
      this.manager.readCharacteristicForDevice(this.deviceId, serviceUuid, characteristicUuid),
      this.timing.operationMs,
      "read",
    );
    return base64ToBytes(result.value ?? "");
  }

  async write(
    serviceUuid: string,
    characteristicUuid: string,
    value: Uint8Array,
    options?: { withResponse?: boolean },
  ): Promise<void> {
    const encoded = bytesToBase64(value);
    const write =
      options?.withResponse === false
        ? this.manager.writeCharacteristicWithoutResponseForDevice(
            this.deviceId,
            serviceUuid,
            characteristicUuid,
            encoded,
          )
        : this.manager.writeCharacteristicWithResponseForDevice(
            this.deviceId,
            serviceUuid,
            characteristicUuid,
            encoded,
          );
    await withDeadline(write, this.timing.operationMs, "write");
  }

  onStateChange(listener: (state: LinkState) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export class PlxCentral implements BleCentral {
  private readonly links = new Map<string, PlxLink>();

  private readonly timing: PlxTiming;

  constructor(
    private readonly manager: PlxManager,
    timing?: Partial<PlxTiming>,
  ) {
    this.timing = { ...DEFAULT_PLX_TIMING, ...timing };
  }

  async isPoweredOn(): Promise<boolean> {
    return (await this.manager.state()) === "PoweredOn";
  }

  startScan(onResult: (result: ScanResult) => void, onError?: (error: Error) => void): void {
    // A refused start only rejects here, and the caller would think it is still scanning.
    this.manager
      .startDeviceScan(null, { allowDuplicates: true, scanMode: 2 }, (error, device) => {
        if (error) onError?.(error);
        else if (device) onResult(toScanResult(device));
      })
      .catch((error: Error) => onError?.(error));
  }

  stopScan(): void {
    this.manager.stopDeviceScan().catch(() => {});
  }

  /** One link per device, so a client that reconnects keeps the same object. */
  link(deviceId: string): GattLink {
    let link = this.links.get(deviceId);
    if (!link) {
      link = new PlxLink(this.manager, deviceId, this.timing);
      this.links.set(deviceId, link);
    }
    return link;
  }
}
