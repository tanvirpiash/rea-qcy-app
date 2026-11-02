/** Message push, calls, contacts, SMS quick reply, SOS (spec 5a.10 to 5a.12). */

import { ackFd, bare, type Command, frag, query, setByte, short } from "../command";
import { bool, fitU8Length, parseTlv, readBe, tlv2, tlvMap, utf16be } from "../codec";
import { WatchParameterError } from "../errors";

const MESSAGE_TEXT_LIMIT = 244;
const MESSAGE_TEXT_KEEP = 238;
const ELLIPSIS = [0x00, 0x2e, 0x00, 0x2e, 0x00, 0x2e];

const truncateMessageText = (value: Uint8Array): Uint8Array =>
  value.length > MESSAGE_TEXT_LIMIT
    ? Uint8Array.from([...value.subarray(0, MESSAGE_TEXT_KEEP), ...ELLIPSIS])
    : value;

/** Newlines and CR both go out as LF (spec 5a.11). */
const contentBytes = (text: string): Uint8Array =>
  truncateMessageText(utf16be(text.replaceAll("\r", "\n"), true));

export interface WatchMessage {
  /** Vendor numbering, see VENDOR_MESSAGE_TYPE. */
  type: number;
  title?: string;
  content?: string;
  sourcePackage?: string;
  appName?: string;
  contact?: string;
  phoneNumber?: string;
  id?: number;
  vibrate?: boolean;
}

export function encodeMessage(m: WatchMessage): Uint8Array {
  const out: number[] = [];
  const text = (id: number, value: Uint8Array) => {
    if (value.length > 0) out.push(...tlv2(0xab, id, value));
  };
  text(0x01, fitU8Length(utf16be(m.appName ?? "")));
  text(0x02, fitU8Length(utf16be(m.contact ?? "")));
  text(0x03, contentBytes(m.content ?? ""));
  if (m.id !== undefined && m.id !== -1) out.push(0xab, 0x04, 1, m.id % 255);
  text(0x05, fitU8Length(utf16be(m.phoneNumber ?? "")));
  text(0x06, fitU8Length(utf16be(m.sourcePackage ?? "")));
  text(0x07, truncateMessageText(utf16be(m.title ?? "")));
  if (m.type !== -1) out.push(0xab, 0x08, 1, m.type & 0xff);
  out.push(0xab, 0x09, 1, bool(m.vibrate ?? true));
  return Uint8Array.from(out);
}

export const sendMessage = (m: WatchMessage): Command<void> =>
  ackFd(frag(0x01b0, 0xabab, encodeMessage(m)), 0x01b0, 0xabab);

export const deleteMessage = (id: number) => setByte(0x01b2, 0xab05, id);

/** Position p of the bitmap to message type, spec 5a.10. Numbering of these values is unknown. */
const CONVENTION_TYPES = [6, 44, 51, 13, 12, 18, 15, 37, 27, 29, 9, 17, 7, 30, 47, 48, 8, 1, 33];

export interface MessageConvention {
  messageTypes: number[];
  maxLength: number;
  /** 1 UCS2, 2 UTF8. */
  encoding: number;
}

export function decodeMessageConvention(payload: Uint8Array): MessageConvention {
  const t = tlvMap(parseTlv(payload, 0, 2));
  const bits = t.get(0xaa01)?.value;
  const value = bits && bits.length >= 20 ? readBe(bits, 17, 3) : 0;
  return {
    messageTypes: CONVENTION_TYPES.filter((_, bit) => (value >> bit) & 1),
    maxLength: t.get(0xaa02)?.num ?? 0,
    encoding: t.get(0xaa03)?.num ?? 0,
  };
}

export const getMessageConvention = () =>
  query(bare(0x01b1, 0xaaaa), 0x01b1, 0xaaaa, (m) => decodeMessageConvention(m.payload));

/** AA01 with value 1 adds 2, AB02 with value 1 adds 1, as the SDK does. Meaning unknown. */
export function decodeSupportMessageType(packet: Uint8Array): number[] {
  const out: number[] = [];
  for (const t of parseTlv(packet, 4, 2)) {
    if (t.type === 0xaa01 && t.num === 1) out.push(2);
    if (t.type === 0xab02 && t.num === 1) out.push(1);
  }
  return out;
}

export const getSupportMessageType = () =>
  query(bare(0x01b3, 0xaaaa), 0x01b3, 0xaaaa, (m) => decodeSupportMessageType(m.packet));

