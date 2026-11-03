/**
 * The wire: one write at a time, stop-and-wait after each packet, one request at a time.
 * Spec 3.5. All traffic goes through the WireLog.
 */

import type { GattLink, Unsubscribe, WireLog } from "../../ble/types";
import { hex } from "../../lib/bytes";
import { type Command, type Expect, matches, type Outbound, toPackets } from "./command";
import {
  DEFAULT_MAX_PACKET,
  DEFAULT_TIMING,
  GATT,
  UNVERIFIED_ACK_EVERY_FRAGMENT,
  UNVERIFIED_DEDUPE_RESETS_ON_REQUEST,
  UNVERIFIED_PREFER_WRITE_WITH_RESPONSE,
  UNVERIFIED_REJECT_BAD_INBOUND_XOR,
  type WatchTiming,
} from "./constants";
import { WatchDisconnectedError, WatchTimeoutError } from "./errors";
import {
  type InboundMessage,
  isBulkPacket,
  packetFlag,
  packetHead,
  Reassembler,
  releasesGate,
} from "./framing";

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Waiter {
  expect: Expect;
  what: string;
  timeoutMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  resolve: (message: InboundMessage) => void;
  reject: (error: Error) => void;
}

/** A response wait. Its timer starts at `arm()`, so slow fragmented writes do not eat it. */
export interface PendingResponse {
  promise: Promise<InboundMessage>;
  arm: () => void;
  cancel: () => void;
}

interface Deferred {
  promise: Promise<never>;
  reject: (error: Error) => void;
}

interface Gate {
  release: () => void;
  done: Promise<void>;
  arm: () => void;
}

/** What a multi-step operation may do while it owns the request queue. */
export interface WatchSession {
  readonly maxPacket: number;
  readonly timing: WatchTiming;
  exec<T>(command: Command<T>): Promise<T>;
  send(out: Outbound): Promise<void>;
  /** Gate-free write for bulk sections, resolves on write completion. */
  writeBulk(packet: Uint8Array): Promise<void>;
  expectMessage(expect: Expect, what: string, timeoutMs: number): PendingResponse;
  /** Sees every completed inbound message while subscribed. */
  /** `answered` is true when the message settled a command waiting for it. */
  subscribe(listener: (message: InboundMessage, answered: boolean) => void): Unsubscribe;
}

export const hexPrefix = (bytes: Uint8Array): string => hex(bytes.subarray(0, 4), "");

export class WatchTransport implements WatchSession {
  readonly timing: WatchTiming;
  maxPacket = DEFAULT_MAX_PACKET;
  /** Set from discovery. Defaults to the safer guess until 34F1's properties are known. */
  writeWithResponse = true;
  /** A write failed twice. The link may be dead with no drop event coming. */
  onWriteFailure: ((error: unknown) => void) | null = null;

  private attached = false;
  private unsubscribers: Unsubscribe[] = [];
  private readonly reassembler = new Reassembler();
  private readonly waiters: Waiter[] = [];
  private readonly listeners = new Set<(message: InboundMessage, answered: boolean) => void>();
  private gate: Gate | null = null;
  private lastPacketHex: string | null = null;
  private lastPacketAt = 0;
  private queueTail: Promise<unknown> = Promise.resolve();
  private writeTail: Promise<unknown> = Promise.resolve();
  /** Rejects at the next close, so that a step stuck on anything still gives up the queue. */
  private closing = this.nextClosing();

  constructor(
    private readonly link: GattLink,
    private readonly wireLog: WireLog,
    timing?: Partial<WatchTiming>,
    private readonly now: () => number = Date.now,
  ) {
    this.timing = { ...DEFAULT_TIMING, ...timing };
  }

  get isAttached(): boolean {
    return this.attached;
  }

