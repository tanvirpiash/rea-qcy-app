/** The shape shared by every encoder: what to send, what answers it, how to read the answer. */

import { fragment, type InboundMessage } from "./framing";

export type Outbound =
  | { kind: "short"; bytes: Uint8Array }
  | { kind: "frag"; head: number; flag: number; data: Uint8Array };

export interface Expect {
  head: number;
  flag?: number;
  /** Only the end packet counts: byte 4 is 0xFD ("ack FD" in the spec). */
  fdOnly?: boolean;
  /** Extra test for commands whose byte 2 and 3 are not a flag. */
  test?: (message: InboundMessage) => boolean;
}

export interface Command<T> {
  out: Outbound;
  expect: Expect;
  decode: (message: InboundMessage) => T;
  timeoutMs?: number;
}

export const short = (...bytes: (number | number[] | Uint8Array)[]): Outbound => ({
  kind: "short",
  bytes: Uint8Array.from(bytes.flatMap((b) => (typeof b === "number" ? [b] : [...b]))),
});

export const frag = (head: number, flag: number, data: number[] | Uint8Array): Outbound => ({
  kind: "frag",
  head,
  flag,
  data: Uint8Array.from(data),
});

/** Any packet with this head and flag is success; bytes after the flag are unread (spec 5a.0). */
export const ack = (out: Outbound, head: number, flag: number): Command<void> => ({
  out,
  expect: { head, flag },
  decode: () => undefined,
});

/** Success only on `head flag FD ...`. */
export const ackFd = (out: Outbound, head: number, flag: number): Command<void> => ({
  out,
  expect: { head, flag, fdOnly: true },
  decode: () => undefined,
});

export const query = <T>(
  out: Outbound,
  head: number,
  flag: number,
  decode: (message: InboundMessage) => T,
): Command<T> => ({ out, expect: { head, flag }, decode });

/** A one-byte set: `<head> <flag> 01 <value>`. */
export const setByte = (head: number, flag: number, value: number): Command<void> =>
  ack(short(head >> 8, head & 0xff, flag >> 8, flag & 0xff, 1, value & 0xff), head, flag);

/** A bare query: `<head> <flag>`. */
export const bare = (head: number, flag: number): Outbound =>
  short(head >> 8, head & 0xff, flag >> 8, flag & 0xff);

/** The packets an outbound would produce at this packet size. */
export const toPackets = (out: Outbound, maxPacket: number): Uint8Array[] =>
  out.kind === "short" ? [out.bytes] : fragment(out.head, out.flag, out.data, maxPacket);

export function matches(expect: Expect, message: InboundMessage): boolean {
  if (message.head !== expect.head) return false;
  if (expect.flag !== undefined && message.flag !== expect.flag) return false;
  if (expect.fdOnly && message.packet[4] !== 0xfd) return false;
  return expect.test ? expect.test(message) : true;
}

/** Byte 5 of a `[head][flag][len][value]` reply. */
export const byte5 = (message: InboundMessage): number => message.packet[5] ?? 0;
