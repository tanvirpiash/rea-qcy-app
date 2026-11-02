import type { GattCharacteristic, GattLink, LinkState, WireLog } from "@/ble/types";
import { hex } from "@/lib/bytes";

import { BUDS_NOTIFY_UUID, BUDS_SERVICE_UUID, BUDS_WRITE_UUID } from "../constants";
import { encodeResponse, FrameParser, type RcspFrame } from "../rcsp";

const characteristic = (
  serviceUuid: string,
  uuid: string,
  flags: Partial<GattCharacteristic>,
): GattCharacteristic => ({
  serviceUuid,
  uuid,
  isWritableWithResponse: false,
  isWritableWithoutResponse: false,
  isNotifiable: false,
  isIndicatable: false,
  isReadable: false,
  ...flags,
});

export const BUDS_GATT_TABLE: GattCharacteristic[] = [
  characteristic("00001800-0000-1000-8000-00805f9b34fb", "00002a00-0000-1000-8000-00805f9b34fb", {
    isReadable: true,
  }),
  characteristic(BUDS_SERVICE_UUID, BUDS_WRITE_UUID, { isWritableWithResponse: true }),
  characteristic(BUDS_SERVICE_UUID, BUDS_NOTIFY_UUID, { isNotifiable: true }),
];

export interface FakeWrite {
  data: Uint8Array;
  withResponse: boolean | undefined;
}

/** Returns response bytes for a command frame, or null to stay silent. */
export type Responder = (frame: RcspFrame, link: FakeLink) => Uint8Array | null;

/** Answers status 0 with no data unless the responder returns something. */
export function ok(frame: RcspFrame, payload: Uint8Array | number[] = []): Uint8Array {
  return encodeResponse(frame.opcode, frame.sn!, 0, payload);
}

export class FakeLink implements GattLink {
  readonly deviceId = "AA:BB:CC:DD:EE:FF";
  state: LinkState = "disconnected";
  mtu = 23;
  negotiatedMtu = 512;
  table = BUDS_GATT_TABLE;
  /** Order of link calls, to check the connect sequence. */
  readonly calls: string[] = [];
  readonly writes: FakeWrite[] = [];
  readonly frames: RcspFrame[] = [];
  responder: Responder = (frame) => ok(frame);
  /** Maximum chunk the fake accepts: writes larger than this fail like a short ATT payload. */
  maxWrite = Number.POSITIVE_INFINITY;

  private readonly parser = new FrameParser();
  private notify: ((value: Uint8Array) => void) | null = null;
  private readonly stateListeners = new Set<(state: LinkState) => void>();

  async connect(): Promise<void> {
    this.calls.push("connect");
    this.setState("connected");
  }

  async disconnect(): Promise<void> {
    this.calls.push("disconnect");
    this.setState("disconnected");
  }

  async requestMtu(mtu: number): Promise<number> {
    this.calls.push(`mtu:${mtu}`);
    this.mtu = this.negotiatedMtu;
    return this.mtu;
  }

  async discover(): Promise<GattCharacteristic[]> {
    this.calls.push("discover");
    return this.table;
  }

  async subscribe(
    _service: string,
    characteristicUuid: string,
    onValue: (value: Uint8Array) => void,
  ): Promise<() => void> {
    this.calls.push(`subscribe:${characteristicUuid}`);
    this.notify = onValue;
    return () => {
      this.notify = null;
    };
  }

  async read(): Promise<Uint8Array> {
    throw new Error("Not used");
  }

  async write(
    _service: string,
    characteristicUuid: string,
    value: Uint8Array,
    options?: { withResponse?: boolean },
  ): Promise<void> {
    if (value.length > this.maxWrite) throw new Error(`Write too long: ${value.length}`);
    this.calls.push(`write:${characteristicUuid.slice(4, 8)}`);
    this.writes.push({ data: Uint8Array.from(value), withResponse: options?.withResponse });
    for (const frame of this.parser.push(value)) {
      this.frames.push(frame);
      const reply = this.responder(frame, this);
      if (reply) this.deliver(reply);
    }
    if (this.rawHandler) this.rawHandler(value);
  }

  /** Sees every write verbatim, for raw auth traffic. */
  rawHandler: ((value: Uint8Array) => void) | null = null;

  deliver(value: Uint8Array): void {
    queueMicrotask(() => this.notify?.(value));
  }

  onStateChange(listener: (state: LinkState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  setState(state: LinkState): void {
    this.state = state;
    for (const listener of this.stateListeners) listener(state);
  }

  framesFor(opcode: number): RcspFrame[] {
    return this.frames.filter((frame) => frame.opcode === opcode);
  }

  /** Payloads sent on opcode 0xFF, as spaced hex. */
  qcyPayloads(): string[] {
    return this.framesFor(0xff).map((frame) => hex(frame.payload));
  }
}

export class MemoryWireLog implements WireLog {
  readonly entries: Parameters<WireLog["record"]>[0][] = [];

  record(entry: Parameters<WireLog["record"]>[0]): void {
    this.entries.push(entry);
  }

  notes(): string[] {
    return this.entries.flatMap((entry) => (entry.note ? [entry.note] : []));
  }
}
