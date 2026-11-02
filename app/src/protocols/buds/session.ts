/**
 * Command/response correlation over RCSP frames (sections 2.3, 3.1, 3.3).
 * One write at a time, matching on opcode and sn, 2000 ms timeout, up to 3 resends with the same sn.
 */

import { ACK_DEVICE_COMMANDS, STATUS_OK } from "./constants";
import { BudsDisconnectedError, BudsTimeoutError } from "./errors";
import { encodeCommand, encodeResponse, FrameParser, fragmentFrame, type RcspFrame } from "./rcsp";

export const RESPONSE_TIMEOUT_MS = 2000;
export const MAX_RESENDS = 3;

export interface RequestOptions {
  timeoutMs?: number;
  resends?: number;
}

export interface RcspSessionOptions {
  /** Writes one chunk. Must resolve once the write completed. */
  writeChunk(chunk: Uint8Array): Promise<void>;
  getMtu(): number;
  chunkOversizeFrames: boolean;
  onDeviceCommand(frame: RcspFrame): void;
  /** A handler threw. The frames behind this one still get delivered. */
  onDeviceCommandError?(frame: RcspFrame, error: unknown): void;
  /** Frames that match no pending request. */
  onOrphanResponse?(frame: RcspFrame): void;
  responseTimeoutMs?: number;
}

interface PendingRequest {
  opcode: number;
  sn: number;
  frame: Uint8Array;
  resendsLeft: number;
  timeoutMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  resolve(frame: RcspFrame): void;
  reject(error: Error): void;
}

export class RcspSession {
  readonly parser = new FrameParser();
  private nextSn = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private writeTail: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: RcspSessionOptions) {}

  private key(opcode: number, sn: number): number {
    return (opcode << 8) | sn;
  }

  private allocateSn(opcode: number): number {
    for (let attempt = 0; attempt < 256; attempt++) {
      const sn = this.nextSn;
      this.nextSn = (this.nextSn + 1) & 0xff;
      if (!this.pending.has(this.key(opcode, sn))) return sn;
    }
    throw new RangeError("All sequence numbers are in flight");
  }

  /** Resolves with the response frame, whatever its status. Callers check the status. */
  request(
    opcode: number,
    params: Uint8Array | number[] = [],
    options: RequestOptions = {},
  ): Promise<RcspFrame> {
    const sn = this.allocateSn(opcode);
    const frame = encodeCommand(opcode, sn, params);
    return new Promise<RcspFrame>((resolve, reject) => {
      const entry: PendingRequest = {
        opcode,
        sn,
        frame,
        resendsLeft: options.resends ?? MAX_RESENDS,
        timeoutMs: options.timeoutMs ?? this.options.responseTimeoutMs ?? RESPONSE_TIMEOUT_MS,
        timer: null,
        resolve,
        reject,
      };
      this.pending.set(this.key(opcode, sn), entry);
      this.transmit(entry);
    });
  }

  /** Same frame as `request`, but nothing waits for the answer. A late reply is an orphan. */
  sendWithoutReply(opcode: number, params: Uint8Array | number[] = []): Promise<void> {
    return this.enqueueWrite(encodeCommand(opcode, this.allocateSn(opcode), params));
  }

  private transmit(entry: PendingRequest): void {
    this.enqueueWrite(entry.frame)
      .then(() => {
        if (this.pending.get(this.key(entry.opcode, entry.sn)) !== entry) return;
        entry.timer = setTimeout(() => this.onTimeout(entry), entry.timeoutMs);
      })
      .catch((error: unknown) => {
        this.settle(entry);
        entry.reject(error instanceof Error ? error : new Error(String(error)));
      });
  }

  private onTimeout(entry: PendingRequest): void {
    entry.timer = null;
    // Silence this long means any partial frame is dead. Its header may promise more bytes than
    // will ever come, and the parser would otherwise hold every later reply as that frame's body.
    this.parser.reset();
    if (entry.resendsLeft > 0) {
      entry.resendsLeft -= 1;
      this.transmit(entry);
      return;
    }
    this.settle(entry);
    entry.reject(
      new BudsTimeoutError(`No response to opcode 0x${entry.opcode.toString(16)} sn ${entry.sn}`),
    );
  }

  private settle(entry: PendingRequest): void {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    this.pending.delete(this.key(entry.opcode, entry.sn));
  }

  /** Serialised: the next chunk goes out only after the previous write completed. */
  private enqueueWrite(frame: Uint8Array): Promise<void> {
    const chunks = this.options.chunkOversizeFrames
      ? fragmentFrame(frame, this.options.getMtu())
      : [frame];
    const run = async () => {
      for (const chunk of chunks) await this.options.writeChunk(chunk);
    };
    const result = this.writeTail.then(run, run);
    this.writeTail = result.catch(() => undefined);
    return result;
  }

  /** Bypasses correlation: used for the framed auth reset and raw auth messages. */
  writeRaw(data: Uint8Array): Promise<void> {
    const run = () => this.options.writeChunk(data);
    const result = this.writeTail.then(run, run);
    this.writeTail = result.catch(() => undefined);
    return result;
  }

  feed(data: Uint8Array): void {
    for (const frame of this.parser.push(data)) {
      if (frame.isCommand) {
        if (ACK_DEVICE_COMMANDS && frame.expectsResponse && frame.sn !== null) {
          this.enqueueWrite(encodeResponse(frame.opcode, frame.sn, STATUS_OK)).catch(
            () => undefined,
          );
        }
        try {
          this.options.onDeviceCommand(frame);
        } catch (error) {
          this.options.onDeviceCommandError?.(frame, error);
        }
        continue;
      }
      const entry =
        frame.sn === null ? undefined : this.pending.get(this.key(frame.opcode, frame.sn));
      if (entry) {
        this.settle(entry);
        entry.resolve(frame);
      } else {
        this.options.onOrphanResponse?.(frame);
      }
    }
  }

  get inFlight(): number {
    return this.pending.size;
  }

  failAll(error: Error = new BudsDisconnectedError()): void {
    for (const entry of this.pending.values()) {
      this.settle(entry);
      entry.reject(error);
    }
  }
}