export const setNotificationConfig = (incoming: boolean, notifications: boolean): Command<void> =>
  ackFd(
    frag(0x01b2, 0xabab, [0xab, 0x01, 1, bool(incoming), 0xab, 0x02, 1, bool(notifications)]),
    0x01b2,
    0xabab,
  );

export const setCallRemindEnable = (on: boolean) => setByte(0x01b2, 0xab01, bool(on));

// ---- Calls ----

const CALLS = 0x01c0;

function callData(firstTag: number, display: string, number: string): Uint8Array {
  const a = fitU8Length(utf16be(display));
  const b = fitU8Length(utf16be(number));
  if (a.length === 0 && b.length === 0) throw new WatchParameterError("empty call text");
  const out: number[] = [];
  if (a.length > 0) out.push(...tlv2(0xab, firstTag, a));
  if (b.length > 0) out.push(...tlv2(0xab, firstTag + 1, b));
  return Uint8Array.from(out);
}

export const notifyIncomingCall = (display: string, number: string): Command<void> =>
  ackFd(frag(CALLS, 0xabab, callData(0x01, display, number)), CALLS, 0xabab);

export const notifyMissedCall = (display: string, number: string): Command<void> =>
  ackFd(frag(CALLS, 0xabab, callData(0x03, display, number)), CALLS, 0xabab);

export const notifyAnswerCall = () => setByte(CALLS, 0xab05, 1);
export const notifyHangup = () => setByte(CALLS, 0xab05, 0);
export const setSmsReplyEnable = (on: boolean) => setByte(CALLS, 0xab09, bool(on));

// ---- Contacts ----

export interface Contact {
  name: string;
  phone: string;
}

const CONTACT_PHONE_CHARS = 20;
const CONTACT_NAME_CHARS = 40;
const CONTACT_SEGMENT_BYTES = 900;
const SMS_REPLY_CHARS = 122;
const SMS_SEGMENT_BYTES = 746;

function contactRecord(contact: Contact): number[] | null {
  const phone = utf16be(contact.phone.slice(0, CONTACT_PHONE_CHARS));
  if (phone.length === 0) return null;
  const named = utf16be(contact.name.slice(0, CONTACT_NAME_CHARS));
  const name = named.length > 0 ? named : phone;
  return [phone.length, ...phone, name.length, ...name];
}

const withLength = (records: number[]): Uint8Array =>
  Uint8Array.from([records.length >> 8, records.length & 0xff, ...records]);

function segments(records: number[][], limit: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let current: number[] = [];
  for (const record of records) {
    current.push(...record);
    if (current.length >= limit) {
      out.push(withLength(current));
      current = [];
    }
  }
  if (current.length > 0) out.push(withLength(current));
  return out;
}

/**
 * Segments of `<segLen:u16> records`. Empty phones are removed up front, which avoids the SDK
 * losing a partial segment when the last list item has an empty phone (spec 5a.12).
 */
export const encodeContactSegments = (contacts: Contact[]): Uint8Array[] =>
  segments(
    contacts.map(contactRecord).filter((r): r is number[] => r !== null),
    CONTACT_SEGMENT_BYTES,
  );

export const CONTACT_STEP = { start: 1, next: 2, resend: 3 } as const;

/** The handshake reply is byte 5 of 0xAB06, see syncContacts in sync.ts. */
export const contactsStart = (): Command<number> =>
  query(short(0x01, 0xc0, 0xab, 0x06, 0x01, 0x00), CALLS, 0xab06, (m) => m.packet[5] ?? 0);

export const contactsSegment = (segment: Uint8Array): Command<number> =>
  query(frag(CALLS, 0xab07, segment), CALLS, 0xab06, (m) => m.packet[5] ?? 0);

export const encodeSmsReplySegments = (replies: string[]): Uint8Array[] =>
  segments(
    replies
      .map((text) => utf16be(text.slice(0, SMS_REPLY_CHARS)))
      .filter((text) => text.length > 0)
      .map((text) => [text.length, ...text]),
    SMS_SEGMENT_BYTES,
  );

export const smsReplySegment = (segment: Uint8Array): Command<void> =>
  ackFd(frag(CALLS, 0xab0a, segment), CALLS, 0xab0a);

/** An empty list sends `00 00`. Vendor only ever sends list[0] (spec 5d.11). */
export function encodeSosData(contacts: Contact[]): Uint8Array {
  return withLength(contacts.flatMap((c) => contactRecord(c) ?? []));
}

export const syncSosCallInfo = (contacts: Contact[]): Command<void> =>
  ackFd(frag(CALLS, 0xab08, encodeSosData(contacts)), CALLS, 0xab08);
