/** Packet framing, reassembly and the stop-and-wait filters (spec 3.3 to 3.5). */

import { FRAME_END, MAX_FRAGMENT_PACKETS } from "./constants";
import { WatchParameterError } from "./errors";

export const packetHead = (p: Uint8Array): number => (p[0]! << 8) | p[1]!;
export const packetFlag = (p: Uint8Array): number => (p[2]! << 8) | p[3]!;
const keyOf = (head: number, flag: number): number => head * 0x10000 + flag;

export function xorOf(...parts: Uint8Array[]): number {
  let xor = 0;
  for (const part of parts) for (const byte of part) xor ^= byte;
  return xor;
}

/** Spec 3.3. Throws on empty data and on messages that would collide with the end marker. */
export function fragment(
  head: number,
  flag: number,
  data: Uint8Array,
  maxPacket: number,
): Uint8Array[] {
  if (data.length === 0) throw new WatchParameterError("empty fragmented message");
  const chunk = maxPacket - 5;
  const count = Math.ceil(data.length / chunk);
  if (count > MAX_FRAGMENT_PACKETS) {
    throw new WatchParameterError(`message needs ${count} packets, the limit is 253`);
  }
  const header = [head >> 8, head & 0xff, flag >> 8, flag & 0xff];
  const out: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const body = data.subarray(i * chunk, (i + 1) * chunk);
    const packet = new Uint8Array(5 + body.length);
    packet.set(header);
    packet[4] = i;
    packet.set(body, 5);
    out.push(packet);
  }
  out.push(Uint8Array.from([...header, FRAME_END, xorOf(...out)]));
  return out;
}

export interface FramingRule {
  index: 1 | 2;
  /** Bytes of the first packet's payload that are not message data (`total` fields). */
  skipFirst?: number;
}

const ONE: FramingRule = { index: 1 };
const TWO: FramingRule = { index: 2 };

/** Which watch-to-app messages are fragmented. It is per flag, not visible in a packet (3.4). */
const FRAMING = new Map<number, FramingRule>([
  [keyOf(0x01a4, 0xaaaa), ONE],
  [keyOf(0x01a5, 0xaa01), ONE],
  [keyOf(0x01a5, 0xaa03), ONE],
  [keyOf(0x01a6, 0xaa01), ONE],
  [keyOf(0x01b1, 0xaaaa), ONE],
  [keyOf(0x01c0, 0xacac), ONE],
  [keyOf(0x01c3, 0xaaaa), ONE],
  [keyOf(0x01c6, 0xaa01), ONE],
  [keyOf(0x01c6, 0xaa02), ONE],
  [keyOf(0x01c6, 0xaa03), ONE],
  [keyOf(0x01c6, 0xac01), ONE],
  [keyOf(0x01c7, 0xaaaa), ONE],
  [keyOf(0x01e1, 0xaa02), { index: 1, skipFirst: 2 }],
  [keyOf(0x01e3, 0xaaaa), ONE],
  [keyOf(0x01e3, 0xaa0b), ONE],
  [keyOf(0x01e3, 0xaa0c), ONE],
  [keyOf(0x01e5, 0xaaaa), ONE],
  [keyOf(0x01e5, 0xacac), ONE],
  [keyOf(0x01e8, 0xac01), ONE],
  [keyOf(0x01e8, 0xac02), ONE],
  [keyOf(0x01e9, 0xaa01), ONE],
  [keyOf(0x01eb, 0xaa01), ONE],
  [keyOf(0x01ec, 0xaaaa), ONE],
  [keyOf(0x01ec, 0xacac), ONE],
  [keyOf(0x01ec, 0xac04), ONE],
  [keyOf(0x01ed, 0xaa01), ONE],
  [keyOf(0x01ee, 0xac01), ONE],
  [keyOf(0x01c6, 0xaa04), TWO],
  [keyOf(0x01d1, 0xaa04), { index: 2, skipFirst: 4 }],
  [keyOf(0x01e1, 0xaa01), TWO],
  [keyOf(0x01e8, 0xaa01), TWO],
  [keyOf(0x01e8, 0xaa02), TWO],
  [keyOf(0x01e8, 0xaa03), TWO],
  [keyOf(0x01e8, 0xaa04), TWO],
  [keyOf(0x01e8, 0xaa09), TWO],
]);

export const framingRule = (head: number, flag: number): FramingRule | undefined =>
  FRAMING.get(keyOf(head, flag));

/** A complete inbound message. `packet` is the last packet, which is the only one for singles. */
export interface InboundMessage {
  head: number;
  flag: number;
  packet: Uint8Array;
  /** Reassembled data, or the bytes after the flag for a single packet. */
  payload: Uint8Array;
  fragmented: boolean;
  /** False when the end packet's XOR differs from the send rule. Logged, not rejected (3.4). */
  xorOk: boolean;
}

interface Stream {
  chunks: Uint8Array[];
  xor: number;
}

/** Reassembly keyed on (head, flag) so interleaved streams stay separate (spec 3.4). */
export class Reassembler {
  private readonly streams = new Map<number, Stream>();

