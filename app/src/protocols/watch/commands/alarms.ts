/** Alarms (spec 5a.13, 5d.14). */

import { ackFd, bare, type Command, frag, query } from "../command";
import { bool, decodeUtf16be, parseTlv, tlvMap, u8, utf16be } from "../codec";
import { UNVERIFIED_ALARM_QUERY_HAS_SLOT_PREFIX } from "../constants";

export const ALARM_SLOTS = 5;

export const WEEK_CYCLE = {
  sun: 1,
  mon: 2,
  tue: 4,
  wed: 8,
  thu: 16,
  fri: 32,
  sat: 64,
  once: 0,
  workdays: 62,
  everyday: 127,
} as const;

export interface Alarm {
  /** 1..5. */
  index: number;
  hour: number;
  minute: number;
  /** WEEK_CYCLE bits. */
  cycle: number;
  enable: boolean;
  name?: string;
}

function encodeSlot(i: number, alarm?: Alarm): number[] {
  const name = alarm?.name ? utf16be(alarm.name) : Uint8Array.of();
  return [
    0xab,
    0x01,
    2,
    i,
    i,
    0xab,
    0x02,
    2,
    i,
    u8(alarm?.cycle ?? 0),
    0xab,
    0x03,
    2,
    i,
    bool(alarm?.enable ?? false),
    0xab,
    0x04,
    3,
    i,
    u8(alarm?.hour ?? 0),
    u8(alarm?.minute ?? 0),
    0xab,
    0x05,
    name.length + 1,
    i,
    ...name,
  ];
}

/** Always all 5 slots. First match wins, out of range indices are dropped (spec 5a.13). */
export function encodeAlarmList(alarms: Alarm[]): Uint8Array {
  const out: number[] = [];
  for (let i = 1; i <= ALARM_SLOTS; i++) {
    out.push(
      ...encodeSlot(
        i,
        alarms.find((a) => a.index === i),
      ),
    );
  }
  return Uint8Array.from(out);
}

export const setAlarmList = (alarms: Alarm[]): Command<void> =>
  ackFd(frag(0x01c7, 0xabab, encodeAlarmList(alarms)), 0x01c7, 0xabab);

export function decodeAlarmList(payload: Uint8Array): Alarm[] {
  const out: Alarm[] = [];
  const skip = UNVERIFIED_ALARM_QUERY_HAS_SLOT_PREFIX ? 1 : 0;
  let pos = 0;
  while (pos < payload.length) {
    const first = payload[pos]!;
    const fn = first < 0x80 ? first : first | ((payload[pos + 1] ?? 0) << 8);
    const body = pos + (first < 0x80 ? 1 : 2);
    let size = 0;
    for (let bit = 0; bit < 5; bit++) {
      if (fn & (1 << bit)) size += 3 + (payload[body + size + 2] ?? 0);
    }
    if (size === 0 || body + size > payload.length) break;
    const t = tlvMap(parseTlv(payload.subarray(body, body + size), 0, 2));
    const time = t.get(0xaa04)?.value;
    const name = t.get(0xaa05)?.value;
    out.push({
      index: t.get(0xaa01)?.value[skip] ?? 0,
      cycle: t.get(0xaa02)?.value[skip] ?? 0,
      enable: t.get(0xaa03)?.value[skip] === 1,
      hour: time?.[skip] ?? 0,
      minute: time?.[skip + 1] ?? 0,
      ...(name?.length ? { name: decodeUtf16be(name.subarray(skip)) } : {}),
    });
    pos = body + size;
  }
  return out;
}

export const getAlarmList = () =>
  query(bare(0x01c7, 0xaaaa), 0x01c7, 0xaaaa, (m) => decodeAlarmList(m.payload));
