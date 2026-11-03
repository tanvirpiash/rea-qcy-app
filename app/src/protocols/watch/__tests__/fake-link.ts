/** A fake GattLink that scripts a watch. Replies run on the write, as notifications would. */

import type {
  GattCharacteristic,
  GattLink,
  LinkState,
  Unsubscribe,
  WireLog,
} from "../../../ble/types";
import { fromHex, hex } from "../../../lib/bytes";
import { DEFAULT_TIMING, GATT, type WatchTiming } from "../constants";

export const FAST_TIMING: Partial<WatchTiming> = Object.fromEntries(
  Object.keys(DEFAULT_TIMING).map((k) => [k, 1]),
);
FAST_TIMING.gateTimeout = 20;
FAST_TIMING.requestTimeout = 40;
FAST_TIMING.requestTimeoutLowMtu = 40;
FAST_TIMING.setupStepTimeout = 40;
FAST_TIMING.discoveryTimeout = 40;
FAST_TIMING.watchConfirmTimeout = 60;
FAST_TIMING.accountTimeout = 40;
FAST_TIMING.restartDisconnectTimeout = 40;
FAST_TIMING.uploadReadyTimeout = 40;
FAST_TIMING.uploadWindowTimeout = 10;
FAST_TIMING.uploadResultTimeout = 60;
FAST_TIMING.transferStallTimeout = 1000;
FAST_TIMING.gpsFileTimeout = 40;
FAST_TIMING.dedupeWindow = 500;

const char = (serviceUuid: string, uuid: string, props: Partial<GattCharacteristic>) => ({
  serviceUuid,
  uuid,
  isWritableWithResponse: false,
  isWritableWithoutResponse: false,
  isNotifiable: false,
  isIndicatable: false,
  isReadable: false,
  ...props,
});

export const S7_GATT: GattCharacteristic[] = [
  char(GATT.capabilityService, GATT.capabilityChar, { isReadable: true }),
  char(GATT.capabilityService, GATT.notifyA, { isNotifiable: true }),
  char(GATT.commandService, GATT.commandChar, { isWritableWithResponse: true, isReadable: true }),
  char(GATT.commandService, GATT.notifyB, { isNotifiable: true }),
];

export interface WriteRecord {
  packet: Uint8Array;
  withResponse: boolean | undefined;
}

export class FakeLink implements GattLink {
  readonly deviceId = "AA:BB:CC:DD:EE:FF";
  state: LinkState = "disconnected";
  dropReason: string | null | undefined = undefined;
  mtu = 23;
  negotiatedMtu = 247;
  characteristics = S7_GATT;
  /** Read values, 20 bytes each. 34F1 starts with the max write length 0x00F4 = 244. */
  reads: Record<string, Uint8Array> = {
    [GATT.capabilityChar]: new Uint8Array(20),
    [GATT.commandChar]: fromHex("00 F4 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00"),
  };
  writes: WriteRecord[] = [];
  /** Called per write with the hex of the packet, no separators, uppercase. */
  onWrite: (packet: Uint8Array, link: FakeLink) => void = () => {};
  connects = 0;
  subscribed: string[] = [];
  mtuRequests = 0;
  failNextWrites = 0;
  private notifyHandlers = new Map<string, (value: Uint8Array) => void>();
  private stateListeners = new Set<(state: LinkState) => void>();

  private setState(state: LinkState): void {
    this.state = state;
    for (const listener of Array.from(this.stateListeners)) listener(state);
  }

  async connect(): Promise<void> {
    this.connects++;
    this.setState("connected");
  }

  async disconnect(): Promise<void> {
    this.setState("disconnected");
  }

  /** The watch drops the link. */
  drop(): void {
    this.setState("disconnected");
  }

  async requestMtu(mtu: number): Promise<number> {
    this.mtuRequests++;
    this.mtu = Math.min(mtu, this.negotiatedMtu);
    return this.mtu;
  }

  async discover(): Promise<GattCharacteristic[]> {
    return this.characteristics;
  }

  async subscribe(
    _service: string,
    characteristic: string,
    onValue: (value: Uint8Array) => void,
  ): Promise<Unsubscribe> {
    this.subscribed.push(characteristic);
    this.notifyHandlers.set(characteristic, onValue);
    return () => this.notifyHandlers.delete(characteristic);
  }

  async read(_service: string, characteristic: string): Promise<Uint8Array> {
    return this.reads[characteristic] ?? new Uint8Array();
  }

  async write(
    _service: string,
    _characteristic: string,
    value: Uint8Array,
    options?: { withResponse?: boolean },
  ): Promise<void> {
    if (this.failNextWrites > 0) {
      this.failNextWrites--;
      throw new Error("write failed");
    }
    this.writes.push({ packet: value.slice(), withResponse: options?.withResponse });
    this.onWrite(value, this);
  }

  onStateChange(listener: (state: LinkState) => void): Unsubscribe {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** Sends a notification on 34F2, or 35F2 when asked. */
  notify(data: string | Uint8Array, characteristic: string = GATT.notifyB): void {
    const value = typeof data === "string" ? fromHex(data) : data;
    this.notifyHandlers.get(characteristic)?.(value);
  }

  get writtenHex(): string[] {
    return this.writes.map((w) => hex(w.packet));
  }
}

export interface LogEntry {
  direction: string;
  note?: string;
  data?: Uint8Array;
}

export class MemoryLog implements WireLog {
  entries: LogEntry[] = [];
  record(entry: { direction: string; note?: string; data?: Uint8Array }): void {
    this.entries.push(entry);
  }
  get notes(): string[] {
    return this.entries.flatMap((e) => (e.note ? [e.note] : []));
  }
}

/** The watch side of the handshake. `account` is the status for setHonorAccount. */
export function scriptHandshake(link: FakeLink, account = 0): (packet: Uint8Array) => boolean {
  return (packet) => {
    const text = hex(packet, "");
    if (text === "01E7AB020101") {
      link.notify("01 E7 AB 02 01 00");
      link.notify("01 E7 AC 02 01 01");
      return true;
    }
    if (text.startsWith("01E7AB01")) {
      link.notify(Uint8Array.of(0x01, 0xe7, 0xab, 0x01, 0x01, account));
      return true;
    }
    return false;
  };
}

/** Acks everything that is not the handshake: echoes head and flag, FD for end packets. */
export function ackAll(link: FakeLink, packet: Uint8Array): void {
  const fd = packet[4] === 0xfd;
  link.notify(Uint8Array.of(packet[0]!, packet[1]!, packet[2]!, packet[3]!, fd ? 0xfd : 0, 0));
}
