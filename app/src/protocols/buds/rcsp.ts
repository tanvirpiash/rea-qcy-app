/**
 * JL RCSP framing (section 3): `FE DC BA | flag | opcode | lenHi lenLo | body | EF`.
 * Command body: `sn, [xmOpcode if opcode == 0x01], params`.
 * Response body: `status, sn, [xmOpcode if opcode == 0x01], payload`.
 */

import { concat, readU16be, u16be } from "@/lib/bytes";

import { OP, RCSP_MAX_BODY } from "./constants";

export const FLAG_COMMAND = 0x80;
export const FLAG_EXPECTS_RESPONSE = 0x40;

const PREFIX = [0xfe, 0xdc, 0xba];
const TERMINATOR = 0xef;
const HEADER_LENGTH = 7;
const FRAME_OVERHEAD = 8;

export interface RcspFrame {
  isCommand: boolean;
  expectsResponse: boolean;
  opcode: number;
  /** Null when the frame has an empty body: those carry no sn. */
  sn: number | null;
  /** Responses only. */
  status: number | null;
  xmOpcode: number | null;
  payload: Uint8Array;
  raw: Uint8Array;
}

export function encodeFrame(flag: number, opcode: number, body: Uint8Array | number[]): Uint8Array {
  if (body.length > RCSP_MAX_BODY) throw new RangeError(`RCSP body too long: ${body.length}`);
  return concat(PREFIX, [flag, opcode], u16be(body.length), body, [TERMINATOR]);
}

/** Flag C0: command that expects a response, what every vendor command uses (section 5). */
export function encodeCommand(
  opcode: number,
  sn: number,
  params: Uint8Array | number[] = [],
): Uint8Array {
  return encodeFrame(FLAG_COMMAND | FLAG_EXPECTS_RESPONSE, opcode, concat([sn & 0xff], params));
}

export function encodeResponse(
  opcode: number,
  sn: number,
  status: number,
  payload: Uint8Array | number[] = [],
): Uint8Array {
  return encodeFrame(0x00, opcode, concat([status & 0xff, sn & 0xff], payload));
}

export function decodeFrame(raw: Uint8Array): RcspFrame {
  const flag = raw[3]!;
  const opcode = raw[4]!;
  const body = raw.subarray(HEADER_LENGTH, raw.length - 1);
  const isCommand = (flag & FLAG_COMMAND) !== 0;
  const expectsResponse = (flag & FLAG_EXPECTS_RESPONSE) !== 0;
  const hasXm = opcode === OP.Data;
  const base = { isCommand, expectsResponse, opcode, raw };

  if (body.length === 0) {
    return { ...base, sn: null, status: null, xmOpcode: null, payload: body };
  }
  if (isCommand) {
    return {
      ...base,
      sn: body[0]!,
      status: null,
      xmOpcode: hasXm ? (body[1] ?? null) : null,
      payload: body.subarray(hasXm ? 2 : 1),
    };
  }
  return {
    ...base,
    status: body[0]!,
    sn: body[1] ?? null,
    xmOpcode: hasXm ? (body[2] ?? null) : null,
    payload: body.subarray(hasXm ? 3 : 2),
  };
}

/** Stream reassembly, section 3.4. Keeps partial data across notifications. */
export class FrameParser {
  private buffer: Uint8Array = new Uint8Array(0);

  /** `maxBody` can be lowered by target-info attr 13. */
  constructor(public maxBody = RCSP_MAX_BODY) {}

  push(chunk: Uint8Array): RcspFrame[] {
    this.buffer = concat(this.buffer, chunk);
    const frames: RcspFrame[] = [];
    let offset = 0;

    while (true) {
      offset = this.findPrefix(offset);
      const remaining = this.buffer.length - offset;
      if (remaining < HEADER_LENGTH) break;

      const length = readU16be(this.buffer, offset + 5);
      if (length > this.maxBody) {
        offset += 1;
        continue;
      }
      const total = length + FRAME_OVERHEAD;
      if (remaining < total) break;
      if (this.buffer[offset + HEADER_LENGTH + length] !== TERMINATOR) {
        offset += 1;
        continue;
      }
      frames.push(decodeFrame(this.buffer.slice(offset, offset + total)));
      offset += total;
    }

    this.buffer = this.buffer.slice(offset);
    return frames;
  }

  reset(): void {
    this.buffer = new Uint8Array(0);
  }

  get pendingBytes(): number {
    return this.buffer.length;
  }

  /** Index of the next full prefix, or of the first bytes that could start one. */
  private findPrefix(from: number): number {
    const data = this.buffer;
    for (let i = from; i < data.length; i++) {
      const available = Math.min(data.length - i, PREFIX.length);
      let matches = true;
      for (let j = 0; j < available; j++) {
        if (data[i + j] !== PREFIX[j]) {
          matches = false;
          break;
        }
      }
      if (matches) return i;
    }
    return data.length;
  }
}

/** ATT payload for a negotiated MTU: `max(mtu - 3, 20)` (section 2.2). */
export function attPayloadSize(mtu: number): number {
  return Math.max(mtu - 3, 20);
}

/** Splits a frame into writes of at most `attPayloadSize(mtu)` bytes. */
export function fragmentFrame(frame: Uint8Array, mtu: number): Uint8Array[] {
  const size = attPayloadSize(mtu);
  if (frame.length <= size) return [frame];
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < frame.length; offset += size) {
    chunks.push(frame.subarray(offset, offset + size));
  }
  return chunks;
}