  /** Sees every completed message, including ones that also satisfy a request. */
  subscribe(listener: (message: InboundMessage, answered: boolean) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  logEvent(note: string, data?: Uint8Array): void {
    this.wireLog.record({ at: this.now(), device: "watch", direction: "event", note, data });
  }

  /** Picks the write type from 34F1's properties, spec 2.1. */
  configureWriteType(canWithResponse: boolean, canWithoutResponse: boolean): void {
    this.writeWithResponse =
      canWithResponse && (UNVERIFIED_PREFER_WRITE_WITH_RESPONSE || !canWithoutResponse);
  }

  /** Marks the channel usable and takes ownership of the CCCD unsubscribes. */
  attach(unsubscribers: Unsubscribe[]): void {
    this.unsubscribers = unsubscribers;
    this.attached = true;
  }

  /** Feed for both notify characteristics. They are one inbound stream (spec 2.1). */
  onNotification(characteristic: string, value: Uint8Array): void {
    this.wireLog.record({
      at: this.now(),
      device: "watch",
      direction: "rx",
      characteristic,
      data: value,
    });
    if (value.length < 4) return;
    const head = packetHead(value);
    if (head < 0x01a2 || head > 0x01ef) return;
    if (releasesGate(value)) this.gate?.release();
    if (this.isDuplicate(value)) {
      this.logEvent("dropped duplicate notification", value);
      return;
    }
    // Only what could be part of the awaited message: unrelated traffic on a shared head, such as
    // a once a second report, would otherwise keep a lost reply waiting, and the queue with it.
    const flag = packetFlag(value);
    for (const waiter of this.waiters) {
      const { expect } = waiter;
      if (expect.head === head && (expect.flag === undefined || expect.flag === flag)) {
        this.touch(waiter);
      }
    }
    const message = this.reassembler.feed(value);
    if (message) this.dispatch(message);
  }

  /** Spec 3.5: identical to the previous accepted packet within 500 ms, unless byte 2 is 0xAC. */
  private isDuplicate(value: Uint8Array): boolean {
    const at = this.now();
    const text = hex(value, "");
    const duplicate =
      text === this.lastPacketHex &&
      at - this.lastPacketAt < this.timing.dedupeWindow &&
      value[2] !== 0xac;
    if (duplicate) return true;
    this.lastPacketHex = text;
    this.lastPacketAt = at;
    return false;
  }

  private dispatch(message: InboundMessage): void {
    if (!message.xorOk) {
      this.logEvent(`inbound XOR mismatch on ${hexPrefix(message.packet)}`, message.packet);
      if (UNVERIFIED_REJECT_BAD_INBOUND_XOR) return;
    }
    const index = this.waiters.findIndex((w) => matches(w.expect, message));
    if (index >= 0) {
      const [waiter] = this.waiters.splice(index, 1);
      if (waiter) {
        if (waiter.timer) clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    }
    for (const listener of Array.from(this.listeners)) listener(message, index >= 0);
  }

  private touch(waiter: Waiter): void {
    if (!waiter.armed) return;
    if (waiter.timer) clearTimeout(waiter.timer);
    waiter.timer = setTimeout(() => {
      this.dropWaiter(waiter);
      waiter.reject(new WatchTimeoutError(waiter.what));
    }, waiter.timeoutMs);
  }

  private dropWaiter(waiter: Waiter): void {
    const index = this.waiters.indexOf(waiter);
    if (index >= 0) this.waiters.splice(index, 1);
    if (waiter.timer) clearTimeout(waiter.timer);
    waiter.timer = null;
  }

  /** Registers a wait now, so a reply that beats the write completion still lands. */
  expectMessage(expect: Expect, what: string, timeoutMs: number): PendingResponse {
    let waiter!: Waiter;
    const promise = new Promise<InboundMessage>((resolve, reject) => {
      waiter = { expect, what, timeoutMs, timer: null, armed: false, resolve, reject };
    });
    // Callers may attach late; a rejection during a disconnect must never go unhandled.
    promise.catch(() => undefined);
    this.waiters.push(waiter);
    return {
      promise,
      arm: () => {
        if (!this.waiters.includes(waiter) || waiter.armed) return;
        waiter.armed = true;
        this.touch(waiter);
      },
      cancel: () => this.dropWaiter(waiter),
    };
  }

  get defaultRequestTimeout(): number {
    return this.maxPacket <= DEFAULT_MAX_PACKET
      ? this.timing.requestTimeoutLowMtu
      : this.timing.requestTimeout;
  }

  /** Writes one packet, then holds until a releasing notification or the 3 s gate timeout. */
  private writePacket(packet: Uint8Array, gated: boolean): Promise<void> {
    const run = async () => {
      if (!this.attached) throw new WatchDisconnectedError("write on a closed channel");
      const gate = gated ? this.openGate() : null;
      try {
        await this.linkWrite(packet);
        if (gate) {
          gate.arm();
          await gate.done;
        }
      } finally {
        if (gate && this.gate === gate) this.gate = null;
      }
    };
    const result = this.writeTail.then(run, run);
    this.writeTail = result.catch(() => undefined);
    return result;
  }

  private openGate(): Gate {
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    let released = false;
    const gate: Gate = {
      done,
      release: () => {
        released = true;
        if (timer) clearTimeout(timer);
        finish();
      },
      arm: () => {
        if (released) return;
        timer = setTimeout(() => {
          this.logEvent("gate timeout: no releasing notification, continuing");
          finish();
        }, this.timing.gateTimeout);
      },
    };
    this.gate = gate;
    return gate;
  }

  private async linkWrite(packet: Uint8Array): Promise<void> {
    const entry = {
      device: "watch",
      direction: "tx",
      characteristic: GATT.commandChar,
      data: packet,
    } as const;
    this.wireLog.record({ at: this.now(), ...entry });
    const write = () =>
      this.link.write(GATT.commandService, GATT.commandChar, packet, {
        withResponse: this.writeWithResponse,
      });
    try {
      await write();
    } catch {
      await sleep(this.timing.writeRetryDelay);
      this.wireLog.record({ at: this.now(), ...entry, note: "retry" });
      try {
        await write();
      } catch (error) {
        this.onWriteFailure?.(error);
        throw new WatchDisconnectedError(`write failed: ${String(error)}`);
      }
    }
  }

  writeBulk(packet: Uint8Array): Promise<void> {
    return this.writePacket(packet, !isBulkPacket(packet));
  }

  /** Sends every packet of an outbound through the stop-and-wait gate. */
  async send(out: Outbound): Promise<void> {
    const packets = toPackets(out, this.maxPacket);
    const lastIndex = packets.length - 1;
    for (const [index, packet] of packets.entries()) {
      // The end packet is always gated. The per-fragment hold is what spec 3.5 infers.
      const gated = !isBulkPacket(packet) && (index === lastIndex || UNVERIFIED_ACK_EVERY_FRAGMENT);
      await this.writePacket(packet, gated);
    }
  }

  private async run<T>(command: Command<T>): Promise<T> {
    if (!this.attached) throw new WatchDisconnectedError();
    if (UNVERIFIED_DEDUPE_RESETS_ON_REQUEST) this.lastPacketHex = null;
    const pending = this.expectMessage(
      command.expect,
      hex(command.out.kind === "short" ? command.out.bytes.subarray(0, 4) : Uint8Array.of()) ||
        `frag ${command.expect.head.toString(16)}/${command.expect.flag?.toString(16)}`,
      command.timeoutMs ?? this.defaultRequestTimeout,
    );
    try {
      await this.send(command.out);
    } catch (error) {
      pending.cancel();
      throw error;
    }
    pending.arm();
    return command.decode(await pending.promise);
  }

  /** Inside an exclusive section this does not queue again. */
  exec<T>(command: Command<T>): Promise<T> {
    return this.run(command);
  }

  private nextClosing(): Deferred {
    let reject!: (error: Error) => void;
    const promise = new Promise<never>((_, rejectPromise) => {
      reject = rejectPromise;
    });
    promise.catch(() => undefined);
    return { promise, reject };
  }

  /** FIFO request queue: one request at a time, spec 3.5 and 5d.2. */
  enqueue<T>(work: (session: WatchSession) => Promise<T>): Promise<T> {
    const run = () => Promise.race([work(this), this.closing.promise]);
    const result = this.queueTail.then(run, run);
    this.queueTail = result.catch(() => undefined);
    return result;
  }

  request<T>(command: Command<T>): Promise<T> {
    return this.enqueue((session) => session.exec(command));
  }

  /** Spec 3.6: rejects everything in flight. */
  close(reason: string): void {
    this.attached = false;
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers = [];
    this.gate?.release();
    this.gate = null;
    for (const waiter of this.waiters.splice(0)) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(new WatchDisconnectedError(reason));
    }
    this.reassembler.reset();
    this.lastPacketHex = null;
    this.closing.reject(new WatchDisconnectedError(reason));
    this.closing = this.nextClosing();
    // A write stuck in the last session must not hold the first one of the next.
    this.writeTail = Promise.resolve();
  }
}