  reset(): void {
    this.streams.clear();
  }

  /** Returns a message when one completes, null while a fragmented message is in flight. */
  feed(packet: Uint8Array): InboundMessage | null {
    const head = packetHead(packet);
    const flag = packetFlag(packet);
    const rule = framingRule(head, flag);
    if (!rule) {
      return {
        head,
        flag,
        packet,
        payload: packet.subarray(4),
        fragmented: false,
        xorOk: true,
      };
    }
    if (packet.length < 4 + rule.index) return null;
    const key = keyOf(head, flag);
    const isEnd =
      rule.index === 1
        ? packet[4] === FRAME_END
        : packet[4] === FRAME_END && packet[5] === FRAME_END;
    if (isEnd) return this.finish(key, head, flag, packet, rule);
    const index = rule.index === 1 ? packet[4]! : (packet[4]! << 8) | packet[5]!;
    let stream = this.streams.get(key);
    if (index === 0 || !stream) {
      stream = { chunks: [], xor: 0 };
      this.streams.set(key, stream);
    }
    stream.xor ^= xorOf(packet);
    const skip = index === 0 ? (rule.skipFirst ?? 0) : 0;
    stream.chunks.push(packet.subarray(4 + rule.index + skip));
    return null;
  }

  private finish(
    key: number,
    head: number,
    flag: number,
    packet: Uint8Array,
    rule: FramingRule,
  ): InboundMessage {
    const stream = this.streams.get(key);
    this.streams.delete(key);
    const chunks = stream?.chunks ?? [];
    const size = chunks.reduce((sum, c) => sum + c.length, 0);
    const payload = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      payload.set(chunk, offset);
      offset += chunk.length;
    }
    const received = packet[4 + rule.index];
    // With no data, most replies end on XOR 0 (01 E1 AA 02 FD 00), but an empty alarm list comes
    // as a bare header, dropped for lacking an index, then an end packet whose XOR covers its own
    // header (01 C7 AA AA, then 01 C7 AA AA FD 3B in the 2026-11-03 log).
    const xorOk =
      received === undefined ||
      received === (stream?.xor ?? 0) ||
      (!stream && received === xorOf(packet.subarray(0, 4 + rule.index)));
    return { head, flag, packet, payload, fragmented: true, xorOk };
  }
}

const hexKey = (text: string): number => {
  const v = parseInt(text, 16);
  return v;
};

/** Mid-stream packets of these do not release the gate; the end packet does (spec 3.5). */
const HOLD_UNTIL_END = new Map<number, 1 | 2>([
  [hexKey("01E1AA02"), 1],
  [hexKey("01C6AA04"), 2],
  [hexKey("01C7AAAA"), 1],
  [hexKey("01A4AAAA"), 1],
  [hexKey("01A5AA01"), 1],
  [hexKey("01C3AAAA"), 1],
  [hexKey("01C6AA01"), 1],
  [hexKey("01C6AA02"), 1],
  [hexKey("01C6AA03"), 1],
  [hexKey("01E1AA01"), 2],
  [hexKey("01B1AAAA"), 1],
  [hexKey("01E8AA01"), 2],
  [hexKey("01E8AA02"), 2],
  [hexKey("01E8AA03"), 2],
  [hexKey("01E3AAAA"), 1],
]);

/** These never release the gate (spec 3.5). */
const NEVER_RELEASE = new Set(
  (
    "01C5ACAC 01E2AC01 01E2AC03 01E2ACAC 01C0ACAC 01C0AC01 01C0AC02 01C0AC03 01E9AC01 01A4AC01 " +
    "01A5AC01 01A5AC02 01A5AC03 01A5AC04 01A5AC05 01E1AC03 01E1AC04 01E7AC01 01E7AC02 01C8AC01 " +
    "01D1AC01 01E6AC01 01E6AC02 01A2AC01 01E3AC01 01E4AC01 01E0AC01 01E0AC02 01E5ACAC 01E8AC01 " +
    "01E8AC02 01E9AC02 01E9AC03 01E9AC04"
  )
    .split(" ")
    .map(hexKey),
);

const prefix32 = (p: Uint8Array): number =>
  p[0]! * 0x1000000 + ((p[1]! << 16) | (p[2]! << 8) | p[3]!);

/** True when an inbound notification ends the stop-and-wait gate. */
export function releasesGate(packet: Uint8Array): boolean {
  if (packet.length < 4) return true;
  const key = prefix32(packet);
  if (NEVER_RELEASE.has(key)) return false;
  const hold = HOLD_UNTIL_END.get(key);
  if (hold === undefined) return true;
  // Exact byte positions replace the SDK's substring test, a safe simplification per spec 3.5.
  return hold === 1 ? packet[4] === FRAME_END : packet[4] === FRAME_END && packet[5] === FRAME_END;
}

/** Bulk file data is excluded from the gate when longer than 4 bytes (spec 3.5). */
export function isBulkPacket(packet: Uint8Array): boolean {
  if (packet.length <= 4) return false;
  const key = prefix32(packet);
  return key === 0x01e4ab01 || key === 0x01e4ab02 || key === 0x01e9ab04;
}
